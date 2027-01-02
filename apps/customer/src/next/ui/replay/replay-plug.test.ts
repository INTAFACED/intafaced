import { describe, expect, it, vi } from 'vitest';
import { atExit } from '../../base/exits';
import type { ReplayDecision, ReplayScenarioPublic } from '../../plug/replay';
import { deskAt, metaOf, read as readDesks, type Kinds } from '../desk/boxes/desks';
import { suggestedStop } from './prices';
import { exitsOf } from '../../base/exits-of.ts';
import { createReplayPlug } from './replay-plug';

const START_MS = Date.parse('2026-12-24T18:15:00.000Z');

const SAMPLE: ReplayScenarioPublic = {
  id: 'btc-selloff-dec24',
  title: 'BTC long · 10-minute selloff',
  subtitle: '24 Dec 2026, 18:15 UTC',
  source: 'recorded',
  address: null,
  startMs: START_MS,
  endMs: START_MS + 600_000,
  primaryMarket: 'BTC-PERP',
  markets: [
    {
      symbol: 'BTC-PERP',
      coin: 'BTC',
      szDecimals: 5,
      maxLeverage: 40,
      onlyIsolated: false,
      tickSize: '0.1',
      lotSize: '0.00001',
      markPrice: '49199',
      bid: '49199',
      ask: '49199.1',
    },
  ],
  leadCandles: [
    {
      symbol: 'BTC-PERP',
      candles: [
        {
          openMs: START_MS - 120_000,
          openPrice: '49250',
          highPrice: '49260',
          lowPrice: '49200',
          closePrice: '49210',
          baseVolume: '12',
        },
        {
          openMs: START_MS - 60_000,
          openPrice: '49210',
          highPrice: '49220',
          lowPrice: '49190',
          closePrice: '49199',
          baseVolume: '15',
        },
        // Even if a future candle were accidentally present, the plug filters strictly < startMs.
        {
          openMs: START_MS,
          openPrice: '49199',
          highPrice: '49200',
          lowPrice: '48700',
          closePrice: '48711',
          baseVolume: '90',
        },
      ],
    },
  ],
  startEquity: '4297.5',
  startCash: '1800',
  free: '1800',
  marginUsed: '2950',
  openProfit: '-452.5',
  makerFeeBps: '1.5',
  takerFeeBps: '4.5',
  positions: [
    {
      symbol: 'BTC-PERP',
      side: 'long',
      size: '2.5',
      entryPrice: '49380',
      markPrice: '49199',
      margin: '2950',
      leverage: 40,
      marginMode: 'isolated',
      unrealisedPnl: '-452.5',
      liquidationPrice: '48808.2',
    },
  ],
  orders: [],
  gaps: [],
};

