// Supabase Edge Function: the subscribable calendar feed.
//
// GET /functions/v1/calendar-feed/<token>.ics
// The token is the password: calendar apps can't sign in, so this function
// runs without a JWT (see supabase/config.toml) and checks the token itself
// against calendar_feeds, reading the board with the service role.
//
// The rendering is worker/calendar.ts, copied to ../_shared/calendar.ts
// (kept identical by a test; run `npm run sync:functions` after changing it).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { normaliseOptions, renderCalendar } from '../_shared/calendar.ts';

type Row = Record<string, unknown>;

// deno-lint-ignore no-explicit-any
async function all(db: SupabaseClient<any>, table: string): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select('*').range(from, from + 999);
    if (error) throw error;
    out.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) return out;
  }
}

const by = (rows: Row[], key: string) => {
  const map = new Map<string, Row[]>();
  for (const r of rows) map.set(String(r[key]), [...(map.get(String(r[key])) ?? []), r]);
  return map;
};

Deno.serve(async (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const token = new URL(req.url).pathname.split('/').pop()?.replace(/\.ics$/i, '') ?? '';
  if (!/^[0-9a-f]{32,128}$/i.test(token)) return new Response('Not found', { status: 404 });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const { data: feed } = await db.from('calendar_feeds').select('*').eq('token', token).maybeSingle();
  if (!feed) return new Response('Not found', { status: 404 });

  const [cards, projects, clients, categories, tags, updates] = await Promise.all(
    ['cards', 'projects', 'clients', 'categories', 'card_tags', 'card_updates'].map((t) => all(db, t)),
  );
  // Older databases have no status list; the feed then uses the built-in names.
  const statuses = await all(db, 'statuses').catch(() => [] as Row[]);
  const tagsByCard = by(tags, 'card_id');
  const updatesByCard = by(updates, 'card_id');

  const lanes: Record<string, string[]> = {};
  for (const c of [...cards].sort((a, b) => Number(a.position) - Number(b.position))) {
    (lanes[String(c.lane)] ??= []).push(String(c.id));
  }
  const board = {
    cards: Object.fromEntries(
      cards.map((c) => [
        String(c.id),
        {
          title: c.title,
          description: c.description,
          colour: c.category_id,
          status: c.status,
          estimate: Number(c.estimate ?? 0),
          start: c.start_minute,
          projectId: c.project_id,
          clients: [c.client_id, ...(tagsByCard.get(String(c.id)) ?? []).map((t) => t.client_id)].filter(Boolean),
          publish: c.publish,
          updates: (updatesByCard.get(String(c.id)) ?? []).map((u) => ({ minutes: Number(u.minutes ?? 0) })),
          createdAt: c.created_at,
          updatedAt: c.updated_at,
        },
      ]),
    ),
    lanes,
    categories: Object.fromEntries(categories.map((c) => [String(c.id), { label: c.label, colour: c.colour }])),
    projects: Object.fromEntries(
      projects.map((p) => [String(p.id), { title: p.title, clientId: p.client_id }]),
    ),
    clients: Object.fromEntries(clients.map((c) => [String(c.id), { name: c.name, colour: c.colour }])),
    statuses: Object.fromEntries(statuses.map((s) => [String(s.id), { label: s.label }])),
  };

  const origin = req.headers.get('x-forwarded-host') ? `https://${req.headers.get('x-forwarded-host')}` : new URL(req.url).origin;
  const body = renderCalendar(board, normaliseOptions(feed.options), { origin: Deno.env.get('PLANNER_URL') ?? origin });
  return new Response(req.method === 'HEAD' ? null : body, {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'inline; filename="t-card-planner.ics"',
      'cache-control': 'no-cache, private',
    },
  });
});
