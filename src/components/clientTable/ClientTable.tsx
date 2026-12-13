import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  allColumns,
  clientSees,
  effectiveGroupBy,
  groupChoices,
  groupPatch,
  projectKey,
  projectSections,
  showsProjects,
  renumber,
  nextSort,
  setClientSees,
  shownColumns,
  sortBy,
  sortRows,
  type ColumnDef,
  type Group,
  type ProjectSection,
  type RowPatch,
  type TableBoard,
  type TableRow,
  type TableSort,
} from '../../clientTable';
import { GROUP_NONE, type ClientBoard, type FieldValue } from '../../types';
import ColumnEditor from './ColumnEditor';

export interface Person {
  id: string;
  name: string;
  colour: string;
}

interface Props {
  rows: TableRow[];
  /** The layout, with the status list the Status column offers. */
  board: TableBoard;
  /** The client's own sign-in view: their columns only, nothing editable. */
  portal?: boolean;
  /** Staff showing the table to the client: internal columns and unshared
   *  rows are hidden. */
  presenting?: boolean;
  readOnly?: boolean;
  people?: Person[];
  /** Change the layout, or a client's columns. */
  onBoard?: (board: ClientBoard) => void;
  onRow?: (id: string, patch: RowPatch) => void;
  /** `projectId`: the project the new item goes in (null: none). */
  onAdd?: (patch: RowPatch, projectId: string | null) => void;
  /** The client's projects, so ones with no items yet still get a section. */
  projects?: { id: string; title: string }[];
  /** Start a new project for this client. */
  onAddProject?: (title: string) => void;
  onOpen?: (id: string) => void;
  /** Extra buttons for the toolbar's right-hand end. */
  actions?: ReactNode;
  /** Column widths in pixels, by column id ('title' for the item column). */
  widths?: Record<string, number>;
  /** Set when the viewer can drag a heading's edge to resize it. */
  onWidth?: (id: string, width: number) => void;
  /** Where this viewer's sort is remembered on this device. */
  sortKey?: string;
}

function loadSort(key?: string): TableSort | null {
  if (!key) return null;
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v && typeof v.id === 'string' && (v.dir === 1 || v.dir === -1) ? { id: v.id, dir: v.dir } : null;
  } catch {
    return null;
  }
}

/* ---------- widths a client sets for themselves ---------- */

/** The board's widths, with any the viewer has dragged on this device on
 *  top. A client's own changes stay on their device and change nothing for
 *  anyone else. */
export function useViewerWidths(key: string | null, boardWidths: Record<string, number> | undefined) {
  const read = (k: string | null): Record<string, number> => {
    if (!k) return {};
    try {
      return JSON.parse(localStorage.getItem(k) ?? '{}') ?? {};
    } catch {
      return {};
    }
  };
  const [mine, setMine] = useState<Record<string, number>>(() => read(key));
  const [mineFor, setMineFor] = useState(key);
  if (mineFor !== key) {
    setMineFor(key);
    setMine(read(key));
  }
  const widths = useMemo(() => ({ ...(boardWidths ?? {}), ...mine }), [boardWidths, mine]);
  const setWidth = (id: string, width: number) => {
    const next = { ...mine };
    if (width > 0) next[id] = width;
    else delete next[id];
    setMine(next);
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // private mode: the widths last until the page is closed
    }
  };
  return [widths, setWidth] as const;
}

/* ---------- a small floating panel ---------- */

export function Popover(props: { anchor: HTMLElement; onClose: () => void; width?: number; children: ReactNode }) {
  const { anchor, onClose, width = 260, children } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: 'hidden' });

  useEffect(() => {
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const h = ref.current?.offsetHeight ?? 0;
      const w = Math.min(width, window.innerWidth - 24);
      const left = Math.max(12, Math.min(a.left, window.innerWidth - w - 12));
      const below = a.bottom + 4;
      const top = below + h > window.innerHeight - 12 ? Math.max(12, a.top - h - 4) : below;
      setPos({ left, top, width: w });
    };
    place();
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, onClose, width]);

  return createPortal(
    <div className="ct-pop" ref={ref} style={pos} role="dialog">
      {children}
    </div>,
    document.body,
  );
}

/* ---------- cells ---------- */

