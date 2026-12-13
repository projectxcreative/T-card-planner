/**
 * The logic behind the client table view: which columns a client's table has,
 * in what order, and how its rows fall into groups. Pure functions, shared by
 * the staff table and the client's own sign-in view.
 */
import {
  BUILTIN_COLUMNS,
  GROUP_MONTH,
  GROUP_NONE,
  GROUP_PROJECT,
  GROUP_STATUS,
  DEFAULT_STATUSES,
  DEFAULT_STATUS_ORDER,
  TODO,
  type Card,
  type ClientBoard,
  type FieldValue,
  type LabelOption,
  type Status,
  type TableColumn,
  type TableColumnType,
} from './types.ts';

/** One line of the table: a card, as much of it as the viewer may see. */
export interface TableRow {
  id: string;
  title: string;
  status: Status;
  dueDate: string | null;
  assigneeId: string | null;
  estimate: number;
  projectTitle: string;
  /** The card's project, where the viewer knows it (staff). A client's view
   *  only has the title, and groups by that. */
  projectId?: string | null;
  clientVisible: boolean;
  /** Whether this client owns the card, and so whether sharing it with them
   *  means anything. */
  shareable: boolean;
  fields: Record<string, FieldValue>;
  position: number;
  createdAt: string;
}

export type RowPatch = Partial<
  Pick<Card, 'title' | 'status' | 'dueDate' | 'assigneeId' | 'estimate' | 'clientVisible' | 'fields' | 'boardPosition' | 'projectId'>
>;

/** The built-in four, for a table drawn before the board's own list is known. */
export const STATUS_OPTIONS: LabelOption[] = DEFAULT_STATUS_ORDER.map((s) => ({
  id: s,
  label: DEFAULT_STATUSES[s].label,
  colour: DEFAULT_STATUSES[s].colour,
}));

/** A client's board as the table draws it: its saved layout, plus the status
 *  list (edited in Settings) that the Status column offers. */
export type TableBoard = ClientBoard & { statuses?: LabelOption[] };

const statusesOf = (board: TableBoard) => (board.statuses?.length ? board.statuses : STATUS_OPTIONS);

/** Colours offered to new label options, in order. */
export const LABEL_PALETTE = ['#2179c8', '#0f8f8a', '#7b4a9e', '#b81f6a', '#c68512', '#6f9c22', '#d84630', '#64748b'];

export interface ColumnDef {
  id: string;
  name: string;
  type: TableColumnType;
  options: LabelOption[];
  internal: boolean;
  builtin: boolean;
  unit?: string;
  get: (row: TableRow) => FieldValue | null;
  /** The change that sets this cell, or null when it can't be edited. */
  set: ((row: TableRow, value: FieldValue | null) => RowPatch) | null;
}

const BUILTINS: Record<(typeof BUILTIN_COLUMNS)[number], Omit<ColumnDef, 'id'>> = {
  status: {
    name: 'Status',
    type: 'label',
    options: STATUS_OPTIONS,
    internal: false,
    builtin: true,
    get: (r) => r.status,
    // Replaced per board in allColumns, with the board's own status list.
    set: (_r, v) => ({ status: typeof v === 'string' && v ? (v as Status) : TODO }),
  },
  due: {
    name: 'Due date',
    type: 'date',
    options: [],
    internal: false,
    builtin: true,
    get: (r) => r.dueDate,
    set: (_r, v) => ({ dueDate: typeof v === 'string' && v ? v : null }),
  },
  assignee: {
    name: 'Owner',
    type: 'person',
    options: [],
    internal: false,
    builtin: true,
    get: (r) => r.assigneeId,
    set: (_r, v) => ({ assigneeId: typeof v === 'string' && v ? v : null }),
  },
  estimate: {
    name: 'Estimate',
    type: 'number',
    options: [],
    internal: true,
    builtin: true,
    unit: 'h',
    get: (r) => (r.estimate ? r.estimate : null),
    set: (_r, v) => ({ estimate: Math.max(0, Number(v) || 0) }),
  },
  project: {
    name: 'Project',
    type: 'text',
    options: [],
    internal: false,
    builtin: true,
    get: (r) => r.projectTitle || null,
    set: null,
  },
  visible: {
    name: 'Client can see',
    type: 'check',
    options: [],
    internal: true,
    builtin: true,
    get: (r) => r.clientVisible,
    set: (r, v) => (r.shareable ? { clientVisible: v === true } : {}),
  },
};

