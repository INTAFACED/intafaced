import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILE, deepEntries } from './deep-entries.mjs';

test('the entry list is the rooms of the app as they are (else: node tooling/lint/deep-entries.mjs)', async () => {
  assert.deepEqual(JSON.parse(readFileSync(FILE, 'utf8')).entries, await deepEntries());
});
