/**
 * The planner as an MCP server, so Claude (or any MCP client) can create,
 * find and update cards on Ben's behalf.
 *
 * It speaks MCP's Streamable HTTP transport in its simplest form: every
 * request is one JSON-RPC message answered with one JSON body, and nothing is
 * kept between requests.
 *
 * Signing in is Supabase's own OAuth 2.1 server. The client finds it through
 * the protected-resource document below, the person approves it on the
 * planner's /oauth/consent page, and what comes back is an ordinary Supabase
 * login for that person. Every query here is made with that login, so the
 * database's own row-level security decides what it can see and change, the
 * same as in the app. On top of that, only staff may use it at all.
 */

export interface McpEnv {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
}

export const MCP_PATH = '/mcp';
const PRM_PATH = '/.well-known/oauth-protected-resource';
const AS_PATH = '/.well-known/oauth-authorization-server';

const SERVER_INFO = { name: 't-card-planner', title: 'T-Card Planner', version: '1.0.0' };
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const TIME_ZONE = 'Europe/London';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
/** The built-in statuses, for a database that predates the editable list. */
const DEFAULT_STATUSES = [
  { id: 'todo', name: 'To do' },
  { id: 'doing', name: 'In progress' },
  { id: 'blocked', name: 'Blocked' },
  { id: 'done', name: 'Done' },
];
const STATUS_HELP =
  'Status name or id, as planner_lookups lists them (for example To do, In progress, Blocked, Done). "done" means finished.';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, mcp-session-id, mcp-protocol-version, last-event-id',
  'access-control-expose-headers': 'www-authenticate, mcp-session-id',
  'access-control-max-age': '86400',
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS, ...headers },
  });

/** True for the paths this module answers. */
export function isMcpPath(path: string): boolean {
  return path === MCP_PATH || path === `${MCP_PATH}/` || path.startsWith(PRM_PATH) || path.startsWith(AS_PATH);
}

// Workers' fetch throws "Illegal invocation" when called as a method of
// another object (as Db does), so the default is a plain wrapper.
const plainFetch: typeof fetch = (input, init) => fetch(input, init);

export async function handleMcp(request: Request, env: McpEnv, fetcher: typeof fetch = plainFetch): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const supabaseUrl = env.SUPABASE_URL?.replace(/\/+$/, '');
  const apiKey = env.SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !apiKey) return json({ error: 'The planner connector is not configured.' }, 503);

  if (path.startsWith(PRM_PATH)) {
    return json({
      resource: `${url.origin}${MCP_PATH}`,
      authorization_servers: [`${supabaseUrl}/auth/v1`],
      bearer_methods_supported: ['header'],
      resource_name: 'T-Card Planner',
      resource_documentation: url.origin,
    });
  }

  // For clients that look for the authorization server next to the resource
  // (the older MCP auth spec): hand over Supabase's own document.
  if (path.startsWith(AS_PATH)) {
    const upstream = await fetcher(`${supabaseUrl}/.well-known/oauth-authorization-server/auth/v1`);
    return json(await upstream.json().catch(() => ({})), upstream.status);
  }

  const challenge = {
    'www-authenticate': `Bearer resource_metadata="${url.origin}${PRM_PATH}${MCP_PATH}"`,
  };

  if (request.method !== 'POST') {
    // No server-to-client stream and no sessions to close.
    return json({ error: 'Use POST.' }, 405, { allow: 'POST, OPTIONS' });
  }

  const token = bearer(request);
  if (!token) return json({ error: 'Sign in to use the planner.' }, 401, challenge);
  const caller = await whoIs(token, supabaseUrl, apiKey, fetcher);
  if (caller === 'invalid') return json({ error: 'That sign-in has expired. Sign in again.' }, 401, challenge);
  if (caller === 'unreachable') return json({ error: 'The planner database could not be reached.' }, 502);

  let message: unknown;
  try {
    message = await request.json();
  } catch {
    return json(rpcError(null, -32700, 'Parse error'), 400);
  }

  const db = new Db(supabaseUrl, apiKey, token, fetcher);
  if (Array.isArray(message)) {
    const replies = (await Promise.all(message.map((m) => answer(m, caller, db)))).filter(Boolean);
    return replies.length ? json(replies) : new Response(null, { status: 202, headers: CORS });
  }
  const reply = await answer(message, caller, db);
  return reply ? json(reply) : new Response(null, { status: 202, headers: CORS });
}

