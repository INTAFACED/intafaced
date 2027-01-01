import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGAIN_MS, ASK_SECOND_MS, OVER_MS, STILL_MS, answer, tick, unheard } from './bell.mjs';
import { holds, lock, open, ticket } from './pulse.mjs';

const wrong = [{ id: 'x', title: 'X', cause: 'c', step: 's', after: 20_000 }];
/** Plays `from`..`to` in steps of five seconds; `what(t)` is what is wrong then. Gives every ring with its time. */
function play(to, what, { book = {}, from = 0, heard = () => true } = {}) {
  const rings = [];
  for (let t = from; t <= to; t += 5_000) {
    const before = book;
    const step = tick(book, what(t), t);
    book = step.book;
    for (const one of step.rings) {
      if (heard(t)) rings.push([t, one.kind, one.people]);
      else book = unheard(book, one.id, before[one.id]);
    }
  }
  return { rings, book };
}

test('a short hitch wakes nobody, and what lasts rings once, then again until somebody answers', () => {
  assert.deepEqual(play(600_000, (t) => (t < 15_000 ? wrong : [])).rings, []);
  const { rings } = play(20_000 + 2 * AGAIN_MS, () => wrong);
  assert.deepEqual(rings, [
    [20_000, 'alarm', 'founders'],
    [20_000 + AGAIN_MS, 'alarm', 'founders'],
    [20_000 + 2 * AGAIN_MS, 'alarm', 'founders'],
  ]);
});

test('nobody answers for ten minutes: the second person is asked, at that moment and not at the next round', () => {
  const { rings } = play(20_000 + ASK_SECOND_MS + AGAIN_MS, () => wrong);
  assert.deepEqual(
    rings.filter(([, , people]) => people === 'everybody').map(([t]) => t),
    [20_000 + ASK_SECOND_MS, 20_000 + ASK_SECOND_MS + AGAIN_MS],
  );
});

test('an answer silences it, the second person is never asked, and an hour later it rings anew if it is still wrong', () => {
  const first = play(60_000, () => wrong);
  const later = play(60_000 + STILL_MS, () => wrong, { book: answer(first.book, 'x', 'a', 60_000), from: 65_000 });
  assert.deepEqual(later.rings, [[60_000 + STILL_MS, 'alarm', 'founders']]);
});

test('a ring that reached no phone is tried again at the next look', () => {
  const { rings } = play(60_000, () => wrong, { heard: (t) => t >= 40_000 });
  assert.deepEqual(rings, [[40_000, 'alarm', 'founders']]);
});

test('no founder has a phone that takes it: the second person is asked all the same', () => {
  const { rings } = play(ASK_SECOND_MS + 60_000, () => wrong, { heard: (t) => t >= 20_000 + ASK_SECOND_MS });
  assert.deepEqual(rings[0], [20_000 + ASK_SECOND_MS, 'alarm', 'everybody']);
});

test('somebody is on one service: another one that falls rings at once, and a hitch of it does not', () => {
  const down = (...parts) => [{ ...wrong[0], parts }];
  const first = play(60_000, () => down('a'));
  const book = answer(first.book, 'x', 'me', 60_000);
  const hitch = play(300_000, (t) => (t < 75_000 ? down('a', 'b') : down('a')), { book, from: 65_000 });
  assert.deepEqual(hitch.rings, []);
  const fell = play(120_000, () => down('a', 'b'), { book, from: 65_000 });
  assert.deepEqual(fell.rings, [[85_000, 'alarm', 'founders']]);
});

test('what comes and goes stays one alarm, and the end is said once', () => {
  const { rings } = play(400_000, (t) => (t < 100_000 && t % 30_000 !== 0 ? wrong : t < 100_000 ? [] : []));
  assert.equal(rings.filter(([, kind]) => kind === 'alarm').length, 1);
  assert.deepEqual(rings.at(-1), [95_000 + OVER_MS, 'over', 'founders']);
});

test('a watch believes only the other one, and only now', () => {
  const said = lock('key', { from: 'a' }, 1_000);
  assert.equal(open('key', said, 2_000).from, 'a');
  assert.equal(open('key', said, 120_000), null);
  assert.equal(open('other', said, 2_000), null);
  assert.equal(open('key', 'rubbish', 2_000), null);
  assert.ok(holds('key', 'x', 'a', ticket('key', 'x', 'a')));
  for (const [id, who, t] of [
    ['y', 'a', ticket('key', 'x', 'a')],
    ['x', 'b', ticket('key', 'x', 'a')],
    ['x', 'a', ''],
  ])
    assert.ok(!holds('key', id, who, t));
});
