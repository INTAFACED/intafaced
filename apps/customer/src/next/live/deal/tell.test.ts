import type { VenueOwnAction } from '@intafaced/contracts/trade-venue-own-actions-procedures';
import { expect, it } from 'vitest';
import type { VenueFill, VenueFundingPayment } from '../../../features/trade/plain';
import type { DealExit, DealOrder } from '../../plug/deal';
import { add, dec, ZERO } from '../orders/amounts';
import { recordsOf } from '../orders/record';
import { tradesOf, walked, type Step } from '../trades-of';
import { dealOf, type Known, type Run } from './tell';

// TEST figures throughout.
const M = 'SOL-PERP';
const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 10) + minute * 60_000).toISOString();
const ms = (minute: number) => Date.parse(at(minute));
let n = 0;
const fill = (order: string, minute: number, side: 'buy' | 'sell', amount: string, before: string, price: string, made = '0') =>
  ({
    fillId: `f${(n += 1)}`,
    venueClientOrderId: order,
    symbol: M,
    side,
    amount,
    positionBefore: before,
    price,
    venueFee: '0.05',
    builderFee: '0.01',
    feeAsset: 'USDC',
    role: 'taker',
    realisedPnl: made,
    origin: 'user',
    filledAt: at(minute),
  }) as VenueFill;
type Did = VenueOwnAction['did'];
const act = (key: string, minute: number, did: Did, state: VenueOwnAction['state'] = 'accepted', why?: string): VenueOwnAction => ({
  key,
  at: at(minute),
  symbol: M,
  state,
  refusal: why ? { code: 'x', detail: why } : null,
  did,
});
const order = (id: string, side: 'buy' | 'sell', amount: string, more: Partial<Extract<Did, { what: 'order' }>['order']> = {}): Did => ({
  what: 'order',
  order: {
    venueClientOrderId: id,
    side,
    type: 'market',
    amount,
    price: '99',
    reduceOnly: false,
    trigger: null,
    parentClientOrderId: null,
    ...more,
  },
  replaces: null,
});
const stop = (id: string, price: string, parent: string | null = null) =>
  order(id, 'sell', '0', { reduceOnly: true, trigger: { price, role: 'stop_loss' }, parentClientOrderId: parent });
const known = (fills: VenueFill[], signed: VenueOwnAction[], more: Partial<Known> = {}, paid: VenueFundingPayment[] = []): Known => {
  const { ended, running } = walked(fills, paid);
  const runs: Run[] = [...ended.map((it) => ({ it, end: it.trade.closedAt })).reverse(), ...running.map((it) => ({ it, end: null }))];
  return { market: M, runs, signed, listed: [], holds: [], told: [], position: null, now: ms(60), ...more };
};

const opened = fill('0xopen', 1, 'buy', '2', '0', '60');
const half = [fill('0xhalf', 5, 'sell', '0.4', '2', '61', '0.4'), fill('0xhalf', 6, 'sell', '0.6', '1.6', '62', '1.2')];
const last = fill('0xlast', 9, 'sell', '1', '1', '63', '3');
const paid = [{ paymentId: 'p', symbol: M, amount: '-0.01', periodAt: at(8) } as VenueFundingPayment];
const signed = [
  act('lev', 0.9, { what: 'leverage', leverageBps: 50_000, marginMode: 'isolated' }),
  act('a', 1, order('0xopen', 'buy', '2')),
  act('a', 1, stop('0xstop', '55', '0xopen')),
  act('b', 3, { what: 'cancel', venueClientOrderId: '0xstop' }),
  act('c', 3.1, stop('0xstop2', '58')),
  act('d', 5, order('0xhalf', 'sell', '1', { reduceOnly: true })),
  act('e', 9, order('0xlast', 'sell', '1', { reduceOnly: true })),
  act('f', 9.1, { what: 'cancel', venueClientOrderId: '0xstop2' }),
];