/* ---------- who is calling ---------- */

interface Caller {
  id: string;
  email: string;
  staff: boolean;
}

function bearer(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

async function whoIs(
  token: string,
  supabaseUrl: string,
  apiKey: string,
  fetcher: typeof fetch,
): Promise<Caller | 'invalid' | 'unreachable'> {
  const headers = { apikey: apiKey, authorization: `Bearer ${token}` };
  let res: Response;
  try {
    res = await fetcher(`${supabaseUrl}/auth/v1/user`, { headers });
  } catch {
    return 'unreachable';
  }
  if (res.status === 401 || res.status === 403) return 'invalid';
  if (!res.ok) return res.status >= 500 ? 'unreachable' : 'invalid';
  const user = (await res.json()) as { id?: string; email?: string };
  if (!user.id) return 'invalid';
  const profile = await fetcher(
    `${supabaseUrl}/rest/v1/profiles?select=role&id=eq.${encodeURIComponent(user.id)}`,
    { headers },
  ).catch(() => null);
  const rows = profile?.ok ? ((await profile.json()) as { role?: string }[]) : [];
  return { id: user.id, email: user.email ?? '', staff: rows[0]?.role === 'staff' };
}

/* ---------- the database, as the caller ---------- */

class DbError extends Error {}

export class Db {
  private base: string;
  private apiKey: string;
  private token: string;
  private fetcher: typeof fetch;

  constructor(base: string, apiKey: string, token: string, fetcher: typeof fetch) {
    this.base = base;
    this.apiKey = apiKey;
    this.token = token;
    this.fetcher = fetcher;
  }

  async request<T = Record<string, unknown>[]>(
    path: string,
    init: { method?: string; body?: unknown; prefer?: string } = {},
  ): Promise<T> {
    const res = await this.fetcher(`${this.base}/rest/v1/${path}`, {
      method: init.method ?? 'GET',
      headers: {
        apikey: this.apiKey,
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
        ...(init.prefer ? { prefer: init.prefer } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await res.text();
    if (!res.ok) {
      let detail = text;
      try {
        detail = (JSON.parse(text) as { message?: string }).message ?? text;
      } catch {
        // keep the raw text
      }
      throw new DbError(`The planner refused that (${res.status}): ${detail}`);
    }
    return (text ? JSON.parse(text) : []) as T;
  }
}

/* ---------- JSON-RPC ---------- */

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const rpcError = (id: Rpc['id'], code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});

async function answer(raw: unknown, caller: Caller, db: Db): Promise<unknown | null> {
  const msg = (raw ?? {}) as Rpc;
  const isRequest = msg.id !== undefined && msg.id !== null;
  if (typeof msg.method !== 'string') return isRequest ? rpcError(msg.id, -32600, 'Invalid request') : null;
  if (!isRequest) return null; // notifications, e.g. notifications/initialized
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result });

  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          "Ben's T-Card Planner: a board of cards (tasks) in day columns or the backlog, each optionally for a client and project. " +
          'Use planner_lookups to see client, project, category and team names before creating cards when unsure of a name. ' +
          `Dates are YYYY-MM-DD in UK time (${TIME_ZONE}).`,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS.map(({ run: _run, ...tool }) => tool) });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${name}`);
      if (!caller.staff) {
        return ok(toolError('This planner login is not a staff login, so it cannot use the planner connector.'));
      }
      try {
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        const result = await tool.run(args, { db, caller });
        return ok({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result });
      } catch (err) {
        return ok(toolError(err instanceof Error ? err.message : String(err)));
      }
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

const toolError = (text: string) => ({ content: [{ type: 'text', text }], isError: true });

/* ---------- lookups ---------- */

interface Named {
  id: string;
  name: string;
}

interface Lookups {
  clients: (Named & { archived: boolean; retainer_hours: number | null })[];
  projects: (Named & { client_id: string | null; stage: string; archived: boolean })[];
  categories: Named[];
  updateCategories: Named[];
  statuses: Named[];
  team: Named[];
}

async function loadLookups(db: Db): Promise<Lookups> {
  const [clients, projects, categories, updateCategories, team, statuses] = await Promise.all([
    db.request('clients?select=id,name,archived,retainer_hours&order=sort_order,name'),
    db.request('projects?select=id,title,client_id,stage,archived&order=title'),
    db.request('categories?select=id,label&order=sort_order'),
    db.request('update_categories?select=id,label&order=sort_order'),
    db.request('profiles?select=id,display_name&role=eq.staff&order=created_at'),
    db.request('statuses?select=id,label&order=sort_order').catch(() => null),
  ]);
  return {
    clients: clients.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      archived: Boolean(r.archived),
      retainer_hours: r.retainer_hours === null ? null : Number(r.retainer_hours),
    })),
    projects: projects.map((r) => ({
      id: String(r.id),
      name: String(r.title),
      client_id: (r.client_id as string | null) ?? null,
      stage: String(r.stage),
      archived: Boolean(r.archived),
    })),
    categories: categories.map((r) => ({ id: String(r.id), name: String(r.label || r.id) })),
    updateCategories: updateCategories.map((r) => ({ id: String(r.id), name: String(r.label || r.id) })),
    team: team.map((r) => ({ id: String(r.id), name: String(r.display_name || 'Team member') })),
    statuses: statuses?.length ? statuses.map((r) => ({ id: String(r.id), name: String(r.label || r.id) })) : DEFAULT_STATUSES,
  };
}

/** Finds one item by id or by name: exact (ignoring case) first, then a
 *  unique partial match. Anything else is an error naming the choices. */
export function resolve<T extends Named>(items: T[], wanted: unknown, kind: string): T {
  const q = String(wanted ?? '').trim();
  if (!q) throw new Error(`No ${kind} given.`);
  const byId = items.find((i) => i.id === q);
  if (byId) return byId;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const n = norm(q);
  const exact = items.filter((i) => norm(i.name) === n);
  if (exact.length === 1) return exact[0];
  const partial = exact.length ? exact : items.filter((i) => norm(i.name).includes(n) || (n.includes(norm(i.name)) && norm(i.name).length > 2));
  if (partial.length === 1) return partial[0];
  const names = (partial.length ? partial : items).slice(0, 30).map((i) => `"${i.name}"`).join(', ');
  throw new Error(
    partial.length
      ? `"${q}" matches more than one ${kind}: ${names}. Say which.`
      : `No ${kind} called "${q}". The ${kind}s are: ${names || '(none yet)'}.`,
  );
}

/* ---------- values ---------- */

export function todayIn(timeZone = TIME_ZONE, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function day(value: unknown, field: string): string | null {
  if (value === null || value === '') return null;
  const s = String(value).trim().toLowerCase();
  if (s === 'today') return todayIn();
  if (s === 'tomorrow') return todayIn(TIME_ZONE, new Date(Date.now() + 86_400_000));
  if (!DAY.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) {
    throw new Error(`${field} must be a date as YYYY-MM-DD.`);
  }
  return s;
}

function minuteOfDay(value: unknown): number | null {
  if (value === null || value === '') return null;
  const m = TIME.exec(String(value).trim());
  if (!m) throw new Error('start_time must be a 24-hour time such as 09:30.');
  return Number(m[1]) * 60 + Number(m[2]);
}

/** A status by id or name, from the planner's own list, with a few everyday
 *  words for the built-in ones. */
export function status(value: unknown, statuses: Named[] = DEFAULT_STATUSES): string {
  const s = String(value).trim().toLowerCase().replace(/[\s_-]+/g, '');
  const alias: Record<string, string> = {
    todo: 'todo', planned: 'todo', notstarted: 'todo', open: 'todo',
    doing: 'doing', inprogress: 'doing', started: 'doing',
    blocked: 'blocked', waiting: 'blocked', waitingonclient: 'blocked', onhold: 'blocked',
    done: 'done', complete: 'done', completed: 'done', finished: 'done',
  };
  const exact = statuses.find((x) => x.id === String(value).trim() || x.name.toLowerCase().replace(/[\s_-]+/g, '') === s);
  if (exact) return exact.id;
  const found = alias[s];
  if (found && statuses.some((x) => x.id === found)) return found;
  return resolve(statuses, value, 'status').id;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain text (with "- " bullets and blank-line paragraphs) as the simple
 *  HTML the card editor stores. */
export function textToHtml(text: string): string {
  const blocks = text.replace(/\r\n?/g, '\n').trim().split(/\n\s*\n/);
  return blocks
    .filter((b) => b.trim())
    .map((block) => {
      const lines = block.split('\n');
      if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${escapeHtml(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`;
      }
      return `<p>${lines.map(escapeHtml).join('<br>')}</p>`;
    })
    .join('');
}

