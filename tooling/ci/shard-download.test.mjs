import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { takeNewest } from './shard-download.mjs';

// Catches: a re-run judged on the first try's report, because the first try's artifact came down last.
test("a re-run's own result stands in for the first try's, whichever id GitHub gave it", () => {
  const dir = mkdtempSync(join(tmpdir(), 'shards-'));
  const at = (id, name, created_at, expired = false) => ({ id, name, created_at, expired });
  const all = [
    at(9, 'real-app-journeys-shard-1', '2026-12-22T10:00:00Z'),
    at(5, 'real-app-journeys-shard-1', '2026-12-22T11:00:00Z'),
    at(6, 'real-app-journeys-shard-2', '2026-12-22T11:00:00Z'),
    at(4, 'real-app-journeys-shard-2', '2026-12-22T10:00:00Z'),
    at(7, 'real-app-journeys-build', '2026-12-22T10:00:00Z'),
  ];
  mkdirSync(join(dir, 'real-app-journeys-shard-1'));
  writeFileSync(join(dir, 'real-app-journeys-shard-1', 'old'), '');
  const got = [];
  const taken = takeNewest('o/r', { id: 1 }, dir, { list: () => all, get: (_, a) => got.push(a.id), log: () => {} });
  assert.deepEqual([taken, got], [['real-app-journeys-shard-1'], [5]]);
  assert.equal(existsSync(join(dir, 'real-app-journeys-shard-1', 'old')), false, "nothing of the first try's is left");
  rmSync(dir, { recursive: true });
});