/** Built-in columns a client's own view can show (it has no estimates, no
 *  sharing ticks, and can't look up staff names). */
export const PORTAL_BUILTINS = ['status', 'due', 'project'];

function customDef(col: TableColumn): ColumnDef {
  return {
    id: col.id,
    name: col.name || 'Untitled',
    type: col.type,
    options: col.options,
    internal: col.internal,
    builtin: false,
    get: (r) => r.fields[col.id] ?? null,
    set: (r, v) => {
      const fields = { ...r.fields };
      if (v === null || v === '' || (col.type === 'check' && v === false)) delete fields[col.id];
      else fields[col.id] = v;
      return { fields };
    },
  };
}

export function emptyBoard(): ClientBoard {
  return { groupBy: GROUP_STATUS, order: [], hidden: [], columns: [] };
}

/**
 * Every column the table has, in display order: the board's saved order
 * first, then anything it doesn't mention yet (built-ins, then new custom
 * columns). `portal` limits the built-ins to the ones a client can see.
 */
export function allColumns(board: TableBoard, portal = false): ColumnDef[] {
  const defs = new Map<string, ColumnDef>();
  const statuses = statusesOf(board);
  for (const id of BUILTIN_COLUMNS) {
    if (portal && !PORTAL_BUILTINS.includes(id)) continue;
    if (id === 'status') {
      defs.set(id, {
        id,
        ...BUILTINS.status,
        options: statuses,
        set: (_r, v) => ({ status: statuses.some((o) => o.id === v) ? (v as Status) : TODO }),
      });
    } else defs.set(id, { id, ...BUILTINS[id] });
  }
  for (const col of board.columns) if (!(portal && col.internal)) defs.set(col.id, customDef(col));

  const out: ColumnDef[] = [];
  for (const id of board.order) {
    const def = defs.get(id);
    if (def) {
      out.push(def);
      defs.delete(id);
    }
  }
  // Unplaced: status first, custom columns next to it, the rest after.
  const rest = [...defs.values()];
  const status = rest.filter((d) => d.id === 'status');
  const custom = rest.filter((d) => !d.builtin);
  const other = rest.filter((d) => d.builtin && d.id !== 'status');
  return [...out, ...status, ...custom, ...other];
}

/** What the viewer sees: hidden columns dropped, and internal ones too while
 *  presenting. */
export function shownColumns(board: TableBoard, opts: { presenting?: boolean; portal?: boolean } = {}): ColumnDef[] {
  const clientView = opts.presenting || opts.portal;
  return allColumns(board, opts.portal).filter(
    (c) => !board.hidden.includes(c.id) && !(clientView && !clientSees(board, c)),
  );
}

/** Built-in columns a client can be shown at all. */
export const CLIENT_BUILTINS = PORTAL_BUILTINS;

/** Whether the client sees a column: custom ones unless internal, built-in
 *  ones that a client may see unless staff have hidden them from the client. */
export function clientSees(board: ClientBoard, col: ColumnDef): boolean {
  if (col.internal) return false;
  if (col.builtin) return CLIENT_BUILTINS.includes(col.id) && !(board.clientHidden ?? []).includes(col.id);
  return true;
}

/** The change that shows a column to the client, or keeps it from them. */
export function setClientSees(board: ClientBoard, col: ColumnDef, sees: boolean): Partial<ClientBoard> {
  if (col.builtin) {
    if (!CLIENT_BUILTINS.includes(col.id)) return {};
    const rest = (board.clientHidden ?? []).filter((id) => id !== col.id);
    return { clientHidden: sees ? rest : [...rest, col.id] };
  }
  return { columns: board.columns.map((c) => (c.id === col.id ? { ...c, internal: !sees } : c)) };
}

/** The ways the rows inside each project can be grouped: [id, label].
 *  Projects themselves are the table's sections (see projectSections), so
 *  "Project" is not one of them. */
export function groupChoices(board: TableBoard, portal = false): [string, string][] {
  const labels = allColumns(board, portal)
    .filter((c) => !c.builtin && c.type === 'label')
    .map((c): [string, string] => [c.id, c.name]);
  return [...labels, [GROUP_MONTH, 'Month'], [GROUP_STATUS, 'Status'], [GROUP_NONE, 'None']];
}