export function htmlToText(html: string): string {
  return html
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const fmtTime = (m: number | null) =>
  m === null ? null : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** A card as the tools hand it back. */
function present(row: Record<string, unknown>, look: Lookups) {
  const name = (list: Named[], id: unknown) => (id ? list.find((i) => i.id === id)?.name ?? null : null);
  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    status: row.status,
    client: name(look.clients, row.client_id),
    project: name(look.projects, row.project_id),
    category: name(look.categories, row.category_id),
    scheduled_date: row.lane === 'backlog' ? null : row.lane,
    start_time: fmtTime((row.start_minute as number | null) ?? null),
    due_date: row.due_date ?? null,
    estimate_hours: Number(row.estimate ?? 0),
    assignee: name(look.team, row.assignee_id),
    client_visible: Boolean(row.client_visible),
    description: htmlToText(String(row.description ?? '')),
    updated_at: row.updated_at,
  };
}

const CARD_COLUMNS =
  'id,title,description,status,client_id,project_id,category_id,lane,position,start_minute,due_date,estimate,assignee_id,client_visible,completed_at,updated_at';

/** Where a new card goes in a lane: above the finished ones, as the app does. */
async function nextPosition(db: Db, lane: string): Promise<number> {
  const rows = await db.request(`cards?select=position,status&lane=eq.${encodeURIComponent(lane)}&order=position`);
  const firstDone = rows.findIndex((r) => r.status === 'done');
  if (firstDone === -1) return rows.length ? Number(rows[rows.length - 1].position) + 1 : 0;
  const after = Number(rows[firstDone].position);
  const before = firstDone > 0 ? Number(rows[firstDone - 1].position) : after - 1;
  return (before + after) / 2;
}