describe('createReplayPlug', () => {
  // A selected subset must never be confirmed as a close of the entire book.
  it('refuses a filtered bulk close before it can become close_all', async () => {
    const plug = createReplayPlug({ scenario: SAMPLE, onDecision: async () => ({ ok: true }) });
    expect(await plug.review({ do: 'close all', except: ['BTC-PERP'] })).toMatchObject({ refused: 'replay.invalid' });
    expect(await plug.review({ do: 'close all', only: ['ETH-PERP'] })).toMatchObject({ refused: 'replay.invalid' });
  });

  // Catches: using rounded entry in a what-if or the opening mark for a short's closing fee.
  it('preserves open profit at the mark and quotes the ask for a short close', () => {
    const position = SAMPLE.positions[0];
    const market = SAMPLE.markets[0];
    if (!position || !market) throw new Error('Missing BTC position');
    const plug = createReplayPlug({
      scenario: {
        ...SAMPLE,
        positions: [{ ...position, side: 'short', size: '10', entryPrice: '49000', unrealisedPnl: '-1989.962', liquidationPrice: null }],
        markets: [{ ...market, ask: '49200' }],
      },
      onDecision: async () => ({ ok: true }),
    });
    expect(plug.whatIf({ 'BTC-PERP': '49199' }).positions[0]?.profit).toBe('-1989.962');
    expect(plug.whatIf({ 'BTC-PERP': '49200' }).positions[0]?.profit).toBe('-1999.962');
    expect(plug.preview({ do: 'close all' }).fee).toBe('221.4');
  });

  // Catches: a review that says what the order costs and leaves out the stop it brings.
  it('names the stop and the target of an order that opens a trade, now and at a limit', () => {
    const plug = createReplayPlug({ scenario: { ...SAMPLE, positions: [] }, onDecision: async () => ({ ok: true }) }),
      order = {
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'base', amount: '0.01' },
        stop: '48000',
        target: '51000',
      } as const,
      both = { stop: '48000', target: '51000' },
      rest = { leverage: '10' } as const;
    expect(exitsOf(plug.preview({ ...order, ...rest, kind: 'market' }))).toEqual(both);
    expect(exitsOf(plug.preview({ ...order, ...rest, kind: 'limit', price: '49000' }))).toEqual(both);
  });

  // Catches: the account's own rate shown for a market that charges another, while the run itself takes the market's.
  it('shows the fee of the market that is traded', () => {
    const market = SAMPLE.markets[0];
    if (!market) throw new Error('Missing BTC market');
    const feeAt = (rates: Pick<typeof market, 'makerFeeBps' | 'takerFeeBps'>) => {
      const plug = createReplayPlug({
        scenario: { ...SAMPLE, markets: [{ ...market, bid: '49199', ...rates }] },
        onDecision: async () => ({ ok: true }),
      });
      return plug.preview({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
    };
    // 2.5 BTC at $49,199 is $122,997.50: 0.045% of it is $55.348875, and 0.09% is twice that.
    expect(feeAt({}).fee).toBe('55.348875');
    expect(feeAt({ makerFeeBps: '3', takerFeeBps: '9' }).fee).toBe('110.69775');
    expect(feeAt({ makerFeeBps: '0.3', takerFeeBps: '0.9' })).toMatchObject({ fee: '11.069775', earns: { amount: '-463.569775' } });
  });

  // Catches: an estimate with the exchange's part alone, while the real order pays ours too, each rounded down by itself.
  it('counts our own part in every estimate, and only where the account pays one', () => {
    const [market, position] = [SAMPLE.markets[0], SAMPLE.positions[0]];
    if (!market || !position) throw new Error('Missing BTC');
    const plugAt = (platformFeeBps: string | undefined, standing?: string) =>
      createReplayPlug({
        scenario: {
          ...SAMPLE,
          markets: [{ ...market, bid: '193', ask: '193', markPrice: '193', takerFeeBps: '0.9', makerFeeBps: '0.3', platformFeeBps }],
          positions: [{ ...position, size: '2.57513', entryPrice: '193', markPrice: '193', unrealisedPnl: '0', liquidationPrice: null }],
          orders: [
            {
              id: 'stop',
              symbol: 'BTC-PERP',
              side: 'sell',
              kind: 'stop',
              price: '180',
              triggerPrice: '190',
              size: '2.57513',
              reduceOnly: true,
              ...(standing === undefined ? {} : { platformFeeBps: standing }),
            },
          ],
        },
        onDecision: async () => ({ ok: true }),
      });
    const close = { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' } as const;
    // $497.00009 at 0.009% is $0.0447300081 and at 0.005% $0.0248500045.
    expect(plugAt('0.5').preview(close)).toMatchObject({ fee: '0.06958', earns: { amount: '-0.06958' } });
    expect(plugAt('0.5').preview({ do: 'close all' }).fee).toBe('0.06958');
    expect(plugAt('0.5').preview({ do: 'flip', market: 'BTC-PERP' }).fee).toBe('0.13916');
    expect(plugAt('0').preview(close).fee).toBe('0.04473');
    expect(plugAt(undefined).preview(close).fee).toBe('0.04473');

    // $489.2747 at the stop: $0.044034 and $0.024463. One that was placed without our part keeps that.
    const stopOf = (plug: ReturnType<typeof plugAt>) => {
      const read = plug.positions.read();
      return read.is === 'known' ? read.value[0]?.stop?.ahead : null;
    };
    expect(stopOf(plugAt('0.5'))).toBe('-7.793887');
    expect(stopOf(plugAt('0.5', '0'))).toBe('-7.769424');

    // It opens at one price and closes at another, by a limit order in and a market order out.
    const opened = plugAt('0.5').preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '1' },
      kind: 'limit',
      price: '190',
      stop: '180',
      target: 'none',
      leverage: '10',
    });
    // In: $0.0057 + $0.0095. Out: $0.0162 + $0.009.
    expect(opened).toMatchObject({ fee: '0.0152', ownIfStop: '-10.0404' });
  });

  // Catches: future candles leaking onto the desk chart before the user runs, or send failing to isolate decisions.
  it('hides candles at or after startMs and intercepts confirmed desk decisions cleanly', async () => {
    const received: ReplayDecision[] = [];
    const onDecision = vi.fn(async (d: ReplayDecision) => {
      received.push(d);
      return { ok: true as const };
    });
    const plug = createReplayPlug({ scenario: SAMPLE, onDecision });

    const oneMin = plug.candles('BTC-PERP', '1m').read();
    expect(oneMin.is).toBe('known');
    if (oneMin.is === 'known') {
      expect(oneMin.value.length).toBe(2);
      for (const bar of oneMin.value) expect(bar.t).toBeLessThan(START_MS);
    }

    // Every Live snapshot must be referentially stable across back-to-back read() calls (prevents React #185)
    for (const live of [
      plug.who,
      plug.markets,
      plug.quotes,
      plug.quote('BTC-PERP'),
      plug.quote('UNKNOWN-PERP'),
      plug.book('BTC-PERP'),
      plug.prints('BTC-PERP'),
      plug.candles('BTC-PERP', '1m'),
      plug.account,
      plug.worth('1D'),
      plug.change('1D'),
      plug.holdings,
      plug.positions,
      plug.orders,
      plug.fills,
      plug.events,
      plug.dangers,
      plug.holds,
      plug.watchlist,
    ]) {
      expect(live.read()).toBe(live.read());
    }

    // Quotes carry fresh wall-clock read time so Desk Review never marks historical scenarios stale, and change24h stays honestly null
    const q = plug.quote('BTC-PERP').read();
    expect(q.is).toBe('known');
    if (q.is === 'known') {
      expect(Date.now() - q.at).toBeLessThan(5_000);
      expect(q.value.change24h).toBeNull();
    }

    // Historical order book depth & tick prints are never invented
    expect(plug.book('BTC-PERP').read().is).toBe('unknown');
    expect(plug.prints('BTC-PERP').read().is).toBe('unknown');

    // Charts default to 1-minute candles via isolated kept() storage
    const chartChoice = plug.kept?.('desk:chart:main', { step: '1h', style: 'candles' })?.read();
    expect(chartChoice?.is).toBe('known');
    if (chartChoice?.is === 'known') expect(chartChoice.value.step).toBe('1m');

    // whatIf caps isolated loss at margin, flags liquidation, and never deducts isolated losses from free cash
    const liqCase = plug.whatIf({ 'BTC-PERP': '48500' });
    expect(liqCase.positions[0]?.ends).toBe('liquidation');
    expect(liqCase.unsure).toBe(true);
    expect(liqCase.free).toBe('1800');
    expect(Number(liqCase.equity)).toBeGreaterThanOrEqual(0);
    const extremeCase = plug.whatIf({ 'BTC-PERP': '10000' });
    expect(extremeCase.free).toBe('1800');
    expect(extremeCase.equity).toBe('1800');

    // Max size leaves room for fees and is never refused for its size
    const maxPreview = plug.preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'free', amount: '1' },
      kind: 'market',
      leverage: '40',
      stop: 'none',
      target: 'none',
    });
    expect(maxPreview.problems.filter((p) => p.weight === 'stops')).toEqual([]);

    // Opposing order closing the full 2.5 BTC long needs no opening margin and reports effect 'closes'
    const closeByOpen = plug.preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'short',
      size: { in: 'base', amount: '2.5' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    });
    expect(closeByOpen.effect).toBe('closes');
    expect(closeByOpen.margin).toBe('0');
    expect(closeByOpen.problems.filter((p) => p.weight === 'stops')).toEqual([]);

    // Opposing order larger than 2.5 BTC reports effect 'turns' and charges margin only for the excess
    const turnByOpen = plug.preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'short',
      size: { in: 'base', amount: '3' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    });
    expect(turnByOpen.effect).toBe('turns');
    expect(turnByOpen.problems.filter((p) => p.weight === 'stops')).toEqual([]);

    // Stop on the wrong side of mark is rejected at review
    const bad = await plug.review({ do: 'protect', market: 'BTC-PERP', stop: '49500', target: 'keep' });
    expect('refused' in bad).toBe(true);

    expect(
      suggestedStop({ ...SAMPLE.positions[0]!, side: 'short', markPrice: '49273', liquidationPrice: '90575.4' }, SAMPLE.markets[0]!),
    ).toBe('49519');
    expect('refused' in (await plug.review({ do: 'protect', market: 'BTC-PERP', stop: '49004.6', target: 'keep' }))).toBe(true);
    expect('refused' in (await plug.review({ do: 'protect', market: 'BTC-PERP', stop: '48215', target: 'keep' }))).toBe(true);
    const addOrder = plug.preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.01' },
      kind: 'market',
      stop: '49050',
      target: 'none',
    });
    expect(addOrder.ifStop).toBeNull();
    expect(addOrder.ownIfStop).not.toBeNull();
    expect(addOrder.stops).toEqual({ covers: '0.01', of: '2.51' });

    // Valid stop passes review and calls onDecision on send
    const good = await plug.review({ do: 'protect', market: 'BTC-PERP', stop: '49050', target: 'keep' });
    expect('refused' in good).toBe(false);
    if ('refused' in good) return;
    const outcome = await plug.send(good);
    expect(outcome.result).toBe('accepted');
    expect((await plug.send(good)).result).toBe('refused');
    expect(onDecision).toHaveBeenCalledTimes(1);
    expect(received[0]).toEqual({
      kind: 'protect',
      symbol: 'BTC-PERP',
      stopAction: 'set',
      stopPrice: '49050',
      targetAction: 'keep',
      targetPrice: null,
    });

    // Open and flip review cleanly, while unsupported trigger/post-only entries are stopped
    const flip = await plug.review({ do: 'flip', market: 'BTC-PERP' });
    expect('refused' in flip).toBe(false);
    const triggerOpen = plug.preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.1' },
      kind: 'market',
      when: '49300',
      stop: 'none',
      target: 'none',
    });
    expect(triggerOpen.problems.some((p) => p.weight === 'stops')).toBe(true);
    const postOnlyOpen = plug.preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.1' },
      kind: 'limit',
      price: '49100',
      lasts: 'maker only',
      stop: 'none',
      target: 'none',
    });
    expect(postOnlyOpen.problems.some((p) => p.weight === 'stops')).toBe(true);

    // A failed replay run surfaces as refused from send rather than a false accepted receipt
    const failingPlug = createReplayPlug({
      scenario: SAMPLE,
      onDecision: async () => ({ ok: false, words: 'Replay expired.' }),
    });
    const revFail = await failingPlug.review({ do: 'close all' });
    expect('refused' in revFail).toBe(false);
    if (!('refused' in revFail)) {
      const failOut = await failingPlug.send(revFail);
      expect(failOut).toEqual({ result: 'refused', code: 'replay.failed', words: 'Replay expired.' });
    }

    // Removing margin above isolatedMarginLimits (10% notional floor + open P&L) is blocked in preview and review
    const takeTooMuch = plug.preview({ do: 'margin', market: 'BTC-PERP', change: 'take', amount: '1000' });
    expect(takeTooMuch.problems.some((p) => p.weight === 'stops')).toBe(true);
    expect(takeTooMuch.ownMargin?.most).toBe('0');
    expect(takeTooMuch.ownMargin?.after).toBeNull();
    const revTakeTooMuch = await plug.review({ do: 'margin', market: 'BTC-PERP', change: 'take', amount: '1000' });
    expect('refused' in revTakeTooMuch).toBe(true);

    // Opening with a marginMode that differs from what the replay engine uses is refused cleanly
    const wrongMode = plug.preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.1' },
      kind: 'market',
      marginMode: 'cross',
      stop: 'none',
      target: 'none',
    });
    expect(wrongMode.problems.some((p) => p.weight === 'stops')).toBe(true);
    const revWrongMode = await plug.review({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.1' },
      kind: 'market',
      marginMode: 'cross',
      stop: 'none',
      target: 'none',
    });
    expect('refused' in revWrongMode).toBe(true);

    // Withdraw is refused cleanly
    const wd = await plug.review({ do: 'withdraw', asset: 'USDC', amount: '100', to: '0x1111111111111111111111111111111111111111' });
    expect('refused' in wd).toBe(true);

    // 24h account change is honestly unknown (never fabricated $0.00)
    expect(plug.change('1D').read().is).toBe('unknown');

    // Replay desk layout parses cleanly with 1m candles active on chart1
    const boxKinds: Kinds = new Map(
      ['strip', 'chart', 'book', 'trades', 'ticket', 'watchlist', 'account', 'positions', 'orders', 'history', 'funding'].map((kind) => [
        kind,
        metaOf({ kind, least: { w: 180, h: 90 }, likes: { w: 400, h: 300 } }),
      ]),
    );
    const rawBoxes = plug.kept?.<unknown>('desk:boxes', null).read();
    expect(rawBoxes?.is).toBe('known');
    const parsed = readDesks(rawBoxes && rawBoxes.is === 'known' ? rawBoxes.value : null, boxKinds);
    expect(parsed.hurt).toBeNull();
    expect(parsed.desks.on).toBe('trading');
    const trading = parsed.desks.all.find((d) => d.id === 'trading')!;
    const laptop = deskAt(trading, 1700, 880, boxKinds);
    expect(laptop.boxes['chart1']?.chosen).toEqual({ step: '1m' });
  });

  // Catches: "Unknown" where the engine ruled a liquidation out, or "None" where it only couldn't tell.
  it('says no price takes the trade only when the engine ruled it out', () => {
    const position = { ...SAMPLE.positions[0]!, liquidationPrice: null };
    const plugWith = (one: typeof position & { noLiquidation?: true }) =>
      createReplayPlug({ scenario: { ...SAMPLE, positions: [one] }, onDecision: async () => ({ ok: true }) });
    const safe = plugWith({ ...position, noLiquidation: true }),
      unsure = plugWith(position);
    const shown = (plug: typeof safe) => {
      const read = plug.positions.read();
      return read.is === 'known' ? read.value[0]?.noLiquidation : 'unread';
    };
    expect(shown(safe)).toBe(true);
    expect(shown(unsure)).toBeUndefined();
    const after = (plug: typeof safe, share: string) =>
      plug.preview({ do: 'close', market: 'BTC-PERP', share, kind: 'market' }).noLiquidationAfter;
    expect(after(safe, '0.5')).toBe(true);
    expect(after(safe, '1')).toBeUndefined();
    expect(after(unsure, '0.5')).toBeUndefined();
  });

  // Catches: add-to-position preview counting a partial stop or non-reduceOnly entry trigger as covering the whole existing position.
  it('sums only closing stops capped at position size when previewing an add-to-position', () => {
    const basePos = SAMPLE.positions[0];
    if (!basePos) throw new Error('Missing BTC position');
    const oneBtc = { ...basePos, size: '1' };

    // 1. Single partial stop of 0.1 BTC and partial target of 0.2 BTC on a 1 BTC long:
    //    partial exits omit whole-position money figures (atExit is null), and adding 0.5 covers 0.1 (no new stop) or 0.6 (with new stop).
    const partialPlug = createReplayPlug({
      scenario: {
        ...SAMPLE,
        source: 'practice',
        positions: [oneBtc],
        orders: [
          {
            id: 'stop-partial',
            symbol: 'BTC-PERP',
            side: 'sell',
            kind: 'stop',
            price: '44000',
            triggerPrice: '49000',
            size: '0.1',
            reduceOnly: true,
          },
          {
            id: 'target-partial',
            symbol: 'BTC-PERP',
            side: 'sell',
            kind: 'target',
            price: '55000',
            triggerPrice: '50500',
            size: '0.2',
            reduceOnly: true,
          },
        ],
      },
      onDecision: async () => ({ ok: true }),
    });
    const partialPos = partialPlug.positions.read();
    expect(partialPos.is).toBe('known');
    if (partialPos.is === 'known') {
      const btc = partialPos.value[0];
      expect(btc?.stop).toEqual({
        orderId: 'stop-partial',
        trigger: '49000',
        result: null,
        open: null,
        covers: '0.1',
        bare: '0.9',
      });
      expect(atExit(btc?.stop)).toBeNull();
      expect(btc?.target).toEqual({
        orderId: 'target-partial',
        trigger: '50500',
        result: null,
        open: null,
        covers: '0.2',
        bare: '0.8',
      });
      expect(atExit(btc?.target)).toBeNull();
    }
    const addWithoutStop = partialPlug.preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.5' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    });
    expect(addWithoutStop.stops).toEqual({ covers: '0.1', of: '1.5' });
    const addWithStop = partialPlug.preview({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '0.5' },
      kind: 'market',
      stop: '49050',
      target: 'none',
    });
    expect(addWithStop.stops).toEqual({ covers: '0.6', of: '1.5' });

    // 2. Multiple partial closing stops sum cleanly and cap at existing pos.size before adding the new stop.
    const multiPlug = createReplayPlug({
      scenario: {
        ...SAMPLE,
        source: 'practice',
        positions: [oneBtc],
        orders: [
          {
            id: 'stop-a',
            symbol: 'BTC-PERP',
            side: 'sell',
            kind: 'stop',
            price: '44000',
            triggerPrice: '49000',
            size: '0.7',
            reduceOnly: true,
          },
          {
            id: 'stop-b',
            symbol: 'BTC-PERP',
            side: 'sell',
            kind: 'stop',
            price: '44000',
            triggerPrice: '48950',
            size: '0.6',
            reduceOnly: true,
          },
        ],
      },
      onDecision: async () => ({ ok: true }),
    });
    const multiPos = multiPlug.positions.read();
    expect(multiPos.is).toBe('known');
    if (multiPos.is === 'known') {
      expect(multiPos.value[0]?.stop).toEqual({
        orderId: 'stop-a',
        trigger: '49000',
        result: '-688.54325',
        open: '-688.54325',
        ahead: '-236.04325',
      });
    }
    expect(
      multiPlug.preview({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'base', amount: '0.5' },
        kind: 'market',
        stop: 'none',
        target: 'none',
      }).stops,
    ).toEqual({ covers: '1', of: '1.5' });

    // 3. A reduceOnly: false entry trigger stop must not count toward existing position protection.
    const entryTriggerPlug = createReplayPlug({
      scenario: {
        ...SAMPLE,
        source: 'practice',
        positions: [oneBtc],
        orders: [
          {
            id: 'entry-buy-stop',
            symbol: 'BTC-PERP',
            side: 'buy',
            kind: 'stop',
            price: '51000',
            triggerPrice: '50500',
            size: '1',
            reduceOnly: false,
          },
        ],
      },
      onDecision: async () => ({ ok: true }),
    });
    expect(
      entryTriggerPlug.preview({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'base', amount: '0.5' },
        kind: 'market',
        stop: 'none',
        target: 'none',
      }).stops,
    ).toEqual({ covers: '0', of: '1.5' });
    expect(
      entryTriggerPlug.preview({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'base', amount: '0.5' },
        kind: 'market',
        stop: '49050',
        target: 'none',
      }).stops,
    ).toEqual({ covers: '0.5', of: '1.5' });
  });
});
