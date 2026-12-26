import { expect, it } from 'vitest';
import { add, mul, sub } from '../../base/dec';
import type {
  ReplayFrame,
  ReplayFutureOutcome,
  ReplayHeld,
  ReplayPosition,
  ReplayRunResult,
  ReplayScenarioPublic,
  ReplayStepMarks,
} from '../../plug/replay';
import {
  cents,
  displayedChange,
  fillTotals,
  heldRows,
  lostInThem,
  marketRows,
  receiptView,
  stepBreakdown,
  theTrades,
  tradedInThem,
  visibleStepMarkets,
} from './receipt';

// A one-cent chart mismatch and a one-cent public rebate mismatch both appeared on the recorded walkthrough.
it('subtracts the same displayed balances on the chart and labels the cent left by a rebate', () => {
  expect(displayedChange('41542.5154', '41575.693')).toBe('-33.17');
  expect(fillTotals('-565.386', '-1.874')).toEqual({ gross: '-565.39', paid: '-1.87', net: '-563.51', adjustment: '0.01' });
});

// Catches: an offer that names another sum than the result it leads to, by a cent of rounding, and a gain that is offered as a loss.
it('says of the trades the very sum that the result says of doing nothing', () => {
  const held = { trades: 9, startMs: 0, endMs: 600_000, traded: '-33.2', closing: null, each: [], way: [] };
  expect(lostInThem({ ...held, from: '41575.693', to: '41542.5154' })).toBe('33.17');
  expect(lostInThem({ ...held, from: '100', to: '100.004', traded: '0.004' })).toBeNull();
  expect(lostInThem({ ...held, from: '100', to: '101', traded: '1' })).toBeNull();
  expect(lostInThem(null)).toBeNull();
});

// Catches: "its trades lost $1,623.54" about an account that lost $3,790.97, because it traded in the middle (a lent one on the beta, 27 Dec 2026).
it('says that the sum is of trades left alone where the account itself came out elsewhere, or nobody knows where', () => {
  const held = { trades: 4, startMs: 0, endMs: 600_000, closing: null, each: [], way: [], from: '91260.584', to: '89637.048' };
  expect(lostInThem({ ...held, traded: '-3790.969688' })).toBe('1623.53');
  expect(theTrades({ ...held, traded: '-3790.969688' }, 'Its')).toBe('Left alone, its 4 trades');
  expect(theTrades({ ...held, traded: null }, 'your')).toBe('left alone, your 4 trades');
  expect(theTrades({ ...held, traded: '-1623.53605' }, 'Its')).toBe('Its 4 trades');
  // What the trader came to is said either way: one that held on lost what doing nothing loses, to the cent.
  expect(tradedInThem({ ...held, traded: '-3790.969688' })).toBe('-3790.969688');
  expect(tradedInThem({ ...held, traded: '-1623.53605' })).toBe('-1623.53');
  expect(tradedInThem({ ...held, traded: null })).toBeNull();
});

// Catches: rows under "its 3 trades lost $1,000.01" that come to another sum, a trade that is left out without a word, and an answer given away to
// somebody who is still asked what they would do.
it('lists what the account held so that the lines come to its loss, and tells what each did only once somebody has decided', () => {
  const of = (symbol: string, size: string, markPrice: string): ReplayPosition => ({
    symbol,
    side: 'long',
    size,
    entryPrice: markPrice,
    markPrice,
    margin: '1',
    leverage: 10,
    marginMode: 'cross',
    unrealisedPnl: '0',
    liquidationPrice: null,
  });
  const held: ReplayHeld = {
    trades: 3,
    startMs: 0,
    endMs: 600_000,
    traded: null,
    closing: null,
    way: [],
    from: '5000',
    to: '3999.991',
    each: [
      { of: of('SOL-PERP', '10', '60.5'), made: '-99.996' },
      { of: of('BTC-PERP', '0.1', '49000'), made: '-900.004' },
      { of: of('ETH-PERP', '1', '1500'), made: '0.5' },
    ],
  };
  const lines = (made: boolean, most: number, one = held) => heldRows(one, made, most).map((row) => [row.name, row.size, row.sum]);
  expect(lines(true, 5)).toEqual([
    ['BTC-PERP', '0.1', '-900'],
    ['SOL-PERP', '10', '-100'],
    ['ETH-PERP', '1', '0.5'],
    ['Fees, funding and the rest', null, '-0.51'],
  ]);
  expect(lines(true, 2)).toEqual([
    ['BTC-PERP', '0.1', '-900'],
    ['2 more', null, '-99.5'],
    ['Fees, funding and the rest', null, '-0.51'],
  ]);
  expect(lines(false, 5)).toEqual([
    ['BTC-PERP', '0.1', '4900'],
    ['ETH-PERP', '1', '1500'],
    ['SOL-PERP', '10', '605'],
  ]);
  // Nobody knows about one of them: then none is told, and nothing is put down to fees.
  const unknown = { ...held, each: [{ ...held.each[0]!, made: null }, held.each[1]!] };
  expect(lines(true, 5, unknown).map((row) => row[2])).toEqual([null, null]);
});