// Catches: a trade that is told as closed at its half, a stop that was moved told as taken off, and figures that differ from Activity's.
it('tells one trade from its first order until it is flat, with the figures of the other lists', () => {
  const all = known([opened, ...half, last], signed, {}, paid);
  const deal = dealOf(all, '0xopen')!;
  const trade = tradesOf([opened, ...half, last], paid)[0]!;
  expect(deal).toMatchObject({ id: '0xopen', side: 'long', is: 'closed', size: '2', open: '0', net: trade.result, exit: trade.exit });
  // 4.6 by the price, 0.24 in fees, 0.01 funding.
  expect(deal).toMatchObject({ made: '4.6', fees: '0.24', funding: '-0.01', net: '4.35' });
  expect(deal.asked).toMatchObject({ kind: 'market', size: '2', price: null, stop: '55', target: null, leverage: '5' });
  expect(deal.steps.map((one) => one.what)).toEqual(['leverage', 'order', 'stop', 'stop', 'order', 'order']);
  const orders = deal.steps.filter((one): one is DealOrder => one.what === 'order');
  expect(orders.map((one) => [one.did, one.size, one.left])).toEqual([
    ['opened', '2', '2'],
    ['made smaller', '1', '1'],
    ['closed', '1', '0'],
  ]);
  const records = new Map(recordsOf([opened, ...half, last], [], () => null).map((one) => [one.id, one]));
  for (const one of orders) {
    const { size, price, brings, fee } = records.get(one.id)!;
    expect(one).toMatchObject({ size, price, brings, fee: fee.amount });
  }
  const stops = deal.steps.filter((one): one is DealExit => one.what === 'stop');
  expect(stops.map(({ from, to }) => [from, to])).toEqual([
    [null, '55'],
    ['55', '58'],
  ]);
});

// Catches: a link from a line, a part or a stop that opens nothing or another trade.
it('is one page for every order, fill, stop and target of it, and nothing for an id of somebody else', () => {
  const again = fill('0xnext', 20, 'sell', '1', '0', '64');
  const all = known([opened, ...half, last, again], signed);
  for (const id of ['0xopen', '0xhalf', '0xLAST', half[1]!.fillId, '0xstop', '0xstop2']) expect(dealOf(all, id)?.id).toBe('0xopen');
  expect(dealOf(all, '0xnext')).toMatchObject({ id: '0xnext', side: 'short', is: 'open', open: '1', size: '1' });
  expect(dealOf(all, null)?.id).toBe('0xnext');
  expect(dealOf(all, '0xsomebody')).toBeNull();
});

// Catches: silence, or "closed", after a reload in the middle of a close.
it('says that a close has no answer yet, and that it was turned down', () => {
  const mid = known(
    [opened, ...half],
    [...signed.slice(0, 6), act('e', 9, order('0xlast', 'sell', '1', { reduceOnly: true }), 'unanswered')],
  );
  const deal = dealOf(mid, '0xlast')!;
  expect(deal).toMatchObject({ id: '0xopen', is: 'open', open: '1', asks: true });
  expect(deal.steps.at(-1)).toMatchObject({ what: 'order', id: '0xlast', state: 'unanswered', size: '0', did: null });
  const no = known(
    [opened],
    [act('a', 1, order('0xopen', 'buy', '2')), act('e', 9, order('0xlast', 'sell', '2', { reduceOnly: true }), 'refused', 'Price too far')],
  );
  expect(dealOf(no, null)!.steps.at(-1)).toMatchObject({ state: 'refused', why: 'Price too far' });
});

