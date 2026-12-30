import { expect, it } from 'vitest';
import { add } from '../../base/dec.ts';
import { LOOK_ON_DESK } from '../../base/where-orders.ts';
import type { Market } from '../../plug.ts';
import type { Deal, DealOrder } from '../../plug/deal.ts';
import { saidOf, sumOf } from './deal-words.ts';

// TEST figures throughout.
const partial = <T>(one: Partial<T>): T => one as T;
const m = partial<Market>({ priceStep: () => '0.01' });
const order = (more: Partial<DealOrder>): DealOrder => ({
  id: 'o',
  what: 'order',
  at: 0,
  state: 'done',
  side: 'sell',
  did: null,
  by: 'hand',
  size: '0',
  price: null,
  parts: 0,
  last: 0,
  fee: '0',
  brings: null,
  left: null,
  ...more,
});
const deal = (more: Partial<Deal>): Deal => ({
  id: 'o',
  market: 'SOL-PERP',
  side: 'long',
  is: 'open',
  openedAt: 0,
  closedAt: null,
  size: '2',
  open: '1',
  entry: '60',
  exit: null,
  made: '1.6',
  fees: '0.18',
  funding: '-0.01',
  net: '1.41',
  steps: [],
  fills: [],
  asks: false,
  gaps: [],
  ...more,
});

// Catches: a total that isn't what its lines add up to.
it('adds up, open and closed', () => {
  for (const [d, open] of [
    [deal({}), '0.5'],
    [deal({ is: 'closed', closedAt: 1 }), null],
  ] as const) {
    const rows = sumOf(d, open);
    expect(rows.at(-1)!.whole).toBe(true);
    expect(add('0', ...rows.slice(0, -1).map((x) => x.value ?? 'not known'))).toBe(rows.at(-1)!.value);
  }
});

// Catches: "Check Open orders and History" on the phone and on Home, which have no places of those names (#20602).
it('sends whoever reads of a lost cancellation to places that are there', () => {
  const words = `Your cancellation in SOL at 15:15 never reached the exchange. ${LOOK_ON_DESK}`;
  const said = saidOf({ id: 'told:1', what: 'words', at: 1, state: 'nothing', words }, deal({}), 'SOL', m).words;
  expect(said).toBe(
    'Your cancellation in SOL at 15:15 never reached the exchange. Look for the order under “Comes next” on Home, and for fills in Activity',
  );
});

// Catches: the time an order was sent looking like the time it was taken away or refused.
it('labels a send time separately from the outcome and keeps the first fill time on a partial fill', () => {
  const sent = order({ side: 'buy', at: 1000, sentAt: 1000, asked: { size: '2', price: '62' } });
  const line = (change: Partial<DealOrder>) => {
    const s = { ...sent, ...change };
    return saidOf(s, deal({ steps: [s] }), 'SOL', m);
  };
  expect(line({ state: 'cancelled' })).toMatchObject({ at: 1000, words: 'Order sent, later cancelled' });
  expect(line({ state: 'refused' })).toMatchObject({ at: 1000, words: 'Order sent, then rejected' });
  expect(line({ state: 'cancelled', did: 'opened', at: 2000, size: '1', price: '62' })).toMatchObject({ at: 2000, words: 'Opened' });
});

// Catches: a close without an answer that reads as closed, and half of a trade called something else.
it('never says that something went through before the exchange did', () => {
  const said = (s: DealOrder) => saidOf(s, deal({}), 'SOL', m);
  expect(said(order({ state: 'unanswered', asked: { size: '1', price: null } }))).toMatchObject({
    words: 'Close sent, no answer yet',
    warn: true,
    figure: null,
  });
  expect(said(order({ did: 'made smaller', size: '1', left: '1', price: '61', fee: '0.06', brings: '0.9' }))).toMatchObject({
    words: 'Closed half',
    more: '1 SOL at 61.00 · fee $0.06 · 1 SOL left',
    figure: '0.9',
  });
  // Half of 0.97 is 0.48, because the exchange takes whole steps only.
  const part = (size: string, left: string) =>
    saidOf(order({ did: 'made smaller', size, left, price: '61' }), deal({}), 'SOL', { ...m, sizeStep: '0.01' }).words;
  expect([part('0.48', '0.49'), part('0.4', '0.57')]).toEqual(['Closed half', 'Closed a part']);
});

// Catches: "0.96 SOL at –" for a fill whose price is known, while its market is still being read (seen on the beta).
it('says a known price before the market is read', () => {
  const said = saidOf(order({ did: 'opened', size: '0.96', price: '61.873', fee: '0.03' }), deal({}), 'SOL', null);
  expect(said.more).toBe('0.96 SOL at 61.873 · fee $0.03');
});