/** Turns tool arguments into card columns. Only fields that were given are
 *  set, and null clears one. */
function cardFields(args: Record<string, unknown>, look: Lookups, current?: Record<string, unknown>) {
  const row: Record<string, unknown> = {};
  const has = (k: string) => Object.prototype.hasOwnProperty.call(args, k) && args[k] !== undefined;

  if (has('title')) {
    const t = String(args.title ?? '').trim();
    if (!t) throw new Error('A card needs a title.');
    row.title = t.slice(0, 500);
  }
  if (has('description')) row.description = args.description ? textToHtml(String(args.description)) : '';
  if (has('status')) row.status = status(args.status, look.statuses);
  if (has('due_date')) row.due_date = day(args.due_date, 'due_date');
  if (has('scheduled_date')) row.lane = day(args.scheduled_date, 'scheduled_date') ?? 'backlog';
  if (has('start_time')) row.start_minute = minuteOfDay(args.start_time);
  if (has('estimate_hours')) {
    const h = args.estimate_hours === null ? 0 : Number(args.estimate_hours);
    if (!Number.isFinite(h) || h < 0 || h > 999) throw new Error('estimate_hours must be a number of hours.');
    row.estimate = Math.round(h * 100) / 100;
  }
  if (has('category')) row.category_id = args.category ? resolve(look.categories, args.category, 'category').id : null;
  if (has('assignee')) row.assignee_id = args.assignee ? resolve(look.team, args.assignee, 'team member').id : null;

  if (has('project')) {
    if (args.project) {
      const project = resolve(look.projects.filter((p) => !p.archived || p.id === args.project), args.project, 'project');
      row.project_id = project.id;
      // A card on a client's project is that client's, unless told otherwise.
      if (!has('client') && project.client_id && !(current?.client_id)) row.client_id = project.client_id;
    } else {
      row.project_id = null;
    }
  }
  if (has('client')) {
    row.client_id = args.client
      ? resolve(look.clients.filter((c) => !c.archived || c.id === args.client), args.client, 'client').id
      : null;
  }
  if (has('client_visible')) row.client_visible = Boolean(args.client_visible);

  const clientAfter = 'client_id' in row ? row.client_id : current?.client_id ?? null;
  if (!clientAfter) {
    if (row.client_visible) throw new Error('Only a card with a client can be shared with that client.');
    row.client_visible = false;
    if (!current) delete row.client_visible;
  }
  const laneAfter = 'lane' in row ? row.lane : current?.lane ?? 'backlog';
  if (laneAfter === 'backlog' && (row.start_minute ?? null) !== null) {
    throw new Error('start_time needs a scheduled_date: a card in the backlog has no time.');
  }
  if (laneAfter === 'backlog' && current?.start_minute != null && 'lane' in row) row.start_minute = null;
  return row;
}