// Catches: a trade that has no page before it fills.
it('stands from the press on: sent, waiting, or come to nothing', () => {
  const sent = [act('a', 1, order('0xopen', 'buy', '2'), 'unanswered'), act('a', 1, stop('0xstop', '55', '0xopen'), 'unanswered')];
  expect(dealOf(known([], sent), null)).toMatchObject({ id: '0xopen', is: 'sent', side: 'long', asks: true, asked: { stop: '55' } });
  const refused = [act('a', 1, order('0xopen', 'buy', '2'), 'refused', 'Not enough margin')];
  expect(dealOf(known([], refused), '0xopen')).toMatchObject({ is: 'nothing', steps: [{ state: 'refused', why: 'Not enough margin' }] });
  const held = known([], [], { holds: [{ market: M, since: ms(59), words: 'Not answered yet.', orderId: '0xopen' }] });
  expect(dealOf(held, '0xopen')).toMatchObject({ is: 'sent', side: null, asks: true });
  expect(dealOf(held, null)).toMatchObject({ is: 'sent', steps: [{ words: 'Not answered yet.' }] });
});

// Catches: two trades with one address, and the fee of the turn counted in both.
it('gives each side of a turn a page of its own', () => {
  const turn = { ...fill('0xturn', 9, 'sell', '3', '2', '61', '2'), positionBefore: '2' };
  const all = known([opened, turn], [act('a', 1, order('0xopen', 'buy', '2')), act('t', 9, order('0xturn', 'sell', '3'))]);
  const [long, short] = [dealOf(all, '0xopen')!, dealOf(all, null)!];
  expect(long).toMatchObject({ id: '0xopen', is: 'closed', side: 'long', fees: '0.1' });
  expect(short).toMatchObject({ id: '0xturn', is: 'open', side: 'short', open: '1', fees: '0.02' });
  expect(dealOf(all, long.id)!.id).toBe(long.id);
  expect(dealOf(all, short.id)!.id).toBe(short.id);
});

// Catches: a stop that somebody took away and that still reads as standing.
it('says when a stop was taken away or moved in its place', () => {
  const all = known(
    [opened],
    [
      act('a', 1, order('0xopen', 'buy', '2')),
      act('a', 1, stop('0xstop', '55', '0xopen')),
      act('m', 4, { what: 'move trigger', venueClientOrderId: '0xstop', price: '57' }),
      act('m2', 5, { what: 'move trigger', venueClientOrderId: '0xstop', price: '99' }, 'refused', 'Above the price'),
      act('b', 8, { what: 'cancel', venueClientOrderId: '0xstop' }),
      act('g', 9, { what: 'margin', direction: 'remove', amount: '5' }),
    ],
  );
  const steps = dealOf(all, null)!.steps;
  expect(steps.slice(1).map((one) => ('to' in one ? [one.from, one.to, one.state] : one.what))).toEqual([
    [null, '55', 'done'],
    ['55', '57', 'done'],
    ['57', '99', 'refused'],
    ['57', null, 'done'],
    'margin',
  ]);
});

// Catches: "Stop none" for a trade that was opened with one, while what was signed can't be read and only the exchange's list tells of the order (seen on the beta).
it('says that a stop isn’t known, and not that there was none, where nobody lists what went with the order', () => {
  const listed = [
    { order: { id: '0xopen', at: ms(1), side: 'buy', size: '2', price: null, closesOnly: false, market: M }, state: 'filled' },
  ] as Partial<Known['listed'][number]>[] as Known['listed'];
  expect(dealOf(known([opened], [], { listed }), null)!.asked).toMatchObject({ size: '2', stop: null, partly: true });
  expect(dealOf(known([opened], [act('a', 1, order('0xopen', 'buy', '2'))]), null)!.asked).not.toHaveProperty('partly');
});

