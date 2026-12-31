import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MINUTE, clearOfDayTurn } from './clock.mjs';

// Catches: a step begun right before the boundary that sleeps into the next day in a time that has no room for it (31 Dec 2026, 23:39:59Z).
test('a step has its whole time after the wait for the new day, however the clock moves on meanwhile', async (t) => {
  for (const [began, waits] of [
    ['2026-12-31T12:00:00.000Z', 0],
    ['2026-12-31T23:39:59.900Z', 0],
    ['2026-12-31T23:40:00.100Z', 20 * MINUTE + 5_000 - 100],
    ['2026-12-31T23:59:59.000Z', 6_000],
  ]) {
    let now = Date.parse(began);
    const clock = t.mock.method(Date, 'now', () => (now += 150) - 150);
    let [timeout, slept] = [null, 0];
    const step = { setTimeout: (ms) => (timeout = ms) };
    const page = { waitForTimeout: async (ms) => (slept = ms) };
    assert.equal(await clearOfDayTurn(step, page, { need: 20 * MINUTE, timeout: 15 * MINUTE }), waits, began);
    assert.deepEqual([slept, timeout], [waits, 15 * MINUTE + waits], began);
    clock.mock.restore();
  }
});
