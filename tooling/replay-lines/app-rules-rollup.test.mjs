/** The verdicts of `project-state#5691`, on numbers made up for each rule. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { APP_RULE_ARMS, FIRST_ORDER_ARMS } from './app-rules.mjs';
import { byChance, createRollup, foldWalk, mergeRollups, ownCheck, render, verdictFor, verdicts } from './app-rules-rollup.mjs';
import { neededShare, stays } from './follow-rollup.mjs';
import { parseDec, ZERO } from './money.mjs';

const arm = (more) => {
  const a = structuredClone(createRollup().arms.win_same);
  const cheap = more.cheap ?? more.hurt ?? 0;
  const { cheap: _, ...rest } = more;
  Object.assign(a, { people: 1200, spoke: 400, helped: 0, hurt: 0, saved: 0, newlyRuined: 0 }, rest);
  a.hurtPct[2] = cheap;
  a.hurtPct[9] = a.hurt - cheap;
  return a;
};

test('a coin: 60 to 40 is close to one in twenty, 49 to 39 is not', () => {
  assert.ok(Math.abs(byChance(60, 40) - 0.0569) < 0.0005);
  assert.ok(byChance(49, 39) > 0.3);
  assert.ok(byChance(76, 112) < 0.05);
  assert.ok(byChance(1500, 1300) < 0.05);
  assert.equal(byChance(0, 0), 1);
});

test('stays, goes out, not proven, too few', () => {
  assert.equal(verdictFor(arm({ helped: 120, hurt: 60 }), false), 'stays');
  assert.equal(verdictFor(arm({ helped: 120, hurt: 60, newlyRuined: 1 }), false), 'goes out');
  assert.equal(verdictFor(arm({ helped: 60, hurt: 120, saved: 50 }), true), 'goes out');
  assert.equal(verdictFor(arm({ helped: 49, hurt: 39 }), false), 'not proven');
  assert.equal(verdictFor(arm({ helped: 49, hurt: 52, saved: 20, newlyRuined: 10 }), true), 'stays');
  assert.equal(verdictFor(arm({ helped: 49, hurt: 52, saved: 20, newlyRuined: 10 }), false), 'not proven');
  assert.equal(verdictFor(arm({ helped: 49, hurt: 52, saved: 20, newlyRuined: 11 }), true), 'not proven');
  assert.equal(verdictFor(arm({ helped: 49, hurt: 52, saved: 9 }), true), 'not proven');
  assert.equal(verdictFor(arm({ helped: 49, hurt: 52, saved: 20, cheap: 20 }), true), 'not proven');
  assert.equal(verdictFor(arm({ helped: 120, hurt: 60, people: 999 }), false), 'too few');
  assert.equal(verdictFor(arm({ helped: 60, hurt: 20, spoke: 99 }), false), 'too few');
});

test('a sentence has a verdict only where all its fixed values say the same; machines add up; silence that differs is caught', () => {
  const one = createRollup();
  const walk = { spoken: 1, base: parseDec('1000'), change: parseDec('50'), endReal: parseDec('100'), end: parseDec('150'), ruined: false, ruinedReal: true, forced: false, forcedReal: true };
  for (const a of [...APP_RULE_ARMS, ...FIRST_ORDER_ARMS]) foldWalk(one, a.id, walk, { orders: 40, size: 'small' });
  foldWalk(one, 'win_same', { ...walk, spoken: 0, change: ZERO, ruined: true, forced: true }, { orders: 40, size: 'small' });
  assert.equal(ownCheck(one), 0);
  foldWalk(one, 'win_same', { ...walk, spoken: 0, change: 1n }, { orders: 40, size: 'small' });
  assert.equal(ownCheck(one), 1);
  const sum = mergeRollups([one, one, structuredClone(one)]);
  assert.equal(sum.arms.win_same.people, 9);
  assert.equal(sum.arms.win_same.helped, 3);
  assert.equal(sum.arms.win_same.saved, 3);
  assert.equal(sum.arms.win_same.change, String(3n * parseDec('50')));
  assert.equal(sum.shards, 3);
  assert.equal(one.shards, 1);
  for (const id of ['win_same', 'win_smaller']) sum.arms[id] = arm({ helped: 120, hurt: 60 });
  assert.equal(verdicts(sum).win.verdict, 'stays');
  sum.arms.win_smaller = arm({ helped: 60, hurt: 120 });
  assert.equal(verdicts(sum).win.verdict, 'can’t be judged from public answers');
  assert.match(render(sum), /After a win/);
});

test('how many have to follow: the first whole percent at which nobody more is ruined than saved', () => {
  const same = { helped: 800, hurt: 400, saved: 20, newlyRuined: 120 };
  // 100 too many without, 50 to spare with: two thirds of them.
  const taken = { helped: 1300, hurt: 390, saved: 100, newlyRuined: 50 };
  assert.equal(neededShare(same, taken), 67);
  assert.equal(neededShare(same, { ...taken, newlyRuined: 101 }), null);
  assert.equal(neededShare({ ...same, newlyRuined: 20 }, taken), 0);
  // Nobody is ruined by it, but only from 60 to 40 on is it more than a coin.
  assert.equal(stays({ helped: 60, hurt: 40, saved: 0, newlyRuined: 0 }), false);
  assert.equal(stays({ helped: 62, hurt: 38, saved: 0, newlyRuined: 0 }), true);
});
