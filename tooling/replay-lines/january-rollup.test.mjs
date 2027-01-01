import assert from 'node:assert/strict';
import test from 'node:test';
import { createRollup } from './app-rules-rollup.mjs';
import { choose, januaryVerdicts, renderJanuary } from './january-rollup.mjs';

const arm = (sum, id, some) => Object.assign(sum.arms[id], { people: 1200, spoke: 1000 }, some);
const good = { helped: 500, hurt: 300, saved: 60, newlyRuined: 20 };
const bad = { helped: 500, hurt: 300, saved: 20, newlyRuined: 60 };
const sumOf = (which) => {
  const sum = createRollup();
  for (const id of Object.keys(sum.arms)) arm(sum, id, which(id) ? good : bad);
  return sum;
};

test('the front chooses the least room that stays in every reading, and only the end judges it', () => {
  const front = sumOf((id) => !/room5|room3_same/.test(id));
  assert.equal(choose(front, ['win'], false), 2);
  assert.equal(januaryVerdicts(front, sumOf(() => true)).win.withRoom, 'stays');
  const told = januaryVerdicts(front, sumOf((id) => !/room2_same/.test(id)));
  assert.equal(told.safe.room, 2);
  assert.equal(told.safe.withRoom, 'can’t be judged');
  assert.equal(choose(sumOf(() => false), ['win'], false), null);
  // One of the two ends is enough to doubt a sentence on which nothing was chosen.
  assert.equal(januaryVerdicts(sumOf((id) => id !== 'day_lost_at_once'), sumOf(() => true)).day_lost, 'can’t be judged');
  assert.ok(renderJanuary(front, front, 2).includes('withRoom'));
});