// Catches: the receipt passing a wrong row or column just because the net difference matches.
it('requires all displayed operands and both ending balances to reconcile', () => {
  const startEquity = '10814965.60';
  function outcome(endEquity: string, change: string, pricePnl: string, feesTotal: string): ReplayFutureOutcome {
    return {
      label: '',
      refused: null,
      startEquity,
      endEquity,
      change,
      breakdown: { pricePnl, feesTotal, fundingTotal: '0', liquidationPnl: '0' },
      endPositions: [],
      events: [],
      frames: [],
    };
  }
  const line = (key: string, centsVal: string, amount: string) => ({ key, label: key, detail: '', amount, cents: centsVal });
  const result: ReplayRunResult = {
    scenarioId: 'amounts',
    startMs: 0,
    endMs: 600000,
    startEquity,
    revealedCandles: [],
    stepMarks: [],
    baseline: outcome('10811672.806', '-3292.794', '-3292.794', '0'),
    changed: outcome('10810887.7098', '-4077.8902', '-28.4951', '-4049.3951'),
    difference: '-785.0962',
    differenceCents: '-785.10',
    identical: false,
    actualEvents: [],
    gaps: [],
    receipt: [line('price', '3264.29', '3264.2989'), line('fees', '-4049.40', '-4049.3951'), line('rounding', '0.01', '0')],
  };
  const receipt = receiptView(result);
  const portfolio = {
    ...result,
    priceByMarket: [
      { symbol: 'small', pricePnlA: '0.004', pricePnlB: '0' },
      { symbol: 'large', pricePnlA: '-3292.798', pricePnlB: '-28.4951' },
    ],
  };
  expect(receiptView(portfolio).verified).toBe(true);
  expect(marketRows(portfolio)?.map((r) => [r.symbol, r.diff])).toEqual([
    ['large', '3264.3'],
    ['small', '0'],
    ['', '-0.01'],
  ]);
  expect(receiptView({ ...portfolio, priceByMarket: portfolio.priceByMarket.slice(1) }).verified).toBe(false);
  expect(receipt.verified).toBe(true);
  expect(receipt.rows.map((r) => [r.a, r.b])).toEqual([
    ['-3292.79', '-28.5'],
    ['0', '-4049.4'],
    ['0', '0.01'],
  ]);
  expect(
    receiptView({ ...result, receipt: [line('price', '3264.30', '3264.2989'), line('fees', '-4049.40', '-4049.3951')] }).verified,
  ).toBe(false);
  expect(receiptView({ ...result, changed: { ...result.changed, endEquity: '10810887.73' } }).verified).toBe(false);
});

