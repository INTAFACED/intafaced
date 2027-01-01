// @vitest-environment node
import { expect, it } from 'vitest';
import { priceStepOf } from '../../../features/trade/plain';
import { abs, add, cmp, div, mul, round, sub, toStep } from '../../base/dec';
import { losesAt, reviewStop } from '../../base/exits';
import { lossStop } from '../../base/loss';
import type { Draft, Side } from '../../plug';
import { exchange, OWNER } from './exchange.testkit';
import type { Facts } from './facts';
import { judgeOpen } from './rules';

// All perpetual names and size decimals in venue-hyperliquid's TEST liquidation-positions and
// frozen derivatives recordings. Use their entry or mark as a starting point, then vary the trade.
const markets = [
  ['SOL', 2, '63.287'],
  ['BTC', 5, '51603'],
  ['ETH', 4, '1658.3'],
  ['BNB', 3, '493.37'],
  ['AVAX', 2, '6.3842'],
  ['AAVE', 2, '86.812'],
  ['SUI', 1, '0.69322'],
  ['ADA', 0, '0.14391'],
  ['NEAR', 1, '3.42403'],
  ['HBAR', 0, '0.052051'],
  ['XLM', 0, '0.1221'],
  ['HYPE', 2, '91.859'],
  ['DOGE', 0, '0.055108'],
  ['PUMP', 0, '0.00258'],
  ['ASTER', 0, '0.49626'],
  ['APT', 2, '0.3829'],
  ['ATOM', 2, '1.1168'],
] as const;
const known = <T>(value: T) => ({ known: true as const, value });
const unread = { known: false } as const;
const step = (n: number) => (n ? '0.' + '0'.repeat(n - 1) + '1' : '1');
function facts([coin, decimals, mark]: (typeof markets)[number], free = '1000000', taker = '4.5'): Facts {
  const symbol = coin + '-PERP';
  return {
    owner: OWNER,
    at: 1,
    saidAt: 1,
    owed: [],
    status: {
      enabled: true,
      available: true,
      test: true,
      chainId: null,
      venue: { id: 'sim', displayName: 'TEST', proofLevel: 'simulator' },
      builder: { address: OWNER, feeBps: '1' },
      exitsWithEntry: true,
      closeSlippageBps: 1000,
    },
    market: {
      symbol,
      kind: 'perpetual',
      quoteAsset: 'USDC',
      status: 'trading',
      baseAsset: coin,
      listedBy: unread,
      oracleRule: unread,
      markRule: unread,
      tradingHours: unread,
      feed: unread,
      session: unread,
      funding: unread,
      contractSize: unread,
      tickSize: step(6 - decimals),
      priceSignificantFigures: 5,
      lotSize: step(decimals),
      minOrderNotional: '10',
      orderTypes: ['market', 'limit'],
      timeInForce: ['GTC', 'IOC'],
      triggerSources: ['mark'],
      marginModes: ['cross'],
      maxLeverageBps: 100000,
      marginTiers: known([{ fromNotional: '0', maxLeverageBps: 100000, maintenanceRate: '0.05', maintenanceDeduction: '0' }]),
      mark: known(mark),
      takerFeeBps: known(taker),
      makerFeeBps: known('1.5'),
    },
    best: { symbol, bid: mark, ask: mark },
    capBps: '50',
    leverage: { symbol, leverageBps: 20000, marginMode: 'cross' },
    positions: [],
    orders: [],
    summary: {
      asset: 'USDC' as NonNullable<Facts['summary']>['asset'],
      maintenanceMargin: '0',
      marginRatio: unread,
      equity: free,
      free,
      usedMargin: '0',
      crossAvailable: known(free),
    },
    feeAllowed: true,
    stopsAllowed: true,
    ownRule: null,
  };
}
const trade = (market: string, side: Side, stop: string, amount: string): Extract<Draft, { do: 'open' }> => ({
  do: 'open',
  market,
  side,
  stop,
  kind: 'market',
  size: { in: 'risk', amount },
  target: 'none',
});

/** 10,000 orders from one seed. */
function typeLosses() {
  let seed = 767;
  const pick = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const read = new Map<string, { f: Facts; rate: string }>();
  return Array.from({ length: 10000 }, (_, i) => {
    const row = markets[i % markets.length]!;
    const mark = row[2],
      side = i % 2 ? 'long' : 'short',
      taker = div(String(20 + pick(80)), '10', 'floor');
    const key = `${row[0]} ${taker}`;
    let terms = read.get(key);
    if (!terms) read.set(key, (terms = { f: facts(row, '1000000', taker), rate: div(add(taker, '1'), '10000', 'ceil') }));
    const { f, rate } = terms;
    const amount = div(String(300 + pick(100000)), '100', 'floor');
    const range = mul(mark, div(String(50 + pick(950)), '10000', 'floor'), 'floor');
    const stop = lossStop(
      { priceStep: (at) => priceStepOf(f.market, at) },
      { mark, high24h: add(mark, range), low24h: sub(mark, range) },
      mark,
      side,
      '2',
    )!;
    const draft = trade(f.market.symbol, side, stop, amount);
    if (pick(2)) {
      draft.kind = 'limit';
      draft.price = toStep(mark, priceStepOf(f.market, mark), side === 'long' ? 'floor' : 'ceil');
    }
    return { f, rate, amount, stop, draft };
  });
}

