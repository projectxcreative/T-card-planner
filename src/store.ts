import {
  ATTACHMENT_NAME_MAX,
  BACKLOG,
  CLIENT_NAME_MAX,
  CLIENT_PALETTE,
  CATEGORY_PALETTE,
  DEFAULT_CATEGORIES,
  DEFAULT_CATEGORY_ORDER,
  DEFAULT_UPDATE_CATEGORIES,
  DEFAULT_UPDATE_CATEGORY_ORDER,
  EXPENSE_LABEL_MAX,
  MILESTONE_LABEL_MAX,
  FILE_ID,
  LABEL_MAX,
  MIN_CATEGORIES,
  MIN_UPDATE_CATEGORIES,
  UPDATE_CATEGORY_LABEL_MAX,
  UPDATE_NOTE_MAX,
  BILLING_BUCKETS,
  PROJECT_STAGES,
  billingBucket,
  cardLoggedHours,
  chargeableExpenses,
  isLost,
  projectTotal,
  defaultCategories,
  defaultUpdateCategories,
  defaultStatuses,
  isClientIcon,
  DEFAULT_STATUSES,
  DEFAULT_STATUS_ORDER,
  DONE,
  TODO,
  FIXED_STATUSES,
  STATUS_LABEL_MAX,
  type StatusDef,
  type Statuses,
  TABLE_COLUMN_NAME_MAX,
  TABLE_COLUMN_TYPES,
  type Attachment,
  type ClientBoard,
  type FieldValue,
  type TableColumn,
  type BoardState,
  type Card,
  type CardUpdate,
  type Categories,
  type Category,
  type CategoryId,
  type Client,
  type BillingBucket,
  type Expense,
  type LaneId,
  type Project,
  type ProjectMilestone,
  type ProjectStage,
  type UpdateCategories,
  type UpdateCategory,
} from './types.ts';
import { isHexColour } from './colour.ts';
import { addDays, thisMonthKey, todayKey } from './dates.ts';

const STORAGE_KEY = 'tcard-planner.board.v1';
const VERSION = 2;