// Catches: an order the exchange cut to what was open, told as asked for in that size, or as if the part it cut off still waited.
it('keeps what a cut order was sent for beside what the exchange cut it to', () => {
  const at = { at: ms(5), side: 'sell', price: '62', closesOnly: true, market: M } as const;
  const listed = [
    { order: { ...at, id: '0xhalf', size: '1', sent: '7', filled: '1' }, state: 'filled' },
    { order: { ...at, id: '0xrest', size: '1', sent: '3', filled: '0' }, state: 'waits' },
  ] as Partial<Known['listed'][number]>[] as Known['listed'];
  const steps = dealOf(known([opened, ...half], [], { listed }), null)!.steps.filter((one): one is DealOrder => one.what === 'order');
  expect(steps.map((one) => [one.id, one.state, one.size, one.asked?.size, one.asked?.cutTo])).toEqual([
    ['0xopen', 'done', '2', undefined, undefined],
    ['0xhalf', 'done', '1', '7', '1'],
    ['0xrest', 'waits', '0', '3', '1'],
  ]);
});

// Catches: DealOrder.brings subtracting a non-dollar fee (such as HYPE) from USD realised PnL, diverging from OrderRecord.brings.
it('sets DealOrder.brings to null on closing orders with a non-zero non-dollar fee, matching OrderRecord.brings', () => {
  const stepOf = (f: VenueFill, adds: boolean): Step => ({
    fill: f,
    at: Date.parse(f.filledAt),
    amount: dec(f.amount)!,
    before: dec(f.positionBefore)!,
    price: dec(f.price)!,
    adds,
    fee: add(dec(f.venueFee) ?? ZERO, dec(f.builderFee) ?? ZERO),
    made: adds ? null : dec(f.realisedPnl),
  });
  const openFill = fill('0xopen', 1, 'buy', '5', '0', '60');
  const hypeClose = { ...fill('0xhype', 2, 'sell', '1', '5', '61', '1'), venueFee: '0.05', builderFee: '0', feeAsset: 'HYPE' };
  const hypeRebate = { ...fill('0xrebate', 3, 'sell', '1', '4', '61', '1'), venueFee: '-0.02', builderFee: '0', feeAsset: 'HYPE' };
  const hypeCancel1 = { ...fill('0xcancel', 4, 'sell', '0.5', '3', '61', '0.5'), venueFee: '0.05', builderFee: '0', feeAsset: 'HYPE' };
  const hypeCancel2 = { ...fill('0xcancel', 5, 'sell', '0.5', '2.5', '61', '0.5'), venueFee: '-0.05', builderFee: '0', feeAsset: 'HYPE' };
  const hypeZero = { ...fill('0xzero', 6, 'sell', '1', '2', '61', '1'), venueFee: '0', builderFee: '0', feeAsset: 'HYPE' };
  const usdcPerp = { ...fill('0xusdcperp', 7, 'sell', '0.5', '1', '61', '1'), venueFee: '0.06', builderFee: '0', feeAsset: 'USDC-PERP' };
  const allFills = [openFill, hypeClose, hypeRebate, hypeCancel1, hypeCancel2, hypeZero, usdcPerp];
  const run: Run = {
    it: {
      market: M,
      side: 'long',
      closed: dec('5')!,
      fees: ZERO,
      funding: ZERO,
      steps: allFills.map((one, i) => stepOf(one, i === 0)),
    },
    end: null,
  };
  const deal = dealOf({ market: M, runs: [run], signed: [], listed: [], holds: [], told: [], position: null, now: ms(60) }, '0xopen')!;
  const orders = new Map(deal.steps.filter((one): one is DealOrder => one.what === 'order').map((one) => [one.id, one]));
  const records = new Map(recordsOf(allFills, [], () => null).map((one) => [one.id, one]));

  expect(orders.get('0xhype')?.brings).toBeNull();
  expect(orders.get('0xrebate')?.brings).toBeNull();
  expect(orders.get('0xcancel')?.brings).toBeNull();
  expect(orders.get('0xzero')?.brings).toBe('1');
  expect(orders.get('0xusdcperp')?.brings).toBe('0.94');
  for (const id of ['0xopen', '0xhype', '0xrebate', '0xcancel', '0xzero', '0xusdcperp']) {
    expect(orders.get(id)?.brings).toBe(records.get(id)?.brings);
  }
});
