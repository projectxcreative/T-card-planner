import { useCallback, useEffect, useMemo, useState } from 'react';
import { signOut, supabase } from '../../backend/supabase';
import { emptyBoard, type TableRow } from '../../clientTable';
import type { LabelOption } from '../../types';
import type { ClientBoard, FieldValue, Status, TableColumn } from '../../types';
import ClientTable, { useViewerWidths } from './ClientTable';
import { ClientBadge } from '../ClientIcon';
import { parseRoute, portalClient } from '../../route';

interface PortalClient {
  id: string;
  name: string;
  colour: string;
  icon?: string | null;
}

interface Loaded {
  clients: PortalClient[];
  rows: Map<string, TableRow[]>;
  boards: Map<string, ClientBoard>;
  statuses: LabelOption[];
}

const POLL_MS = 60_000;

async function loadPortal(): Promise<Loaded> {
  if (!supabase) throw new Error('not configured');
  const [clients, cards, boards, columns, values, statuses] = await Promise.all([
    supabase.from('portal_clients').select('id, name, colour, icon'),
    supabase.from('portal_cards').select('id, client_id, title, status, due_date, project_title, board_position, updated_at'),
    supabase.from('portal_client_boards').select('client_id, group_by, column_order, hidden, column_widths, client_hidden'),
    supabase.from('portal_client_columns').select('id, client_id, name, type, options, sort_order').order('sort_order'),
    supabase.from('portal_card_field_values').select('card_id, column_id, value'),
    supabase.from('portal_statuses').select('id, label, colour, sort_order').order('sort_order'),
  ]);
  for (const r of [clients, cards, boards, columns, values]) if (r.error) throw r.error;

  const fields = new Map<string, Record<string, FieldValue>>();
  for (const v of values.data ?? []) {
    const f = fields.get(v.card_id) ?? {};
    f[v.column_id] = v.value as FieldValue;
    fields.set(v.card_id, f);
  }

  const boardMap = new Map<string, ClientBoard>();
  const boardOf = (id: string) => {
    if (!boardMap.has(id)) boardMap.set(id, emptyBoard());
    return boardMap.get(id)!;
  };
  for (const b of boards.data ?? []) {
    const board = boardOf(b.client_id);
    board.groupBy = b.group_by;
    board.order = Array.isArray(b.column_order) ? b.column_order : [];
    board.hidden = Array.isArray(b.hidden) ? b.hidden : [];
    board.widths = b.column_widths && typeof b.column_widths === 'object' ? b.column_widths : {};
    board.clientHidden = Array.isArray(b.client_hidden) ? b.client_hidden : [];
  }
  for (const c of columns.data ?? []) {
    boardOf(c.client_id).columns.push({
      id: c.id,
      name: c.name,
      type: c.type as TableColumn['type'],
      options: Array.isArray(c.options) ? c.options : [],
      internal: false,
    });
  }

  const rows = new Map<string, TableRow[]>();
  for (const c of cards.data ?? []) {
    const list = rows.get(c.client_id) ?? [];
    list.push({
      id: c.id,
      title: c.title,
      status: c.status as Status,
      dueDate: c.due_date,
      assigneeId: null,
      estimate: 0,
      projectTitle: c.project_title ?? '',
      clientVisible: true,
      shareable: true,
      fields: fields.get(c.id) ?? {},
      position: Number(c.board_position) || 0,
      createdAt: c.updated_at ?? '',
    });
    rows.set(c.client_id, list);
  }

  return {
    clients: (clients.data ?? []) as PortalClient[],
    rows,
    boards: boardMap,
    // Older databases have no status list: the table falls back to the built-in four.
    statuses: statuses.error ? [] : (statuses.data ?? []).map((s) => ({ id: s.id, label: s.label, colour: s.colour })),
  };
}

const urlClient = () => {
  const route = parseRoute(window.location.pathname, window.location.search);
  return route.view === 'clients' ? route.clientId : null;
};

/** What a client sees when they sign in: their own board, read-only. */
export default function PortalApp({ email }: { email: string }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  // Each client's board has its own address, /clients/<id>, so it can be
  // bookmarked. A client can only ever be shown their own: anything else in the
  // URL falls back to the first board they're allowed to see.
  const [picked, setPicked] = useState<string | null>(() => urlClient());
  /** Grouping is theirs to change while they look, without saving it. */
  const [groupBy, setGroupBy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setData(await loadPortal());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const poll = setInterval(() => void refresh(), POLL_MS);
    const onFocus = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refresh]);

  const allowed = useMemo(() => (data?.clients ?? []).map((c) => c.id), [data]);
  const shownId = portalClient(picked, allowed);
  const client = data?.clients.find((c) => c.id === shownId) ?? null;

  useEffect(() => {
    const onPop = () => {
      setPicked(urlClient());
      setGroupBy(null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Keep the address bar on the board that's showing.
  useEffect(() => {
    if (!data) return;
    const path = client ? `/clients/${encodeURIComponent(client.id)}` : '/';
    if (window.location.pathname + window.location.search !== path) {
      window.history.replaceState(window.history.state, '', path);
    }
    document.title = client ? `${client.name} · Project X Creative` : 'Project X Creative';
  }, [data, client]);
  const [widths, setWidth] = useViewerWidths(client ? `tcard-planner.portal.widths.${client.id}` : null, (client && data?.boards.get(client.id)?.widths) || undefined);
  const board = useMemo(() => {
    const b = (client && data?.boards.get(client.id)) || emptyBoard();
    return { ...b, ...(groupBy ? { groupBy } : {}), statuses: data?.statuses };
  }, [client, data, groupBy]);

  return (
    <div className="portal">
      <header className="portal-top">
        <span className="brand">
          <img src="/logo.svg" alt="" width={22} height={22} />
          Project X Creative
        </span>
        {data && data.clients.length > 1 && (
          <select
            className="ct-text"
            style={{ width: 'auto' }}
            value={client?.id ?? ''}
            aria-label="Client"
            onChange={(e) => {
              setPicked(e.target.value);
              window.history.pushState(null, '', `/clients/${encodeURIComponent(e.target.value)}`);
              setGroupBy(null);
            }}
          >
            {data.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <span className="gap" />
        <small style={{ color: 'var(--text-dim)' }}>{email}</small>
        <button type="button" className="ghost" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      <main className="portal-main">
        {failed && !data ? (
          <div className="portal-card">
            <p>Couldn't load your board. Check your connection and refresh the page.</p>
          </div>
        ) : !data ? null : !client ? (
          <div className="portal-card">
            <h1 style={{ marginTop: 0 }}>Nothing to show yet</h1>
            <p>This login isn't linked to a board yet. Ask us to add you.</p>
          </div>
        ) : (
          <div className="portal-card">
            <div className="portal-head">
              <ClientBadge colour={client.colour} icon={client.icon} size={30} />
              <h1>{client.name}</h1>
            </div>
            <ClientTable
              portal
              readOnly
              rows={data.rows.get(client.id) ?? []}
              board={board}
              onBoard={(b) => setGroupBy(b.groupBy)}
              sortKey={`tcard-planner.portal.sort.${client.id}`}
              widths={widths}
              onWidth={setWidth}
            />
          </div>
        )}
      </main>
    </div>
  );
}