export function storageKeyFor(workspaceId = 'default'): string {
  return !workspaceId || workspaceId === 'default' ? STORAGE_KEY : `${STORAGE_KEY}:${workspaceId}`;
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function emptyBoard(): BoardState {
  return {
    version: VERSION,
    cards: {},
    lanes: {},
    categories: defaultCategories(),
    categoryOrder: [...DEFAULT_CATEGORY_ORDER],
    updateCategories: defaultUpdateCategories(),
    updateCategoryOrder: [...DEFAULT_UPDATE_CATEGORY_ORDER],
    projects: {},
    clients: {},
    clientOrder: [],
    orphanedEvents: [],
    statuses: defaultStatuses(),
    statusOrder: [...DEFAULT_STATUS_ORDER],
  };
}

export function newCard(title: string, patch: Partial<Card> = {}): Card {
  const now = new Date().toISOString();
  return {
    id: uid(),
    title,
    description: '',
    colour: 'slate',
    status: 'todo',
    estimate: 0,
    start: null,
    dueDate: null,
    assigneeId: null,
    projectId: null,
    clients: [],
    publish: false,
    eventId: null,
    completedAt: null,
    updates: [],
    attachments: [],
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

export function newCategory(label: string, colour: string): { id: string; category: Category } {
  return { id: uid(), category: { label, colour } };
}

export function newUpdateCategory(label: string, colour: string): { id: string; category: UpdateCategory } {
  return { id: uid(), category: { label, colour } };
}

export function newCardUpdate(categoryId: string, minutes: number, note = '', date = todayKey()): CardUpdate {
  return {
    id: uid(),
    categoryId,
    minutes,
    note: note.slice(0, UPDATE_NOTE_MAX),
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayKey(),
    createdAt: new Date().toISOString(),
  };
}

/**
 * Synchronises a card's discrete work updates (`card.updates`) to match a target
 * total of `minutes` when the card is placed or resized on the Day timeline.
 */
export function syncTimelineUpdates(
  card: Card,
  minutes: number,
  date: string,
  defaultCategoryId: string,
): CardUpdate[] {
  const target = Math.max(0, Math.round(minutes));
  if (target === 0) return [];
  if (card.updates.length === 0) {
    return [newCardUpdate(defaultCategoryId, target, '', date)];
  }
  if (card.updates.length === 1) {
    return [{ ...card.updates[0], minutes: target, date: card.updates[0].date || date }];
  }
  const currentTotal = card.updates.reduce((sum, u) => sum + u.minutes, 0);
  const delta = target - currentTotal;
  if (delta === 0) return card.updates;

  const next = card.updates.map((u) => ({ ...u }));
  if (delta > 0) {
    let idx = -1;
    for (let i = next.length - 1; i >= 0; i--) {
      if (next[i].date === date) {
        idx = i;
        break;
      }
    }
    if (idx === -1) idx = next.length - 1;
    next[idx].minutes += delta;
    return next;
  }

  let toRemove = -delta;
  const order = [
    ...next.map((_, i) => i).filter((i) => next[i].date === date).reverse(),
    ...next.map((_, i) => i).filter((i) => next[i].date !== date).reverse(),
  ];
  for (const idx of order) {
    if (toRemove <= 0) break;
    const take = Math.min(next[idx].minutes, toRemove);
    next[idx].minutes -= take;
    toRemove -= take;
  }
  const kept = next.filter((u) => u.minutes > 0);
  return kept.length > 0 ? kept : [newCardUpdate(defaultCategoryId, target, '', date)];
}

export function newProject(title: string, patch: Partial<Project> = {}): Project {
  const now = new Date().toISOString();
  return {
    id: uid(),
    title,
    description: '',
    value: 0,
    budgetHours: 0,
    stage: 'enquiry',
    clientId: null,
    invoiceMonth: null,
    milestones: [],
    colour: 'blue',
    expenses: [],
    attachments: [],
    archived: false,
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

export function newClient(name: string, colour: string): Client {
  return { id: uid(), name, colour };
}

export type Action =
  | { type: 'add'; lane: LaneId; card: Card; index?: number }
  | { type: 'update'; id: string; patch: Partial<Card> }
  | { type: 'delete'; id: string }
  | { type: 'duplicate'; id: string }
  | { type: 'move'; id: string; lane: LaneId; index?: number }
  | { type: 'rolloverPast'; today?: LaneId; fromLane?: LaneId }
  | { type: 'status'; id: string; patch: Partial<StatusDef> }
  | { type: 'addStatus'; id: string; status: StatusDef }
  | { type: 'moveStatus'; id: string; index: number }
  | { type: 'deleteStatus'; id: string; moveTo: string }
  | { type: 'resetStatuses' }
  | { type: 'category'; id: CategoryId; patch: Partial<Category> }
  | { type: 'addCategory'; id: string; category: Category }
  | { type: 'deleteCategory'; id: string }
  | { type: 'resetCategories' }
  | { type: 'updateCategory'; id: string; patch: Partial<UpdateCategory> }
  | { type: 'addUpdateCategory'; id: string; category: UpdateCategory }
  | { type: 'deleteUpdateCategory'; id: string }
  | { type: 'resetUpdateCategories' }
  | { type: 'addUpdate'; cardId: string; update: CardUpdate }
  | { type: 'patchUpdate'; cardId: string; updateId: string; patch: Partial<CardUpdate> }
  | { type: 'deleteUpdate'; cardId: string; updateId: string }
  | { type: 'addProject'; project: Project }
  | { type: 'updateProject'; id: string; patch: Partial<Project> }
  | { type: 'deleteProject'; id: string }
  | { type: 'addClient'; client: Client }
  | { type: 'updateClient'; id: string; patch: Partial<Client> }
  | { type: 'deleteClient'; id: string }
  | { type: 'clientBoard'; clientId: string; board: ClientBoard }
  /** Entries to take off the calendar, and the acknowledgement they are gone. */
  | { type: 'orphanEvents'; ids: string[] }
  | { type: 'eventsRemoved'; ids: string[] }
  | { type: 'replace'; state: BoardState };

export function laneOf(state: BoardState, cardId: string): LaneId | undefined {
  for (const [lane, ids] of Object.entries(state.lanes)) {
    if (ids.includes(cardId)) return lane;
  }
  return undefined;
}

export function cardsIn(state: BoardState, lane: LaneId): Card[] {
  return (state.lanes[lane] ?? []).map((id) => state.cards[id]).filter(Boolean);
}

/** Unfinished cards sitting on past days (`lane < today` and not backlog). */
export function pastUnfinishedCards(
  state: BoardState,
  today = todayKey(),
  fromLane?: LaneId,
): { card: Card; lane: LaneId }[] {
  const found: { card: Card; lane: LaneId }[] = [];
  for (const [lane, ids] of Object.entries(state.lanes)) {
    if (lane === BACKLOG || lane >= today) continue;
    if (fromLane && lane !== fromLane) continue;
    for (const id of ids) {
      const card = state.cards[id];
      if (card && card.status !== 'done') found.push({ card, lane });
    }
  }
  return found.sort(byLane);
}

/** Day order, with the backlog last rather than sorting before "b…". */
function byLane(a: { lane: LaneId }, b: { lane: LaneId }): number {
  const key = (lane: LaneId) => (lane === BACKLOG ? '' : lane);
  return key(a.lane) < key(b.lane) ? -1 : key(a.lane) > key(b.lane) ? 1 : 0;
}

/** Walks every card on the board in lane order, so the callers below don't
 *  each have to know that `lanes` is where a card's day actually lives. */
function scan(state: BoardState, keep: (card: Card) => boolean): { card: Card; lane: LaneId }[] {
  const found: { card: Card; lane: LaneId }[] = [];
  for (const [lane, ids] of Object.entries(state.lanes)) {
    for (const id of ids) {
      const card = state.cards[id];
      if (card && keep(card)) found.push({ card, lane });
    }
  }
  return found.sort(byLane);
}

/** Every card on this project, earliest day first, so a project reads as a plan
 *  rather than as whatever order the cards happen to sit in on the board. */
export function cardsOfProject(state: BoardState, projectId: string): { card: Card; lane: LaneId }[] {
  return scan(state, (card) => card.projectId === projectId);
}

/**
 * The cards a project could pull in: everything not already on it.
 */
export function attachableCards(state: BoardState, projectId: string): { card: Card; lane: LaneId }[] {
  return scan(state, (card) => card.projectId !== projectId).sort(
    (a, b) => Number(Boolean(a.card.projectId)) - Number(Boolean(b.card.projectId)),
  );
}

export function projectsOfClient(state: BoardState, clientId: string): Project[] {
  return Object.values(state.projects)
    .filter((project) => project.clientId === clientId)
    .sort(byStage);
}

/** Pipeline order, so a list of projects reads as a funnel. Archived ones sink
 *  regardless of where they got to. */
export function byStage(a: Project, b: Project): number {
  return (
    Number(a.archived) - Number(b.archived) ||
    PROJECT_STAGES.indexOf(a.stage) - PROJECT_STAGES.indexOf(b.stage) ||
    a.title.localeCompare(b.title)
  );
}

/**
 * A client's work: cards tagged with them, plus every card on their projects.
 */
export function cardsOfClient(state: BoardState, clientId: string): { card: Card; lane: LaneId }[] {
  const theirs = new Set(projectsOfClient(state, clientId).map((project) => project.id));
  return scan(
    state,
    (card) => card.clients.includes(clientId) || (!!card.projectId && theirs.has(card.projectId)),
  );
}

export interface BillingRow {
  /** Unique draggable id (`project.id`, or `ms:${project.id}:${milestone.id}`). */
  rowId: string;
  project: Project;
  milestone?: ProjectMilestone;
  bucket: BillingBucket | null;
  /** Amount billed on this row (milestone amount + chargeable expenses on first milestone, or full projectTotal). */
  amount: number;
  /** Chargeable expenses included in this row's amount. */
  chargeableAmount: number;
  /** Effective invoice month (`YYYY-MM` or null). */
  invoiceMonth: string | null;
}

export interface BillingMonth {
  /** `YYYY-MM`, or null for the projects that have not been given a month. */
  key: string | null;
  rows: BillingRow[];
  /** Everything in the month that is still worth something, counted at what
   *  the client is billed — value plus chargeable expenses. Lost work is not. */
  total: number;
  byBucket: Record<BillingBucket, { count: number; value: number }>;
}

/**
 * Projects (and staged project milestones) grouped by the month they are to be
 * billed in, oldest first, with unassigned ones last.
 */
export function billingMonths(state: BoardState): BillingMonth[] {
  const months = new Map<string | null, BillingRow[]>();
  const pushRow = (key: string | null, row: BillingRow) => {
    const list = months.get(key);
    if (list) list.push(row);
    else months.set(key, [row]);
  };

  for (const project of Object.values(state.projects)) {
    if (project.archived) continue;
    const chargeable = chargeableExpenses(project);

    if (project.milestones && project.milestones.length > 0) {
      project.milestones.forEach((ms, idx) => {
        const extraChargeable = idx === 0 ? chargeable : 0;
        const bucket = isLost(project.stage) ? null : ms.status;
        const key = ms.invoiceMonth ?? project.invoiceMonth;
        pushRow(key, {
          rowId: `ms:${project.id}:${ms.id}`,
          project,
          milestone: ms,
          bucket,
          amount: ms.amount + extraChargeable,
          chargeableAmount: extraChargeable,
          invoiceMonth: key,
        });
      });
    } else {
      const key = project.invoiceMonth;
      pushRow(key, {
        rowId: project.id,
        project,
        bucket: billingBucket(project.stage),
        amount: projectTotal(project),
        chargeableAmount: chargeable,
        invoiceMonth: key,
      });
    }
  }

  const empty = () =>
    Object.fromEntries(BILLING_BUCKETS.map((b) => [b, { count: 0, value: 0 }])) as BillingMonth['byBucket'];

  return [...months.entries()]
    .map(([key, rows]) => {
      const byBucket = empty();
      let total = 0;
      for (const row of rows) {
        if (!row.bucket) continue; // lost: listed, but worth nothing
        byBucket[row.bucket].count += 1;
        byBucket[row.bucket].value += row.amount;
        total += row.amount;
      }
      rows.sort((x, y) => byStage(x.project, y.project));
      return { key, rows, total, byBucket };
    })
    .sort((a, b) => {
      if (a.key === b.key) return 0;
      if (a.key === null) return 1;
      if (b.key === null) return -1;
      return a.key < b.key ? -1 : 1;
    });
}

/** What a client is worth and how much of it has been done. */
export function clientTotals(
  state: BoardState,
  clientId: string,
): { value: number; projects: number; cards: number; done: number; planned: number; logged: number } {
  const projects = projectsOfClient(state, clientId);
  const cards = cardsOfClient(state, clientId);
  return {
    value: projects
      .filter((project) => !project.archived && !isLost(project.stage))
      .reduce((sum, project) => sum + projectTotal(project), 0),
    projects: projects.length,
    cards: cards.length,
    done: cards.filter(({ card }) => card.status === 'done').length,
    planned: cards.reduce((sum, { card }) => sum + (card.status === 'done' ? 0 : card.estimate), 0),
    logged: cards.reduce((sum, { card }) => sum + cardLoggedHours(card), 0),
  };
}

/** Drops a card into a lane at an index, removing it from wherever it was. */
function place(lanes: BoardState['lanes'], id: string, lane: LaneId, index?: number): BoardState['lanes'] {
  const next: BoardState['lanes'] = {};
  for (const [key, ids] of Object.entries(lanes)) {
    const filtered = ids.filter((x) => x !== id);
    // Drop day lanes that have emptied out; keep the backlog so it stays addressable.
    if (filtered.length > 0 || key === BACKLOG || key === lane) next[key] = filtered;
  }
  const target = [...(next[lane] ?? [])];
  const at = index == null || index < 0 || index > target.length ? target.length : index;
  target.splice(at, 0, id);
  next[lane] = target;
  return next;
}

/** A board nobody ever connects a calendar to would otherwise collect these
 *  forever. Old ids are dropped first: an entry from months ago is far more
 *  likely to have been dealt with by hand already. */
const ORPHAN_LIMIT = 200;
const capOrphans = (ids: string[]) => (ids.length > ORPHAN_LIMIT ? ids.slice(-ORPHAN_LIMIT) : ids);

/** The calendar entries `before` had and `after` does not — what an import or
 *  a board adopted from another device leaves stranded in Outlook. */
export function strandedEvents(before: BoardState, after: BoardState): string[] {
  const kept = new Set(
    Object.values(after.cards).map((card) => card.eventId).filter((id): id is string => !!id),
  );
  return Object.values(before.cards)
    .map((card) => card.eventId)
    .filter((id): id is string => !!id && !kept.has(id));
}

/** Where a card lands when it is dropped into a lane by hand: above the done
 *  pile, because finished cards have sunk to the bottom and a card being moved
 *  onto a day is, by definition, not finished. */
function firstDoneIndex(state: BoardState, lane: LaneId): number {
  const ids = state.lanes[lane] ?? [];
  const at = ids.findIndex((id) => state.cards[id]?.status === 'done');
  return at === -1 ? ids.length : at;
}

/** Do two boards lay their cards out identically? Empty lanes are invisible, so
 *  they don't count — this is what makes a drag that ends where it started a
 *  no-op rather than an undo entry that appears to do nothing. */
export function sameArrangement(a: BoardState, b: BoardState): boolean {
  if (a === b) return true;
  const filled = (state: BoardState) =>
    Object.entries(state.lanes)
      .filter(([, ids]) => ids.length > 0)
      .sort(([x], [y]) => (x < y ? -1 : 1));
  const left = filled(a);
  const right = filled(b);
  if (left.length !== right.length) return false;
  return left.every(
    ([lane, ids], i) =>
      right[i][0] === lane && right[i][1].length === ids.length && ids.every((id, j) => right[i][1][j] === id),
  );
}

export function reducer(state: BoardState, action: Action): BoardState {
  switch (action.type) {
    case 'add': {
      const cards = { ...state.cards, [action.card.id]: action.card };
      const index = action.index ?? firstDoneIndex(state, action.lane);
      return { ...state, cards, lanes: place(state.lanes, action.card.id, action.lane, index) };
    }

    case 'update': {
      const existing = state.cards[action.id];
      if (!existing) return state;
      const updated: Card = { ...existing, ...action.patch, updatedAt: new Date().toISOString() };

      // Finishing a card stamps it and sinks it; un-finishing clears the stamp
      // but leaves it where it is, so an accidental tick doesn't reshuffle a day.
      let lanes = state.lanes;
      if (action.patch.status && action.patch.status !== existing.status) {
        if (updated.status === 'done') {
          updated.completedAt = new Date().toISOString();
          const lane = laneOf(state, action.id);
          if (lane) lanes = place(lanes, action.id, lane);
        } else {
          updated.completedAt = null;
        }
      }

      return { ...state, cards: { ...state.cards, [action.id]: updated }, lanes };
    }

    case 'delete': {
      const doomed = state.cards[action.id];
      const cards = { ...state.cards };
      delete cards[action.id];
      const lanes: BoardState['lanes'] = {};
      for (const [key, ids] of Object.entries(state.lanes)) {
        const filtered = ids.filter((x) => x !== action.id);
        if (filtered.length > 0 || key === BACKLOG) lanes[key] = filtered;
      }
      // The card is going; its calendar entry has to be told separately.
      const orphanedEvents = doomed?.eventId
        ? capOrphans([...state.orphanedEvents, doomed.eventId])
        : state.orphanedEvents;
      return { ...state, cards, lanes, orphanedEvents };
    }

    case 'duplicate': {
      const source = state.cards[action.id];
      if (!source) return state;
      const lane = laneOf(state, action.id) ?? BACKLOG;
      const copy = newCard(`${source.title} (copy)`, {
        description: source.description,
        colour: source.colour,
        status: source.status,
        estimate: source.estimate,
        start: source.start,
        dueDate: source.dueDate,
        assigneeId: source.assigneeId,
        projectId: source.projectId,
        clients: [...source.clients],
        // The same files, not copies of them: an attachment is stored once and
        // pointed at, so a duplicated card shares the bytes rather than
        // doubling them — and removing it from one card leaves the other whole.
        attachments: source.attachments.map((file) => ({ ...file })),
        // The copy is its own card: it gets its own calendar entry, or none.
        publish: false,
        eventId: null,
      });
      const index = (state.lanes[lane] ?? []).indexOf(action.id) + 1;
      return {
        ...state,
        cards: { ...state.cards, [copy.id]: copy },
        lanes: place(state.lanes, copy.id, lane, index),
      };
    }

    case 'move': {
      const card = state.cards[action.id];
      if (!card) return state;
      const index = action.index ?? (card.status === 'done' ? undefined : firstDoneIndex(state, action.lane));
      const next = { ...state, lanes: place(state.lanes, action.id, action.lane, index) };
      return sameArrangement(state, next) ? state : next;
    }

    case 'rolloverPast': {
      const targetDay = action.today ?? todayKey();
      const toRoll = pastUnfinishedCards(state, targetDay).filter(
        ({ lane }) => !action.fromLane || lane === action.fromLane,
      );
      if (toRoll.length === 0) return state;
      let lanes = state.lanes;
      for (const { card } of toRoll) {
        const at = (lanes[targetDay] ?? []).findIndex((id) => state.cards[id]?.status === 'done');
        const index = at === -1 ? (lanes[targetDay] ?? []).length : at;
        lanes = place(lanes, card.id, targetDay, index);
      }
      return sameArrangement(state, { ...state, lanes }) ? state : { ...state, lanes };
    }

    case 'status': {
      const current = state.statuses[action.id];
      if (!current) return state;
      return { ...state, statuses: { ...state.statuses, [action.id]: { ...current, ...action.patch } } };
    }

    case 'addStatus':
      if (state.statuses[action.id]) return state;
      return {
        ...state,
        statuses: { ...state.statuses, [action.id]: action.status },
        // New ones go before Done, where a new stage of work usually belongs.
        statusOrder: (() => {
          const order = [...state.statusOrder];
          const at = order.indexOf(DONE);
          order.splice(at < 0 ? order.length : at, 0, action.id);
          return order;
        })(),
      };

    case 'moveStatus': {
      const from = state.statusOrder.indexOf(action.id);
      if (from < 0) return state;
      const order = state.statusOrder.filter((id) => id !== action.id);
      const to = Math.max(0, Math.min(order.length, action.index));
      order.splice(to, 0, action.id);
      return order.join() === state.statusOrder.join() ? state : { ...state, statusOrder: order };
    }

    case 'deleteStatus': {
      if (!state.statuses[action.id] || FIXED_STATUSES.includes(action.id)) return state;
      const moveTo = action.moveTo !== action.id && state.statuses[action.moveTo] ? action.moveTo : TODO;
      const statuses = { ...state.statuses };
      delete statuses[action.id];
      const now = new Date().toISOString();
      const cards: Record<string, Card> = {};
      for (const [id, card] of Object.entries(state.cards)) {
        cards[id] =
          card.status === action.id
            ? { ...card, status: moveTo, completedAt: moveTo === DONE ? now : null, updatedAt: now }
            : card;
      }
      return { ...state, statuses, statusOrder: state.statusOrder.filter((id) => id !== action.id), cards };
    }

    case 'resetStatuses': {
      const statuses = { ...state.statuses };
      const statusOrder = [...state.statusOrder];
      for (const id of DEFAULT_STATUS_ORDER) {
        statuses[id] = { ...DEFAULT_STATUSES[id] };
        if (!statusOrder.includes(id)) statusOrder.splice(id === DONE ? statusOrder.length : Math.max(0, statusOrder.indexOf(DONE)), 0, id);
      }
      return { ...state, statuses, statusOrder };
    }

    case 'category': {
      const current = state.categories[action.id];
      if (!current) return state;
      return {
        ...state,
        categories: { ...state.categories, [action.id]: { ...current, ...action.patch } },
      };
    }

    case 'addCategory':
      if (state.categories[action.id]) return state;
      return {
        ...state,
        categories: { ...state.categories, [action.id]: action.category },
        categoryOrder: [...state.categoryOrder, action.id],
      };

    case 'deleteCategory': {
      if (!state.categories[action.id] || state.categoryOrder.length <= MIN_CATEGORIES) return state;
      const categories = { ...state.categories };
      delete categories[action.id];
      const categoryOrder = state.categoryOrder.filter((x) => x !== action.id);
      // Every card and project wearing the removed category moves to
      // whatever now sits first, rather than being left pointing at nothing.
      const fallback = categoryOrder[0];
      const cards: Record<string, Card> = {};
      for (const [id, card] of Object.entries(state.cards)) {
        cards[id] = card.colour === action.id ? { ...card, colour: fallback } : card;
      }
      const projects: Record<string, Project> = {};
      for (const [id, project] of Object.entries(state.projects)) {
        projects[id] = project.colour === action.id ? { ...project, colour: fallback } : project;
      }
      return { ...state, categories, categoryOrder, cards, projects };
    }

    case 'resetCategories': {
      const categories = { ...state.categories };
      const categoryOrder = [...state.categoryOrder];
      for (const id of DEFAULT_CATEGORY_ORDER) {
        categories[id] = { ...DEFAULT_CATEGORIES[id] };
        if (!categoryOrder.includes(id)) categoryOrder.push(id);
      }
      return { ...state, categories, categoryOrder };
    }

    case 'updateCategory': {
      const current = state.updateCategories[action.id];
      if (!current) return state;
      return {
        ...state,
        updateCategories: { ...state.updateCategories, [action.id]: { ...current, ...action.patch } },
      };
    }

    case 'addUpdateCategory':
      if (state.updateCategories[action.id]) return state;
      return {
        ...state,
        updateCategories: { ...state.updateCategories, [action.id]: action.category },
        updateCategoryOrder: [...state.updateCategoryOrder, action.id],
      };

    case 'deleteUpdateCategory': {
      if (!state.updateCategories[action.id] || state.updateCategoryOrder.length <= MIN_UPDATE_CATEGORIES) return state;
      const updateCategories = { ...state.updateCategories };
      delete updateCategories[action.id];
      const updateCategoryOrder = state.updateCategoryOrder.filter((x) => x !== action.id);
      const fallback = updateCategoryOrder[0];
      const cards: Record<string, Card> = {};
      for (const [id, card] of Object.entries(state.cards)) {
        if (!card.updates.some((update) => update.categoryId === action.id)) continue;
        cards[id] = {
          ...card,
          updates: card.updates.map((update) =>
            update.categoryId === action.id ? { ...update, categoryId: fallback } : update,
          ),
        };
      }
      return {
        ...state,
        updateCategories,
        updateCategoryOrder,
        cards: Object.keys(cards).length ? { ...state.cards, ...cards } : state.cards,
      };
    }

    case 'resetUpdateCategories': {
      const updateCategories = { ...state.updateCategories };
      const updateCategoryOrder = [...state.updateCategoryOrder];
      for (const id of DEFAULT_UPDATE_CATEGORY_ORDER) {
        updateCategories[id] = { ...DEFAULT_UPDATE_CATEGORIES[id] };
        if (!updateCategoryOrder.includes(id)) updateCategoryOrder.push(id);
      }
      return { ...state, updateCategories, updateCategoryOrder };
    }

    case 'addUpdate': {
      const card = state.cards[action.cardId];
      if (!card) return state;
      const updates = [...card.updates, action.update];
      const totalMins = updates.reduce((sum, u) => sum + u.minutes, 0);
      const estimate = card.start != null && totalMins > 0 ? Number((totalMins / 60).toFixed(2)) : card.estimate;
      const updated: Card = { ...card, updates, estimate, updatedAt: new Date().toISOString() };
      return { ...state, cards: { ...state.cards, [action.cardId]: updated } };
    }

    case 'patchUpdate': {
      const card = state.cards[action.cardId];
      if (!card || !card.updates.some((u) => u.id === action.updateId)) return state;
      const updates = card.updates.map((u) => (u.id === action.updateId ? { ...u, ...action.patch } : u));
      const totalMins = updates.reduce((sum, u) => sum + u.minutes, 0);
      const estimate = card.start != null && totalMins > 0 ? Number((totalMins / 60).toFixed(2)) : card.estimate;
      const updated: Card = {
        ...card,
        updates,
        estimate,
        updatedAt: new Date().toISOString(),
      };
      return { ...state, cards: { ...state.cards, [action.cardId]: updated } };
    }

    case 'deleteUpdate': {
      const card = state.cards[action.cardId];
      if (!card || !card.updates.some((u) => u.id === action.updateId)) return state;
      const updates = card.updates.filter((u) => u.id !== action.updateId);
      const totalMins = updates.reduce((sum, u) => sum + u.minutes, 0);
      const estimate = card.start != null && totalMins > 0 ? Number((totalMins / 60).toFixed(2)) : card.estimate;
      const updated: Card = {
        ...card,
        updates,
        estimate,
        updatedAt: new Date().toISOString(),
      };
      return { ...state, cards: { ...state.cards, [action.cardId]: updated } };
    }

    case 'addProject':
      return { ...state, projects: { ...state.projects, [action.project.id]: action.project } };

    case 'updateProject': {
      const current = state.projects[action.id];
      if (!current) return state;
      const updated: Project = { ...current, ...action.patch, updatedAt: new Date().toISOString() };

      // Reaching the end of the work is the moment a job acquires a month to be
      // billed in. Only a first guess — it is a decision, and moving a June job
      // onto July's invoice is normal — so it is never overwritten once set.
      if (!updated.invoiceMonth && action.patch.stage && billingBucket(action.patch.stage) !== 'todo' && !isLost(action.patch.stage)) {
        updated.invoiceMonth = thisMonthKey();
      }

      return { ...state, projects: { ...state.projects, [action.id]: updated } };
    }

    case 'deleteProject': {
      const projects = { ...state.projects };
      delete projects[action.id];
      // The cards outlive the project; they simply stop belonging to one.
      const cards: Record<string, Card> = {};
      for (const [id, card] of Object.entries(state.cards)) {
        cards[id] = card.projectId === action.id ? { ...card, projectId: null } : card;
      }
      return { ...state, projects, cards };
    }

    case 'addClient':
      return {
        ...state,
        clients: { ...state.clients, [action.client.id]: action.client },
        clientOrder: [...state.clientOrder, action.client.id],
      };

    case 'updateClient': {
      const current = state.clients[action.id];
      if (!current) return state;
      return { ...state, clients: { ...state.clients, [action.id]: { ...current, ...action.patch } } };
    }

    case 'deleteClient': {
      const clients = { ...state.clients };
      delete clients[action.id];
      const drop = (ids: string[]) => (ids.includes(action.id) ? ids.filter((x) => x !== action.id) : ids);
      const cards: Record<string, Card> = {};
      for (const [id, card] of Object.entries(state.cards)) {
        const kept = drop(card.clients);
        cards[id] = kept === card.clients ? card : { ...card, clients: kept };
      }
      const projects: Record<string, Project> = {};
      for (const [id, project] of Object.entries(state.projects)) {
        projects[id] = project.clientId === action.id ? { ...project, clientId: null } : project;
      }
      const clientBoards = { ...(state.clientBoards ?? {}) };
      delete clientBoards[action.id];
      return { ...state, clients, clientOrder: state.clientOrder.filter((x) => x !== action.id), cards, projects, clientBoards };
    }

    case 'clientBoard': {
      if (!state.clients[action.clientId]) return state;
      const before = state.clientBoards?.[action.clientId];
      const kept = new Set(action.board.columns.map((c) => c.id));
      const gone = (before?.columns ?? []).map((c) => c.id).filter((id) => !kept.has(id));
      let cards = state.cards;
      if (gone.length) {
        cards = {};
        for (const [id, card] of Object.entries(state.cards)) {
          if (!card.fields || !gone.some((g) => g in card.fields!)) {
            cards[id] = card;
            continue;
          }
          const fields = { ...card.fields };
          for (const g of gone) delete fields[g];
          cards[id] = { ...card, fields };
        }
      }
      return { ...state, cards, clientBoards: { ...(state.clientBoards ?? {}), [action.clientId]: action.board } };
    }

    case 'orphanEvents': {
      const fresh = action.ids.filter((id) => !state.orphanedEvents.includes(id));
      if (fresh.length === 0) return state;
      return { ...state, orphanedEvents: capOrphans([...state.orphanedEvents, ...fresh]) };
    }

    case 'eventsRemoved': {
      const gone = new Set(action.ids);
      const kept = state.orphanedEvents.filter((id) => !gone.has(id));
      return kept.length === state.orphanedEvents.length ? state : { ...state, orphanedEvents: kept };
    }

    case 'replace':
      return action.state;

    default:
      return state;
  }
}

/* ---------- persistence ---------- */

function isCard(value: unknown): value is Card {
  const c = value as Card;
  return !!c && typeof c.id === 'string' && typeof c.title === 'string';
}

/** Categories used to be eight fixed slots; a board can now carry any
 *  number, so anything shaped like one is kept, filled in from its built-in
 *  defaults where it has one. A board with nothing recognisable at all —
 *  hand-edited into emptiness, or written before categories existed — gets
 *  the factory set back, since a card with nowhere to put its colour isn't
 *  something the rest of normalise can route around. */
function normaliseCategories(input: unknown): Categories {
  const raw = (input ?? {}) as Record<string, Partial<Category>>;
  const categories: Categories = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue;
    const label = typeof value.label === 'string' ? value.label.trim().slice(0, LABEL_MAX) : '';
    categories[id] = {
      label: label || DEFAULT_CATEGORIES[id]?.label || 'Category',
      colour: isHexColour(value.colour) ? value.colour.toLowerCase() : DEFAULT_CATEGORIES[id]?.colour ?? CATEGORY_PALETTE[0],
    };
  }
  return Object.keys(categories).length > 0 ? categories : defaultCategories();
}

function normaliseCategoryOrder(order: unknown, categories: Categories): string[] {
  const listed = Array.isArray(order) ? (order as unknown[]).filter((id): id is string => typeof id === 'string' && !!categories[id]) : [];
  const seen = new Set(listed);
  return [...listed, ...Object.keys(categories).filter((id) => !seen.has(id))];
}

/** Same shape as categories, one level down: a starting set that fills in
 *  from its own defaults, never left empty. */
function normaliseUpdateCategories(input: unknown): UpdateCategories {
  const raw = (input ?? {}) as Record<string, Partial<UpdateCategory>>;
  const categories: UpdateCategories = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue;
    const label = typeof value.label === 'string' ? value.label.trim().slice(0, UPDATE_CATEGORY_LABEL_MAX) : '';
    categories[id] = {
      label: label || DEFAULT_UPDATE_CATEGORIES[id]?.label || 'Category',
      colour: isHexColour(value.colour) ? value.colour.toLowerCase() : DEFAULT_UPDATE_CATEGORIES[id]?.colour ?? CATEGORY_PALETTE[0],
    };
  }
  return Object.keys(categories).length > 0 ? categories : defaultUpdateCategories();
}

function normaliseUpdateCategoryOrder(order: unknown, categories: UpdateCategories): string[] {
  const listed = Array.isArray(order) ? (order as unknown[]).filter((id): id is string => typeof id === 'string' && !!categories[id]) : [];
  const seen = new Set(listed);
  return [...listed, ...Object.keys(categories).filter((id) => !seen.has(id))];
}

/** Updates logged before the feature existed simply arrive without any; a
 *  hand-edited or malformed one is dropped rather than sinking the card. An
 *  update naming a category that no longer exists falls back to whatever is
 *  first now, the same way a card's own category does. */
function normaliseCardUpdates(input: unknown, updateCategories: UpdateCategories, order: string[]): CardUpdate[] {
  if (!Array.isArray(input)) return [];
  const updates: CardUpdate[] = [];
  for (const value of input as Partial<CardUpdate>[]) {
    if (!value || typeof value !== 'object') continue;
    const minutes = Number.isFinite(value.minutes) ? Math.max(0, Number(value.minutes)) : 0;
    const categoryId = typeof value.categoryId === 'string' && updateCategories[value.categoryId] ? value.categoryId : order[0];
    if (!categoryId) continue;
    const createdAt = typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString();
    const dateFromCreated = /^\d{4}-\d{2}-\d{2}/.test(createdAt) ? createdAt.slice(0, 10) : todayKey();
    const date = typeof value.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.date) ? value.date : dateFromCreated;
    updates.push({
      id: typeof value.id === 'string' && value.id ? value.id : uid(),
      categoryId,
      minutes,
      note: typeof value.note === 'string' ? value.note.slice(0, UPDATE_NOTE_MAX) : '',
      date,
      createdAt,
    });
  }
  return updates;
}

function normaliseClients(input: unknown, order: unknown): Pick<BoardState, 'clients' | 'clientOrder'> {
  const raw = (input ?? {}) as Record<string, Partial<Client>>;
  const clients: Record<string, Client> = {};
  let i = 0;
  for (const [id, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue;
    const name = typeof value.name === 'string' ? value.name.trim().slice(0, CLIENT_NAME_MAX) : '';
    if (!name) continue;
    clients[id] = {
      id,
      name,
      colour: isHexColour(value.colour) ? value.colour.toLowerCase() : CLIENT_PALETTE[i % CLIENT_PALETTE.length],
      icon: isClientIcon(value.icon) ? value.icon : null,
    };
    i++;
  }
  const listed = Array.isArray(order) ? (order as unknown[]).filter((id): id is string => typeof id === 'string' && !!clients[id]) : [];
  const seen = new Set(listed);
  return { clients, clientOrder: [...listed, ...Object.keys(clients).filter((id) => !seen.has(id))] };
}

/** A project used to carry a list of clients. One of them is the client now —
 *  the first that still exists — so a board written before this reads back with
 *  its client intact rather than losing it. */
function oneClient(value: Partial<Project> & { clients?: unknown }, clients: Record<string, Client>): string | null {
  if (typeof value.clientId === 'string' && clients[value.clientId]) return value.clientId;
  if (Array.isArray(value.clients)) {
    const first = value.clients.find((c): c is string => typeof c === 'string' && !!clients[c]);
    if (first) return first;
  }
  return null;
}

/** Boards written before expenses existed simply arrive without them; a
 *  hand-edited or malformed entry is dropped rather than sinking the project.
 *  An empty label is kept rather than dropped — same as a project or card
 *  title — so an expense mid-edit can't be sunk by a sync landing between
 *  keystrokes. */
/** Attachment metadata, as tolerantly as everything else here: a file whose
 *  record survived but whose bytes did not is still worth listing — it is what
 *  tells you something is missing rather than never having been there. */
function normaliseAttachments(input: unknown): Attachment[] {
  if (!Array.isArray(input)) return [];
  const files: Attachment[] = [];
  for (const value of input as Partial<Attachment>[]) {
    if (!value || typeof value !== 'object') continue;
    if (typeof value.id !== 'string' || !FILE_ID.test(value.id)) continue;
    if (files.some((file) => file.id === value.id)) continue;
    files.push({
      id: value.id,
      name: typeof value.name === 'string' && value.name.trim() ? value.name.slice(0, ATTACHMENT_NAME_MAX) : 'File',
      type: typeof value.type === 'string' ? value.type : 'application/octet-stream',
      size: Number.isFinite(value.size) ? Math.max(0, Math.round(Number(value.size))) : 0,
      createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString(),
    });
  }
  return files;
}

function normaliseExpenses(input: unknown): Expense[] {
  if (!Array.isArray(input)) return [];
  const expenses: Expense[] = [];
  for (const value of input as Partial<Expense>[]) {
    if (!value || typeof value !== 'object') continue;
    const label = typeof value.label === 'string' ? value.label.slice(0, EXPENSE_LABEL_MAX) : '';
    const amount = Number.isFinite(value.amount) ? Math.max(0, Number(value.amount)) : 0;
    expenses.push({
      id: typeof value.id === 'string' && value.id ? value.id : uid(),
      label,
      amount,
      chargeable: value.chargeable === true,
    });
  }
  return expenses;
}

function normaliseMilestones(input: unknown): ProjectMilestone[] {
  if (!Array.isArray(input)) return [];
  const milestones: ProjectMilestone[] = [];
  for (const value of input as Partial<ProjectMilestone>[]) {
    if (!value || typeof value !== 'object') continue;
    const label = typeof value.label === 'string' ? value.label.slice(0, MILESTONE_LABEL_MAX) : '';
    const amount = Number.isFinite(value.amount) ? Math.max(0, Number(value.amount)) : 0;
    const invoiceMonth = typeof value.invoiceMonth === 'string' && /^\d{4}-\d{2}$/.test(value.invoiceMonth) ? value.invoiceMonth : null;
    const status = BILLING_BUCKETS.includes(value.status as BillingBucket) ? (value.status as BillingBucket) : 'todo';
    milestones.push({
      id: typeof value.id === 'string' && value.id ? value.id : uid(),
      label,
      amount,
      invoiceMonth,
      status,
    });
  }
  return milestones;
}

function normaliseProjects(
  input: unknown,
  clients: Record<string, Client>,
  categories: Categories,
  categoryOrder: string[],
): Record<string, Project> {
  const raw = (input ?? {}) as Record<string, Partial<Project>>;
  const projects: Record<string, Project> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object' || typeof value.title !== 'string') continue;
    const now = new Date().toISOString();
    projects[id] = {
      id,
      title: value.title,
      description: typeof value.description === 'string' ? value.description : '',
      value: Number.isFinite(value.value) ? Math.max(0, Number(value.value)) : 0,
      budgetHours: Number.isFinite(value.budgetHours) ? Math.max(0, Number(value.budgetHours)) : 0,
      // Projects that predate the pipeline are work you already have on.
      stage: PROJECT_STAGES.includes(value.stage as ProjectStage) ? (value.stage as ProjectStage) : 'active',
      invoiceMonth: typeof value.invoiceMonth === 'string' && /^\d{4}-\d{2}$/.test(value.invoiceMonth) ? value.invoiceMonth : null,
      milestones: normaliseMilestones(value.milestones),
      clientId: oneClient(value, clients),
      colour: typeof value.colour === 'string' && categories[value.colour] ? value.colour : categoryOrder[0],
      expenses: normaliseExpenses(value.expenses),
      attachments: normaliseAttachments(value.attachments),
      archived: value.archived === true,
      createdAt: value.createdAt ?? now,
      updatedAt: value.updatedAt ?? now,
    };
  }
  return projects;
}

/** Minutes from midnight, or null. Anything outside a day is "unplaced" rather
 *  than clamped, so a bad value doesn't quietly become 00:00. */
function normaliseStart(value: unknown): number | null {
  if (!Number.isFinite(value)) return null;
  const minutes = Math.round(Number(value));
  return minutes >= 0 && minutes < 24 * 60 ? minutes : null;
}

/** Tolerant of hand-edited or partial files — anything unrecognised is dropped
 *  rather than throwing away the whole board. Boards written before projects
 *  and clients existed simply arrive without them. */
export function normalise(input: unknown): BoardState {
  const raw = input as Partial<BoardState> | null;
  if (!raw || typeof raw !== 'object') return emptyBoard();

  const { clients, clientOrder } = normaliseClients(raw.clients, raw.clientOrder);
  const categories = normaliseCategories(raw.categories);
  const categoryOrder = normaliseCategoryOrder(raw.categoryOrder, categories);
  const updateCategories = normaliseUpdateCategories(raw.updateCategories);
  const updateCategoryOrder = normaliseUpdateCategoryOrder(raw.updateCategoryOrder, updateCategories);
  const projects = normaliseProjects(raw.projects, clients, categories, categoryOrder);
  const { statuses, statusOrder } = normaliseStatuses(raw.statuses, raw.statusOrder);

  const cards: Record<string, Card> = {};
  for (const [id, value] of Object.entries(raw.cards ?? {})) {
    if (!isCard(value)) continue;
    cards[id] = {
      ...value,
      description: typeof value.description === 'string' ? value.description : '',
      colour: typeof value.colour === 'string' && categories[value.colour] ? value.colour : categoryOrder[0],
      status: typeof value.status === 'string' && statuses[value.status] ? value.status : TODO,
      estimate: Number.isFinite(value.estimate) ? Number(value.estimate) : 0,
      start: normaliseStart(value.start),
      dueDate: typeof value.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.dueDate) ? value.dueDate : null,
      assigneeId: typeof value.assigneeId === 'string' && value.assigneeId ? value.assigneeId : null,
      projectId: typeof value.projectId === 'string' && projects[value.projectId] ? value.projectId : null,
      clients: Array.isArray(value.clients) ? value.clients.filter((c): c is string => typeof c === 'string' && !!clients[c]) : [],
      publish: value.publish === true,
      eventId: typeof value.eventId === 'string' ? value.eventId : null,
      completedAt: typeof value.completedAt === 'string' ? value.completedAt : null,
      updates: normaliseCardUpdates((value as Partial<Card>).updates, updateCategories, updateCategoryOrder),
      attachments: normaliseAttachments((value as Partial<Card>).attachments),
      createdAt: value.createdAt ?? new Date().toISOString(),
      updatedAt: value.updatedAt ?? new Date().toISOString(),
      clientVisible: (value as Partial<Card>).clientVisible === true,
      fields: normaliseFields((value as Partial<Card>).fields),
      boardPosition: Number.isFinite((value as Partial<Card>).boardPosition) ? Number((value as Partial<Card>).boardPosition) : 0,
    };
  }

  const lanes: Record<LaneId, string[]> = {};
  const seen = new Set<string>();
  for (const [lane, ids] of Object.entries(raw.lanes ?? {})) {
    if (!Array.isArray(ids)) continue;
    const kept = ids.filter((id) => typeof id === 'string' && cards[id] && !seen.has(id));
    kept.forEach((id) => seen.add(id));
    // Finished cards sink here too, not only when they are ticked: a board
    // arriving from an older version, another device, or a hand-edited export
    // has to hold the same invariant, because the "Done" divider on a column
    // is drawn where the done pile begins rather than searched for.
    const sunk = [
      ...kept.filter((id) => cards[id].status !== 'done'),
      ...kept.filter((id) => cards[id].status === 'done'),
    ];
    if (sunk.length > 0 || lane === BACKLOG) lanes[lane] = sunk;
  }
  // Any card that lost its lane lands in the backlog rather than vanishing.
  const orphans = Object.keys(cards).filter((id) => !seen.has(id));
  if (orphans.length > 0) lanes[BACKLOG] = [...(lanes[BACKLOG] ?? []), ...orphans];

  return {
    version: VERSION,
    cards,
    lanes,
    categories,
    categoryOrder,
    updateCategories,
    updateCategoryOrder,
    projects,
    clients,
    clientOrder,
    orphanedEvents: Array.isArray(raw.orphanedEvents)
      ? capOrphans((raw.orphanedEvents as unknown[]).filter((id): id is string => typeof id === 'string'))
      : [],
    clientBoards: normaliseClientBoards(raw.clientBoards, clients),
    statuses,
    statusOrder,
  };
}

/** The status list: anything shaped like one is kept, the built-in four fill
 *  in their own names and colours, and 'todo' and 'done' are always there,
 *  because a new card starts at one and finishing a card means the other. */
export function normaliseStatuses(input: unknown, order: unknown): { statuses: Statuses; statusOrder: string[] } {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, Partial<StatusDef>>;
  const statuses: Statuses = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!id || !value || typeof value !== 'object') continue;
    const label = typeof value.label === 'string' ? value.label.trim().slice(0, STATUS_LABEL_MAX) : '';
    statuses[id] = {
      label: label || DEFAULT_STATUSES[id]?.label || 'Status',
      colour: isHexColour(value.colour) ? value.colour.toLowerCase() : DEFAULT_STATUSES[id]?.colour ?? CATEGORY_PALETTE[0],
    };
  }
  if (Object.keys(statuses).length === 0) Object.assign(statuses, defaultStatuses());
  for (const id of FIXED_STATUSES) statuses[id] ??= { ...DEFAULT_STATUSES[id] };
  const listed = Array.isArray(order) ? (order as unknown[]).filter((id): id is string => typeof id === 'string' && !!statuses[id]) : [];
  const unique = [...new Set(listed)];
  const seen = new Set(unique);
  const rest = Object.keys(statuses).filter((id) => !seen.has(id));
  // Unlisted ones go in their default place where they have one, else before Done.
  const statusOrder = [...unique];
  for (const id of rest) {
    const at = id === DONE ? statusOrder.length : statusOrder.indexOf(DONE);
    statusOrder.splice(at < 0 ? statusOrder.length : at, 0, id);
  }
  return { statuses, statusOrder };
}