/** A text or number input that saves when you leave it or press Enter. */
function Draft(props: {
  value: string;
  type?: 'text' | 'number';
  placeholder?: string;
  className?: string;
  label: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  const commit = () => draft !== props.value && props.onCommit(draft);
  return (
    <input
      className={props.className ?? 'ct-input'}
      type={props.type ?? 'text'}
      value={draft}
      placeholder={props.placeholder}
      aria-label={props.label}
      step={props.type === 'number' ? 'any' : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(props.value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

const formatDate = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

const hrefOf = (v: string) => (/^https?:\/\//i.test(v) ? v : /^[\w-]+(\.[\w-]+)+/.test(v) ? `https://${v}` : null);

function Cell(props: {
  col: ColumnDef;
  row: TableRow;
  editable: boolean;
  people: Person[];
  onSet: (value: FieldValue | null) => void;
  onPick: (anchor: HTMLElement) => void;
}) {
  const { col, row, editable, people, onSet, onPick } = props;
  const value = col.get(row);
  const canEdit =
    editable && !!col.set && !(col.id === 'visible' && !row.shareable) && !(col.type === 'person' && people.length === 0);

  switch (col.type) {
    case 'label': {
      const opt = col.options.find((o) => o.id === value);
      const face = (
        <span className={opt ? 'ct-label' : 'ct-label is-empty'} style={opt ? { background: opt.colour } : undefined}>
          {opt ? opt.label || 'Untitled' : '–'}
        </span>
      );
      return (
        <td className="ct-cell is-label">
          {canEdit ? (
            <button type="button" className="ct-label-btn" onClick={(e) => onPick(e.currentTarget)} aria-label={`${col.name}: ${opt?.label ?? 'none'}`}>
              {face}
            </button>
          ) : (
            face
          )}
        </td>
      );
    }
    case 'date':
      return (
        <td className="ct-cell is-date">
          {canEdit ? (
            <input
              className="ct-input"
              type="date"
              required
              value={typeof value === 'string' ? value : ''}
              aria-label={col.name}
              onChange={(e) => onSet(e.target.value || null)}
            />
          ) : typeof value === 'string' && value ? (
            formatDate(value)
          ) : (
            ''
          )}
        </td>
      );
    case 'check':
      return (
        <td className="ct-cell is-check">
          <input
            type="checkbox"
            checked={value === true}
            disabled={!canEdit}
            aria-label={col.name}
            title={col.id === 'visible' && !row.shareable ? 'This card belongs to another client, so it is shared from theirs' : undefined}
            onChange={(e) => onSet(e.target.checked)}
          />
        </td>
      );
    case 'number': {
      const shown = value === null || value === '' ? '' : String(value);
      return (
        <td className="ct-cell is-number">
          {canEdit ? (
            <Draft value={shown} type="number" label={col.name} onCommit={(v) => onSet(v === '' ? null : Number(v))} />
          ) : shown ? (
            `${shown}${col.unit ?? ''}`
          ) : (
            ''
          )}
        </td>
      );
    }
    case 'person': {
      const who = people.find((p) => p.id === value);
      return (
        <td className="ct-cell is-person">
          {canEdit ? (
            <select className="ct-input" value={typeof value === 'string' ? value : ''} aria-label={col.name} onChange={(e) => onSet(e.target.value || null)}>
              <option value="">–</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : who ? (
            <>
              <span className="ct-avatar" style={{ background: who.colour }}>
                {who.name.slice(0, 1).toUpperCase()}
              </span>
              {who.name}
            </>
          ) : (
            ''
          )}
        </td>
      );
    }
    case 'link': {
      const text = typeof value === 'string' ? value : '';
      const href = text ? hrefOf(text) : null;
      return (
        <td className="ct-cell is-link">
          <div className="ct-link">
            {canEdit ? <Draft value={text} label={col.name} placeholder="" onCommit={(v) => onSet(v.trim() || null)} /> : !href && text}
            {href && (
              <a href={href} target="_blank" rel="noreferrer noopener" title={href}>
                {canEdit ? '↗' : text}
              </a>
            )}
          </div>
        </td>
      );
    }
    default: {
      const text = value === null ? '' : String(value);
      return (
        <td className="ct-cell is-text">
          {canEdit ? <Draft value={text} label={col.name} onCommit={(v) => onSet(v.trim() || null)} /> : text}
        </td>
      );
    }
  }
}

/* ---------- the table ---------- */

const TITLE_WIDTH = 320;
const MIN_WIDTH = 60;
const MAX_WIDTH = 900;
const COLUMN_WIDTHS: Record<ColumnDef['type'], number> = {
  label: 150,
  date: 150,
  person: 150,
  number: 100,
  check: 110,
  text: 200,
  link: 200,
};

/** "+ New project": a name, then Enter. */
function NewProject({ onAdd }: { onAdd: (title: string) => void }) {
  const [name, setName] = useState('');
  const add = () => {
    const title = name.trim();
    if (title) onAdd(title);
    setName('');
  };
  return (
    <div className="ct-new-project">
      <input
        className="ct-input"
        value={name}
        placeholder="+ New project, then Enter"
        aria-label="New project"
        maxLength={120}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') add();
          if (e.key === 'Escape') setName('');
        }}
      />
    </div>
  );
}

export default function ClientTable(props: Props) {
  const { rows, board, portal = false, presenting = false, readOnly = false, people = [], onBoard, onRow, onAdd, onOpen, actions, widths = {}, onWidth, sortKey, projects = [], onAddProject } = props;
  /** This viewer's own sort: never saved to the board, so it changes nothing
   *  for anyone else. */
  const [sort, setSortState] = useState<TableSort | null>(() => loadSort(sortKey));
  const [sortFor, setSortFor] = useState(sortKey);
  if (sortFor !== sortKey) {
    setSortFor(sortKey);
    setSortState(loadSort(sortKey));
  }
  const setSort = (next: TableSort | null) => {
    setSortState(next);
    if (!sortKey) return;
    try {
      if (next) localStorage.setItem(sortKey, JSON.stringify(next));
      else localStorage.removeItem(sortKey);
    } catch {
      // private mode: the sort lasts until the page is closed
    }
  };
  /** A width being dragged, shown live before it is saved. */
  const [sizing, setSizing] = useState<{ id: string; width: number } | null>(null);
  const widthOf = (id: string, fallback: number) =>
    sizing?.id === id ? sizing.width : widths[id] ?? fallback;
  const startResize = (id: string, from: number) => (e: ReactPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    let width = from;
    const move = (ev: PointerEvent) => {
      width = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, from + ev.clientX - x0)));
      setSizing({ id, width });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setSizing(null);
      if (width !== from) onWidth?.(id, width);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const handle = (id: string, current: number) =>
    onWidth ? (
      <span
        className={`ct-resize${sizing?.id === id ? ' is-on' : ''}`}
        role="separator"
        aria-orientation="vertical"
        aria-label="Drag to resize the column"
        title="Drag to resize; double-click to reset"
        draggable={false}
        onPointerDown={startResize(id, current)}
        onMouseDown={(e) => e.stopPropagation()}
        onDragStart={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDoubleClick={() => onWidth(id, 0)}
      />
    ) : null;
  const editable = !readOnly && !portal && !!onRow;
  /** A client's view where cells can still be changed (a public edit link):
   *  values only, never the table's shape or its items. */
  const cellsEditable = editable || (portal && !readOnly && !!onRow);
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [pop, setPop] = useState<
    | { kind: 'pick'; anchor: HTMLElement; col: ColumnDef; row: TableRow }
    | { kind: 'column'; anchor: HTMLElement; col: ColumnDef | null }
    | { kind: 'columns'; anchor: HTMLElement }
    | null
  >(null);
  const [drag, setDrag] = useState<{ kind: 'row' | 'col'; id: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const visibleRows = useMemo(
    () => (presenting || portal ? rows.filter((r) => portal || (r.shareable && r.clientVisible)) : rows),
    [rows, presenting, portal],
  );
  const clientView = portal || presenting;
  let sections = projectSections(visibleRows, board, { portal, presenting, projects: clientView ? [] : projects }).filter(
    (sec) => sec.rows.length > 0 || !clientView,
  );
  // Staff with nothing at all still get somewhere to add the first item.
  if (sections.length === 0 && !clientView) {
    sections = [{ key: '', name: 'No project', colour: '#8b98a9', projectId: null, rows: [], groups: [] }];
  }
  /** Split into project sections (Client > Project > Task). */
  const split = sections.some((sec) => sec.key !== '*');
  // Inside project sections the Project column would only repeat the heading.
  const cols = shownColumns(board, { presenting, portal }).filter((c) => !(split && c.id === 'project'));
  const names = Object.fromEntries(people.map((p) => [p.id, p.name]));
  // A sort on a column that's no longer shown is ignored, not lost.
  const activeSort = sort && (sort.id === 'title' || cols.some((c) => c.id === sort.id)) ? sort : null;
  if (activeSort) {
    sections = sections.map((sec) => ({ ...sec, groups: sec.groups.map((g) => ({ ...g, rows: sortBy(g.rows, activeSort, cols, names) })) }));
  }
  const groupBy = effectiveGroupBy(board, portal);
  const statusShown = cols.some((c) => c.id === 'status');
  const statusCol = cols.find((c) => c.id === 'status');
  const sortName = activeSort ? (activeSort.id === 'title' ? 'Item' : cols.find((c) => c.id === activeSort.id)?.name ?? '') : '';
  const sortHead = (id: string, name: string) => {
    const on = activeSort?.id === id ? activeSort.dir : 0;
    return (
      <button
        type="button"
        className={`ct-sort-btn${on ? ' is-on' : ''}`}
        title={on === 1 ? `Sorted A to Z. Click for Z to A` : on === -1 ? 'Sorted Z to A. Click to go back to your own order' : `Sort by ${name}`}
        onClick={() => setSort(nextSort(activeSort, id))}
      >
        <span className="ct-sort-name">{name}</span>
        <span className="ct-sort-arrow" aria-hidden>
          {on === 1 ? '↑' : on === -1 ? '↓' : '↕'}
        </span>
      </button>
    );
  };

  // Every group's table gets the same fixed widths, so the columns line up
  // from one group to the next.
  const tableWidth =
    26 +
    widthOf('title', TITLE_WIDTH) +
    cols.reduce((sum, c) => sum + widthOf(c.id, COLUMN_WIDTHS[c.type]), 0) +
    (editable && !presenting ? 44 : 0);

  const setBoard = (patch: Partial<ClientBoard>) => onBoard?.({ ...board, ...patch });

  const moveColumn = (id: string, before: string) => {
    if (id === before) return;
    const order = allColumns(board).map((c) => c.id).filter((x) => x !== id);
    order.splice(order.indexOf(before), 0, id);
    setBoard({ order });
  };

  const dropRow = (rowId: string, group: Group, beforeId: string | null, sec: ProjectSection) => {
    const row = rows.find((r) => r.id === rowId);
    if (!row || !onRow) return;
    const patch: RowPatch = groupPatch(row, board, group.key);
    // Dropped in another project: the card moves to that project.
    if (split && projectKey(row) !== sec.key) {
      // A project known only by its title can't be moved into.
      if (sec.key && !sec.projectId) return;
      patch.projectId = sec.projectId;
    }
    if (Object.keys(patch).length) onRow(rowId, patch);
    // While sorted, the sort decides the order: a drop only changes group.
    if (activeSort) return;
    // The new order across the whole table, with the row placed before its
    // target (or at the end of its new group).
    const others = sortRows(rows).filter((r) => r.id !== rowId);
    let at = beforeId ? others.findIndex((r) => r.id === beforeId) : -1;
    if (at < 0) {
      const last = group.rows.filter((r) => r.id !== rowId).at(-1);
      at = last ? others.findIndex((r) => r.id === last.id) + 1 : others.length;
    }
    others.splice(at, 0, row);
    for (const { id, position } of renumber(others)) onRow(id, { boardPosition: position });
  };

  const total = (g: Group, col: ColumnDef) =>
    g.rows.reduce((sum, r) => sum + (Number(col.get(r)) || 0), 0);

  const toggle = (id: string) =>
    setShut((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** One group's table. `sub`: a group inside a project section. `headed`:
   *  whether it gets its own heading (not when it's a project's only list). */
  const renderGroup = (g: Group, sec: ProjectSection, sub: boolean, headed: boolean) => {
    const id = `${sec.key}/${g.key}`;
    const closed = headed && shut.has(id);
    return (
      <section
        key={id}
        className={`ct-group${sub ? ' is-sub' : ''}${closed ? ' is-shut' : ''}${drag?.kind === 'row' && over === `g:${id}` ? ' is-target' : ''}`}
        style={{ '--g': g.colour } as CSSProperties}
        onDragOver={(e) => {
          if (drag?.kind !== 'row') return;
          e.preventDefault();
          if (!(e.target as HTMLElement).closest('tr.ct-row')) setOver(`g:${id}`);
        }}
        onDrop={(e) => {
          if (drag?.kind !== 'row') return;
          e.preventDefault();
          const tr = (e.target as HTMLElement).closest('tr.ct-row') as HTMLElement | null;
          dropRow(drag.id, g, tr?.dataset.row ?? null, sec);
          setDrag(null);
          setOver(null);
        }}
      >
        {headed && (
          <button
            type="button"
            className="ct-group-head"
            aria-expanded={!closed}
            onClick={() => toggle(id)}
          >
            <span className="ct-caret" aria-hidden>
              ▾
            </span>
            {g.name}
            <small>
              {g.rows.length} item{g.rows.length === 1 ? '' : 's'}
            </small>
          </button>
        )}
        {!closed && (
          <table className="ct-table" style={{ width: tableWidth }}>
            <colgroup>
              <col style={{ width: 26 }} />
              <col style={{ width: widthOf('title', TITLE_WIDTH) }} />
              {cols.map((c) => (
                <col key={c.id} style={{ width: widthOf(c.id, COLUMN_WIDTHS[c.type]) }} />
              ))}
              {editable && !presenting && <col style={{ width: 44 }} />}
            </colgroup>
            <thead>
              <tr>
                <th className="ct-grip-col" aria-hidden />
                <th className="ct-title-col" aria-sort={activeSort?.id === 'title' ? (activeSort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  {sortHead('title', 'Item')}
                  {handle('title', widthOf('title', TITLE_WIDTH))}
                </th>
                {cols.map((c) => (
                  <th
                    key={c.id}
                    className={`ct-head is-${c.type}${drag?.kind === 'col' && over === `c:${c.id}` ? ' is-target' : ''}`}
                    aria-sort={activeSort?.id === c.id ? (activeSort.dir === 1 ? 'ascending' : 'descending') : undefined}
                    draggable={editable && !presenting}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', c.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDrag({ kind: 'col', id: c.id });
                    }}
                    onDragOver={(e) => {
                      if (drag?.kind !== 'col') return;
                      e.preventDefault();
                      setOver(`c:${c.id}`);
                    }}
                    onDrop={(e) => {
                      if (drag?.kind !== 'col') return;
                      e.preventDefault();
                      e.stopPropagation();
                      moveColumn(drag.id, c.id);
                      setDrag(null);
                      setOver(null);
                    }}
                    onDragEnd={() => {
                      setDrag(null);
                      setOver(null);
                    }}
                  >
                    <span className="ct-head-inner">
                      {sortHead(c.id, c.name)}
                      {!clientSees(board, c) && !presenting && !portal && (
                        <span className="ct-internal-icon" title="Your client doesn't see this column" aria-label="internal">
                          <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden>
                            <path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v7h-9z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                          </svg>
                        </span>
                      )}
                      {editable && !presenting && (
                        <button
                          type="button"
                          className="ct-head-edit"
                          title={`Edit the ${c.name} column`}
                          aria-label={`Edit the ${c.name} column`}
                          onClick={(e) => setPop({ kind: 'column', anchor: e.currentTarget, col: c })}
                        >
                          ⋯
                        </button>
                      )}
                    </span>
                    {handle(c.id, widthOf(c.id, COLUMN_WIDTHS[c.type]))}
                  </th>
                ))}
                {editable && !presenting && (
                  <th className="ct-add-col">
                    <button
                      type="button"
                      className="ct-add-btn"
                      title="Add a column"
                      aria-label="Add a column"
                      onClick={(e) => setPop({ kind: 'column', anchor: e.currentTarget, col: null })}
                    >
                      +
                    </button>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {g.rows.map((r) => (
                <tr
                  key={r.id}
                  data-row={r.id}
                  className={`ct-row${drag?.id === r.id ? ' is-dragging' : ''}${drag?.kind === 'row' && over === `r:${r.id}` ? ' is-target' : ''}`}
                  onDragOver={(e) => {
                    if (drag?.kind !== 'row') return;
                    e.preventDefault();
                    setOver(`r:${r.id}`);
                  }}
                >
                  <td
                    className="ct-grip"
                    draggable={editable}
                    title={editable ? (activeSort ? 'Drag to another group (the sort sets the order)' : 'Drag to move') : undefined}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', r.id);
                      e.dataTransfer.effectAllowed = 'move';
                      const tr = (e.currentTarget as HTMLElement).parentElement;
                      if (tr) e.dataTransfer.setDragImage(tr, 20, 18);
                      setDrag({ kind: 'row', id: r.id });
                    }}
                    onDragEnd={() => {
                      setDrag(null);
                      setOver(null);
                    }}
                  >
                    {editable ? '⠿' : ''}
                  </td>
                  <td className="ct-cell ct-title">
                    <div className="ct-title-wrap">
                      {editable ? (
                        <Draft
                          className="ct-input ct-title-input"
                          value={r.title}
                          label="Item"
                          placeholder="Untitled"
                          onCommit={(v) => onRow?.(r.id, { title: v })}
                        />
                      ) : (
                        <span>{r.title || 'Untitled'}</span>
                      )}
                      {onOpen && !portal && (
                        <button type="button" className="ct-open" onClick={() => onOpen(r.id)} title="Open the card" aria-label={`Open ${r.title}`}>
                          Open
                        </button>
                      )}
                    </div>
                  </td>
                  {cols.map((c) => (
                    <Cell
                      key={c.id}
                      col={c}
                      row={r}
                      editable={cellsEditable}
                      people={people}
                      onSet={(v) => c.set && onRow?.(r.id, c.set(r, v))}
                      onPick={(anchor) => setPop({ kind: 'pick', anchor, col: c, row: r })}
                    />
                  ))}
                  {editable && !presenting && <td className="ct-add-col" />}
                </tr>
              ))}
              <tr className="ct-foot">
                <td className="ct-grip" />
                <td className="ct-cell">
                  {editable && !presenting && onAdd && (
                    <button
                      type="button"
                      className="ct-add-row"
                      onClick={() => {
                        const draft: TableRow = {
                          id: '',
                          title: '',
                          status: 'todo',
                          dueDate: null,
                          assigneeId: null,
                          estimate: 0,
                          projectTitle: '',
                          clientVisible: false,
                          shareable: true,
                          fields: {},
                          position: 0,
                          createdAt: '',
                        };
                        const last = g.rows.at(-1);
                        onAdd(
                          { ...groupPatch(draft, board, g.key), boardPosition: last ? last.position + 0.5 : 0 },
                          sec.projectId,
                        );
                      }}
                    >
                      + Add item
                    </button>
                  )}
                </td>
                {cols.map((c) => (
                  <td key={c.id} className="ct-cell">
                    {c.id === 'status' && statusShown && g.rows.length > 0 && (
                      <div className="ct-dist" aria-label="Status mix">
                        {(statusCol?.options ?? []).map((s) => {
                          const n = g.rows.filter((r) => r.status === s.id).length;
                          return n ? (
                            <span key={s.id} title={`${s.label}: ${n}`} style={{ width: `${(n / g.rows.length) * 100}%`, background: s.colour }} />
                          ) : null;
                        })}
                      </div>
                    )}
                    {c.type === 'number' && g.rows.length > 0 && total(g, c) > 0 && (
                      <span className="ct-sum">
                        {Math.round(total(g, c) * 100) / 100}
                        {c.unit ?? ''}
                      </span>
                    )}
                  </td>
                ))}
                {editable && !presenting && <td className="ct-add-col" />}
              </tr>
            </tbody>
          </table>
        )}
      </section>
    );
  };

  return (
    <div className={`ct${presenting ? ' is-presenting' : ''}`}>
      <div className="ct-bar">
        <span className="ct-bar-label">{showsProjects(board, { portal, presenting }) ? 'In each project, group by' : 'Group by'}</span>
        <div className="ct-seg" role="group" aria-label="Group by">
          {groupChoices(board, portal).map(([id, name]) => (
            <button
              key={id}
              type="button"
              className={id === groupBy ? 'is-on' : ''}
              aria-pressed={id === groupBy}
              onClick={() => (onBoard ? setBoard({ groupBy: id }) : undefined)}
              disabled={!onBoard}
            >
              {name}
            </button>
          ))}
        </div>
        {activeSort && (
          <span className="ct-sorted">
            Sorted by {sortName}, {activeSort.dir === 1 ? 'A to Z' : 'Z to A'}
            <button type="button" className="ct-linkish" onClick={() => setSort(null)}>
              Back to my order
            </button>
          </span>
        )}
        <span className="ct-bar-gap" />
        {editable && !presenting && (
          <button type="button" className="ghost" onClick={(e) => setPop({ kind: 'columns', anchor: e.currentTarget })}>
            Columns
          </button>
        )}
        {actions}
      </div>

      {visibleRows.length === 0 && (
        <p className="ct-empty">
          {portal || presenting ? 'Nothing has been shared here yet.' : 'No cards for this client yet. Add the first one below.'}
        </p>
      )}

      <div className="ct-scroll">
        {sections.map((sec) => {
          if (!split) return sec.groups.map((g) => renderGroup(g, sec, false, true));
          const id = `p:${sec.key}`;
          const closed = shut.has(id);
          // A project with nothing in it (or no grouping inside) is one plain list.
          const only = sec.groups.length === 0 || (groupBy === GROUP_NONE && sec.groups.length === 1);
          const groups: Group[] = sec.groups.length ? sec.groups : [{ key: groupBy === GROUP_NONE ? '*' : '', name: '', colour: sec.colour, rows: [] }];
          return (
            <section key={id} className={`ct-project${closed ? ' is-shut' : ''}`} style={{ '--g': sec.colour } as CSSProperties}>
              <button type="button" className="ct-project-head" aria-expanded={!closed} onClick={() => toggle(id)}>
                <span className="ct-caret" aria-hidden>
                  ▾
                </span>
                {sec.name}
                <small>
                  {sec.rows.length} item{sec.rows.length === 1 ? '' : 's'}
                </small>
              </button>
              {!closed && (
                <div className="ct-project-body">
                  {groups.map((g) => renderGroup(only ? { ...g, colour: sec.colour } : g, sec, true, !only))}
                </div>
              )}
            </section>
          );
        })}
        {split && editable && !presenting && onAddProject && <NewProject onAdd={onAddProject} />}
      </div>

      {pop?.kind === 'pick' && (
        <Popover anchor={pop.anchor} onClose={() => setPop(null)} width={200}>
          {pop.col.options.map((o) => (
            <button
              key={o.id}
              type="button"
              className="ct-opt"
              style={{ background: o.colour }}
              onClick={() => {
                if (pop.col.set) onRow?.(pop.row.id, pop.col.set(pop.row, o.id));
                setPop(null);
              }}
            >
              {o.label || 'Untitled'}
            </button>
          ))}
          {!pop.col.builtin && (
            <button
              type="button"
              className="ct-opt is-clear"
              onClick={() => {
                if (pop.col.set) onRow?.(pop.row.id, pop.col.set(pop.row, null));
                setPop(null);
              }}
            >
              Clear
            </button>
          )}
          {!pop.col.builtin && editable && (
            <button type="button" className="ct-linkish" onClick={() => setPop({ kind: 'column', anchor: pop.anchor, col: pop.col })}>
              Edit labels
            </button>
          )}
        </Popover>
      )}

      {pop?.kind === 'column' && onBoard && (
        <Popover anchor={pop.anchor} onClose={() => setPop(null)} width={300}>
          <ColumnEditor board={board} col={pop.col} onBoard={onBoard} onDone={() => setPop(null)} />
        </Popover>
      )}

      {pop?.kind === 'columns' && onBoard && (
        <Popover anchor={pop.anchor} onClose={() => setPop(null)} width={300}>
          <h4 className="ct-pop-title">Columns</h4>
          <p className="ct-note">
            <strong>Show</strong> is for everyone. <strong>Client sees</strong> controls what your client gets on their board,
            public link and in Client view.
          </p>
          <table className="ct-cols">
            <thead>
              <tr>
                <th>Column</th>
                <th>Show</th>
                <th>Client sees</th>
              </tr>
            </thead>
            <tbody>
              {allColumns(board).map((c) => {
                const fixed = c.builtin && !['status', 'due', 'project'].includes(c.id);
                // Projects are the table's sections, so this column is never drawn for staff.
                const sections = c.id === 'project';
                return (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Show ${c.name}`}
                        title={sections ? 'Projects are the sections of the table' : undefined}
                        disabled={sections}
                        checked={sections || !board.hidden.includes(c.id)}
                        onChange={(e) =>
                          setBoard({ hidden: e.target.checked ? board.hidden.filter((x) => x !== c.id) : [...board.hidden, c.id] })
                        }
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Client sees ${c.name}`}
                        title={fixed ? 'Always kept from your client' : sections ? 'Untick to keep project names from your client' : undefined}
                        disabled={fixed}
                        checked={clientSees(board, c)}
                        onChange={(e) => setBoard(setClientSees(board, c, e.target.checked))}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Popover>
      )}
    </div>
  );
}
