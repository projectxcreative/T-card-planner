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

test('Client > Project > Task: projects are the sections, tasks grouped inside each', async () => {
  const { projectSections, groupChoices, effectiveGroupBy, emptyBoard } = await import('./clientTable.ts');
  const base = { status: 'todo', dueDate: null, assigneeId: null, estimate: 0, clientVisible: true, shareable: true, fields: {}, createdAt: '' };
  const rows = [
    { ...base, id: 'a', title: 'a', projectTitle: 'Website', projectId: 'p-web', position: 0 },
    { ...base, id: 'b', title: 'b', projectTitle: '', projectId: null, position: 1 },
    { ...base, id: 'c', title: 'c', projectTitle: 'Brand', projectId: 'p-brand', position: 2, status: 'done' },
    { ...base, id: 'd', title: 'd', projectTitle: 'Website', projectId: 'p-web', position: 3, status: 'done' },
  ];
  const board = { ...emptyBoard(), groupBy: 'status' };
  // Staff: every open project, empty ones too, A to Z, "No project" last.
  const staff = projectSections(rows, board, { projects: [{ id: 'p-video', title: 'Video' }, { id: 'p-web', title: 'Website' }] });
  assert.deepEqual(staff.map((s) => s.name), ['Brand', 'Video', 'Website', 'No project']);
  assert.deepEqual(staff[1].rows, []);
  assert.equal(staff[1].projectId, 'p-video');
  // Inside a project, only the status groups that have something in them.
  assert.deepEqual(staff[2].groups.map((g) => [g.key, g.rows.map((r) => r.id)]), [['todo', ['a']], ['done', ['d']]]);
  // Project is no longer a group-by choice; old boards saved that way group nothing inside.
  assert.ok(!groupChoices(board).some(([id]) => id === 'project'));
  assert.equal(effectiveGroupBy({ ...board, groupBy: 'project' }), 'none');

  // A client's view only has titles, and still gets project sections.
  const titled = rows.map(({ projectId: _, ...r }) => r);
  assert.deepEqual(projectSections(titled, board, { portal: true }).map((s) => s.name), ['Brand', 'Website', 'No project']);
  // A client kept from the Project column gets no sections at all.
  const hidden = { ...board, clientHidden: ['project'] };
  const flat = projectSections(titled, hidden, { portal: true });
  assert.equal(flat.length, 1);
  assert.equal(flat[0].key, '*');
  assert.deepEqual(flat[0].groups.map((g) => g.key), ['todo', 'done']);
  // Staff always see the sections.
  assert.ok(projectSections(rows, hidden).length > 1);
});