function normaliseFields(input: unknown): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {};
  if (!input || typeof input !== 'object') return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
  }
  return out;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Column widths: whole pixels within the range a heading can be dragged to. */
export function normaliseWidths(input: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!input || typeof input !== 'object') return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const n = Math.round(Number(v));
    if (k && Number.isFinite(n) && n >= 40 && n <= 1200) out[k] = n;
  }
  return out;
}

function normaliseClientBoards(input: unknown, clients: Record<string, Client>): Record<string, ClientBoard> {
  const out: Record<string, ClientBoard> = {};
  if (!input || typeof input !== 'object') return out;
  for (const [clientId, raw] of Object.entries(input as Record<string, Partial<ClientBoard>>)) {
    if (!clients[clientId] || !raw || typeof raw !== 'object') continue;
    const columns: TableColumn[] = (Array.isArray(raw.columns) ? raw.columns : [])
      .filter((c): c is TableColumn => !!c && typeof c.id === 'string' && TABLE_COLUMN_TYPES.includes(c.type))
      .map((c) => ({
        id: c.id,
        name: typeof c.name === 'string' ? c.name.slice(0, TABLE_COLUMN_NAME_MAX) : '',
        type: c.type,
        options: (Array.isArray(c.options) ? c.options : [])
          .filter((o) => o && typeof o.id === 'string')
          .map((o) => ({ id: o.id, label: String(o.label ?? ''), colour: HEX.test(String(o.colour)) ? o.colour : '#64748b' })),
        internal: c.internal === true,
      }));
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    out[clientId] = {
      groupBy: typeof raw.groupBy === 'string' && raw.groupBy ? raw.groupBy : 'status',
      order: strings(raw.order),
      hidden: strings(raw.hidden),
      columns,
      publicMode: raw.publicMode === 'view' || raw.publicMode === 'edit' ? raw.publicMode : 'off',
      publicToken: typeof raw.publicToken === 'string' && raw.publicToken.length >= 32 ? raw.publicToken : null,
      widths: normaliseWidths(raw.widths),
      clientHidden: strings(raw.clientHidden),
    };
  }
  return out;
}

