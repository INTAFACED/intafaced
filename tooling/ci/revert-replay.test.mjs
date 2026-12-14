import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JOURNEY_TEST } from './journey-seal.mjs';
import { journeyTouch, namedInputs, namedJourneyIds, pullPick } from './journey-touch.mjs';

const F = JSON.parse(readFileSync(new URL('./fixtures/revert-replay-30-days.json', import.meta.url), 'utf8'));
const idOf = (f) => JOURNEY_TEST.exec(`apps/customer/tests/real-app/${f}`)?.[1];

const replay = (c) => {
  const journeyFiles = new Set([...F.map.journeys, ...c.added]);
  const named = namedInputs({ ids: namedJourneyIds({ title: c.title, branch: c.branch }), journeyFiles });
  const reach = { map: F.map, behind: 0, journeyFiles, subscribes: (p) => c.subscribes.includes(p), head: null, mode: 'reach' };
  const atHead = (p) => !c.removed.includes(p);
  return pullPick(c.paths, journeyTouch(c.paths, atHead, reach, named, null), { atHead, reach, named });
};
const runsBroken = (c, pick) => pick.files.some((f) => idOf(f) === c.broke[0].split(' ')[0]);

test('catch: each reverted pull request’s own run now runs the journey that broke', () => {
  const caught = F.reverts.filter((c) => c.verdict === 'catch');
  assert.deepEqual(
    caught.map((c) => c.revert),
    [12811, 11614, 10885, 9691, 9472, 8813, 8548, 8205, 8138],
  );
  for (const c of caught) {
    const pick = replay(c);
    assert.ok(runsBroken(c, pick), `revert #${c.revert}: #${c.reverted[0]}'s run leaves out ${c.broke[0]} (${pick.files.length} files)`);
  }
});
