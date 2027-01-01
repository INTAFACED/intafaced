import { describe, expect, it, vi } from 'vitest';
import { add, formatAmount, mul, sub, ZERO } from '@intafaced/ledger-client/money';
import type { RealAccount, RealFill, RealList, RealRecord } from '@intafaced/address-reader';
import { MarketReaderError } from '@intafaced/market-reader';
import type { ReplayDecision } from '@intafaced/venue-contracts';
import type { ListedCoin } from '../market.js';
import { a, fillsOf, money, openOf, order, person, positionOf, send, world } from '../practice.testkit.js';
import { buildScenarioFromAddress, rankPortfolioDrops, worstWindow } from './from-address.js';
import type { PublicReads } from '../venue.js';
import { buildPublicScenario, buildReceipt, describeDecision, runTwinFutures } from './run.js';
import { BTC_ETH_COINS, buildRecordedScenarios } from './scenarios.js';
import { buildStepsFromCandles, roundToCent, TEN_MINUTES_MS, type ReplayScenarioInternal } from './types.js';

const SCOPE_A = 'owner:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SCOPE_B = 'owner:0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PUBLIC = '0x1234567890abcdef1234567890abcdef12345678';

describe('ten-minute twin-future replay', () => {
  // Catches: a valid headline masking a one-cent error in a row or a displayed column.
  it('subtracts the displayed cells and discloses the remainder in each column', () => {
    const side = (price: string, fee: string) => {
      const change = add(a(price), a(fee));
      return {
        label: 'Rounding example',
        refused: null,
        endPositions: [],
        events: [],
        frames: [],
        startEquity: a('10814965.60'),
        endEquity: add(a('10814965.60'), change),
        change,
        breakdown: { pricePnl: a(price), feesTotal: a(fee), fundingTotal: ZERO, liquidationPnl: ZERO },
      };
    };
    const result = buildReceipt(side('-3292.794', '0'), side('-28.4951', '-4049.3951'));
    expect(result.receipt.map((r) => [r.key, formatAmount(r.cents)])).toEqual([
      ['price', '3264.29'],
      ['fees', '-4049.4'],
      ['rounding', '0.01'],
    ]);
    expect(result.differenceCents).toBe(a('-785.10'));
    const same = side('-28.4951', '-4049.3951');
    expect(buildReceipt(same, same).receipt.map((r) => r.key)).toEqual(['price', 'fees', 'rounding']);
    expect(buildReceipt(same, { ...same, label: 'Different decision, same balance' }).identical).toBe(false);
  });

  // Catches: a recording taken while the market's own feed lagged. It hands out flat minutes without a single trade,
  // and those stood in the recorded hour as real prices (26 Dec 2026).
  it('replays only minutes in which the market really traded', () => {
    for (const scenario of buildRecordedScenarios())
      for (const market of [...scenario.leadCandles, ...scenario.revealedCandles])
        expect(market.candles.filter((c) => c.baseVolume === ZERO)).toEqual([]);
  });

  // Catches: filling a synthetic market or accepting a trigger at a price the venue would reject.
  it('uses a valid BTC spread and refuses to silently change reviewed stop prices', async () => {
    const scenario = buildRecordedScenarios()[0]!;
    const market = buildPublicScenario(scenario).markets.find((m) => m.coin === 'BTC');
    expect(market?.ask).toBe(a('49200'));
    const run = await runTwinFutures(scenario, {
      kind: 'protect',
      symbol: 'BTC-PERP',
      stopAction: 'set',
      stopPrice: a('49004.6'),
      targetAction: 'keep',
      targetPrice: null,
    });
    expect(run.changed.refused).toMatch(/valid price/);
    expect(run.changed.events.some((e) => e.what === 'stop')).toBe(false);
    const closed = await runTwinFutures(scenario, { kind: 'close_all' });
    const detail = closed.receipt.find((l) => l.key === 'liquidation')?.detail;
    for (const leg of closed.baseline.events.filter((e) => e.what === 'liquidation')) expect(detail).toContain(leg.words);
  });

  // Catches the recorded case where filling a stop at the low turned a gain into a loss.
  it('matches a stop on the way to a candle extreme but never interpolates across a gap', async () => {
    const starter = buildRecordedScenarios()[0]!;
    const decision: ReplayDecision = {
      kind: 'protect',
      symbol: 'BTC-PERP',
      stopAction: 'set',
      stopPrice: a('49050'),
      targetAction: 'keep',
      targetPrice: null,
    };
    for (const gap of [false, true]) {
      const candles = Array.from({ length: 10 }, (_, i) => ({
        openMs: starter.startMs + i * 60000,
        openPrice: a(i === 0 ? '49199' : '49002'),
        highPrice: a(i === 0 ? '49210' : '49010'),
        lowPrice: a(i === 0 && gap ? '49190' : '48900'),
        closePrice: a(i === 0 && gap ? '49199' : '49002'),
        baseVolume: a('10'),
      }));
      const coins = [BTC_ETH_COINS[0]!];
      const tenMinCandles = [{ symbol: 'BTC-PERP', candles }];
      const scenario = {
        ...starter,
        listedCoins: coins,
        revealedCandles: tenMinCandles,
        steps: buildStepsFromCandles({ ...starter, coins, tenMinCandles }),
      };
      const run = await runTwinFutures(scenario, decision);
      const stops = run.changed.events.filter((e) => e.what === 'stop');
      expect(stops).toHaveLength(1);
      expect(stops[0]?.price).toBe(a(gap ? '49002' : '49050'));
      expect(stops[0]?.words).toContain(gap ? 'cost $120.00' : '$0.00 gap');
      expect(run.priceByMarket?.[0]).toEqual({
        symbol: 'BTC-PERP',
        pricePnlA: run.baseline.breakdown.pricePnl,
        pricePnlB: run.changed.breakdown.pricePnl,
      });
      expect(run.changed.frames.map((f) => f.atMs)).toEqual(run.baseline.frames.map((f) => f.atMs));
    }
  });

  // Catches: non-determinism (clock, random epoch, shared mutable state) causing identical decisions to diverge.
  it('always produces identical receipts when two decisions are identical', async () => {
    const [selloff, squeeze] = buildRecordedScenarios();
    if (!selloff || !squeeze) throw new Error('expected starter scenarios');

    const decisions: readonly { readonly scenario: ReplayScenarioInternal; readonly decision: ReplayDecision }[] = [
      { scenario: selloff, decision: null },
      {
        scenario: selloff,
        decision: {
          kind: 'protect',
          symbol: 'BTC-PERP',
          stopAction: 'set',
          stopPrice: a('49050'),
          targetAction: 'keep',
          targetPrice: null,
        },
      },
      {
        scenario: selloff,
        decision: { kind: 'close', symbol: 'BTC-PERP', share: a('0.5'), orderType: 'market', price: null },
      },
      {
        scenario: selloff,
        decision: { kind: 'close', symbol: 'BTC-PERP', share: a('1'), orderType: 'market', price: null },
      },
      {
        scenario: selloff,
        decision: { kind: 'margin', symbol: 'BTC-PERP', direction: 'add', amount: a('500') },
      },
      {
        scenario: squeeze,
        decision: { kind: 'flip', symbol: 'BTC-PERP' },
      },
      {
        scenario: squeeze,
        decision: {
          kind: 'open',
          symbol: 'ETH-PERP',
          side: 'long',
          size: a('10'),
          orderType: 'market',
          price: null,
          leverage: null,
          stopPrice: a('1548'),
          targetPrice: null,
          reduceOnly: false,
        },
      },
      {
        scenario: squeeze,
        decision: { kind: 'close_all' },
      },
      {
        scenario: squeeze,
        decision: { kind: 'leverage', symbol: 'BTC-PERP', leverage: 10, marginMode: 'cross' },
      },
    ];

    for (const { scenario, decision } of decisions) {
      const result = await runTwinFutures(scenario, decision, decision);
      expect(result.identical).toBe(true);
      expect(result.difference).toBe(ZERO);
      expect(result.differenceCents).toBe(ZERO);
      expect(result.baseline.endEquity).toBe(result.changed.endEquity);
      expect(result.baseline.breakdown).toEqual(result.changed.breakdown);
      expect(result.baseline.events).toEqual(result.changed.events);
      expect(result.baseline.frames).toEqual(result.changed.frames);
      expect(result.receipt.reduce((s, r) => add(s, r.amount), ZERO)).toBe(ZERO);
      expect(result.receipt.reduce((s, r) => add(s, r.cents), ZERO)).toBe(ZERO);
    }
  });

  // Catches: a replay leaking into or mutating any live account balance, position, order, or fill.
  it('never touches the caller’s live practice account on disk', async () => {
    const w = world({ start: '10000' });
    try {
      const alice = person('alice');
      w.live('BTC', { bid: '49000', ask: '49001', mark: '49000' });
      await send(w, alice, order('buy', { amount: '0.1', price: '49100' }));
      await send(w, alice, order('buy', { amount: '0.05', price: '48000' }));

      const beforeMoney = await money(w, alice);
      const beforePos = await positionOf(w, alice, 'BTC-PERP');
      const beforeOrders = await openOf(w, alice);
      const beforeFills = await fillsOf(w, alice);

      const scenarios = (await w.venue.replayScenarios()).value;
      const firstScenario = scenarios[0];
      expect(firstScenario).toBeDefined();
      if (!firstScenario) return;
      const res = await w.venue.replayRun(SCOPE_A, { scenarioId: firstScenario.id, decisionB: { kind: 'close_all' } });
      expect(res.value).not.toBeNull();
      expect(res.value?.difference).not.toBe(ZERO);

      expect(await money(w, alice)).toBe(beforeMoney);
      expect(await positionOf(w, alice, 'BTC-PERP')).toEqual(beforePos);
      expect(await openOf(w, alice)).toEqual(beforeOrders);
      expect(await fillsOf(w, alice)).toEqual(beforeFills);
    } finally {
      w.close();
    }
  });

  // Catches: hidden post-T0 candles leaking into pre-run scenario payload, or receipt lines failing to add up to the cent.
  it('hides the ending before running and reconciles every dollar and cent after running', async () => {
    const [selloff, squeeze] = buildRecordedScenarios();
    if (!selloff || !squeeze) throw new Error('expected starter scenarios');
    const pub = buildPublicScenario(selloff);
    for (const series of pub.leadCandles) {
      expect(series.candles.length).toBe(60);
      for (const c of series.candles) expect(c.openMs).toBeLessThan(pub.startMs);
    }
    expect('revealedCandles' in pub).toBe(false);
    expect('steps' in pub).toBe(false);
    for (const scenario of [selloff, squeeze]) {
      expect([scenario.id, scenario.title, scenario.subtitle].join(' ')).not.toMatch(/selloff|squeeze|liquidat/i);
    }

    // On BTC selloff: doing nothing liquidates; setting a stop at 49,050 avoids liquidation and saves real money.
    const withStop = await runTwinFutures(
      selloff,
      {
        kind: 'protect',
        symbol: 'BTC-PERP',
        stopAction: 'set',
        stopPrice: a('49050'),
        targetAction: 'keep',
        targetPrice: null,
      },
      null,
    );
    expect(withStop.identical).toBe(false);
    expect(withStop.baseline.events.some((e) => e.what === 'liquidation')).toBe(true);
    expect(withStop.changed.events.some((e) => e.what === 'stop')).toBe(true);
    expect(withStop.changed.events.some((e) => e.what === 'liquidation')).toBe(false);
    expect(withStop.difference > ZERO).toBe(true);

    // Exact 18-decimal and exact cent reconciliation
    for (const outcome of [withStop.baseline, withStop.changed]) {
      const b = outcome.breakdown;
      expect(add(add(b.pricePnl, b.liquidationPnl), add(b.feesTotal, b.fundingTotal))).toBe(sub(outcome.endEquity, outcome.startEquity));
    }
    expect(withStop.receipt.reduce((s, l) => add(s, l.amount), ZERO)).toBe(withStop.difference);
    expect(withStop.receipt.reduce((s, l) => add(s, l.cents), ZERO)).toBe(withStop.differenceCents);
    expect(withStop.differenceCents).toBe(sub(roundToCent(withStop.changed.endEquity), roundToCent(withStop.baseline.endEquity)));

    // Adding isolated margin also survives the liquidation wick and stays open!
    const withMargin = await runTwinFutures(selloff, { kind: 'margin', symbol: 'BTC-PERP', direction: 'add', amount: a('800') }, null);
    expect(withMargin.changed.events.some((e) => e.what === 'liquidation')).toBe(false);
    expect(withMargin.changed.endPositions.length).toBe(1);
    expect(withMargin.receipt.reduce((s, l) => add(s, l.cents), ZERO)).toBe(withMargin.differenceCents);

    // Dual-market BTC & ETH squeeze: flipping BTC turns a loss into a gain, adding up to the cent.
    const flipped = await runTwinFutures(squeeze, { kind: 'flip', symbol: 'BTC-PERP' }, null);
    expect(flipped.difference > ZERO).toBe(true);
    expect(flipped.receipt.reduce((s, l) => add(s, l.amount), ZERO)).toBe(flipped.difference);
    expect(flipped.receipt.reduce((s, l) => add(s, l.cents), ZERO)).toBe(flipped.differenceCents);
  });

  // Catches: hourly funding across an hour boundary omitted or mis-summed in the replay breakdown.
  it('accounts for hourly funding payments to the exact cent when the window crosses an hour', async () => {
    const startMs = Date.parse('2026-12-24T17:55:00.000Z');
    const endMs = startMs + TEN_MINUTES_MS;
    const hourMs = Date.parse('2026-12-24T18:00:00.000Z');
    const candles = Array.from({ length: 10 }, (_, i) => ({
      openMs: startMs + i * 60_000,
      openPrice: a('50000'),
      highPrice: a('50010'),
      lowPrice: a('49990'),
      closePrice: a('50000'),
      baseVolume: a('10'),
    }));
    const btcCoin = BTC_ETH_COINS[0];
    if (!btcCoin) throw new Error('expected BTC coin');
    const scenario: ReplayScenarioInternal = {
      id: 'funding-check',
      title: 'Funding check',
      subtitle: 'Hour crossing',
      source: 'recorded',
      address: null,
      startMs,
      endMs,
      primaryMarket: 'BTC-PERP',
      listedCoins: [btcCoin],
      leadCandles: [{ symbol: 'BTC-PERP', candles: [] }],
      revealedCandles: [{ symbol: 'BTC-PERP', candles }],
      steps: buildStepsFromCandles({ coins: [btcCoin], tenMinCandles: [{ symbol: 'BTC-PERP', candles }], startMs, endMs }),
      fundingRates: [{ coin: 'BTC', timeMs: hourMs, rate: a('0.0001') }],
      initialCash: a('10000'),
      initialPositions: [
        { symbol: 'BTC-PERP', size: a('2'), cost: mul(a('2'), a('50000')), margin: ZERO, leverage: 20, marginMode: 'cross' },
      ],
      initialOrders: [],
      volume14d: ZERO,
      actualEvents: [],
      gaps: [],
    };
    const res = await runTwinFutures(scenario, { kind: 'close_all' }, null);
    // Long 2 BTC at 50,000 pays 2 * 50,000 * 0.0001 = 10.00 USDC funding at 18:00; closing at T0 pays 0 funding.
    expect(formatAmount(res.baseline.breakdown.fundingTotal)).toBe('-10');
    expect(res.changed.breakdown.fundingTotal).toBe(ZERO);
    expect(res.receipt.find((l) => l.key === 'funding')?.cents).toBe(a('10'));
    expect(res.receipt.reduce((s, l) => add(s, l.cents), ZERO)).toBe(res.differenceCents);
  });

  // Catches: ranking booked losses incurred before the window, omitting earlier fills,
  // selecting a flat opening, losing a fifth position, or carrying a stale price across a missing minute.
  it('compares complete portfolios and includes every in-window fill and fee', () => {
    const bars = new Map(
      Array.from({ length: 10 }, (_, i) => {
        const openMs = i * 60000;
        return [
          openMs,
          { openMs, openPrice: a('100'), highPrice: a('101'), lowPrice: a('96'), closePrice: a('97'), baseVolume: a('1') },
        ] as const;
      }),
    );
    const fill: RealFill = {
      id: 'f1',
      orderId: 'o',
      coin: 'BTC',
      side: 'sell',
      size: a('1'),
      before: a('2'),
      made: a('-200'),
      taker: true,
      fee: a('0.2'),
      feeCoin: 'USDC',
      liquidates: false,
      atMs: 1,
      price: a('101'),
    };
    const spec = BTC_ETH_COINS[0]!;
    const btc = { spec, bars, fills: [fill, { ...fill, id: 'f2', before: a('1'), price: a('99'), atMs: 2 }], current: ZERO };
    const others = ['ETH', 'SOL', 'XRP', 'DOGE'].map((coin) => ({ spec: { ...spec, coin }, bars, fills: [], current: a('1') }));
    const { best, compared } = worstWindow([btc, ...others], 0, TEN_MINUTES_MS);
    expect(compared).toBe(1);
    expect(best?.held).toHaveLength(5);
    expect(best?.loss).toBe(a('-12.4'));
    expect(worstWindow([{ ...btc, fills: [{ ...fill, before: ZERO }] }], 0, TEN_MINUTES_MS).best).toBeNull();
    bars.delete(300000);
    expect(worstWindow([btc, ...others], 0, TEN_MINUTES_MS).best).toBeNull();
    const sparse = buildStepsFromCandles({
      coins: BTC_ETH_COINS,
      tenMinCandles: [{ symbol: 'BTC-PERP', candles: [...bars.values()] }],
      startMs: 0,
      endMs: TEN_MINUTES_MS,
    });
    expect(sparse[0]?.quotes.map((q) => q.coin)).toEqual(['BTC']);
    expect(sparse.find((s) => s.atMs === 300000)?.quotes).toEqual([]);
  });

  // Catches: public address replay leaking another caller's scenario, leaking borrowed addresses, or inventing missing history.
  it('replays a public Hyperliquid address’s most expensive ten minutes with caller scope isolation and honest gaps', async () => {
    const startMs = Date.parse('2026-12-24T18:15:00.000Z');
    const nowMs = Date.parse('2026-12-24T20:00:00.000Z');
    const [selloff] = buildRecordedScenarios();
    const leadBtc = selloff?.leadCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const tenBtc = selloff?.revealedCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const allBtc = [...leadBtc, ...tenBtc].map((c) => ({
      openMs: c.openMs,
      open: formatAmount(c.openPrice),
      high: formatAmount(c.highPrice),
      low: formatAmount(c.lowPrice),
      close: formatAmount(c.closePrice),
      volume: formatAmount(c.baseVolume),
    }));

    const fills: RealFill[] = [
      {
        id: 'f1',
        orderId: 'o1',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs - 5 * 60_000,
      },
      {
        id: 'f2',
        orderId: 'o2',
        coin: 'BTC',
        side: 'sell',
        price: a('48720'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-810'),
        taker: true,
        fee: a('32.88'),
        feeCoin: 'USDC',
        liquidates: true,
        atMs: startMs + 8 * 60_000,
      },
    ];
    const record: RealRecord = {
      now: { worth: a('4200'), futures: a('-810') },
      points: [{ atMs: startMs - 60_000, worth: a('5000'), made: ZERO }],
      futures: [],
    };
    const emptyAccount: RealAccount = {
      money: 'together',
      lists: [{ list: '', token: 0, worth: a('4248.62'), positions: [] }],
      coins: [{ token: 0, name: 'USDC', total: a('4248.62') }],
      orders: [],
      ordersCut: false,
      sliced: [],
      leverage: new Map(),
      atMs: nowMs,
      steady: true,
    };

    const addresses: PublicReads = {
      account: vi.fn(async () => emptyAccount),
      coins: vi.fn(async () => ({ prices: new Map(), pairs: new Map(), named: new Map() })),
      traders: vi.fn(async () => []),
      volume: vi.fn(async () => new Map()),
      record: vi.fn(async () => record),
      role: vi.fn(async () => ({ is: 'account' as const })),
      loans: vi.fn(async () => []),
      others: vi.fn(async () => []),
      fills: vi.fn(async () => ({ fromMs: null, lines: fills })),
      // Too many for one answer, so the newest are read.
      fillsByTime: vi.fn(async () => ({ fromMs: 0, lines: [], truncated: true })),
      funding: vi.fn(async () => []),
      moves: vi.fn(async () => ({ fromMs: null, lines: [] })),
    };

    // A busy reader retains its pending chart, and targeted lookup requests only the ~90m around the drop (not 25 hours).
    const candles = vi
      .fn(async (_q: { readonly startMs: number; readonly endMs: number; readonly turn?: string }) => allBtc)
      .mockRejectedValueOnce(new MarketReaderError('busy', 'chart is on its way'));
    const recent = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'busy-chart',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: {
        ...addresses,
        record: async () => ({ ...record, points: [{ atMs: nowMs - 72 * 3600000, worth: a('4900'), made: ZERO }, ...record.points] }),
      },
      history: {
        candles,
        candlesSoFar: async ({ startMs: s, endMs: e, turn }) => ({
          rows: await candles({ startMs: s, endMs: e, turn }),
          wholeToMs: e - 45_000,
        }),
        wideBook: async () => {
          throw new Error('no book');
        },
        fundingHistory: async () => [],
      },
    });
    expect(recent.ok).toBe(true);
    if (recent.ok) expect(recent.scenario.gaps.join(' ')).toContain('complete minutes through 24 Dec 2026');
    expect(candles).toHaveBeenCalledTimes(2);
    const firstAsk = candles.mock.calls[0]?.[0];
    expect(firstAsk?.turn).toBe('replay');
    expect((firstAsk?.endMs ?? 0) - (firstAsk?.startMs ?? 0)).toBeLessThanOrEqual(120 * 60_000);
    const w = world({ now: new Date(nowMs).toISOString(), addresses });
    w.opens.push(...allBtc);
    try {
      // Invalid address rejected honestly
      const bad = (await w.venue.replayFromAddress(SCOPE_A, { address: 'not-an-address' })).value;
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.failure).toBe('not_an_address');

      // Valid public address finds the expensive 10 minutes
      const loaded = (await w.venue.replayFromAddress(SCOPE_A, { address: PUBLIC })).value;
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) return;
      expect(loaded.scenario.address).toBe(PUBLIC);
      expect(loaded.scenario.primaryMarket).toBe('BTC-PERP');
      expect(loaded.scenario.positions[0]?.size).toBe(a('1.5'));
      expect(loaded.scenario.startEquity).toBe(a('5000'));
      expect(loaded.scenario.gaps.join(' ')).not.toContain('largest ten-minute drop');
      // Recover an old entry from a reduction, never from the opening mark. Ignore future equity.
      const clipped = world({
        now: new Date(nowMs).toISOString(),
        addresses: {
          ...addresses,
          fills: async () => ({ fromMs: startMs, lines: [fills[1]!] }),
          record: async () => ({ ...record, points: [...record.points, { atMs: startMs + 100, worth: a('12345'), made: ZERO }] }),
        },
      });
      try {
        clipped.opens.push(...allBtc);
        const old = (await clipped.venue.replayFromAddress(SCOPE_A, { address: PUBLIC })).value;
        expect(old.ok).toBe(true);
        if (old.ok) {
          expect(old.scenario.positions[0]?.entryPrice).toBe(a('49260'));
          expect(old.scenario.positions[0]?.unrealisedPnl).toBe(a('-91.5'));
          expect(old.scenario.startEquity).toBe(a('5000'));
        }
      } finally {
        clipped.close();
      }

      // A clipped short added 0.5 at $49,200 before its first reduction. Its
      // $47,310 blended entry implies a $46,680 opening basis on 1.5 BTC.
      const short = world({
        now: new Date(nowMs).toISOString(),
        addresses: {
          ...addresses,
          fills: async () => ({
            fromMs: startMs,
            lines: [
              { ...fills[0]!, side: 'sell', before: a('-1.5'), size: a('0.5'), price: a('49200'), atMs: startMs + 100 },
              { ...fills[1]!, side: 'buy', before: a('-2'), size: a('2'), price: a('49220'), made: a('-3820'), atMs: startMs + 200 },
            ],
          }),
        },
      });
      try {
        short.opens.push(...allBtc);
        const historical = (await short.venue.replayFromAddress(SCOPE_A, { address: PUBLIC })).value;
        expect(historical.ok).toBe(true);
        if (historical.ok) {
          const position = historical.scenario.positions[0];
          expect(position?.side).toBe('short');
          expect(position?.entryPrice).toBe(a('46680'));
          expect(position?.unrealisedPnl).toBe(a('-3778.5'));
          expect(historical.scenario.gaps.join(' ')).toContain('estimated from reported profit');
        }
      } finally {
        short.close();
      }

      expect(loaded.scenario.gaps.some((g) => /order book/i.test(g))).toBe(true);
      expect(loaded.scenario.gaps.some((g) => /past stops and limit orders couldn’t be read/i.test(g))).toBe(true);

      // Caller B cannot read or run Caller A's address-derived scenario!
      expect((await w.venue.replayScenario(SCOPE_B, loaded.scenario.id)).value).toBeNull();
      expect((await w.venue.replayRun(SCOPE_B, { scenarioId: loaded.scenario.id, decisionB: null })).value).toBeNull();

      // Caller A runs it and sees both futures + exact receipt + revealed actual liquidation fill
      const run = (
        await w.venue.replayRun(SCOPE_A, {
          scenarioId: loaded.scenario.id,
          decisionB: { kind: 'close', symbol: 'BTC-PERP', share: a('1'), orderType: 'market', price: null },
        })
      ).value;
      expect(run).not.toBeNull();
      if (!run) return;
      expect(run.actualEvents.some((e) => e.what === 'liquidation')).toBe(true);
      expect(run.receipt.reduce((s, l) => add(s, l.cents), ZERO)).toBe(run.differenceCents);
    } finally {
      w.close();
    }
  });

  // Catches: large accounts fetching 24h-80h of 1m candles across flat coins, or failing completely when an earlier larger drop has missing data.
  it('finds the drop from portfolio first, skips flat coins, reports progress, and falls back honestly to the best certain window', async () => {
    const startMs = Date.parse('2026-12-24T18:15:00.000Z');
    const nowMs = Date.parse('2026-12-24T20:00:00.000Z');
    const [selloff] = buildRecordedScenarios();
    const leadBtc = selloff?.leadCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const tenBtc = selloff?.revealedCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const allBtc = [...leadBtc, ...tenBtc].map((c) => ({
      openMs: c.openMs,
      open: formatAmount(c.openPrice),
      high: formatAmount(c.highPrice),
      low: formatAmount(c.lowPrice),
      close: formatAmount(c.closePrice),
      volume: formatAmount(c.baseVolume),
    }));

    const earlierDropMs = Date.parse('2026-12-24T12:00:00.000Z');
    const record: RealRecord = {
      now: { worth: a('50000'), futures: a('-10000') },
      points: [
        { atMs: earlierDropMs - 60_000, worth: a('70000'), made: a('10000') },
        { atMs: earlierDropMs + 15 * 60_000, worth: a('55000'), made: a('-5000') },
        { atMs: startMs - 60_000, worth: a('55000'), made: a('-5000') },
        { atMs: startMs + 15 * 60_000, worth: a('50000'), made: a('-10000') },
      ],
      futures: [
        { atMs: earlierDropMs, made: a('10000') },
        { atMs: earlierDropMs + 15 * 60_000, made: a('-5000') },
        { atMs: startMs, made: a('-5000') },
        { atMs: startMs + 15 * 60_000, made: a('-10000') },
      ],
    };

    const drops = rankPortfolioDrops(record, nowMs - 48 * 3600_000, nowMs);
    expect(drops.length).toBe(2);
    expect(drops[0]!.estDrop).toBe(a('-15000'));
    expect(drops[1]!.estDrop).toBe(a('-5000'));

    // Earlier larger drop at 12:00 had an unlisted coin ("UNLISTED") so it cannot be priced completely;
    // the second drop at 18:15 only had BTC open (plus 18 other coins traded earlier/later that were flat at 18:15).
    const fills: RealFill[] = [
      {
        id: 'u1',
        orderId: 'ou1',
        coin: 'UNLISTED',
        side: 'sell',
        price: a('10'),
        size: a('1000'),
        before: a('1000'),
        made: a('-15000'),
        taker: true,
        fee: a('1'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: earlierDropMs + 5 * 60_000,
      },
      // 18 flat altcoins traded strictly AFTER 18:45 (zero exposure during 18:15-18:25)
      ...Array.from({ length: 18 }, (_, i) => ({
        id: `flat-${i}`,
        orderId: `of-${i}`,
        coin: `ALT${i}`,
        side: 'buy' as const,
        price: a('1'),
        size: a('10'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('0.01'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: nowMs - 10 * 60_000 + i,
      })),
      {
        id: 'btc-open',
        orderId: 'ob1',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs - 5 * 60_000,
      },
      {
        id: 'btc-close',
        orderId: 'ob2',
        coin: 'BTC',
        side: 'sell',
        price: a('48720'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-810'),
        taker: true,
        fee: a('32.88'),
        feeCoin: 'USDC',
        liquidates: true,
        atMs: startMs + 8 * 60_000,
      },
    ];

    const candleCoins: string[] = [];
    const phases: string[] = [];
    const res = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'fallback-certain',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      onProgress: (p) => phases.push(p),
      reads: {
        account: vi.fn(async () => {
          throw new Error('positions() should be used instead of WebSocket account()');
        }),
        money: vi.fn(async () => 'by list' as const),
        spot: vi.fn(async () => []),
        positions: vi.fn(async () => [{ list: '', token: 0, worth: a('50000'), positions: [] }]),
        fillsByTime: vi.fn(async (_addr, { fromMs }) => ({
          fromMs,
          lines: fills.filter((f) => f.atMs >= fromMs),
          truncated: false,
        })),
        fills: vi.fn(async () => ({ fromMs: null, lines: fills })),
        funding: vi.fn(async () => []),
        marginMoves: vi.fn(async () => []),
        record: vi.fn(async () => record),
        role: vi.fn(async () => ({ is: 'account' as const })),
        volume: vi.fn(async () => new Map()),
      },
      history: {
        candles: vi.fn(async (q) => {
          candleCoins.push(q.coin);
          return allBtc;
        }),
        candlesSoFar: vi.fn(async () => ({ rows: allBtc, wholeToMs: nowMs })),
        wideBook: vi.fn(async () => {
          throw new Error('unused');
        }),
        fundingHistory: vi.fn(async () => []),
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // Only BTC candles were requested — none of the 18 flat altcoins or UNLISTED!
    expect(candleCoins).toEqual(['BTC']);
    expect(res.scenario.startMs).toBe(startMs);
    // Discloses honestly why the larger 12:00 drop was skipped while serving the verified 18:15 window.
    expect(res.scenario.gaps.join(' ')).toContain('UNLISTED');
    expect(res.scenario.gaps.join(' ')).toContain('complete, verified prices and positions');
    expect(phases.some((p) => /Checking 1-minute prices/.test(p))).toBe(true);
  });

  // Catches: spot/prediction fills (`@107`, `PURR/USDC`, `#14881`) failing a perp replay, builder-dex positions (`xyz:TSLA`) being dropped, or non-USDC positions passing through.
  it('ignores spot and prediction fills, keeps builder-dex USDC positions, and refuses non-USDC perp positions', async () => {
    const [selloff] = buildRecordedScenarios();
    if (!selloff) throw new Error('expected starter scenario');
    const startMs = selloff.startMs;
    const nowMs = startMs + 2 * 60 * 60_000;
    const btcLead = selloff.leadCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const btcTen = selloff.revealedCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const allBtc = [...btcLead, ...btcTen].map((c) => ({
      openMs: c.openMs,
      open: formatAmount(c.openPrice),
      high: formatAmount(c.highPrice),
      low: formatAmount(c.lowPrice),
      close: formatAmount(c.closePrice),
      volume: formatAmount(c.baseVolume),
    }));
    const record: RealRecord = {
      now: { worth: a('50000'), futures: a('-900') },
      points: [
        { atMs: startMs - 60_000, worth: a('51000'), made: ZERO },
        { atMs: startMs + 10 * 60_000, worth: a('50100'), made: a('-900') },
      ],
      futures: [
        { atMs: startMs - 60_000, made: ZERO },
        { atMs: startMs + 10 * 60_000, made: a('-900') },
      ],
    };
    const fills: RealFill[] = [
      {
        id: 'btc-open',
        orderId: 'o1',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs - 5 * 60_000,
      },
      {
        id: 'btc-close',
        orderId: 'o2',
        coin: 'BTC',
        side: 'sell',
        price: a('48720'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-810'),
        taker: true,
        fee: a('32.88'),
        feeCoin: 'USDC',
        liquidates: true,
        atMs: startMs + 8 * 60_000,
      },
      // Later spot & prediction fills with non-zero startPosition must NOT fail the BTC perp window as unpriced!
      {
        id: 'spot-hype',
        orderId: 'o3',
        coin: '@107',
        side: 'sell',
        price: a('25'),
        size: a('10'),
        before: a('100'),
        made: a('50'),
        taker: true,
        fee: a('0.05'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs + 30 * 60_000,
      },
      {
        id: 'spot-purr',
        orderId: 'o4',
        coin: 'PURR/USDC',
        side: 'sell',
        price: a('0.2'),
        size: a('50'),
        before: a('500'),
        made: a('5'),
        taker: true,
        fee: a('0.01'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs + 31 * 60_000,
      },
      {
        id: 'pred-fill',
        orderId: 'o5',
        coin: '#14881',
        side: 'sell',
        price: a('0.6'),
        size: a('20'),
        before: a('20'),
        made: a('2'),
        taker: true,
        fee: a('0.01'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: startMs + 32 * 60_000,
      },
    ];
    const baseHistory = {
      candles: vi.fn(async () => allBtc),
      candlesSoFar: vi.fn(async () => ({ rows: allBtc, wholeToMs: nowMs })),
      wideBook: vi.fn(async () => {
        throw new Error('unused');
      }),
      fundingHistory: vi.fn(async () => []),
    };
    const makeReads = (positions: readonly RealList[]) => ({
      account: vi.fn(async () => {
        throw new Error('unused');
      }),
      money: vi.fn(async () => 'by list' as const),
      spot: vi.fn(async () => []),
      positions: vi.fn(async () => positions),
      fillsByTime: vi.fn(async (_addr: string, { fromMs }: { fromMs: number }) => ({
        fromMs,
        lines: fills.filter((f) => f.atMs >= fromMs),
        truncated: false,
      })),
      fills: vi.fn(async () => ({ fromMs: null, lines: fills })),
      funding: vi.fn(async () => []),
      marginMoves: vi.fn(async () => []),
      record: vi.fn(async () => record),
      role: vi.fn(async () => ({ is: 'account' as const })),
      volume: vi.fn(async () => new Map()),
    });

    // 1. Spot & prediction fills alongside BTC perp succeed cleanly.
    const spotOk = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'spot-ok',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads([{ list: '', token: 0, worth: a('50000'), positions: [] }]),
      history: baseHistory,
    });
    expect(spotOk.ok).toBe(true);

    // 2. Open builder-dex position (`xyz:TSLA`) is NOT silently dropped; when unlisted, the window is refused honestly.
    const builderUnlisted = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'builder-unlisted',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads([
        { list: '', token: 0, worth: a('45000'), positions: [] },
        {
          list: 'xyz',
          token: 0,
          worth: a('5000'),
          positions: [
            { coin: 'xyz:TSLA', size: a('10'), value: a('4000'), profit: a('100'), margin: a('400'), isolated: false, leverage: 10 },
          ],
        },
      ]),
      history: baseHistory,
    });
    expect(builderUnlisted.ok).toBe(false);
    if (!builderUnlisted.ok) expect(builderUnlisted.words).toMatch(/(?<!:)\bTSLA\b/); // named as the app does (#19351)

    // 3. Open non-USDC perp position (`token: 362`) is refused cleanly.
    const nonUsdc = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'non-usdc',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: makeReads([
        { list: '', token: 0, worth: a('45000'), positions: [] },
        {
          list: 'flx',
          token: 362,
          worth: a('5000'),
          positions: [{ coin: 'flx:GOLD', size: a('1'), value: a('2500'), profit: ZERO, margin: a('250'), isolated: false, leverage: 10 }],
        },
      ]),
      history: baseHistory,
    });
    expect(nonUsdc.ok).toBe(false);
    if (!nonUsdc.ok) expect(nonUsdc.words).toContain('settles outside USDC');
  });

  // Catches: returning early on a small dip from an older coarse step instead of comparing all candidates, or cutting fills off at maxEndMs so a trade opened inside the current minute is fabricated into earlier windows.
  it('compares all candidates to pick the true costliest ten minutes, discloses >8h unsearched middles, and reads fills past maxEndMs', async () => {
    const [selloff] = buildRecordedScenarios();
    if (!selloff) throw new Error('expected starter scenario');
    const bigStartMs = selloff.startMs;
    const coarseStartMs = bigStartMs - 10 * 3_600_000;
    const coarseEndMs = coarseStartMs + 9 * 3_600_000;
    // Halfway through the current minute so `nowMs > floorMinute(nowMs)`, keeping coarseStartMs inside 12h so fillsByTime runs.
    const nowMs = bigStartMs + 1 * 3_600_000 + 40_000;
    const maxEndMs = Math.floor(nowMs / 60_000) * 60_000;

    const btcLead = selloff.leadCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const btcTen = selloff.revealedCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const bigBtc = [...btcLead, ...btcTen].map((c) => ({
      openMs: c.openMs,
      open: formatAmount(c.openPrice),
      high: formatAmount(c.highPrice),
      low: formatAmount(c.lowPrice),
      close: formatAmount(c.closePrice),
      volume: formatAmount(c.baseVolume),
    }));
    // Small -$15 dip inside the opening slice of the older 10-hour coarse step (only -$15 vs -$810 later).
    const smallDipBtc = Array.from({ length: 240 }, (_, i) => {
      const openMs = coarseStartMs - 60 * 60_000 + i * 60_000;
      const inDip = openMs >= coarseStartMs + 10 * 60_000 && openMs < coarseStartMs + 20 * 60_000;
      const px = inDip ? '49990' : '50000';
      return {
        openMs,
        open: inDip && openMs === coarseStartMs + 10 * 60_000 ? '50000' : px,
        high: '50000',
        low: px,
        close: px,
        volume: '1',
      };
    });
    const allBtc = [...smallDipBtc, ...bigBtc];

    const record: RealRecord = {
      now: { worth: a('150000'), futures: a('-1800') },
      points: [
        { atMs: coarseStartMs - 60_000, worth: a('152000'), made: ZERO },
        { atMs: coarseEndMs, worth: a('151000'), made: a('-1000') },
        { atMs: bigStartMs - 60_000, worth: a('151000'), made: a('-1000') },
        { atMs: bigStartMs + 15 * 60_000, worth: a('150190'), made: a('-1810') },
      ],
      futures: [
        // Older 9-hour coarse step ranks first by step delta (-$1,000), but only has a -$15 dip in its opening 4h.
        { atMs: coarseStartMs, made: ZERO },
        { atMs: coarseEndMs, made: a('-1000') },
        // Newer step ranks second by step delta (-$810), and holds the true -$810 ten-minute loss.
        { atMs: bigStartMs, made: a('-1000') },
        { atMs: bigStartMs + 15 * 60_000, made: a('-1810') },
      ],
    };

    const fills: RealFill[] = [
      {
        id: 'old-open',
        orderId: 'oo1',
        coin: 'BTC',
        side: 'buy',
        price: a('50000'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('1'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: coarseStartMs - 5 * 60_000,
      },
      {
        id: 'old-close',
        orderId: 'oo2',
        coin: 'BTC',
        side: 'sell',
        price: a('49990'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-15'),
        taker: true,
        fee: a('1'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: coarseStartMs + 25 * 60_000,
      },
      // Brief SOL & XRP trades during the older coarse step give 3 active markets across history so candidate slicing runs (while staying flat at bigStartMs).
      {
        id: 'old-sol-open',
        orderId: 'oso1',
        coin: 'SOL',
        side: 'buy',
        price: a('100'),
        size: a('1'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('0.05'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: coarseStartMs - 4 * 60_000,
      },
      {
        id: 'old-sol-close',
        orderId: 'oso2',
        coin: 'SOL',
        side: 'sell',
        price: a('100'),
        size: a('1'),
        before: a('1'),
        made: ZERO,
        taker: true,
        fee: a('0.05'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: coarseStartMs + 2 * 60_000,
      },
      {
        id: 'old-xrp-open',
        orderId: 'oxo1',
        coin: 'XRP',
        side: 'buy',
        price: a('100'),
        size: a('10'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('0.01'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: coarseStartMs - 3 * 60_000,
      },
      {
        id: 'old-xrp-close',
        orderId: 'oxo2',
        coin: 'XRP',
        side: 'sell',
        price: a('100'),
        size: a('10'),
        before: a('10'),
        made: ZERO,
        taker: true,
        fee: a('0.01'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: coarseStartMs + 2 * 60_000,
      },
      {
        id: 'big-open',
        orderId: 'bo1',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: bigStartMs - 5 * 60_000,
      },
      {
        id: 'big-close',
        orderId: 'bo2',
        coin: 'BTC',
        side: 'sell',
        price: a('48720'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-810'),
        taker: true,
        fee: a('32.88'),
        feeCoin: 'USDC',
        liquidates: true,
        atMs: bigStartMs + 8 * 60_000,
      },
      // Opened 20 seconds AFTER `maxEndMs` (between last complete minute and live positions snapshot).
      {
        id: 'late-eth-open',
        orderId: 'eo1',
        coin: 'ETH',
        side: 'buy',
        price: a('3000'),
        size: a('10'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('5'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: maxEndMs + 20_000,
      },
    ];

    const fillsByTime = vi.fn(async (_addr: string, span: { fromMs: number; untilMs?: number }) => ({
      fromMs: span.fromMs,
      lines: fills.filter((f) => f.atMs >= span.fromMs && (span.untilMs === undefined || f.atMs <= span.untilMs)),
      truncated: false,
    }));
    const candleCoins: string[] = [];

    const extraCoins: ListedCoin[] = [
      ...BTC_ETH_COINS,
      ...['SOL', 'XRP'].map((coin) => ({
        coin,
        dex: null,
        szDecimals: 2,
        maxLeverage: 20,
        onlyIsolated: false,
        marginTiers: [{ from: '0', maxLeverage: 20 }],
      })),
    ];

    const res = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'compare-all',
      nowMs,
      listedCoins: extraCoins,
      reads: {
        account: vi.fn(async () => {
          throw new Error('unused');
        }),
        money: vi.fn(async () => 'by list' as const),
        spot: vi.fn(async () => []),
        positions: vi.fn(async () => [
          {
            list: '',
            token: 0,
            worth: a('150000'),
            // Live snapshot includes the 10 ETH opened 20s after `maxEndMs`!
            positions: [{ coin: 'ETH', size: a('10'), value: a('30000'), profit: ZERO, margin: a('3000'), isolated: false, leverage: 10 }],
          },
        ]),
        fillsByTime,
        fills: vi.fn(async () => ({ fromMs: null, lines: fills })),
        funding: vi.fn(async () => []),
        marginMoves: vi.fn(async () => []),
        record: vi.fn(async () => record),
        role: vi.fn(async () => ({ is: 'account' as const })),
        volume: vi.fn(async () => new Map()),
      },
      history: {
        candles: vi.fn(async (q) => {
          candleCoins.push(q.coin);
          if (q.coin === 'BTC') return allBtc.filter((b) => b.openMs >= q.startMs && b.openMs <= q.endMs);
          return smallDipBtc.map((b) => ({ ...b, open: '100', high: '100', low: '100', close: '100' }));
        }),
        candlesSoFar: vi.fn(async () => ({ rows: allBtc, wholeToMs: maxEndMs })),
        wideBook: vi.fn(async () => {
          throw new Error('unused');
        }),
        fundingHistory: vi.fn(async () => []),
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // 1. `fillsByTime` must NOT pass `untilMs` so fills after `maxEndMs` prevent fabricating ETH into earlier windows.
    expect(fillsByTime).toHaveBeenCalled();
    expect(fillsByTime.mock.calls.every(([, span]) => span.untilMs === undefined)).toBe(true);
    expect(candleCoins).not.toContain('ETH');
    expect(res.scenario.initialPositions.map((p) => p.symbol)).toEqual(['BTC-PERP']);
    // 2. All candidates were compared and the -$810 window beat the older -$15 dip.
    expect(res.scenario.startMs).toBe(bigStartMs);
    // 3. The 10-hour coarse step's unsearched middle (>8h) is disclosed honestly in `gaps` and marks partialSearch.
    expect(res.scenario.gaps.join(' ')).toContain('exceeded eight hours');
    expect(res.scenario.partialSearch).toBe(true);
  });

  // Catches: flat portfolio curves only checking 24h fills and falsely telling accounts that traded 2–5 days ago they have "no public perp fills".
  it('checks the full 80h reach for rebounded losses and older fills before reporting nothing_there', async () => {
    const [selloff] = buildRecordedScenarios();
    if (!selloff) throw new Error('expected starter scenario');
    const reboundStartMs = selloff.startMs;
    const nowMs = reboundStartMs + 48 * 3_600_000;
    const flatRecord: RealRecord = {
      now: { worth: a('50000'), futures: ZERO },
      points: [
        { atMs: nowMs - 72 * 3_600_000, worth: a('50000'), made: ZERO },
        { atMs: nowMs - 60_000, worth: a('50000'), made: ZERO },
      ],
      futures: [
        { atMs: nowMs - 72 * 3_600_000, made: ZERO },
        { atMs: nowMs - 60_000, made: ZERO },
      ],
    };
    const btcLead = selloff.leadCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const btcTen = selloff.revealedCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
    const allBtc = [...btcLead, ...btcTen].map((c) => ({
      openMs: c.openMs,
      open: formatAmount(c.openPrice),
      high: formatAmount(c.highPrice),
      low: formatAmount(c.lowPrice),
      close: formatAmount(c.closePrice),
      volume: formatAmount(c.baseVolume),
    }));
    const baseHistory = {
      candles: vi.fn(async () => allBtc),
      candlesSoFar: vi.fn(async () => ({ rows: allBtc, wholeToMs: nowMs })),
      wideBook: vi.fn(async () => {
        throw new Error('unused');
      }),
      fundingHistory: vi.fn(async () => []),
    };

    // 1. Account with a losing trade 5 days ago (outside 80h candle reach) returns `too_old`, never `nothing_there`.
    const oldFill: RealFill = {
      id: 'old-5d',
      orderId: 'o-5d',
      coin: 'BTC',
      side: 'sell',
      price: a('48720'),
      size: a('1'),
      before: a('1'),
      made: a('-500'),
      taker: true,
      fee: a('10'),
      feeCoin: 'USDC',
      liquidates: false,
      atMs: nowMs - 5 * 24 * 3_600_000,
    };
    const tooOld = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'flat-too-old',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: {
        account: vi.fn(async () => {
          throw new Error('unused');
        }),
        money: vi.fn(async () => 'by list' as const),
        spot: vi.fn(async () => []),
        positions: vi.fn(async () => [{ list: '', token: 0, worth: a('50000'), positions: [] }]),
        fillsByTime: vi.fn(async (_addr, { fromMs }) => ({ fromMs, lines: [], truncated: false })),
        fills: vi.fn(async () => ({ fromMs: null, lines: [oldFill] })),
        funding: vi.fn(async () => []),
        marginMoves: vi.fn(async () => []),
        record: vi.fn(async () => flatRecord),
        role: vi.fn(async () => ({ is: 'account' as const })),
        volume: vi.fn(async () => new Map()),
      },
      history: baseHistory,
    });
    expect(tooOld.ok).toBe(false);
    if (!tooOld.ok) expect(tooOld.failure).toBe('too_old');

    // 2. Account with a losing trade 48h ago (inside 80h reach, outside 24h) that rebounded within a flat portfolio step is found cleanly.
    const reboundFills: RealFill[] = [
      {
        id: 'r-open',
        orderId: 'ro1',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: reboundStartMs - 5 * 60_000,
      },
      {
        id: 'r-close',
        orderId: 'ro2',
        coin: 'BTC',
        side: 'sell',
        price: a('48720'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-810'),
        taker: true,
        fee: a('32.88'),
        feeCoin: 'USDC',
        liquidates: true,
        atMs: reboundStartMs + 8 * 60_000,
      },
    ];
    const found = await buildScenarioFromAddress({
      rawAddress: PUBLIC,
      shown: true,
      id: 'flat-rebound-48h',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: {
        account: vi.fn(async () => {
          throw new Error('unused');
        }),
        money: vi.fn(async () => 'by list' as const),
        spot: vi.fn(async () => []),
        positions: vi.fn(async () => [{ list: '', token: 0, worth: a('50000'), positions: [] }]),
        fillsByTime: vi.fn(async (_addr, { fromMs }) => ({
          fromMs,
          lines: reboundFills.filter((f) => f.atMs >= fromMs),
          truncated: false,
        })),
        fills: vi.fn(async () => ({ fromMs: null, lines: reboundFills })),
        funding: vi.fn(async () => []),
        marginMoves: vi.fn(async () => []),
        record: vi.fn(async () => flatRecord),
        role: vi.fn(async () => ({ is: 'account' as const })),
        volume: vi.fn(async () => new Map()),
      },
      history: baseHistory,
    });
    expect(found.ok).toBe(true);
    if (found.ok) expect(found.scenario.startMs).toBe(reboundStartMs);
  });

  // Catches: synthetic replay book depth capping large low-price closes (e.g. 1.26M DOGE) and leaving positions open after close_all.
  it('closes a 1,268,195-unit low-price position 100% flat on close_all', async () => {
    const startMs = Date.parse('2026-12-24T18:15:00.000Z');
    const endMs = startMs + TEN_MINUTES_MS;
    const dogeCoin: ListedCoin = {
      coin: 'DOGE',
      dex: null,
      szDecimals: 0,
      maxLeverage: 10,
      onlyIsolated: false,
      marginTiers: [{ from: '0', maxLeverage: 10 }],
    };
    const candles = Array.from({ length: 10 }, (_, i) => ({
      openMs: startMs + i * 60_000,
      openPrice: i === 0 ? a('0.15') : a('0.145'),
      highPrice: a('0.151'),
      lowPrice: a('0.14'),
      closePrice: a('0.145'),
      baseVolume: a('5000000'),
    }));
    const size = a('1268195');
    const scenario: ReplayScenarioInternal = {
      id: 'doge-whale-close',
      title: 'DOGE whale close',
      subtitle: 'Large base-unit close_all',
      source: 'recorded',
      address: null,
      startMs,
      endMs,
      primaryMarket: 'DOGE-PERP',
      listedCoins: [dogeCoin],
      leadCandles: [{ symbol: 'DOGE-PERP', candles: [] }],
      revealedCandles: [{ symbol: 'DOGE-PERP', candles }],
      steps: buildStepsFromCandles({ coins: [dogeCoin], tenMinCandles: [{ symbol: 'DOGE-PERP', candles }], startMs, endMs }),
      fundingRates: [],
      initialCash: a('50000'),
      initialPositions: [{ symbol: 'DOGE-PERP', size, cost: mul(size, a('0.15')), margin: ZERO, leverage: 10, marginMode: 'cross' }],
      initialOrders: [],
      volume14d: ZERO,
      actualEvents: [],
      gaps: [],
    };

    // Catches: "Unknown" beside a trade so small that no price takes it, although the engine has ruled that out. The big one keeps its price.
    const [big] = buildPublicScenario(scenario).positions;
    expect(big?.liquidationPrice).not.toBeNull();
    expect(big).not.toHaveProperty('noLiquidation');
    const thousand = { symbol: 'DOGE-PERP', size: a('1000'), cost: a('150'), margin: ZERO, leverage: 10, marginMode: 'cross' as const };
    expect(buildPublicScenario({ ...scenario, initialPositions: [thousand] }).positions).toMatchObject([
      { liquidationPrice: null, noLiquidation: true },
    ]);

    const res = await runTwinFutures(scenario, { kind: 'close_all' }, null);
    expect(res.changed.refused).toBeNull();
    expect(res.changed.endPositions).toHaveLength(0);
    const closeFill = res.changed.events.find((e) => e.what === 'fill');
    expect(closeFill?.size).toBe(size);
    expect(res.receipt.reduce((s, l) => add(s, l.amount), ZERO)).toBe(res.difference);
    expect(res.receipt.reduce((s, l) => add(s, l.cents), ZERO)).toBe(res.differenceCents);
  });

  // Catches: pre-T0 unrealized PnL leaking between pricePnl and liquidationPnl, or unformatted dollar numbers in receipt detail strings.
  it('measures pricePnl and liquidationPnl strictly from T0 mark on btc-selloff-dec24 without pre-T0 leakage', async () => {
    const [selloff] = buildRecordedScenarios();
    if (!selloff) throw new Error('expected btc-selloff-dec24 scenario');

    const closed = await runTwinFutures(
      selloff,
      { kind: 'close', symbol: 'BTC-PERP', share: a('1'), orderType: 'market', price: null },
      null,
    );

    expect(closed.baseline.breakdown.pricePnl).toBe(ZERO);
    expect(closed.changed.breakdown.pricePnl).toBe(ZERO);
    expect(closed.changed.breakdown.liquidationPnl).toBe(ZERO);
    expect(closed.baseline.breakdown.liquidationPnl).toBe(a('-1086'));

    expect(closed.receipt.find((l) => l.key === 'price')).toBeUndefined();
    const liqLine = closed.receipt.find((l) => l.key === 'liquidation');
    expect(liqLine).toBeDefined();
    expect(liqLine?.amount).toBe(a('1086'));
    expect(liqLine?.cents).toBe(a('1086'));
    expect(liqLine?.detail).toContain('$48,');

    expect(describeDecision({ kind: 'margin', symbol: 'BTC-PERP', direction: 'add', amount: a('5575.9') })).toBe(
      'Add $5,575.90 BTC margin',
    );
    expect(
      describeDecision({
        kind: 'protect',
        symbol: 'BTC-PERP',
        stopAction: 'set',
        stopPrice: a('49275.1'),
        targetAction: 'keep',
        targetPrice: null,
      }),
    ).toBe('BTC: stop at 49,275.1');

    for (const outcome of [closed.baseline, closed.changed]) {
      const b = outcome.breakdown;
      expect(add(add(b.pricePnl, b.liquidationPnl), add(b.feesTotal, b.fundingTotal))).toBe(sub(outcome.endEquity, outcome.startEquity));
    }
    expect(closed.receipt.reduce((s, l) => add(s, l.amount), ZERO)).toBe(closed.difference);
    expect(closed.receipt.reduce((s, l) => add(s, l.cents), ZERO)).toBe(closed.differenceCents);
    expect(closed.differenceCents).toBe(sub(roundToCent(closed.changed.endEquity), roundToCent(closed.baseline.endEquity)));
  });

  // Catches: releasing open profit as cash in replay, or counting negative imported margin as locked money.
  it.each([
    { posted: '-300', amount: '500', limit: '0', accepted: false },
    { posted: '0', amount: '0.000001', limit: '0', accepted: false },
    { posted: '500', amount: '500.000001', limit: '500', accepted: false },
    { posted: '500', amount: '500', limit: '500', accepted: true },
  ])(
    'limits replay removal of $amount to positive posted margin ($posted) despite open profit',
    async ({ posted, amount, limit, accepted }) => {
      const startMs = Date.parse('2026-12-22T10:00:00Z');
      const candles = Array.from({ length: 10 }, (_, i) => ({
        openMs: startMs + i * 60_000,
        openPrice: a('20000'),
        highPrice: a('20000'),
        lowPrice: a('20000'),
        closePrice: a('20000'),
        baseVolume: a('10'),
      }));
      const steps = buildStepsFromCandles({
        coins: BTC_ETH_COINS,
        tenMinCandles: [{ symbol: 'BTC-PERP', candles }],
        startMs,
        endMs: startMs + TEN_MINUTES_MS,
      });
      const scenario: ReplayScenarioInternal = {
        id: 'test-isolated-margin',
        source: 'recorded',
        address: null,
        title: 'Isolated margin',
        subtitle: 'Open profit above posted margin',
        startMs,
        endMs: startMs + TEN_MINUTES_MS,
        primaryMarket: 'BTC-PERP',
        listedCoins: BTC_ETH_COINS,
        leadCandles: [],
        revealedCandles: [{ symbol: 'BTC-PERP', candles }],
        fundingRates: [],
        initialCash: a('1000'),
        initialPositions: [
          {
            symbol: 'BTC-PERP',
            size: a('1'),
            cost: a('10000'),
            margin: a(posted),
            leverage: 10,
            marginMode: 'isolated',
          },
        ],
        initialOrders: [],
        volume14d: ZERO,
        steps,
        actualEvents: [],
        gaps: [],
      };
      // Each position has 10,000 of open profit and needs only 2,000 of equity. Only posted money may leave.
      expect(buildPublicScenario(scenario).marginUsed).toBe(a(limit));
      const result = await runTwinFutures(scenario, { kind: 'margin', symbol: 'BTC-PERP', direction: 'remove', amount: a(amount) }, null);
      expect(result.changed.refused).toBe(accepted ? null : `at most ${limit} USDC can be removed from margin`);
      expect(result.changed.events.some((e) => e.what === 'decision')).toBe(accepted);
      expect(result.changed.events.some((e) => e.what === 'refused')).toBe(!accepted);
      expect(result.changed.frames.at(-1)?.cash).toBe(accepted ? a('1500') : scenario.initialCash);
      expect(result.changed.frames.at(-1)?.positions[0]?.margin).toBe(accepted ? ZERO : a(posted));
      expect(result.changed.endEquity).toBe(result.baseline.endEquity);
    },
  );
});