// Catches: race frame market rows disagreeing with size × price movement or failing to sum with fees + rounding to the hero figure.
it('reconciles every race step across visible markets, hidden rollup, fees and rounding to the cent', () => {
  const startMs = 1_766_648_700_000;
  const specs = [
    {
      symbol: 'BTC-PERP',
      side: 'short' as const,
      size: '257.07',
      entry: '47148.8',
      mark0: '49507',
      closePx: '49508',
      fee: '5727.4',
      moves: ['0', '180', '475', '614'],
    },
    {
      symbol: 'ETH-PERP',
      side: 'short' as const,
      size: '2917.85',
      entry: '1561.7',
      mark0: '1566.7',
      closePx: '1566.8',
      fee: '685.1',
      moves: ['0', '6.2', '12.7', '15.6'],
    },
    {
      symbol: 'SOL-PERP',
      side: 'short' as const,
      size: '51593.6',
      entry: '60.828',
      mark0: '61.388',
      closePx: '61.389',
      fee: '240.0',
      moves: ['0', '0.21', '0.42', '0.576'],
    },
    {
      symbol: 'ZEC-PERP',
      side: 'short' as const,
      size: '698.17',
      entry: '756.46',
      mark0: '804.60',
      closePx: '804.61',
      fee: '80.5',
      moves: ['0', '5.1', '9.6', '13.73'],
    },
    {
      symbol: 'NEAR-PERP',
      side: 'short' as const,
      size: '331144.1',
      entry: '2.2246',
      mark0: '2.2584',
      closePx: '2.2585',
      fee: '55.1',
      moves: ['0', '0.008', '0.017', '0.0241'],
    },
    {
      symbol: 'XRP-PERP',
      side: 'short' as const,
      size: '790774',
      entry: '0.77144',
      mark0: '0.81427',
      closePx: '0.81428',
      fee: '33.0',
      moves: ['0', '0.002', '0.0045', '0.00608'],
    },
    {
      symbol: 'HYPE-PERP',
      side: 'long' as const,
      size: '3379.65',
      entry: '67.784',
      mark0: '70.01',
      closePx: '70.01',
      fee: '15.0',
      moves: ['0', '0.11', '0.28', '0.368'],
    },
    {
      symbol: 'AAVE-PERP',
      side: 'short' as const,
      size: '887.91',
      entry: '94.0',
      mark0: '95.170',
      closePx: '95.171',
      fee: '8.0',
      moves: ['0', '0.3', '0.6', '0.865'],
    },
    {
      symbol: 'DOGE-PERP',
      side: 'short' as const,
      size: '1096169',
      entry: '0.049',
      mark0: '0.05018',
      closePx: '0.050181',
      fee: '4.5',
      moves: ['0', '0.00015', '0.00032', '0.000479'],
    },
    {
      symbol: 'WLD-PERP',
      side: 'short' as const,
      size: '157355.8',
      entry: '0.258',
      mark0: '0.26262',
      closePx: '0.26263',
      fee: '2.5',
      moves: ['0', '0.0008', '0.0017', '0.00251'],
    },
  ];

  const startCash = '11459266.45';
  const posAt = (spec: (typeof specs)[number], mark: string): ReplayPosition => {
    const dir = spec.side === 'long' ? sub(mark, spec.entry) : sub(spec.entry, mark);
    return {
      symbol: spec.symbol,
      side: spec.side,
      size: spec.size,
      entryPrice: spec.entry,
      markPrice: mark,
      margin: '1000',
      leverage: 20,
      marginMode: 'cross',
      unrealisedPnl: mul(spec.size, dir, 'half-up'),
      liquidationPrice: null,
    };
  };

  const startPositions = specs.map((s) => posAt(s, s.mark0));
  const startOpen = startPositions.reduce((acc, p) => add(acc, p.unrealisedPnl), '0');
  const startEquity = add(startCash, startOpen);

  const framesA: ReplayFrame[] = [];
  const framesB: ReplayFrame[] = [];
  const stepMarks: ReplayStepMarks[] = [];

  // Close all positions at step 0 in future B at closePx with fees
  let realisedB = '0';
  let feesB = '0';
  const closeEventsB = specs.map((s) => {
    const dir = s.side === 'long' ? sub(s.closePx, s.entry) : sub(s.entry, s.closePx);
    const realised = mul(s.size, dir, 'half-up');
    realisedB = add(realisedB, realised);
    feesB = add(feesB, s.fee);
    return {
      atMs: startMs,
      symbol: s.symbol,
      what: 'fill' as const,
      side: s.side === 'short' ? ('buy' as const) : ('sell' as const),
      size: s.size,
      price: s.closePx,
      fee: s.fee,
      realisedPnl: realised,
      words: `Closed ${s.symbol}`,
    };
  });
  const endCashB = sub(add(startCash, realisedB), feesB);

  for (let step = 0; step < 4; step += 1) {
    const atMs = startMs + step * 180_000;
    const marks = specs.map((s) => ({ symbol: s.symbol, markPrice: add(s.mark0, s.moves[step]!) }));
    stepMarks.push({ atMs, marks });

    const positionsA = specs.map((s, i) => posAt(s, marks[i]!.markPrice));
    const openA = positionsA.reduce((acc, p) => add(acc, p.unrealisedPnl), '0');
    framesA.push({ atMs, equity: add(startCash, openA), openProfit: openA, cash: startCash, positions: positionsA, events: [] });
    framesB.push({ atMs, equity: endCashB, openProfit: '0', cash: endCashB, positions: [], events: step === 0 ? closeEventsB : [] });
  }

  const scenario: ReplayScenarioPublic = {
    id: 'ten-markets',
    title: 'Ten markets',
    subtitle: '25 Dec 2026, 07:45 UTC',
    source: 'address',
    address: '0x0000000000000000000000000000000000000001',
    startMs,
    endMs: startMs + 600_000,
    primaryMarket: 'BTC-PERP',
    markets: [],
    leadCandles: [],
    startEquity,
    startCash,
    free: startCash,
    marginUsed: '10000',
    openProfit: startOpen,
    makerFeeBps: '1.5',
    takerFeeBps: '4.5',
    positions: startPositions,
    orders: [],
    gaps: [],
  };

  const result: ReplayRunResult = {
    scenarioId: scenario.id,
    startMs,
    endMs: startMs + 600_000,
    startEquity,
    revealedCandles: [],
    stepMarks,
    baseline: {
      label: 'Do nothing',
      refused: null,
      startEquity,
      endEquity: framesA.at(-1)!.equity,
      change: sub(framesA.at(-1)!.equity, startEquity),
      breakdown: { pricePnl: '0', liquidationPnl: '0', feesTotal: '0', fundingTotal: '0' },
      endPositions: framesA.at(-1)!.positions,
      events: [],
      frames: framesA,
    },
    changed: {
      label: 'Close everything',
      refused: null,
      startEquity,
      endEquity: endCashB,
      change: sub(endCashB, startEquity),
      breakdown: { pricePnl: '0', liquidationPnl: '0', feesTotal: sub('0', feesB), fundingTotal: '0' },
      endPositions: [],
      events: closeEventsB,
      frames: framesB,
    },
    difference: sub(endCashB, framesA.at(-1)!.equity),
    differenceCents: displayedChange(endCashB, framesA.at(-1)!.equity),
    receipt: [],
    identical: false,
    actualEvents: [],
    gaps: [],
  };

  for (let step = 0; step < 4; step += 1) {
    const bd = stepBreakdown(result, scenario, step);
    const { shown, hiddenCount, hiddenDiff } = visibleStepMarkets(bd.markets, 7);
    expect(shown).toHaveLength(6);
    expect(hiddenCount).toBe(4);

    // Every visible row + hidden markets rollup + fees + liquidation + funding + rounding equals the large hero figure to the cent.
    const shownSum = shown.reduce((sum, m) => add(sum, m.diff), '0');
    expect(add(shownSum, hiddenDiff, bd.feesDiff, bd.liquidationDiff, bd.fundingDiff, bd.rounding)).toBe(bd.heroDiff);

    // Every market row equals exact size × price movement from closePx to current mark.
    for (const s of specs) {
      const row = bd.markets.find((m) => m.symbol === s.symbol)!;
      const mark = add(s.mark0, s.moves[step]!);
      const expectedA = cents(mul(s.size, s.side === 'long' ? sub(mark, s.mark0) : sub(s.mark0, mark), 'half-up'));
      const expectedB = cents(mul(s.size, s.side === 'long' ? sub(s.closePx, s.mark0) : sub(s.mark0, s.closePx), 'half-up'));
      expect(row.a).toBe(expectedA);
      expect(row.b).toBe(expectedB);
      expect(row.diff).toBe(sub(expectedB, expectedA));
    }
  }
});
