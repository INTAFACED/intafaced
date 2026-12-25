import { describe, expect, it, vi } from 'vitest';
import { add, formatAmount, mul, sub, ZERO } from '@intafaced/ledger-client/money';
import type { RealAccount, RealFill, RealRecord } from '@intafaced/address-reader';
import type { ReplayDecision } from '@intafaced/venue-contracts';
import type { ListedCoin } from '../market.js';
import { a, fillsOf, money, openOf, order, person, positionOf, send, world } from '../practice.testkit.js';
import type { PublicReads } from '../venue.js';
import { buildPublicScenario, describeDecision, runTwinFutures } from './run.js';
import { BTC_ETH_COINS, buildRecordedScenarios } from './scenarios.js';
import { buildStepsFromCandles, roundToCent, TEN_MINUTES_MS, type ReplayScenarioInternal } from './types.js';

const SCOPE_A = 'owner:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SCOPE_B = 'owner:0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PUBLIC = '0x1234567890abcdef1234567890abcdef12345678';

describe('ten-minute twin-future replay', () => {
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
      lists: [{ list: '', token: 0, worth: a('4200'), positions: [] }],
      coins: [],
      orders: [],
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
      others: vi.fn(async () => []),
      fills: vi.fn(async () => ({ fromMs: null, lines: fills })),
      funding: vi.fn(async () => []),
      moves: vi.fn(async () => ({ fromMs: null, lines: [] })),
    };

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
      expect(loaded.scenario.gaps.some((g) => /order book/i.test(g))).toBe(true);
      expect(loaded.scenario.gaps.some((g) => /unfilled stops/i.test(g))).toBe(true);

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