// Catches: sizing from the mark or rounding up a lot, forgetting either fee, sending the worse fill as the trigger.
it('keeps the loss within the typed cents for 10,000 orders, from the worst price each may get in at', () => {
  for (const [i, { f, rate, amount, stop, draft }] of typeLosses().entries()) {
    const { order, preview, problems } = judgeOpen(draft, f);
    if (!order || !preview.stopReach || preview.stopReach.forced) throw Error(JSON.stringify({ i, draft, problems }));
    if (order.exits.length !== 1 || order.exits[0]?.[0] !== 'stop_loss' || order.exits[0][1] !== stop) throw Error('Wrong trigger ' + i);
    const fee = (px: string) => mul(mul(order.size, px, 'ceil'), rate, 'ceil');
    const lost = add(mul(order.size, abs(sub(order.price, stop)), 'ceil'), fee(order.price), fee(stop));
    if (cmp(lost, mul(amount, '0.8', 'ceil')) < 0) throw Error(JSON.stringify({ i, draft, lost }));
    if (cmp(round(lost, 2, 'ceil'), amount) > 0) throw Error(JSON.stringify({ i, draft, lost }));
  }
});

// Catches: replacing an unread range with a fixed distance, or a refusal with an unprotected order.
it('needs a range, exit terms, enough margin and a stop before liquidation', () => {
  const m = { priceStep: () => '0.01' };
  const q = { mark: '100', high24h: '104', low24h: '98' };
  expect(lossStop(m, q, '100', 'long', '2')).toBe('97');
  expect(lossStop(m, { ...q, high24h: '110' }, '100', 'short', '2')).toBe('106');
  expect(lossStop(m, { ...q, high24h: null }, '100', 'long', '2')).toBeNull();
  const row = markets[1],
    f = facts(row),
    d = trade('BTC-PERP', 'long', '49500', '50');
  const rejects = (draft: typeof d, facts: Facts, code: string) => {
    const result = judgeOpen(draft, facts);
    expect(result.order).toBeNull();
    expect(result.problems.map((p) => p.code)).toContain(code);
  };
  rejects(trade(d.market, d.side, d.stop, '0.01'), f, 'trade.risk_size.below_minimum');
  rejects(d, facts(row, '1'), 'next.margin_short');
  rejects({ ...d, stop: 'none' }, f, 'next.risk_needs_stop');
  rejects(d, { ...f, status: { ...f.status, closeSlippageBps: 0 } }, 'next.stop_range_unread');
  rejects(d, { ...f, market: { ...f.market, takerFeeBps: unread } }, 'trade.risk_size.fee_unpublished');
  rejects(
    { ...d, stop: '1000', marginMode: 'isolated' },
    { ...f, market: { ...f.market, marginModes: ['isolated'] } },
    'next.stop_past_liquidation',
  );
});

// Catches: sending the same review twice or placing a separate stop after the entry.
it('reviews a single stop and double confirmation opens just once', async () => {
  const x = exchange();
  x.alone('BTC-PERP', '10000');
  const tab = x.tab();
  const d = trade('BTC-PERP', 'long', '49500', '50');
  const reviewed = await tab.review(d);
  if ('refused' in reviewed) throw Error(reviewed.words);
  expect(reviewed.words).toContain('If the price leaps past it, it may fill down to');
  expect(x.took).toHaveLength(0);
  const [result] = await Promise.all([tab.send(reviewed), tab.send(reviewed)]);
  expect(result.result).toBe('accepted');
  expect(x.took).toHaveLength(1);
  expect(x.resting()).toMatchObject([{ remaining: reviewed.preview.size, trigger: { role: 'stop_loss', price: d.stop } }]);
});

// Catches: approving a fixed number of lots after the cost of closing them has gone up.
it('refuses before sending if the reviewed lots no longer fit the loss', async () => {
  const x = exchange();
  x.alone('BTC-PERP', '10000');
  const tab = x.tab();
  const reviewed = await tab.review(trade('BTC-PERP', 'long', '49500', '500'));
  if ('refused' in reviewed) throw Error(reviewed.words);
  x.state.taker = '20';
  const answer = await tab.send(reviewed);
  expect(answer.result).toBe('refused');
  expect(x.took).toHaveLength(0);
});

