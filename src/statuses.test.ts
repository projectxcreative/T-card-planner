// Run with: node --test src/statuses.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyBoard, newCard, normalise, normaliseStatuses, reducer } from './store.ts';
import { allColumns, emptyBoard as emptyTable, nextSort, sortBy, type TableRow } from './clientTable.ts';

test('a board without a status list gets the built-in four', () => {
  const { statuses, statusOrder } = normaliseStatuses(undefined, undefined);
  assert.deepEqual(statusOrder, ['todo', 'doing', 'blocked', 'done']);
  assert.equal(statuses.doing.label, 'In progress');
});

test('todo and done are always kept, and new ones slot in before done', () => {
  const { statuses, statusOrder } = normaliseStatuses({ review: { label: 'With client', colour: '#7B4A9E' } }, ['review']);
  assert.deepEqual(statusOrder, ['review', 'todo', 'done']);
  assert.equal(statuses.review.colour, '#7b4a9e');
  assert.ok(statuses.todo && statuses.done);
});

test('a card with an unknown status falls back to todo', () => {
  const card = { ...newCard('x'), status: 'gone' };
  const board = normalise({ ...emptyBoard(), cards: { [card.id]: card }, lanes: { backlog: [card.id] } });
  assert.equal(board.cards[card.id].status, 'todo');
});

test('adding, moving and removing a status', () => {
  let board = emptyBoard();
  board = reducer(board, { type: 'addStatus', id: 'review', status: { label: 'With client', colour: '#7b4a9e' } });
  assert.deepEqual(board.statusOrder, ['todo', 'doing', 'blocked', 'review', 'done']);
  board = reducer(board, { type: 'moveStatus', id: 'review', index: 0 });
  assert.equal(board.statusOrder[0], 'review');

  const card = { ...newCard('x'), status: 'review' };
  board = { ...board, cards: { [card.id]: card }, lanes: { backlog: [card.id] } };
  board = reducer(board, { type: 'deleteStatus', id: 'review', moveTo: 'done' });
  assert.equal(board.statuses.review, undefined);
  assert.equal(board.cards[card.id].status, 'done');
  assert.ok(board.cards[card.id].completedAt, 'moving to done marks it finished');
});

test('todo and done cannot be removed', () => {
  const board = emptyBoard();
  assert.equal(reducer(board, { type: 'deleteStatus', id: 'done', moveTo: 'todo' }), board);
  assert.equal(reducer(board, { type: 'deleteStatus', id: 'todo', moveTo: 'done' }), board);
});

test('the Status column offers the board list', () => {
  const table = { ...emptyTable(), statuses: [{ id: 'todo', label: 'Not started', colour: '#000000' }, { id: 'x', label: 'X', colour: '#111111' }] };
  const status = allColumns(table).find((c) => c.id === 'status')!;
  assert.deepEqual(status.options.map((o) => o.label), ['Not started', 'X']);
  assert.deepEqual(status.set!({} as TableRow, 'x'), { status: 'x' });
  assert.deepEqual(status.set!({} as TableRow, 'nope'), { status: 'todo' });
});

const row = (id: string, patch: Partial<TableRow>): TableRow => ({
  id,
  title: id,
  status: 'todo',
  dueDate: null,
  assigneeId: null,
  estimate: 0,
  projectTitle: '',
  clientVisible: true,
  shareable: true,
  fields: {},
  position: 0,
  createdAt: '',
  ...patch,
});

test('clicking a heading sorts A to Z, then Z to A, then back to the saved order', () => {
  let s = nextSort(null, 'due');
  assert.deepEqual(s, { id: 'due', dir: 1 });
  s = nextSort(s, 'due');
  assert.deepEqual(s, { id: 'due', dir: -1 });
  assert.equal(nextSort(s, 'due'), null);
  assert.deepEqual(nextSort(s, 'title'), { id: 'title', dir: 1 });
});

test('sorting by a column, empty cells last either way', () => {
  const cols = allColumns(emptyTable());
  const rows = [
    row('a', { dueDate: '2026-12-10', position: 0, status: 'done' }),
    row('b', { dueDate: null, position: 1, status: 'doing' }),
    row('c', { dueDate: '2026-12-01', position: 2, status: 'todo' }),
  ];
  assert.deepEqual(sortBy(rows, { id: 'due', dir: 1 }, cols).map((r) => r.id), ['c', 'a', 'b']);
  assert.deepEqual(sortBy(rows, { id: 'due', dir: -1 }, cols).map((r) => r.id), ['a', 'c', 'b']);
  // Labels sort in list order, not alphabetically.
  assert.deepEqual(sortBy(rows, { id: 'status', dir: 1 }, cols).map((r) => r.id), ['c', 'b', 'a']);
  assert.deepEqual(sortBy(rows, null, cols).map((r) => r.id), ['a', 'b', 'c']);
  assert.deepEqual(
    sortBy([row('x', { title: 'item 10' }), row('y', { title: 'Item 9' })], { id: 'title', dir: 1 }, cols).map((r) => r.id),
    ['y', 'x'],
  );
});
