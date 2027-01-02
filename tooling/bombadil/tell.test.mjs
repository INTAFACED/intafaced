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
test('a fault near money is named, and none of its steps or amounts is told', () => {
  const secret = fault({ rule: 'sentOnlyAfterYes', private: true, says: 'buy 0.0123 BTC twice', steps: ['1. Press "Close now"'] });
  const { issues } = news(night(secret), 'https://run');
  assert.equal(issues.length, 1);
  assert.match(issues[0].body, /An order left without a press of its own/);
  assert.doesNotMatch(JSON.stringify(issues), /0\.0123|Close now|twice/);
});
test('the same fault from two machines is one issue, with the shorter way', () => {
  const { issues } = news([...night(fault()), ...night(fault({ steps: ['1. Press "B"'] }))], 'https://run');
  assert.equal(issues.length, 1);
  assert.doesNotMatch(issues[0].body, /Press "A"/);
});
test('a rule nobody met is told', () => assert.deepEqual(news(night(), 'https://run').untested, ['ordersAreReal']));
test('a fault keeps its name when amounts and file names change', () => {
  const one = nameOf('noUncaughtExceptions', 'Uncaught Error: Not an exact amount: "12,5168.3" at parse (https://a.test/x-DD9.js:46:8)');
  const two = nameOf('noUncaughtExceptions', 'Uncaught Error: Not an exact amount: "7" at parse (https://a.test/x-ZZ1.js:47:9)');
  assert.equal(one, two);
});