/* ---------- tools ---------- */

interface ToolContext {
  db: Db;
  caller: Caller;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<Record<string, unknown>>;
}

const nullable = (schema: Record<string, unknown>) => ({ ...schema, type: [schema.type as string, 'null'] });

const CARD_PROPS: Record<string, Record<string, unknown>> = {
  title: { type: 'string', description: 'Short name of the task.' },
  description: {
    type: 'string',
    description: 'Details, as plain text. Blank lines start new paragraphs; lines starting "- " become bullets.',
  },
  client: { type: 'string', description: 'Client name (or id). Defaults to the project\'s client when a project is given.' },
  project: { type: 'string', description: 'Project name (or id).' },
  category: { type: 'string', description: 'Card category / colour label (or id).' },
  status: { type: 'string', description: `${STATUS_HELP} New cards start as To do.` },
  due_date: { type: 'string', description: 'Deadline, YYYY-MM-DD.' },
  scheduled_date: {
    type: 'string',
    description: 'The day column to put the card in, YYYY-MM-DD. Leave out for the backlog.',
  },
  start_time: { type: 'string', description: 'Start time on its scheduled day, 24-hour HH:MM. Needs scheduled_date.' },
  estimate_hours: { type: 'number', description: 'Rough size in hours.' },
  assignee: { type: 'string', description: 'Team member name.' },
  client_visible: {
    type: 'boolean',
    description: "Show this card on the client's own board (their portal). Off unless asked.",
  },
};