export function load(workspaceId = 'default'): BoardState {
  try {
    const raw = localStorage.getItem(storageKeyFor(workspaceId));
    if (!raw) return seedBoard();
    return normalise(JSON.parse(raw));
  } catch {
    return emptyBoard();
  }
}

export function save(state: BoardState, workspaceId = 'default'): void {
  try {
    localStorage.setItem(storageKeyFor(workspaceId), JSON.stringify(state));
  } catch {
    // Quota or private-mode failures shouldn't take the board down.
  }
}

export const SEED_PREFIX = 'seed-';

/** Has this board only ever held the demo cards? Connecting such a device to a
 *  server that already has a board can safely take the server's copy; a board
 *  with real work on it has to ask first. */
export function isUntouched(state: BoardState): boolean {
  const ids = Object.keys(state.cards);
  return ids.length === 0 || ids.every((id) => id.startsWith(SEED_PREFIX));
}

/** A first run with an empty board looks broken, so show how the pieces fit. */
function seedBoard(): BoardState {
  const today = todayKey();
  const client: Client = { id: `${SEED_PREFIX}client`, name: 'Acme Ltd', colour: CLIENT_PALETTE[0] };
  const project = newProject('Acme website refresh', {
    id: `${SEED_PREFIX}project`,
    value: 4500,
    stage: 'active',
    invoiceMonth: null,
    clientId: client.id,
    colour: 'blue',
    description: '<p>Projects group cards, carry a value, and can be tagged with the clients they are for.</p>',
  });

  const cards = [
    newCard('Welcome — click a card to open it', {
      id: `${SEED_PREFIX}welcome`,
      colour: 'blue',
      estimate: 0.5,
      start: 9 * 60,
      projectId: project.id,
      clients: [client.id],
      description:
        '<p>This is a <strong>T-card</strong>. The coloured strip is its category, the body is yours.</p>' +
        '<ul><li>Drag cards between days, or up and down within a day</li>' +
        '<li>Press <code>N</code> for a new card, <code>/</code> to search</li></ul>',
    }),
    newCard('Try dragging me to tomorrow', {
      id: `${SEED_PREFIX}drag`,
      colour: 'green',
      status: 'doing',
      estimate: 1,
      start: 10 * 60,
    }),
    newCard('Anything unscheduled lives in the backlog', {
      id: `${SEED_PREFIX}backlog`,
      colour: 'amber',
      estimate: 2,
    }),
  ];
  return {
    version: VERSION,
    categories: defaultCategories(),
    categoryOrder: [...DEFAULT_CATEGORY_ORDER],
    updateCategories: defaultUpdateCategories(),
    updateCategoryOrder: [...DEFAULT_UPDATE_CATEGORY_ORDER],
    statuses: defaultStatuses(),
    statusOrder: [...DEFAULT_STATUS_ORDER],
    projects: { [project.id]: project },
    clients: { [client.id]: client },
    clientOrder: [client.id],
    orphanedEvents: [],
    cards: Object.fromEntries(cards.map((c) => [c.id, c])),
    lanes: {
      [today]: [cards[0].id, cards[1].id],
      [addDays(today, 1)]: [],
      [BACKLOG]: [cards[2].id],
    },
  };
}
