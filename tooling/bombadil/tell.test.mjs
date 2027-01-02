// `node --test tooling/bombadil/tell.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameOf } from './hunt.mjs';
import { news } from './tell.mjs';

const fault = (more) => ({
  rule: 'nothingCrashes',
  name: 'x',
  private: false,
  says: 's',
  steps: ['1. Press "A"', '2. Press "B"'],
  again: true,
  error: null,
  ...more,
});
const night = (...faults) => [{ mood: 'fair', states: 2000, tested: { nothingCrashes: 1, ordersAreReal: 0 }, faults }];

// Catches: the way to a money fault standing in a public issue before it is repaired.
test('a fault near money is told without its rule, its steps or its amounts', () => {
  const secret = fault({ rule: 'sentOnlyAfterYes', private: true, says: 'buy 0.0123 BTC twice', steps: ['1. Press "Close now"'] });
  const { issues } = news(night(secret), 'https://run');
  assert.equal(issues.length, 1);
  assert.match(issues[0].title, /near money/);
  assert.doesNotMatch(JSON.stringify(issues), /0\.0123|Close now|twice|sentOnlyAfterYes|without a press/);
  // Catches: an issue that sends its builder to play until chance shows the same again, though the night kept it.
  assert.match(news(night(secret), 'https://x/runs/123').issues[0].body, /bombadil\.mjs night 123`/);
});
test('the same fault from two machines is one issue, with the shorter way', () => {
  const { issues } = news([...night(fault()), ...night(fault({ steps: ['1. Press "B"'] }))], 'https://run');
  assert.equal(issues.length, 1);
  assert.doesNotMatch(issues[0].body, /Press "A"/);
});
test('a fault on the screen that was seen once and never again opens no issue', () => {
  const { issues, once } = news(night(fault({ again: false, games: 1 })), 'https://run');
  assert.deepEqual([issues, once], [[], ['x (fair)']]);
  assert.equal(news(night(fault({ again: false, games: 2 })), 'https://run').issues.length, 1);
  assert.equal(news(night(fault({ private: true, again: false, games: 1 })), 'https://run').issues.length, 1);
});
// Catches: twelve alarms near money in checks that were green and said nothing (2 January 2027), and an error in Search among them.
test('what a check saw and let through is told with the change it was seen on', () => {
  const near = fault({ rule: 'sentOnlyAfterYes', private: true, says: 'buy 0.0123 BTC twice', again: false, games: 1 });
  const { issues } = news(night(near), 'https://x/runs/123', '77');
  assert.match(issues[0].body, /^Seen while #77 was checked/);
  assert.doesNotMatch(JSON.stringify(issues), /0\.0123|sentOnlyAfterYes/);
  const error = fault({ rule: 'noUncaughtExceptions', again: false, games: 1 });
  assert.equal(news(night(error), 'https://run').issues.length, 1);
});
test('a rule nobody met is told', () => assert.deepEqual(news(night(), 'https://run').untested, ['ordersAreReal']));
test('a fault keeps its name when amounts and file names change', () => {
  const one = nameOf('noUncaughtExceptions', 'Uncaught Error: Not an exact amount: "12,5168.3" at parse (https://a.test/x-DD9.js:46:8)');
  const two = nameOf('noUncaughtExceptions', 'Uncaught Error: Not an exact amount: "K}3u[ h" at parse (https://a.test/x-ZZ1.js:47:9)');
  assert.equal(one, two);
});
