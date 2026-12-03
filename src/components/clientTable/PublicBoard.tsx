import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../backend/supabase';
import { emptyBoard, type RowPatch, type TableRow } from '../../clientTable';
import type { ClientBoard, FieldValue, LabelOption, Status, TableColumn } from '../../types';
import ClientTable, { useViewerWidths } from './ClientTable';
import { ClientBadge } from '../ClientIcon';

/** Where a public link points: /share/<token>. */
export const SHARE_PREFIX = '/share/';

export const shareToken = (pathname = window.location.pathname): string | null =>
  pathname.startsWith(SHARE_PREFIX) ? decodeURIComponent(pathname.slice(SHARE_PREFIX.length).split('/')[0]) || null : null;

export const shareUrl = (token: string) => `${window.location.origin}${SHARE_PREFIX}${encodeURIComponent(token)}`;

/** A long random secret for a link: 48 hex characters. */
export function newShareToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface Loaded {
  mode: 'view' | 'edit';
  client: { id: string; name: string; colour: string; icon?: string | null };
  board: ClientBoard;
  statuses: LabelOption[];
  rows: TableRow[];
}

const POLL_MS = 30_000;

async function load(token: string): Promise<Loaded | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('public_board', { token });
  if (error) throw error;
  if (!data) return null;
  const d = data as {
    mode: 'view' | 'edit';
    client: Loaded['client'];
    board: { group_by: string; column_order: string[]; hidden: string[]; column_widths?: Record<string, number>; client_hidden?: string[] };
    statuses?: LabelOption[];
    columns: { id: string; name: string; type: TableColumn['type']; options: TableColumn['options'] }[];
    cards: { id: string; title: string; status: Status; due_date: string | null; project_title: string | null; board_position: number; updated_at: string }[];
    values: { card_id: string; column_id: string; value: FieldValue }[];
  };
  const fields = new Map<string, Record<string, FieldValue>>();
  for (const v of d.values) {
    const f = fields.get(v.card_id) ?? {};
    f[v.column_id] = v.value;
    fields.set(v.card_id, f);
  }
  return {
    mode: d.mode,
    client: d.client,
    board: {
      ...emptyBoard(),
      groupBy: d.board.group_by,
      order: Array.isArray(d.board.column_order) ? d.board.column_order : [],
      hidden: Array.isArray(d.board.hidden) ? d.board.hidden : [],
      widths: d.board.column_widths && typeof d.board.column_widths === 'object' ? d.board.column_widths : {},
      clientHidden: Array.isArray(d.board.client_hidden) ? d.board.client_hidden : [],
      columns: d.columns.map((c) => ({ ...c, options: Array.isArray(c.options) ? c.options : [], internal: false })),
    },
    statuses: Array.isArray(d.statuses) ? d.statuses : [],
    rows: d.cards.map((c) => ({
      id: c.id,
      title: c.title,
      status: c.status,
      dueDate: c.due_date,
      assigneeId: null,
      estimate: 0,
      projectTitle: c.project_title ?? '',
      clientVisible: true,
      shareable: true,
      fields: fields.get(c.id) ?? {},
      position: Number(c.board_position) || 0,
      createdAt: c.updated_at ?? '',
    })),
  };
}

/** A client's board opened from a public link, with no sign-in. */
export default function PublicBoard({ token }: { token: string }) {
  const [data, setData] = useState<Loaded | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<string | null>(null);
  const [widths, setWidth] = useViewerWidths(`tcard-planner.share.widths.${token.slice(0, 12)}`, data?.board.widths);

  const refresh = useCallback(async () => {
    try {
      setData(await load(token));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [token]);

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

  useEffect(() => {
    document.title = data ? `${data.client.name} · Project X Creative` : 'Project X Creative';
  }, [data]);

  const change = async (id: string, patch: RowPatch) => {
    if (!data || data.mode !== 'edit' || !supabase) return;
    const row = data.rows.find((r) => r.id === id);
    if (!row) return;
    const out: Record<string, unknown> = {};
    if (patch.status && patch.status !== row.status) out.status = patch.status;
    if ('dueDate' in patch && patch.dueDate !== row.dueDate) out.due_date = patch.dueDate ?? null;
    if (patch.fields) {
      const fields: Record<string, FieldValue | null> = {};
      const keys = new Set([...Object.keys(row.fields), ...Object.keys(patch.fields)]);
      for (const k of keys) {
        const next = patch.fields[k] ?? null;
        if (next !== (row.fields[k] ?? null)) fields[k] = next;
      }
      if (Object.keys(fields).length) out.fields = fields;
    }
    if (!Object.keys(out).length) return;
    // Show it straight away, then check with the server.
    setData({ ...data, rows: data.rows.map((r) => (r.id === id ? { ...r, ...patch, fields: patch.fields ?? r.fields } : r)) });
    const { error } = await supabase.rpc('public_board_update', { token, card: id, patch: out });
    setProblem(error ? "That change didn't save. The link may have been changed to view only." : null);
    void refresh();
  };

  return (
    <div className="portal">
      <header className="portal-top">
        <span className="brand">
          <img src="/logo.svg" alt="" width={22} height={22} />
          Project X Creative
        </span>
        <span className="gap" />
        {data && <small style={{ color: 'var(--text-dim)' }}>{data.mode === 'edit' ? 'You can update this board' : 'View only'}</small>}
      </header>
      <main className="portal-main">
        {data === undefined ? (
          failed ? (
            <div className="portal-card">
              <p>Couldn't load this board. Check your connection and refresh the page.</p>
            </div>
          ) : null
        ) : data === null ? (
          <div className="portal-card">
            <h1 style={{ marginTop: 0 }}>This link isn't active</h1>
            <p>It may have been turned off or replaced. Ask Project X Creative for a new one.</p>
          </div>
        ) : (
          <div className="portal-card">
            <div className="portal-head">
              <ClientBadge colour={data.client.colour} icon={data.client.icon} size={30} />
              <h1>{data.client.name}</h1>
            </div>
            {problem && (
              <p className="ct-note is-bad" role="alert">
                {problem}
              </p>
            )}
            <ClientTable
              portal
              readOnly={data.mode !== 'edit'}
              rows={data.rows}
              board={{ ...data.board, ...(groupBy ? { groupBy } : {}), statuses: data.statuses }}
              sortKey={`tcard-planner.share.sort.${token.slice(0, 12)}`}
              widths={widths}
              onWidth={setWidth}
              onBoard={(b) => setGroupBy(b.groupBy)}
              onRow={data.mode === 'edit' ? (id, patch) => void change(id, patch) : undefined}
            />
          </div>
        )}
      </main>
    </div>
  );
}
