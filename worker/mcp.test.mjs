/**
 * Checks on the MCP connector: who gets in, and that the tools turn what
 * Claude asks for into the right rows. Supabase is faked with a small
 * in-memory stand-in that answers the REST calls the connector makes.
 * Run with `npm test`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { handleMcp, resolve, textToHtml, htmlToText } from './mcp.ts';

const SB = 'https://example.supabase.co';
const env = { SUPABASE_URL: SB, SUPABASE_PUBLISHABLE_KEY: 'pk' };

function fakeSupabase({ role = 'staff', cards = [] } = {}) {
  const db = {
    clients: [
      { id: 'c1', name: 'Acme Ltd', archived: false, retainer_hours: 10, sort_order: 0 },
      { id: 'c2', name: 'Equinet', archived: false, retainer_hours: null, sort_order: 1 },
    ],
    projects: [{ id: 'p1', title: 'Website rebuild', client_id: 'c2', stage: 'active', archived: false }],
    categories: [{ id: 'blue', label: 'Design' }, { id: 'green', label: 'Admin' }],
    update_categories: [{ id: 'u1', label: 'Meetings' }],
    profiles: [{ id: 'user-1', display_name: 'Ben', role }],
    cards: [...cards],
    card_updates: [],
  };
  const calls = [];
  const fetcher = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    calls.push({ method, url, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers });
    const auth = init.headers?.authorization;
    if (url.pathname === '/auth/v1/user') {
      return auth === 'Bearer good'
        ? Response.json({ id: 'user-1', email: 'ben@example.com' })
        : new Response('{}', { status: 401 });
    }
    const table = url.pathname.replace('/rest/v1/', '');
    const rows = db[table];
    if (!rows) return new Response('{"message":"no such table"}', { status: 404 });
    const filters = [...url.searchParams].filter(([k]) => !['select', 'order', 'limit', 'or'].includes(k));
    const match = (r) =>
      filters.every(([k, v]) => {
        const [op, ...rest] = v.split('.');
        const val = rest.join('.');
        if (op === 'eq') return String(r[k]) === val;
        if (op === 'neq') return String(r[k]) !== val;
        if (op === 'ilike') return new RegExp(`^${val.replace(/\*/g, '.*')}$`, 'i').test(String(r[k]));
        return true;
      });
    if (method === 'GET') return Response.json(rows.filter(match));
    if (method === 'POST') {
      const row = { id: `new${rows.length + 1}`, ...JSON.parse(init.body) };
      rows.push(row);
      return Response.json([row]);
    }
    if (method === 'PATCH') {
      const hit = rows.filter(match);
      hit.forEach((r) => Object.assign(r, JSON.parse(init.body)));
      return Response.json(hit);
    }
    return new Response('', { status: 405 });
  };
  return { db, calls, fetcher };
}

const rpc = (body, token = 'good') =>
  new Request('https://planner.test/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

const call = async (fake, name, args) => {
  const res = await handleMcp(rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }), env, fake.fetcher);
  return (await res.json()).result;
};

test('without a login it points the client at the sign-in details', async () => {
  const fake = fakeSupabase();
  const res = await handleMcp(rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null), env, fake.fetcher);
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), /resource_metadata="https:\/\/planner\.test\/\.well-known\/oauth-protected-resource\/mcp"/);

  const bad = await handleMcp(rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, 'stale'), env, fake.fetcher);
  assert.equal(bad.status, 401);

  const prm = await handleMcp(new Request('https://planner.test/.well-known/oauth-protected-resource/mcp'), env, fake.fetcher);
  const doc = await prm.json();
  assert.equal(doc.resource, 'https://planner.test/mcp');
  assert.deepEqual(doc.authorization_servers, [`${SB}/auth/v1`]);
});

test('initialize, tools/list and notifications', async () => {
  const fake = fakeSupabase();
  const init = await (await handleMcp(rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }), env, fake.fetcher)).json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  const note = await handleMcp(rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }), env, fake.fetcher);
  assert.equal(note.status, 202);
  const list = await (await handleMcp(rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), env, fake.fetcher)).json();
  const names = list.result.tools.map((t) => t.name);
  assert.deepEqual(names, ['planner_lookups', 'create_card', 'find_cards', 'update_card', 'log_time']);
  assert.ok(list.result.tools.every((t) => !('run' in t)));
});

test('a client login cannot use the tools', async () => {
  const fake = fakeSupabase({ role: 'client' });
  const result = await call(fake, 'create_card', { title: 'x' });
  assert.equal(result.isError, true);
  assert.equal(fake.db.cards.length, 0);
});

test('create_card resolves names and lands in the right lane', async () => {
  const fake = fakeSupabase({
    cards: [
      { id: 'a', lane: '2026-12-04', position: 0, status: 'todo' },
      { id: 'b', lane: '2026-12-04', position: 1, status: 'done' },
    ],
  });
  const result = await call(fake, 'create_card', {
    title: 'Send proposal',
    description: 'Intro\n\n- one\n- two',
    project: 'website',
    category: 'design',
    scheduled_date: '2026-12-04',
    start_time: '9:30',
    due_date: '2026-12-05',
    estimate_hours: 1.5,
  });
  assert.equal(result.isError, undefined, JSON.stringify(result));
  const row = fake.db.cards.at(-1);
  assert.equal(row.client_id, 'c2'); // from the project
  assert.equal(row.project_id, 'p1');
  assert.equal(row.category_id, 'blue');
  assert.equal(row.lane, '2026-12-04');
  assert.equal(row.position, 0.5); // above the finished card
  assert.equal(row.start_minute, 570);
  assert.equal(row.estimate, 1.5);
  assert.equal(row.description, '<p>Intro</p><ul><li>one</li><li>two</li></ul>');
  assert.equal(result.structuredContent.created.client, 'Equinet');
});

test('create_card refuses what the board cannot hold', async () => {
  const fake = fakeSupabase();
  assert.match((await call(fake, 'create_card', { title: 'x', start_time: '10:00' })).content[0].text, /scheduled_date/);
  assert.match((await call(fake, 'create_card', { title: 'x', client_visible: true })).content[0].text, /client/);
  assert.match((await call(fake, 'create_card', { title: 'x', client: 'Nobody' })).content[0].text, /Acme Ltd/);
  assert.match((await call(fake, 'create_card', { title: 'x', due_date: 'Friday' })).content[0].text, /YYYY-MM-DD/);
  assert.equal(fake.db.cards.length, 0);
});

test('update_card changes only what it is given, and finishing stamps it', async () => {
  const fake = fakeSupabase({
    cards: [{ id: 'k1', title: 'Old', lane: 'backlog', position: 0, status: 'todo', client_id: 'c1', completed_at: null }],
  });
  const result = await call(fake, 'update_card', { id: 'k1', status: 'done', due_date: null });
  assert.equal(result.isError, undefined, JSON.stringify(result));
  const card = fake.db.cards[0];
  assert.equal(card.status, 'done');
  assert.equal(card.due_date, null);
  assert.equal(card.title, 'Old');
  assert.ok(card.completed_at);
});

test('log_time adds an update', async () => {
  const fake = fakeSupabase({ cards: [{ id: 'k1', title: 'Old', lane: 'backlog', position: 0, status: 'todo' }] });
  const result = await call(fake, 'log_time', { card_id: 'k1', hours: 1.25, note: 'Call', category: 'meet', date: '2026-12-01' });
  assert.equal(result.isError, undefined, JSON.stringify(result));
  assert.deepEqual(fake.db.card_updates[0], {
    id: 'new1', card_id: 'k1', minutes: 75, note: 'Call', date: '2026-12-01', category_id: 'u1',
  });
});

test('names match loosely but not ambiguously', () => {
  const items = [{ id: '1', name: 'Acme Ltd' }, { id: '2', name: 'Acme Group' }, { id: '3', name: 'Zed' }];
  assert.equal(resolve(items, 'zed', 'client').id, '3');
  assert.equal(resolve(items, 'acme ltd', 'client').id, '1');
  assert.throws(() => resolve(items, 'acme', 'client'), /more than one/);
});

test('text and card HTML convert both ways', () => {
  assert.equal(textToHtml('a <b>\nc'), '<p>a &lt;b&gt;<br>c</p>');
  assert.equal(htmlToText('<p>a &amp; b</p><ul><li>x</li></ul>'), 'a & b\n- x');
});
