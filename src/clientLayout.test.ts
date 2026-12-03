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

test('grouping by project: A to Z, no project last, offered to clients only if they see the column', async () => {
  const { groupRows, groupChoices, groupPatch, emptyBoard } = await import('./clientTable.ts');
  const base = { status: 'todo', dueDate: null, assigneeId: null, estimate: 0, clientVisible: true, shareable: true, fields: {}, createdAt: '' };
  const rows = [
    { ...base, id: 'a', title: 'a', projectTitle: 'Website', position: 0 },
    { ...base, id: 'b', title: 'b', projectTitle: '', position: 1 },
    { ...base, id: 'c', title: 'c', projectTitle: 'Brand', position: 2 },
    { ...base, id: 'd', title: 'd', projectTitle: 'Website', position: 3 },
  ];
  const board = { ...emptyBoard(), groupBy: 'project' };
  const groups = groupRows(rows, board);
  assert.deepEqual(groups.map((g) => g.name), ['Brand', 'Website', 'No project']);
  assert.deepEqual(groups[1].rows.map((r) => r.id), ['a', 'd']);
  assert.deepEqual(groupPatch(rows[0], board, 'Brand'), {});
  assert.ok(groupChoices(board).some(([id]) => id === 'project'));
  assert.ok(groupChoices(board, true).some(([id]) => id === 'project'));
  const hidden = { ...board, clientHidden: ['project'] };
  assert.ok(!groupChoices(hidden, true).some(([id]) => id === 'project'));
  // A client who can't see projects gets the board grouped by status instead.
  assert.ok(!groupRows(rows, hidden, true).some((g) => g.name === 'Website'));
});