export function effectiveGroupBy(board: TableBoard, portal = false): string {
  // Boards saved as "group by project" from before projects became the
  // sections: inside a project, that means no further grouping.
  if (board.groupBy === GROUP_PROJECT) return GROUP_NONE;
  return groupChoices(board, portal).some(([id]) => id === board.groupBy) ? board.groupBy : GROUP_STATUS;
}

/** Whether the table is split into project sections for this viewer. Staff
 *  always see them; a client only if they may see the Project column. */
export function showsProjects(board: TableBoard, opts: { presenting?: boolean; portal?: boolean } = {}): boolean {
  if (!opts.presenting && !opts.portal) return true;
  const project = allColumns(board, opts.portal).find((c) => c.id === 'project');
  return !!project && clientSees(board, project);
}

/** How a row's project is told apart: its id where known, else its title. */
export const projectKey = (r: Pick<TableRow, 'projectId' | 'projectTitle'>) =>
  r.projectId ? r.projectId : r.projectTitle ? `title:${r.projectTitle}` : '';

/** One project in the table, with its rows grouped inside it. */
export interface ProjectSection {
  /** '' for cards with no project; '*' when the table isn't split by project. */
  key: string;
  name: string;
  colour: string;
  /** The project new rows in this section join (null for "No project"). */
  projectId: string | null;
  rows: TableRow[];
  groups: Group[];
}

/**
 * The table's top level, Client > Project > Task: one section per project,
 * A to Z, "No project" last, each holding its rows grouped by the board's
 * group-by. `projects` adds the client's projects that have no rows yet, so
 * there is somewhere to add the first task (staff only).
 */
