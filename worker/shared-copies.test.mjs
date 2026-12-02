// The calendar feed is rendered by the same code on the Worker and in the
// Supabase function. The function can't import from outside its folder, so it
// keeps a copy; this keeps the copy honest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('supabase/functions/_shared/calendar.ts matches worker/calendar.ts (npm run sync:functions)', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.equal(read('supabase/functions/_shared/calendar.ts'), read('worker/calendar.ts'));
});