// TEST snapshots of public testnet depth. Replay the actual lots independently at each price, including the two taker fees and both builder fees.
// Catches: one typed risk that gives another size on the desk than on Home, or a size that only keeps its word if the book stays as it is.
it.each([
  { row: markets[1], side: 'long', stop: '48800', levels: [['49813', '0.6017']] },
  {
    row: markets[2],
    side: 'short',
    stop: '1618',
    levels: [
      ['1584.4', '0.0561'],
      ['1584.3', '18.9068'],
    ],
  },
  {
    row: markets[7],
    side: 'long',
    stop: '0.12756',
    levels: [
      ['0.13056', '197'],
      ['0.1306', '2183'],
      ['0.13076', '10526'],
      ['0.13102', '10337'],
    ],
  },
  {
    row: markets[8],
    side: 'short',
    stop: '2.3025',
    levels: [
      ['2.2525', '183.2'],
      ['2.2498', '603.4'],
      ['2.2467', '622.6'],
    ],
  },
] as const)(
  'sizes $row.0 $side the same whatever the book shows, and no fill up to the limit loses more',
  ({ row, side, stop, levels }) => {
    const top = levels[0][0];
    const from = facts(row);
    const f = { ...from, market: { ...from.market, mark: known(top) }, best: { symbol: from.market.symbol, bid: top, ask: top } };
    const draft = trade(f.market.symbol, side, stop, '50');
    const depth = levels.map(([price, size]) => ({ price, size }));
    const { order, problems } = judgeOpen(draft, f, side === 'long' ? { bids: [], asks: depth } : { bids: depth, asks: [] });
    if (!order) throw Error(JSON.stringify(problems));
    for (const book of [undefined, { bids: [], asks: [] }]) expect(judgeOpen(draft, f, book).order?.size).toBe(order.size);
    const loses = (size: string, paid: string) => {
      const closed = mul(size, stop, 'ceil');
      return add(abs(sub(paid, closed)), mul(add(paid, closed), '0.00055', 'ceil'));
    };
    let left: string = order.size,
      paid = '0';
    for (const [price, available] of levels) {
      const amount = cmp(left, available) > 0 ? available : left;
      paid = add(paid, mul(amount, price, 'ceil'));
      left = sub(left, amount);
    }
    expect(left).toBe('0');
    expect(cmp(loses(order.size, paid), '50')).toBeLessThanOrEqual(0);
    const worst = (size: string) => loses(size, mul(size, order.price, 'ceil'));
    expect(cmp(worst(order.size), '50')).toBeLessThanOrEqual(0);
    expect(cmp(worst(add(order.size, f.market.lotSize)), '50')).toBeGreaterThan(0);
    expect(order.exits).toEqual([['stop_loss', stop]]);
  },
);

it('leads with the typed risk, shows the loss at the current price beside it, rechecks fees, and sends the reviewed lots with just one stop', async () => {
  const x = exchange();
  x.alone('BTC-PERP', '10000');
  const tab = x.tab({ depth: () => ({ bids: [], asks: [{ price: '50001', size: '1' }] }) });
  const draft = trade('BTC-PERP', 'long', '49500', '50');
  const before = await tab.review(draft);
  if ('refused' in before) throw Error(before.words);
  const unread = await x.tab({ depth: () => null }).review(draft);
  if ('refused' in unread) throw Error(unread.words);
  expect(unread.preview.size).toBe(before.preview.size);
  expect(before.words).toContain('if the order gets in at 50,001');
  const v = before.preview;
  const loss = reviewStop(before.draft, v);
  // Catches: −$11.20 on the phone's ticket and −$10.70 in the review it opens (seen on a walk).
  expect(losesAt(before.draft, v)).toBe(loss.makes);
  expect(loss.makes).toBe(v.ifStop);
  expect(cmp(abs(loss.makes!), '50')).toBeLessThanOrEqual(0);
  expect(loss.other).toMatchObject({ price: v.price, makes: v.filled!.ifStop });
  x.state.taker = '20';
  expect((await tab.send(before)).result).toBe('refused');
  expect(x.took).toHaveLength(0);
  const reviewed = await tab.review(draft);
  if ('refused' in reviewed) throw Error(reviewed.words);
  const [result] = await Promise.all([tab.send(reviewed), tab.send(reviewed)]);
  expect(result.result).toBe('accepted');
  expect(x.took).toHaveLength(1);
  expect(x.resting()).toMatchObject([{ remaining: reviewed.preview.size, trigger: { role: 'stop_loss', price: draft.stop } }]);
});