export const TOOLS: Tool[] = [
  {
    name: 'planner_lookups',
    title: 'List clients, projects, categories and team',
    description:
      "Lists the planner's clients, projects, card categories, card statuses, time-log categories and team members, plus today's date. Use it to get exact names before creating or filtering cards.",
    inputSchema: {
      type: 'object',
      properties: { include_archived: { type: 'boolean', description: 'Include archived clients and projects.' } },
    },
    annotations: { readOnlyHint: true },
    run: async (args, { db }) => {
      const look = await loadLookups(db);
      const all = Boolean(args.include_archived);
      const clientName = (id: string | null) => look.clients.find((c) => c.id === id)?.name ?? null;
      return {
        today: todayIn(),
        clients: look.clients
          .filter((c) => all || !c.archived)
          .map((c) => ({ id: c.id, name: c.name, retainer_hours: c.retainer_hours, ...(c.archived ? { archived: true } : {}) })),
        projects: look.projects
          .filter((p) => all || !p.archived)
          .map((p) => ({ id: p.id, name: p.name, client: clientName(p.client_id), stage: p.stage })),
        categories: look.categories,
        time_log_categories: look.updateCategories,
        statuses: look.statuses,
        team: look.team,
      };
    },
  },
  {
    name: 'create_card',
    title: 'Create a planner card',
    description:
      'Creates a card (task) on the planner. Goes in the backlog unless scheduled_date is given. Names of clients, projects, categories and people are matched loosely; if a name is ambiguous the error lists the choices.',
    inputSchema: { type: 'object', properties: CARD_PROPS, required: ['title'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, { db }) => {
      const look = await loadLookups(db);
      const row = cardFields(args, look);
      if (!('category_id' in row) || !row.category_id) row.category_id = look.categories[0]?.id ?? 'slate';
      const lane = (row.lane as string | undefined) ?? 'backlog';
      row.lane = lane;
      row.position = await nextPosition(db, lane);
      if (row.status === 'done') row.completed_at = new Date().toISOString();
      const [created] = await db.request(`cards?select=${CARD_COLUMNS}`, {
        method: 'POST',
        body: row,
        prefer: 'return=representation',
      });
      return { created: present(created, look) };
    },
  },
  {
    name: 'find_cards',
    title: 'Find planner cards',
    description:
      'Finds cards by client, project, status, words in the title, or a date range (matching either the scheduled day or the due date). Finished cards are left out unless status is done or include_done is true.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Words in the title.' },
        client: { type: 'string', description: 'Client name (or id).' },
        project: { type: 'string', description: 'Project name (or id).' },
        status: { type: 'string', description: STATUS_HELP },
        date_from: { type: 'string', description: 'YYYY-MM-DD, inclusive.' },
        date_to: { type: 'string', description: 'YYYY-MM-DD, inclusive.' },
        backlog_only: { type: 'boolean', description: 'Only cards not yet scheduled on a day.' },
        include_done: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Default 25.' },
      },
    },
    annotations: { readOnlyHint: true },
    run: async (args, { db }) => {
      const look = await loadLookups(db);
      const q: string[] = [`select=${CARD_COLUMNS}`];
      if (args.client) q.push(`client_id=eq.${encodeURIComponent(resolve(look.clients, args.client, 'client').id)}`);
      if (args.project) q.push(`project_id=eq.${encodeURIComponent(resolve(look.projects, args.project, 'project').id)}`);
      if (args.status) q.push(`status=eq.${encodeURIComponent(status(args.status, look.statuses))}`);
      else if (!args.include_done) q.push('status=neq.done');
      if (args.search) {
        const words = String(args.search).replace(/[*%,()"\\]/g, ' ').trim();
        if (words) q.push(`title=ilike.${encodeURIComponent(`*${words.replace(/\s+/g, '*')}*`)}`);
      }
      if (args.backlog_only) q.push('lane=eq.backlog');
      const from = args.date_from ? day(args.date_from, 'date_from') : null;
      const to = args.date_to ? day(args.date_to, 'date_to') : null;
      if (from || to) {
        const range = (col: string) =>
          [from && `${col}.gte.${from}`, to && `${col}.lte.${to}`].filter(Boolean).join(',');
        const laneRange = `and(${range('lane')},lane.neq.backlog)`;
        q.push(`or=(${laneRange},and(${range('due_date')}))`);
      }
      const limit = Math.min(100, Math.max(1, Number(args.limit) || 25));
      q.push('order=lane.asc,position.asc', `limit=${limit + 1}`);
      const rows = await db.request(`cards?${q.join('&')}`);
      return {
        today: todayIn(),
        count: Math.min(rows.length, limit),
        more: rows.length > limit,
        cards: rows.slice(0, limit).map((r) => present(r, look)),
      };
    },
  },
  {
    name: 'update_card',
    title: 'Update a planner card',
    description:
      'Changes a card found with find_cards or create_card: any field given is changed, null clears it. Moving it to another day puts it at the end of that day; scheduled_date null sends it to the backlog. Setting status done marks it complete.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The card id.' },
        ...Object.fromEntries(
          Object.entries(CARD_PROPS).map(([k, v]) => [k, k === 'title' || k === 'status' ? v : nullable(v)]),
        ),
      },
      required: ['id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    run: async (args, { db }) => {
      const id = String(args.id ?? '').trim();
      if (!id) throw new Error('Give the id of the card to change.');
      const [look, found] = await Promise.all([
        loadLookups(db),
        db.request(`cards?select=${CARD_COLUMNS}&id=eq.${encodeURIComponent(id)}`),
      ]);
      const current = found[0];
      if (!current) throw new Error(`No card with id ${id}. Use find_cards to look it up.`);
      const { id: _id, ...rest } = args;
      const row = cardFields(rest, look, current);
      if (Object.keys(row).length === 0) throw new Error('Nothing to change was given.');
      if ('lane' in row && row.lane !== current.lane) row.position = await nextPosition(db, String(row.lane));
      if ('status' in row && row.status !== current.status) {
        row.completed_at = row.status === 'done' ? new Date().toISOString() : null;
      }
      const [updated] = await db.request(`cards?select=${CARD_COLUMNS}&id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: row,
        prefer: 'return=representation',
      });
      return { updated: present(updated, look) };
    },
  },
  {
    name: 'log_time',
    title: 'Log time on a planner card',
    description:
      "Adds a time entry (an update) to a card: how long was spent, on which day, with an optional note. This is what counts towards a client's retainer hours.",
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string' },
        minutes: { type: 'integer', minimum: 1, description: 'Time spent in minutes (or give hours).' },
        hours: { type: 'number', description: 'Time spent in hours, if minutes is not given.' },
        note: { type: 'string', description: 'What was done.' },
        date: { type: 'string', description: 'YYYY-MM-DD; defaults to today.' },
        category: { type: 'string', description: 'Time-log category name, from planner_lookups.' },
      },
      required: ['card_id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    run: async (args, { db }) => {
      const cardId = String(args.card_id ?? '').trim();
      const minutes = args.minutes !== undefined ? Number(args.minutes) : Math.round(Number(args.hours) * 60);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 24 * 60) {
        throw new Error('Give the time spent as minutes (1 to 1440) or hours.');
      }
      const look = await loadLookups(db);
      const [card] = await db.request(`cards?select=id,title&id=eq.${encodeURIComponent(cardId)}`);
      if (!card) throw new Error(`No card with id ${cardId}. Use find_cards to look it up.`);
      const category = args.category ? resolve(look.updateCategories, args.category, 'time-log category').id : null;
      const [entry] = await db.request('card_updates?select=id,minutes,note,date', {
        method: 'POST',
        body: {
          card_id: cardId,
          minutes: Math.round(minutes),
          note: String(args.note ?? ''),
          date: args.date ? day(args.date, 'date') : todayIn(),
          category_id: category,
        },
        prefer: 'return=representation',
      });
      return { logged: { ...entry, card: card.title } };
    },
  },
];
