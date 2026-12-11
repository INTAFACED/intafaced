// A Volt batch keeps every element id a journey test finds by (volt-keep-ids.mjs, #9433).
// Before a push: runs from .githooks/pre-push when the push changes a journey file (it takes under a second).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ALLOWED, keepIds, readRepo } from './volt-keep-ids.mjs';

const FAIL =
  'a journey test finds an element by an id no source renders any more: put the test id, data-cell or data-col back on the element (a journey test changes only in a PR that names its step and proves it again)';

test("every id a journey test finds by is still in the source, and the list of today's unheld ids is tight", () => {
  const r = keepIds(readRepo(), JSON.parse(readFileSync(ALLOWED, 'utf8')));
  assert.ok(r.used > 0, 'no journey ids read: the reader is broken, not the rooms');
  assert.deepEqual(r.missing, [], FAIL);
  assert.deepEqual(r.stale, [], 'held now, or no journey uses it: run `node tooling/design/volt-keep-ids.mjs --write`');
});