export function projectSections(
  rows: TableRow[],
  board: TableBoard,
  opts: { portal?: boolean; presenting?: boolean; projects?: { id: string; title: string }[] } = {},
): ProjectSection[] {
  if (!showsProjects(board, opts)) {
    return [{ key: '*', name: '', colour: '#64748b', projectId: null, rows, groups: groupRows(rows, board, opts.portal) }];
  }
  const found = new Map<string, { name: string; projectId: string | null }>();
  for (const p of opts.projects ?? []) found.set(p.id, { name: p.title, projectId: p.id });
  for (const r of rows) {
    const key = projectKey(r);
    if (!found.has(key)) found.set(key, { name: r.projectTitle, projectId: r.projectId ?? null });
  }
  const keys = [...found.keys()].sort((a, b) =>
    !a ? 1 : !b ? -1 : found.get(a)!.name.localeCompare(found.get(b)!.name, undefined, { numeric: true, sensitivity: 'base' }),
  );
  let i = 0;
  return keys.map((key) => {
    const mine = rows.filter((r) => projectKey(r) === key);
    const { name, projectId } = found.get(key)!;
    return {
      key,
      name: key ? name || 'Untitled project' : 'No project',
      colour: key ? MONTH_COLOURS[i++ % MONTH_COLOURS.length] : '#8b98a9',
      projectId,
      rows: mine,
      // Inside a project, only the groups that have something in them: six
      // empty statuses under every project would bury the work.
      groups: groupRows(mine, board, opts.portal).filter((g) => g.rows.length > 0),
    };
  });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthKey = (date: string | null) => (date && /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : '');
export const monthName = (key: string) => (key ? `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : 'No date');

export interface Group {
  key: string;
  name: string;
  colour: string;
  rows: TableRow[];
}

export function sortRows(rows: TableRow[]): TableRow[] {
  return [...rows].sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

const MONTH_COLOURS = ['#0f8f8a', '#7b4a9e', '#b81f6a', '#2179c8', '#c68512', '#6f9c22', '#d84630'];

export function groupRows(rows: TableRow[], board: TableBoard, portal = false): Group[] {
  const sorted = sortRows(rows);
  const by = effectiveGroupBy(board, portal);
  if (by === GROUP_NONE) return [{ key: '*', name: 'All items', colour: '#64748b', rows: sorted }];
  if (by === GROUP_MONTH) {
    const keys = [...new Set(sorted.map((r) => monthKey(r.dueDate)))].sort((a, b) => (a || '9999') .localeCompare(b || '9999'));
    return keys.map((key, i) => ({
      key,
      name: monthName(key),
      colour: key ? MONTH_COLOURS[i % MONTH_COLOURS.length] : '#8b98a9',
      rows: sorted.filter((r) => monthKey(r.dueDate) === key),
    }));
  }
  const col = allColumns(board, portal).find((c) => c.id === by)!;
  const groups: Group[] = col.options.map((o) => ({
    key: o.id,
    name: o.label || 'Untitled',
    colour: o.colour,
    rows: sorted.filter((r) => col.get(r) === o.id),
  }));
  const known = new Set(col.options.map((o) => o.id));
  const rest = sorted.filter((r) => !known.has(String(col.get(r) ?? '')));
  if (rest.length || by !== GROUP_STATUS) {
    groups.push({ key: '', name: `No ${col.name.toLowerCase()}`, colour: '#8b98a9', rows: rest });
  }
  // Keep empty label groups as drop targets, but don't let a long list of
  // unused options swamp the page in client view.
  return portal ? groups.filter((g) => g.rows.length) : groups;
}

/** The change that moves a row into a group. */
export function groupPatch(row: TableRow, board: TableBoard, key: string): RowPatch {
  const by = effectiveGroupBy(board);
  if (by === GROUP_NONE) return {};
  if (by === GROUP_MONTH) {
    if (!key) return { dueDate: null };
    if (monthKey(row.dueDate) === key) return {};
    const [y, m] = key.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const day = Math.min(Number(row.dueDate?.slice(8, 10)) || 1, last);
    return { dueDate: `${key}-${String(day).padStart(2, '0')}` };
  }
  const col = allColumns(board).find((c) => c.id === by);
  return col?.set ? col.set(row, key || null) : {};
}

/** Rows in the order they now go, renumbered: the patches for the ones that
 *  moved. */
export function renumber(ordered: TableRow[]): { id: string; position: number }[] {
  const out: { id: string; position: number }[] = [];
  ordered.forEach((r, i) => {
    if (r.position !== i) out.push({ id: r.id, position: i });
  });
  return out;
}

/** A copy of another client's columns, with fresh ids, for a new board. */
export function copyColumns(from: ClientBoard, makeId: () => string): ClientBoard {
  const ids = new Map<string, string>();
  const columns = from.columns.map((c) => {
    const id = makeId();
    ids.set(c.id, id);
    return { ...c, id, options: c.options.map((o) => ({ ...o })) };
  });
  return {
    groupBy: ids.get(from.groupBy) ?? from.groupBy,
    order: from.order.map((id) => ids.get(id) ?? id),
    hidden: from.hidden.map((id) => ids.get(id) ?? id),
    columns,
  };
}

/* ---------- sorting by a column ---------- */

/** A column the viewer has clicked to sort by: 1 is A to Z (earliest, lowest
 *  first), -1 the reverse. 'title' sorts by the item's name. */
export interface TableSort {
  id: string;
  dir: 1 | -1;
}

/** Click a heading: A to Z, then Z to A, then back to the saved order. */
export function nextSort(current: TableSort | null, id: string): TableSort | null {
  if (!current || current.id !== id) return { id, dir: 1 };
  return current.dir === 1 ? { id, dir: -1 } : null;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Rows in the order a sort puts them. Empty cells always go last, whichever
 *  way round, and ties keep the saved order. Labels sort in the order their
 *  options are listed (so statuses run To do, In progress… not A to Z). */
export function sortBy(rows: TableRow[], sort: TableSort | null, cols: ColumnDef[], names: Record<string, string> = {}): TableRow[] {
  const saved = sortRows(rows);
  if (!sort) return saved;
  const col = cols.find((c) => c.id === sort.id);
  if (sort.id !== 'title' && !col) return saved;
  const rank = new Map(col?.options.map((o, i) => [o.id, i]) ?? []);
  const keyOf = (r: TableRow): string | number | null => {
    if (sort.id === 'title') return r.title.trim() || null;
    const v = col!.get(r);
    if (v === null || v === undefined || v === '') return null;
    switch (col!.type) {
      case 'label':
        return rank.get(String(v)) ?? rank.size;
      case 'number':
        return Number(v);
      case 'check':
        return v === true ? 0 : null;
      case 'person':
        return names[String(v)] ?? String(v);
      default:
        return String(v);
    }
  };
  const keyed = saved.map((r, i) => ({ r, i, k: keyOf(r) }));
  keyed.sort((a, b) => {
    if (a.k === null || b.k === null) return a.k === b.k ? a.i - b.i : a.k === null ? 1 : -1;
    const c = typeof a.k === 'number' && typeof b.k === 'number' ? a.k - b.k : collator.compare(String(a.k), String(b.k));
    return c ? c * sort.dir : a.i - b.i;
  });
  return keyed.map((x) => x.r);
}
