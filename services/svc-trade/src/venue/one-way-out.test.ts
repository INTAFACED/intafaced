/**
 * What moves somebody's trade or money at an exchange leaves through one door, `user-venue-door.ts`: there stand the freeze, the switches that stop trading,
 * the founders' lock and the one name under which it can go out once. Beside it only our own fees leave, signed with our own key.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

const SRC = new URL('../', import.meta.url);
/** Who hands something signed to an exchange, and in how many places. */
const WAYS_OUT = {
  'builder-fee/own-funds-claim.ts': 1,
  'builder-fee/own-funds-sweep.ts': 2,
  'venue/user-venue-door.ts': 1,
};

/** The exchange is handed the prepared action and its signature, two things. Our own door always asks for the person and the name first. */
function ways(source: string): number {
  return [...source.matchAll(/\.submit\s*\(/g)].filter((call) => {
    let [depth, things, empty] = [0, 0, true];
    for (const at of source.slice(call.index + call[0].length - 1)) {
      if ('([{'.includes(at)) depth += 1;
      else if (')]}'.includes(at)) depth -= 1;
      if (depth === 0) return things + (empty ? 0 : 1) <= 2;
      if (at === ',' && depth === 1) [things, empty] = [things + 1, true];
      else if (at.trim() !== '' && !(at === '(' && depth === 1)) empty = false;
    }
    return true;
  }).length;
}

// Catches: a new way to trade or to move money that goes straight to the exchange, past the freeze and the switch that stops everything.
it('nothing signed reaches an exchange but through the one door', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((name) => /^(?!.*\.(?:test|testkit)\.).*\.ts$/.test(name));
  const found = files.flatMap((name) => {
    const count = ways(readFileSync(new URL(name, SRC), 'utf8'));
    return count === 0 ? [] : [[name, count] as const];
  });
  expect(Object.fromEntries(found.sort(([a], [b]) => a.localeCompare(b)))).toEqual(WAYS_OUT);
  for (const planted of ['await venue.submit(prepared, signature);', 'deps.venue.submit(\n  row.prepared,\n  { digest, signedBy },\n)'])
    expect(ways(planted)).toBe(1);
  expect(ways('door.submit(principal, actionKey, await sign(a, b), { liveRun: true })')).toBe(0);
});
