// Run with: node --test src/route.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, portalClient, routePath, type Route } from './route.ts';

const base: Route = { view: 'week', settings: false, clientId: null, projectId: null, cardId: null, date: null };

test('root and unknown paths are the week', () => {
  assert.deepEqual(parseRoute('/', ''), base);
  assert.deepEqual(parseRoute('/nonsense/here', ''), base);
});

test('every top-level view has its own path', () => {
  for (const view of ['week', 'day', 'month', 'projects', 'clients', 'billing'] as const) {
    const route = { ...base, view };
    assert.equal(routePath(route), `/${view}`);
    assert.deepEqual(parseRoute(`/${view}`, ''), route);
  }
});

test('a client board round-trips', () => {
  const route = { ...base, view: 'clients' as const, clientId: 'c-123' };
  assert.equal(routePath(route), '/clients/c-123');
  assert.deepEqual(parseRoute('/clients/c-123', ''), route);
  assert.deepEqual(parseRoute('/clients/c-123/', ''), route);
});

test('a project round-trips', () => {
  const route = { ...base, view: 'projects' as const, projectId: 'p 1' };
  assert.equal(routePath(route), '/projects/p%201');
  assert.deepEqual(parseRoute('/projects/p%201', ''), route);
});

test('the client only shows in the path on the Clients view', () => {
  assert.equal(routePath({ ...base, view: 'week', clientId: 'c1', projectId: 'p1' }), '/week');
});

test('dates only on calendar views, and only well-formed', () => {
  assert.equal(routePath({ ...base, view: 'day', date: '2026-12-25' }), '/day?date=2026-12-25');
  assert.equal(parseRoute('/day', '?date=2026-12-25').date, '2026-12-25');
  assert.equal(parseRoute('/day', '?date=tomorrow').date, null);
  assert.equal(parseRoute('/billing', '?date=2026-12-25').date, null);
});

test('settings and open cards', () => {
  assert.deepEqual(parseRoute('/settings', ''), { ...base, settings: true });
  assert.equal(routePath({ ...base, view: 'clients', clientId: 'c1', settings: true }), '/settings');
  assert.equal(routePath({ ...base, view: 'clients', clientId: 'c1', cardId: 'k9' }), '/clients/c1?card=k9');
  assert.equal(parseRoute('/month', '?card=k9').cardId, 'k9');
});

test('a bad escape is ignored rather than thrown', () => {
  assert.equal(parseRoute('/clients/%E0%A4%A', '').clientId, null);
});

test('portal logins never land on a client outside their own', () => {
  assert.equal(portalClient('mine', ['mine', 'other-of-mine']), 'mine');
  assert.equal(portalClient('someone-else', ['mine']), 'mine');
  assert.equal(portalClient(null, ['mine']), 'mine');
  assert.equal(portalClient('someone-else', []), null);
});
