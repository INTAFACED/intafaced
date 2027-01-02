// `node --test tooling/bombadil/tell.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { counts, judged, table } from './before.mjs';
import { nameOf, reportOf } from './hunt.mjs';
import { amountsOf, RULES } from './tested.mjs';
import { forAnybody, news } from './tell.mjs';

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

/** One moment as `faults.json` keeps it: the amounts are strings, as the exchange and the chain say them, or the page's own. */
const seen = (more = {}, truth = {}) => ({
  path: '/home',
  free: '812.40',
  money: { trading: '1310.00', wallet: '150.00', everything: '1700.00', canSpend: '150.00' },
  wrongFor: { free: 16_040, worth: 15_300, wallet: 22_500, everything: 23_000, way: 8_200, spend: 22_100 },
  unseen: false,
  ...more,
  truth: {
    free: '600.15',
    leaves: '540.00',
    total: '1000.5',
    coins: 200,
    positions: [{ pnl: '12.25' }, { pnl: '-2.75' }],
    orders: [],
    prices: { ETH: 3000 },
    wallet: { dollars: '100', eth: '0.01', way: '250', paying: '0.000000', entering: '0.000000', lately: [], others: { came: 0, went: 0 } },
    ...truth,
  },
});
const SAYS = {
  availableIsReal: 'The page showed $812.40, the exchange let them use $600.15: $212.25 too much, for 16 s.',
  worthIsReal: 'The page showed $1,310.00, the exchange held $1,210.00: $100.00 too much, for 15.3 s.',
  walletIsReal: 'The page showed $150.00, the chain held $100.00: $50.00 too much, for 22.5 s.',
  everythingIsReal: 'The page showed $1,700.00, the exchange and the chain held $1,590.00: $110.00 too much, for 23 s.',
  onItsWayOnce:
    'The page showed $1,700.00, the exchange and the chain held $1,590.00, $250.00 of it on its way: $110.00 too much, for 8.2 s.',
  spendIsThere: 'The page showed $150.00, the chain held $100.00: $50.00 too much, for 22.1 s.',
};
const facts = { states: 1, games: 2, phone: false, starts: [], tested: {}, untested: [], held: {}, longest: {}, situations: {} };

// Catches: whoever gets a fault in an amount finding only the rule's name, and the amounts in the raw file.
test('the report begins with what the page showed, what was true, the difference and for how long', () => {
  for (const [rule, line] of Object.entries(SAYS)) {
    assert.equal(amountsOf(rule, seen()), line);
    const lines = reportOf(facts, [{ ...fault({ rule, private: true, says: '', seen: seen() }), games: 1, pictures: [] }], 'money').split(
      '\n',
    );
    assert.deepEqual(lines.slice(0, 2), ['1 broken', `- ${RULES[rule].is}. ${line}`]);
    assert.equal(lines[lines.indexOf(`## ${RULES[rule].is}`) + 1], line);
  }
});
test('each figure is held against the one that its page means', () => {
  assert.match(amountsOf('availableIsReal', seen({ leaving: true })), /let them take out \$540\.00: \$272\.40 too much/);
  assert.match(amountsOf('worthIsReal', seen({ noCoins: true })), /held \$1,010\.00: \$300\.00 too much/);
  // The phone's Money room counts the network's coin into the wallet, and its Home doesn't.
  assert.match(amountsOf('walletIsReal', seen({ path: '/money' }), true), /held \$130\.00: \$20\.00 too much/);
  assert.match(amountsOf('walletIsReal', seen(), true), /held \$100\.00/);
  // What was sent and is in no block yet may be off the page already.
  const wallet = { ...seen().truth.wallet, paying: '30.000000', entering: '10.000000' };
  const low = seen({ money: { ...seen().money, wallet: '45.00' } }, { wallet });
  assert.match(amountsOf('walletIsReal', low), /held between \$60\.00 and \$100\.00: \$15\.00 too little/);
});
test('what is not known is no zero, and a rule without an amount has no such line', () => {
  assert.equal(amountsOf('availableIsReal', seen({}, { free: null })), null);
  assert.equal(amountsOf('walletIsReal', seen({}, { wallet: null })), null);
  assert.equal(amountsOf('worthIsReal', undefined), null);
  assert.equal(amountsOf('stopsAreReal', seen()), null);
});
// Catches: the amounts of a fault standing in found-*.json, an issue or the log of a pull request, which anybody can read.
test('no line with amounts leaves the sealed folder', () => {
  for (const [rule, line] of Object.entries(SAYS)) {
    const { is, private: hidden } = RULES[rule];
    const one = { ...fault({ rule, name: is, private: hidden, says: '', seen: seen() }), games: 2 };
    reportOf(facts, [{ ...one, pictures: [] }], 'money');
    const found = forAnybody([one, fault({ seen: seen() })]);
    const open = JSON.stringify([found, news(night(...found), 'https://run'), counts(one) && table(judged([one], [], []))]);
    for (const secret of [line, is, rule, 'The page showed', ...line.match(/\$[\d.,]*\d/g).flatMap((n) => [n, n.replace(/[$,]/g, '')])])
      assert.ok(!open.includes(secret), `${rule}: ${secret}`);
  }
});