// Catches: "Fees −$0.06" over steps that say $0.03, $0.02 and $0.02, for a trade that paid $0.0535 (0.96 SOL at 0.045 %, seen on the beta).
it('says what was paid, so that the steps come to the fees and the lines to what came out', () => {
  const at = (id: string, fee: string, more: Partial<DealOrder>) => order({ id, price: '61.873', fee, ...more });
  const steps = [
    at('a', '0.026729', { did: 'opened', size: '0.96', left: '0.96' }),
    at('b', '0.013372', { did: 'made smaller', size: '0.48', left: '0.48', brings: '0.003908' }),
    at('c', '0.013364', { did: 'closed', size: '0.48', left: '0', brings: '-0.013364' }),
  ];
  const d = deal({ is: 'closed', closedAt: 1, made: '0.01728', fees: '0.053465', funding: '0', net: '-0.036185', steps });
  expect(steps.map((s) => saidOf(s, d, 'SOL', m).more.match(/fee (\S+)/)![1])).toEqual(['$0.0267', '$0.0134', '$0.0134']);
  expect(sumOf(d, null).map((x) => x.says)).toEqual(['+$0.0173', '−$0.0535', '$0.00', '−$0.0362']);
  // Cents, where they add up; more digits only where rounding would hide one.
  const one = (made: string, net: string) =>
    sumOf(deal({ is: 'closed', closedAt: 1, made, fees: '5.424', funding: '0', net }), null).map((x) => x.says);
  expect(one('120.361', '114.937')).toEqual(['+$120.36', '−$5.42', '$0.00', '+$114.94']);
  expect(one('120.364', '114.94')).toEqual(['+$120.36', '−$5.42', '$0.00', '+$114.94']);
  expect(one('120.359', '114.935')).toEqual(['+$120.36', '−$5.42', '$0.00', '+$114.94']);
  expect(one('120.355', '114.931')).toEqual(['+$120.355', '−$5.424', '$0.00', '+$114.931']);
  // While it is open too: seen on the beta as +$1.98, −$2.96 and −$11.19 over −$12.18.
  const half = deal({ made: '1.9797', fees: '11.1932', funding: '0', net: '-9.2135' });
  expect(sumOf(half, '-2.9634').map((x) => x.says)).toEqual(['+$1.9797', '−$2.9634', '−$11.1932', '$0.00', '−$12.1769']);
  const small = deal({ made: '0', fees: '0.040124', funding: '0', net: '-0.040124' });
  expect(sumOf(small, '0.1531').map((x) => x.says)).toEqual(['+$0.1531', '−$0.0401', '$0.00', '+$0.113']);
});

// Catches: adding the rounded lines changes what a trade has made by a cent after a stop closes half.
it('keeps the full result and shows the digits needed to add up to it', () => {
  const half = deal({ made: '-37.7128', fees: '1.252029', funding: '0', net: '-38.964829' });
  const rows = sumOf(half, '-37.7128');
  expect(rows.at(-1)!.value).toBe('-76.677629');
  expect(rows.map((x) => x.says)).toEqual(['−$37.7128', '−$37.7128', '−$1.252', '$0.00', '−$76.6776']);
  expect(add('0', ...rows.slice(0, -1).map((x) => x.value ?? 'not known'))).toBe(rows.at(-1)!.value);
});

// Catches: a result without its funding that reads like the whole one, for a trade whose funding the exchange only lists together with another's.
it('calls what is left without the funding by its name, and gives no result', () => {
  const over = sumOf(deal({ is: 'closed', closedAt: 1, made: '10', fees: '0.5', funding: null, net: null }), null);
  expect(over.map((x) => [x.name, x.says, x.whole ?? false])).toEqual([
    ['By its price', '+$10.00', false],
    ['Fees', '−$0.50', false],
    ['Before funding', '+$9.50', true],
    ['Funding', 'not known', false],
  ]);
  const open = deal({ made: '1.6', fees: '0.1', funding: null, net: null });
  expect(sumOf(open, '0.5').find((x) => x.whole)).toMatchObject({ name: 'Before funding', value: '2' });
  expect(sumOf(open, null).some((x) => x.whole)).toBe(false);
});

// Catches: a rest that "didn't fill" or "still waits" of a size the exchange had cut off, and a cut nobody is told of.
it('says to what the exchange cut an order, and counts its rest from there', () => {
  const said = (s: Partial<DealOrder>) => saidOf(order({ asked: { size: '7', price: '62', cutTo: '1' }, ...s }), deal({}), 'SOL', m).more;
  expect(said({ did: 'made smaller', size: '1', left: '1', price: '62', fee: '0.06' })).toBe(
    '1 SOL at 62.00 · the exchange cut it to 1 SOL · fee $0.06 · 1 SOL left',
  );
  expect(said({ did: 'made smaller', state: 'waits', size: '0.4', left: '1', price: '62' })).toContain('0.6 SOL still waits');
  expect(said({ state: 'waits' })).toBe('7 SOL at 62.00 or better · the exchange cut it to 1 SOL');
});

it('shows the collateral change apart from price, fees and funding, even before funding is known', () => {
  const closed = deal({
    is: 'closed',
    made: '-57.01',
    settlementAdjustment: '-2.849996',
    fees: '0.150004',
    funding: '0.02',
    net: '-59.99',
  });
  expect(sumOf(closed, null).map(({ name, value }) => [name, value])).toEqual([
    ['By its price', '-57.01'],
    ['Collateral adjustment', '-2.849996'],
    ['Fees', '-0.150004'],
    ['Funding', '0.02'],
    ['What came out', '-59.99'],
  ]);
  expect(sumOf({ ...closed, net: null, funding: null }, null).at(-2)).toMatchObject({ name: 'Before funding', value: '-60.01' });
});
