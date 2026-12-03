// Run with: node --test src/clientLayout.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allColumns, clientSees, emptyBoard, setClientSees, shownColumns } from './clientTable.ts';
import { jsonbObject } from './backend/boardRows.ts';
import { normaliseWidths } from './store.ts';
import { isClientIcon } from './types.ts';

const board = () => ({
  ...emptyBoard(),
  columns: [
    { id: 'area', name: 'Area', type: 'label' as const, options: [], internal: false },
    { id: 'cost', name: 'Cost', type: 'number' as const, options: [], internal: true },
  ],
});

test('what the client sees by default', () => {
  const b = board();
  const sees = Object.fromEntries(allColumns(b).map((c) => [c.id, clientSees(b, c)]));
  assert.deepEqual(sees, { status: true, area: true, cost: false, due: true, assignee: false, estimate: false, project: true, visible: false });
});

test('a built-in column can be kept from the client, and shown again', () => {
  let b = board();
  const project = allColumns(b).find((c) => c.id === 'project')!;
  b = { ...b, ...setClientSees(b, project, false) };
  assert.deepEqual(b.clientHidden, ['project']);
  assert.ok(!shownColumns(b, { portal: true }).some((c) => c.id === 'project'), 'gone from the portal');
  assert.ok(!shownColumns(b, { presenting: true }).some((c) => c.id === 'project'), 'and from Client view');
  assert.ok(shownColumns(b).some((c) => c.id === 'project'), 'still there for staff');
  b = { ...b, ...setClientSees(b, project, true) };
  assert.deepEqual(b.clientHidden, []);
});

test('a custom column follows its internal flag, and staff-only built-ins stay hidden', () => {
  const b = board();
  const cost = allColumns(b).find((c) => c.id === 'cost')!;
  assert.equal((setClientSees(b, cost, true).columns ?? []).find((c) => c.id === 'cost')!.internal, false);
  const estimate = allColumns(b).find((c) => c.id === 'estimate')!;
  assert.deepEqual(setClientSees(b, estimate, true), {});
});

test('widths are kept in the order Postgres stores them, and kept sane', () => {
  assert.deepEqual(Object.keys(jsonbObject({ title: 1, due: 2, abc: 3, x: 4 })), ['x', 'abc', 'due', 'title']);
  assert.deepEqual(normaliseWidths({ title: 320.4, due: 'x', tiny: 3, huge: 99999 }), { title: 320 });
});

test('client icons: an emoji or a small image, nothing else', () => {
  assert.ok(isClientIcon('☕'));
  assert.ok(isClientIcon('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(!isClientIcon('data:text/html;base64,PHNjcmlwdD4='));
  assert.ok(!isClientIcon('javascript:alert(1) and more text'));
  assert.ok(!isClientIcon(''));
});
