import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RealAccount, RealCoins, RealFill, RealPosition, RealRecord } from '@intafaced/address-reader';
import { add, ZERO } from '@intafaced/ledger-client/money';
import type { ReplayEvent, ReplayLookupState, ReplayPlatformFees } from '@intafaced/venue-contracts';
import { a, COINS as LISTED, exit, key, market, openOf, order, person, send, world, type World } from '../practice.testkit.js';
import { feeOn } from '../fees.js';
import { PracticeStore } from '../store.js';
import type { PublicReads } from '../venue.js';
import type { ReplayAddressReads } from './from-address.js';
import { MINUTE_MS } from './types.js';

const COPIED_PUBLIC = '0x92cbb22a9b9fc01da9914c9b39ed904dd61b859c';
const COINS: RealCoins = {
  prices: new Map([[0, a('1')]]),
  pairs: new Map(),
  named: new Map([['USDC', 0]]),
};

async function waitDone(poll: () => Promise<{ readonly value: ReplayLookupState | null }>): Promise<ReplayLookupState> {
  return vi.waitFor(async () => {
    const res = (await poll()).value;
    if (!res || res.state === 'waiting' || res.state === 'reading') {
      throw new Error('still running');
    }
    return res;
  });
}

function makeBtcCandles(startMs: number, count: number, priceAt: (idx: number) => { o: string; h: string; l: string; c: string }) {
  return Array.from({ length: count }, (_, idx) => {
    const p = priceAt(idx);
    return { openMs: startMs + idx * MINUTE_MS, open: p.o, high: p.h, low: p.l, close: p.c, volume: '10' };
  });
}

describe('own play-money and copied account replay (project-state#5642)', () => {
  const worlds: World[] = [];
  afterEach(() => {
    while (worlds.length > 0) worlds.pop()?.close();
  });

  // Catches: signed-in play account querying public Hyperliquid instead of local practice history, or failing cent reconciliation.
  it('replays a person’s own play trades from local practice history without calling public Hyperliquid account reads', async () => {
    const t0 = Date.parse('2026-12-26T08:00:00Z');
    const reads = {
      account: vi.fn(async () => {
        throw new Error('public Hyperliquid account read must not be called for own play account');
      }),
      positions: vi.fn(async () => {
        throw new Error('public Hyperliquid positions read must not be called for own play account');
      }),
      fills: vi.fn(async () => {
        throw new Error('public Hyperliquid fills read must not be called for own play account');
      }),
      fillsByTime: vi.fn(async () => {
        throw new Error('public Hyperliquid fillsByTime read must not be called for own play account');
      }),
      record: vi.fn(async () => {
        throw new Error('public Hyperliquid record read must not be called for own play account');
      }),
      role: vi.fn(async () => ({ is: 'account' as const })),
      loans: vi.fn(async () => []),
      others: vi.fn(async () => []),
      volume: vi.fn(async () => new Map()),
      coins: vi.fn(async () => COINS),
      traders: vi.fn(async () => []),
      funding: vi.fn(async () => []),
      moves: vi.fn(async () => ({ fromMs: null, lines: [] })),
    } satisfies PublicReads & ReplayAddressReads;

    const w = world({ now: '2026-12-26T07:59:10Z', start: '10000', addresses: reads });
    worlds.push(w);
    const trader = person('own-play-trader');
    const stranger = person('stranger-play-trader');

    w.live('BTC', { bid: '50000', ask: '50000', mark: '50000' });
    const opened = await send(w, trader, market('buy', { amount: '0.5', price: '51000' }));
    expect(opened.definite && opened.accepted).toBe(true);

    // Populate 60 lead minutes + 15 minutes of BTC drop from 50,000 down to 48,400 (-$800 on 0.5 BTC)
    w.opens.push(
      ...makeBtcCandles(t0 - 60 * MINUTE_MS, 60, () => ({ o: '50000', h: '50050', l: '49950', c: '50000' })),
      ...makeBtcCandles(t0, 15, (i) => {
        const open = 50_000 - i * 100;
        const close = 50_000 - (i + 1) * 100;
        return { o: String(open), h: String(open + 10), l: String(close - 10), c: String(close) };
      }),
    );

    // Advance 15 complete minutes after the opening fill
    w.now = t0 + 15 * MINUTE_MS;

    const started = (await w.venue.replayOwnAccount('own:u1:v1', trader.account, { kind: 'start' })).value;
    expect(started).not.toBeNull();
    const settled = await waitDone(() => w.venue.replayOwnAccount('own:u1:v1', trader.account, { kind: 'poll' }));
    expect(settled.state).toBe('done');
    expect(settled.outcome?.ok).toBe(true);
    if (!settled.outcome || !settled.outcome.ok) return;

    const scenario = settled.outcome.scenario;
    expect(scenario.source).toBe('practice');
    expect(scenario.address).toBeNull();
    expect(scenario.primaryMarket).toBe('BTC-PERP');
    expect(scenario.positions).toHaveLength(1);
    expect(scenario.positions[0]?.size).toBe(a('0.5'));
    expect(scenario.positions[0]?.side).toBe('long');

    // Zero public Hyperliquid account/fills/record calls were made
    expect(reads.account).not.toHaveBeenCalled();
    expect(reads.positions).not.toHaveBeenCalled();
    expect(reads.fills).not.toHaveBeenCalled();
    expect(reads.fillsByTime).not.toHaveBeenCalled();
    expect(reads.record).not.toHaveBeenCalled();

    // Closing at T0 beats doing nothing and reconciles to the exact cent
    const run = (await w.venue.replayRun('own:u1:v1', { scenarioId: scenario.id, decisionB: { kind: 'close_all' } })).value;
    expect(run).not.toBeNull();
    if (!run) return;
    expect(run.identical).toBe(false);
    expect(run.difference > ZERO).toBe(true);
    const sumCents = run.receipt.reduce((sum, line) => add(sum, line.cents), ZERO);
    expect(sumCents).toBe(run.differenceCents);

    // Strict isolation: another caller's scope cannot read or run this scenario
    expect((await w.venue.replayScenario('own:u2:v1', scenario.id)).value).toBeNull();
    expect((await w.venue.replayScenario('visitor:v1', scenario.id)).value).toBeNull();
    expect((await w.venue.replayRun('own:u2:v1', { scenarioId: scenario.id, decisionB: null })).value).toBeNull();
    // Fresh account with zero trades gets an honest one-sentence explanation
    const empty = (await w.venue.replayOwnAccount('own:u2:v2', stranger.account, { kind: 'start' })).value;
    expect(empty?.state).toBe('failed');
    expect(empty?.outcome?.ok).toBe(false);
    if (empty?.outcome && !empty.outcome.ok) {
      expect(empty.outcome.failure).toBe('nothing_there');
      expect(empty.outcome.words).toContain('ten complete minutes');
    }
  });

  // Catches: too-short play history failing to state from when it works, or always-up play history crashing.
  it('states in one sentence from when own play replay works when history is too short or has no dip', async () => {
    const t0 = Date.parse('2026-12-26T08:00:00Z');
    const w = world({ now: '2026-12-26T08:02:15Z', start: '10000' });
    worlds.push(w);
    const trader = person('fresh-play-trader');

    w.live('BTC', { bid: '50000', ask: '50000', mark: '50000' });
    await send(w, trader, market('buy', { amount: '0.2', price: '51000' }));

    // Only 3 minutes later: first complete minute is 08:03, so 10 complete minutes finishes at 08:13 UTC
    w.now = Date.parse('2026-12-26T08:05:30Z');
    const tooSoon = (await w.venue.replayOwnAccount('own:u1:v1', trader.account, { kind: 'start' })).value;
    expect(tooSoon?.state).toBe('failed');
    expect(tooSoon?.outcome?.ok).toBe(false);
    if (tooSoon?.outcome && !tooSoon.outcome.ok) {
      expect(tooSoon.outcome.failure).toBe('no_window');
      expect(tooSoon.outcome.words).toContain('08:13 UTC');
    }

    // Move past 08:15 UTC with strictly rising candles: no losing 10-minute window yet
    w.opens.push(
      ...makeBtcCandles(t0 - 60 * MINUTE_MS, 90, (i) => {
        const px = 50_000 + i * 20;
        return { o: String(px), h: String(px + 25), l: String(px), c: String(px + 20) };
      }),
    );
    w.now = Date.parse('2026-12-26T08:16:00Z');
    await w.venue.replayOwnAccount('own:u1:v2', trader.account, { kind: 'start' });
    const noDip = await waitDone(() => w.venue.replayOwnAccount('own:u1:v2', trader.account, { kind: 'poll' }));
    expect(noDip.state).toBe('failed');
    expect(noDip.outcome?.ok).toBe(false);
    if (noDip.outcome && !noDip.outcome.ok) {
      expect(noDip.outcome.failure).toBe('no_window');
      expect(noDip.outcome.words).toContain('dips over ten complete minutes');
    }
  });

  // Catches: copied account ignoring its source public Hyperliquid address.
  it('uses the public Hyperliquid address a copied account was copied from', async () => {
    const t0 = Date.parse('2026-12-26T08:00:00Z');
    const pos: RealPosition = {
      coin: 'BTC',
      size: a('1'),
      value: a('49000'),
      profit: a('-1000'),
      margin: ZERO,
      isolated: false,
      leverage: 10,
    };
    const realAccount: RealAccount = {
      atMs: t0 + 15 * MINUTE_MS,
      steady: true,
      money: 'by list',
      coins: [{ token: 0, name: 'USDC', total: a('50000') }],
      lists: [{ list: '', token: 0, worth: a('50000'), positions: [pos] }],
      leverage: new Map([['BTC', { leverage: 10, isolated: false }]]),
      orders: [],
      ordersCut: false,
      sliced: [],
    };
    const realFill: RealFill = {
      id: 'f1',
      orderId: 'o1',
      coin: 'BTC',
      side: 'buy',
      size: a('1'),
      price: a('50000'),
      taker: true,
      fee: a('22.5'),
      feeCoin: 'USDC',
      made: null,
      before: ZERO,
      atMs: t0 - 5 * MINUTE_MS,
      liquidates: false,
    };
    const record: RealRecord = {
      now: { worth: a('49000'), futures: a('-1000') },
      points: [
        { atMs: t0 - 10 * MINUTE_MS, worth: a('50000'), made: ZERO },
        { atMs: t0 + 10 * MINUTE_MS, worth: a('48800'), made: a('-1200') },
      ],
      futures: [
        { atMs: t0 - 10 * MINUTE_MS, made: ZERO },
        { atMs: t0 + 10 * MINUTE_MS, made: a('-1200') },
      ],
    };
    const reads = {
      account: vi.fn(async () => realAccount),
      money: vi.fn(async () => 'by list' as const),
      spot: vi.fn(async () => []),
      positions: vi.fn(async () => realAccount.lists),
      fills: vi.fn(async () => ({ lines: [realFill], fromMs: null })),
      fillsByTime: vi.fn(async () => ({ lines: [realFill], fromMs: null, truncated: false })),
      record: vi.fn(async () => record),
      role: vi.fn(async () => ({ is: 'account' as const })),
      loans: vi.fn(async () => []),
      others: vi.fn(async () => []),
      volume: vi.fn(async () => new Map()),
      coins: vi.fn(async () => COINS),
      traders: vi.fn(async () => []),
      funding: vi.fn(async () => []),
      marginMoves: vi.fn(async () => []),
      moves: vi.fn(async () => ({ fromMs: null, lines: [] })),
    } satisfies PublicReads & ReplayAddressReads;

    const w = world({ now: '2026-12-26T08:15:00Z', start: '10000', addresses: reads });
    worlds.push(w);
    const copier = person('copied-trader');

    w.live('BTC', { bid: '49000', ask: '49000', mark: '49000' });
    w.opens.push(
      ...makeBtcCandles(t0 - 60 * MINUTE_MS, 60, () => ({ o: '50000', h: '50020', l: '49980', c: '50000' })),
      ...makeBtcCandles(t0, 15, (i) => {
        const open = 50_000 - i * 120;
        const close = 50_000 - (i + 1) * 120;
        return { o: String(open), h: String(open + 10), l: String(close - 10), c: String(close) };
      }),
    );

    // Read & auto-copy the public address onto copier's fresh play account
    await w.venue.readForCopy(copier.account, { address: COPIED_PUBLIC });
    await vi.waitFor(async () => {
      expect((await w.venue.accountCopy(copier.account)).value.copy?.address).toBe(COPIED_PUBLIC);
    });

    await w.venue.replayOwnAccount('own:u3:v3', copier.account, { kind: 'start' });
    const settled = await waitDone(() => w.venue.replayOwnAccount('own:u3:v3', copier.account, { kind: 'poll' }));
    expect(settled.state).toBe('done');
    expect(settled.outcome?.ok).toBe(true);
    if (!settled.outcome || !settled.outcome.ok) return;

    expect(settled.outcome.scenario.source).toBe('address');
    expect(settled.outcome.scenario.address).toBe(COPIED_PUBLIC);
    expect(reads.positions).toHaveBeenCalledWith(COPIED_PUBLIC, 'replay', expect.anything());
    expect(settled.outcome.scenario.startEquity > ZERO).toBe(true);
  });

  // Catches: single-trade replay returning a costlier other trade, rejecting a <10m trade, or searching the 4h before now on a long trade.
  it('scopes own replay strictly to one closed trade: short <10m trade runs past close, long trade searches inside trade, and invalid trades refuse without fallback', async () => {
    const t0 = Date.parse('2026-12-26T08:00:00Z');
    const w = world({ now: '2026-12-26T08:00:10Z', start: '20000' });
    worlds.push(w);
    const trader = person('single-trade-trader');

    // Open a short-lived HYPE trade (3.5 minutes: 08:00:10 -> 08:03:40) and a larger BTC position that crashes later at 08:08.
    w.live('HYPE', { bid: '25', ask: '25', mark: '25' });
    w.live('BTC', { bid: '25', ask: '25', mark: '25' });
    const openHype = await send(w, trader, market('buy', { symbol: 'HYPE-PERP', amount: '100', price: '26' }));
    const openBtc = await send(w, trader, market('buy', { symbol: 'BTC-PERP', amount: '200', price: '26' }));
    expect(openHype.definite && openHype.accepted).toBe(true);
    expect(openBtc.definite && openBtc.accepted).toBe(true);
    const hypeOpenedAt = w.now;

    // Close HYPE after 3.5 minutes at a small loss ($24)
    w.now = Date.parse('2026-12-26T08:03:40Z');
    w.live('HYPE', { bid: '24', ask: '24', mark: '24' });
    const closeHype = await send(w, trader, market('sell', { symbol: 'HYPE-PERP', amount: '100', price: '23', reduceOnly: true }));
    expect(closeHype.definite && closeHype.accepted).toBe(true);
    const hypeClosedAt = w.now;

    w.opens.push(
      ...makeBtcCandles(t0 - 60 * MINUTE_MS, 60, () => ({ o: '25', h: '25.1', l: '24.9', c: '25' })),
      ...makeBtcCandles(t0, 25, (i) => {
        // Gentle dip during 08:00..08:07 (0.2/min), then steep crash at 08:08..08:18 (1.0/min) after HYPE closed!
        const val = (k: number) => (k <= 8 ? 25 - k * 0.2 : 23.4 - (k - 8) * 1.0);
        const o = Math.max(5, val(i));
        const c = Math.max(5, val(i + 1));
        return { o: o.toFixed(2), h: (o + 0.05).toFixed(2), l: (c - 0.05).toFixed(2), c: c.toFixed(2) };
      }),
    );

    // Move to 08:20 UTC: enough for both the short HYPE trade (08:01..08:03 -> runs past close to 08:13) and the later BTC crash (08:08..08:18)
    w.now = Date.parse('2026-12-26T08:20:00Z');

    // 1. Whole-account replay picks the steeper later window starting AFTER HYPE closed (08:08)
    await w.venue.replayOwnAccount('own:u4:whole', trader.account, { kind: 'start' });
    const whole = await waitDone(() => w.venue.replayOwnAccount('own:u4:whole', trader.account, { kind: 'poll' }));
    expect(whole.state).toBe('done');
    expect(whole.outcome?.ok).toBe(true);
    if (whole.outcome?.ok) {
      expect(whole.outcome.scenario.startMs).toBeGreaterThan(Date.parse('2026-12-26T08:03:00Z'));
      expect(whole.outcome.scenario.tradeScoped).toBeUndefined();
    }

    // 2. Single-trade replay for the 3.5-minute HYPE trade picks ONLY a start in [08:01, 08:03] holding HYPE, running past close!
    await w.venue.replayOwnAccount('own:u4:hype', trader.account, {
      kind: 'start',
      trade: { symbol: 'HYPE-PERP', openedAt: hypeOpenedAt, closedAt: hypeClosedAt },
    });
    const scoped = await waitDone(() => w.venue.replayOwnAccount('own:u4:hype', trader.account, { kind: 'poll' }));
    expect(scoped.state).toBe('done');
    expect(scoped.outcome?.ok).toBe(true);
    if (!scoped.outcome || !scoped.outcome.ok) return;
    const sc = scoped.outcome.scenario;
    expect(sc.tradeScoped).toBe(true);
    expect(sc.primaryMarket).toBe('HYPE-PERP');
    expect(sc.title).toBe('Your HYPE trade');
    expect(sc.startMs).toBeGreaterThanOrEqual(Date.parse('2026-12-26T08:01:00Z'));
    expect(sc.startMs).toBeLessThanOrEqual(Date.parse('2026-12-26T08:03:00Z'));
    expect(sc.endMs).toBe(sc.startMs + 10 * MINUTE_MS);
    expect(sc.endMs).toBeGreaterThan(hypeClosedAt);
    expect(sc.positions.some((p) => p.symbol === 'HYPE-PERP')).toBe(true);

    const run = (await w.venue.replayRun('own:u4:hype', { scenarioId: sc.id, decisionB: { kind: 'close_all' } })).value;
    expect(run).not.toBeNull();
    if (run) {
      const sumCents = run.receipt.reduce((sum, line) => add(sum, line.cents), ZERO);
      expect(sumCents).toBe(run.differenceCents);
    }

    // 3. Same-minute trade refuses with plain wording and NEVER falls back to another trade
    const sameMin = (
      await w.venue.replayOwnAccount('own:u4:same-min', trader.account, {
        kind: 'start',
        trade: {
          symbol: 'HYPE-PERP',
          openedAt: Date.parse('2026-12-26T08:00:10Z'),
          closedAt: Date.parse('2026-12-26T08:00:50Z'),
        },
      })
    ).value;
    expect(sameMin?.state).toBe('failed');
    expect(sameMin?.outcome?.ok).toBe(false);
    if (sameMin?.outcome && !sameMin.outcome.ok) {
      expect(sameMin.outcome.words).toContain('same minute');
    }

    // 4. Trade for an unheld market refuses with plain wording and NEVER falls back to BTC or HYPE
    const missing = (
      await w.venue.replayOwnAccount('own:u4:missing', trader.account, {
        kind: 'start',
        trade: { symbol: 'xyz:TSLA-PERP', openedAt: hypeOpenedAt, closedAt: hypeClosedAt },
      })
    ).value;
    expect(missing?.state).toBe('failed');
    expect(missing?.outcome?.ok).toBe(false);
    if (missing?.outcome && !missing.outcome.ok) {
      expect(missing.outcome.words).toBe('No TSLA trade was found in your play account history for that time.');
    }
  });

  // Catches: a trade in gold, oil or a share that the app offers to replay and the replay then refuses, or a refusal that calls it "xyz:TSLA" (#19351).
  it('replays a losing trade in a listed xyz: market whole, from its own opening to its own end, and names it as the app does when it can’t', async () => {
    const t0 = Date.parse('2026-12-26T08:00:00Z');
    const w = world({ now: '2026-12-26T08:00:10Z', start: '20000' });
    worlds.push(w);
    const trader = person('share-trade-trader');

    w.live('xyz:TSLA', { bid: '400', ask: '400', mark: '400' });
    const opened = await send(w, trader, market('buy', { symbol: 'xyz:TSLA-PERP', amount: '10', price: '410' }));
    expect(opened.definite && opened.accepted).toBe(true);
    const openedAt = w.now;
    w.now = Date.parse('2026-12-26T08:09:30Z');
    w.live('xyz:TSLA', { bid: '391', ask: '391', mark: '391' });
    const closed = await send(w, trader, market('sell', { symbol: 'xyz:TSLA-PERP', amount: '10', price: '380', reduceOnly: true }));
    expect(closed.definite && closed.accepted).toBe(true);
    const closedAt = w.now;

    w.opens.push(
      ...makeBtcCandles(t0 - 60 * MINUTE_MS, 60, () => ({ o: '400', h: '400.5', l: '399.5', c: '400' })),
      // $1 down a minute from 08:01 until it is closed, then flat.
      ...makeBtcCandles(t0, 25, (i) => {
        const at = (m: number) => 400 - Math.min(9, Math.max(0, m - 1));
        return { o: String(at(i)), h: String(at(i) + 0.5), l: String(at(i + 1) - 0.5), c: String(at(i + 1)) };
      }),
    );
    w.now = Date.parse('2026-12-26T08:24:00Z');
    const trade = { symbol: 'xyz:TSLA-PERP', openedAt, closedAt };

    await w.venue.replayOwnAccount('own:u9:share', trader.account, { kind: 'start', trade });
    const settled = await waitDone(() => w.venue.replayOwnAccount('own:u9:share', trader.account, { kind: 'poll' }));
    if (!settled.outcome?.ok) throw new Error(settled.outcome?.words ?? 'no outcome');
    const sc = settled.outcome.scenario;
    expect(sc).toMatchObject({ tradeScoped: true, primaryMarket: 'xyz:TSLA-PERP' });
    // From its first full minute, with what it really held and paid then.
    expect(sc.startMs).toBe(Date.parse('2026-12-26T08:01:00Z'));
    expect(sc.positions).toMatchObject([
      { symbol: 'xyz:TSLA-PERP', side: 'long', size: a('10'), entryPrice: a('400'), marginMode: 'isolated' },
    ]);

    const run = (await w.venue.replayRun('own:u9:share', { scenarioId: sc.id, decisionB: { kind: 'close_all' } })).value;
    if (!run) throw new Error('the replay did not run');
    expect(run.changed.refused).toBeNull();
    expect(run.difference > ZERO).toBe(true);
    expect(run.receipt.reduce((sum, line) => add(sum, line.cents), ZERO)).toBe(run.differenceCents);
    // To its own end: the sale that closed it, at its real moment, price and size.
    expect(run.actualEvents).toMatchObject([{ symbol: 'xyz:TSLA-PERP', side: 'sell', size: a('10'), price: a('391'), atMs: closedAt }]);

    // The same trade once the exchange lists no such market.
    w.restart(() => {
      const store = new PracticeStore(w.path);
      store.keepListing(LISTED.filter((c) => c.dex === null));
      store.close();
    });
    await w.venue.replayOwnAccount('own:u9:gone', trader.account, { kind: 'start', trade });
    const gone = await waitDone(() => w.venue.replayOwnAccount('own:u9:gone', trader.account, { kind: 'poll' }));
    expect(gone.outcome).toMatchObject({ ok: false, words: 'One-minute prices for TSLA are not available on this exchange.' });
  });

  // Catches: an isolated trade's margin worked out again as cost ÷ leverage, which leaves out its opening fee, how far the mark was from the fill, and what was added since.
  it('starts an isolated trade with what the exchange had set aside at that minute, and says so where that was not written down', async () => {
    const t0 = Date.parse('2026-12-26T08:00:00Z');
    const w = world({ now: '2026-12-26T08:00:10Z', start: '20000' });
    worlds.push(w);
    const trader = person('own-margin-trader');
    const symbol = 'xyz:TSLA-PERP';
    const stood = async () => {
      const position = (await w.venue.positions(trader.account)).value.find((p) => p.symbol === symbol);
      if (!position) throw new Error('the trade is not there');
      return { margin: position.margin, free: (await w.venue.accountSummary(trader.account)).value.free };
    };

    // The mark is ahead of the fill, so cost ÷ leverage is wrong by that and by the fee.
    w.live('xyz:TSLA', { bid: '400', ask: '400', mark: '400.4' });
    await send(w, trader, market('buy', { symbol, amount: '10', price: '410' }));
    const openedAt = w.now;
    const once = await stood();
    w.now = Date.parse('2026-12-26T08:03:20Z');
    w.live('xyz:TSLA', { bid: '398', ask: '398', mark: '398.1' });
    await send(w, trader, market('buy', { symbol, amount: '5', price: '410' }));
    const twice = await stood();
    w.now = Date.parse('2026-12-26T08:15:30Z');
    w.live('xyz:TSLA', { bid: '390', ask: '390', mark: '390' });
    await send(w, trader, market('sell', { symbol, amount: '15', price: '380', reduceOnly: true }));
    const closedAt = w.now;
    w.now = Date.parse('2026-12-26T08:29:00Z');

    /** The costliest ten minutes are those in which the price falls: $1 a minute from `fallsAt` on. */
    const replayed = async (scope: string, fallsAt: number) => {
      w.opens.length = 0;
      w.opens.push(
        ...makeBtcCandles(t0 - 60 * MINUTE_MS, 60, () => ({ o: '400', h: '400.5', l: '399.5', c: '400' })),
        ...makeBtcCandles(t0, 29, (i) => {
          const at = (m: number) => 400 - Math.min(10, Math.max(0, m - fallsAt));
          return { o: String(at(i)), h: String(at(i) + 0.5), l: String(at(i + 1) - 0.5), c: String(at(i + 1)) };
        }),
      );
      await w.venue.replayOwnAccount(scope, trader.account, { kind: 'start', trade: { symbol, openedAt, closedAt } });
      const settled = await waitDone(() => w.venue.replayOwnAccount(scope, trader.account, { kind: 'poll' }));
      if (!settled.outcome?.ok) throw new Error(settled.outcome?.words ?? 'no outcome');
      return settled.outcome.scenario;
    };
    const guessed = 'so it is estimated from its entry and leverage';

    // After the first purchase only, and after both.
    for (const [scope, fallsAt, size, then] of [
      ['own:u10:once', 1, '10', once],
      ['own:u10:twice', 5, '15', twice],
    ] as const) {
      const sc = await replayed(scope, fallsAt);
      expect(sc.startMs).toBe(t0 + fallsAt * MINUTE_MS);
      expect(sc.positions).toMatchObject([{ symbol, marginMode: 'isolated', size: a(size), margin: then.margin }]);
      expect(sc.free).toBe(then.free);
      expect(sc.gaps.join(' ')).not.toContain(guessed);
    }

    // A trade from before the exchange wrote it down.
    w.restart(() => {
      const db = new DatabaseSync(w.path);
      db.exec('DELETE FROM own_margins');
      db.close();
    });
    const older = await replayed('own:u10:older', 5);
    expect(older.positions[0]?.margin).not.toBe(twice.margin);
    expect(older.gaps.join(' ')).toContain(guessed);
  });

  // Catches: simulated fills charged the exchange's part alone, while the real order pays ours too.
  it('charges a simulated fill what the same real order was charged, ours in it, also on the stop that stood then', async () => {
    const t0 = Date.parse('2026-12-26T08:00:00Z');
    const w = world({ now: '2026-12-26T08:00:10Z', start: '20000' });
    worlds.push(w);
    const trader = person('whole-fee-trader');
    const symbol = 'xyz:TSLA-PERP';
    const builder = '0x00000000000000000000000000000000000000b1';
    const builderFee = { builder, feeBps: a('0.5') };
    await send(w, trader, { kind: 'approve_builder_fee', builder, maxFeeBps: a('0.5') });

    w.live('xyz:TSLA', { bid: '400', ask: '400', mark: '400' });
    await send(w, trader, market('buy', { symbol, amount: '2.575', price: '410', builderFee }));
    const openedAt = w.now;
    await send(w, trader, exit('stop_loss', 'sell', { symbol, amount: '2.575', at: '395', builderFee }));
    w.now = Date.parse('2026-12-26T08:15:30Z');
    w.live('xyz:TSLA', { bid: '400', ask: '400', mark: '400' });
    await send(w, trader, market('sell', { symbol, amount: '2.575', price: '380', reduceOnly: true, builderFee }));
    const closedAt = w.now;
    const real = (await w.venue.fills(trader.account, new Date(0))).value.find((f) => f.side === 'sell');
    if (!real) throw new Error('the trade was not closed');
    expect(real.price).toBe(a('400'));

    // Flat at $400 up to the minute the replay begins, then down through the stop.
    w.opens.push(
      ...makeBtcCandles(t0 - 60 * MINUTE_MS, 60, () => ({ o: '400', h: '400', l: '400', c: '400' })),
      ...makeBtcCandles(t0, 29, (i) => {
        const at = (m: number) => 400 - Math.min(10, Math.max(0, m - 1));
        return { o: String(at(i)), h: String(at(i)), l: String(at(i + 1)), c: String(at(i + 1)) };
      }),
    );
    w.now = Date.parse('2026-12-26T08:29:00Z');

    const replayed = async (scope: string, fees?: ReplayPlatformFees) => {
      const trade = { symbol, openedAt, closedAt };
      await w.venue.replayOwnAccount(scope, trader.account, { kind: 'start', trade, ...(fees ? { fees } : {}) });
      const settled = await waitDone(() => w.venue.replayOwnAccount(scope, trader.account, { kind: 'poll' }));
      if (!settled.outcome?.ok) throw new Error(settled.outcome?.words ?? 'no outcome');
      const sc = settled.outcome.scenario;
      const run = (await w.venue.replayRun(scope, { scenarioId: sc.id, decisionB: { kind: 'close_all' } })).value;
      if (!run) throw new Error('no run');
      const feeOf = (events: readonly ReplayEvent[], what: string) => events.find((e) => e.what === what)?.fee;
      return { sc, run, closes: feeOf(run.changed.events, 'fill'), stops: feeOf(run.baseline.events, 'stop') };
    };

    const paid = add(real.venueFee, real.builderFee);
    expect(real.builderFee).toBe(a('0.0515'));
    const { sc, run, closes, stops } = await replayed('own:u11:ours', { feeBps: a('0.5'), markets: [] });
    expect(closes).toBe(paid);
    expect(run.changed.breakdown.feesTotal).toBe(-paid);
    expect(run.changed.change).toBe(-paid);
    // 2.575 at the stop's $395 is $1,017.125.
    expect(stops).toBe(add(a('0.050856'), feeOn(a('1017.125'), sc.markets[0]?.takerFeeBps ?? ZERO)));
    expect(run.baseline.breakdown.feesTotal).toBe(-(stops ?? ZERO));
    expect(run.receipt.reduce((sum, line) => add(sum, line.cents), ZERO)).toBe(run.differenceCents);
    expect(sc.markets).toMatchObject([{ symbol, platformFeeBps: a('0.5') }]);
    expect(sc.orders).toMatchObject([{ kind: 'stop', platformFeeBps: a('0.5') }]);

    // A market with a rate of its own, none at all, and an account that no part of ours is known for.
    const less = await replayed('own:u11:less', { feeBps: a('0.5'), markets: [{ symbol, feeBps: a('0.2') }] });
    expect(less.closes).toBe(add(real.venueFee, a('0.0206')));
    const none = await replayed('own:u11:none', { feeBps: ZERO, markets: [] });
    expect(none.closes).toBe(real.venueFee);
    const unknown = await replayed('own:u11:unknown');
    expect(unknown.closes).toBe(real.venueFee);
    expect(unknown.sc.markets[0]).not.toHaveProperty('platformFeeBps');
  });

  // Catches: long trade (>4h) closed many hours ago searching only the last 4 hours before now instead of inside the trade.
  it('searches strictly inside a long closed trade (>4h) even when now is many hours after its close', async () => {
    const openBase = Date.parse('2026-12-26T00:00:00Z');
    const w = world({ now: '2026-12-26T00:00:15Z', start: '20000' });
    worlds.push(w);
    const trader = person('long-trade-trader');

    w.live('HYPE', { bid: '40', ask: '40', mark: '40' });
    const opened = await send(w, trader, market('buy', { symbol: 'HYPE-PERP', amount: '50', price: '41' }));
    expect(opened.definite && opened.accepted).toBe(true);
    const openedAt = w.now;

    // Close 6 hours later (06:00:20 UTC)
    w.now = Date.parse('2026-12-26T06:00:20Z');
    w.live('HYPE', { bid: '36', ask: '36', mark: '36' });
    const closed = await send(w, trader, market('sell', { symbol: 'HYPE-PERP', amount: '50', price: '35', reduceOnly: true }));
    expect(closed.definite && closed.accepted).toBe(true);
    const closedAt = w.now;

    // Populate 60m lead + 14h of candles: flat except a sharp drop at 02:30..02:40 inside the trade AND a bigger fake crash at 12:00 (after close!)
    w.opens.push(
      ...makeBtcCandles(openBase - 60 * MINUTE_MS, 60, () => ({ o: '40', h: '40.05', l: '39.95', c: '40' })),
      ...makeBtcCandles(openBase, 14 * 60, (i) => {
        // Minute 150..160 = 02:30..02:40 UTC: steep drop from 40 to 36
        const priceAt = (m: number) => {
          if (m < 150) return 40;
          if (m <= 160) return 40 - (m - 150) * 0.4;
          if (m < 720) return 36;
          return Math.max(10, 36 - (m - 720) * 1.0);
        };
        const o = priceAt(i);
        const c = priceAt(i + 1);
        return { o: o.toFixed(2), h: (Math.max(o, c) + 0.02).toFixed(2), l: (Math.min(o, c) - 0.02).toFixed(2), c: c.toFixed(2) };
      }),
    );

    // Advance now to 14:00 UTC (8 hours after the trade closed: [now - 4h, now] is [10:00, 14:00], outside the trade!)
    w.now = Date.parse('2026-12-26T14:00:00Z');

    await w.venue.replayOwnAccount('own:u5:long', trader.account, {
      kind: 'start',
      trade: { symbol: 'HYPE-PERP', openedAt, closedAt },
    });
    const settled = await waitDone(() => w.venue.replayOwnAccount('own:u5:long', trader.account, { kind: 'poll' }));
    expect(settled.state).toBe('done');
    expect(settled.outcome?.ok).toBe(true);
    if (!settled.outcome || !settled.outcome.ok) return;

    const sc = settled.outcome.scenario;
    expect(sc.tradeScoped).toBe(true);
    expect(sc.primaryMarket).toBe('HYPE-PERP');
    // Must land on the 02:30 drop strictly inside [00:01, 06:00], NEVER in the 4 hours before 14:00!
    expect(sc.startMs).toBe(Date.parse('2026-12-26T02:30:00Z'));
    expect(sc.endMs).toBe(Date.parse('2026-12-26T02:40:00Z'));
  });

  // Catches: standing play-account stops showing as "No stop", older closed-trade stops leaking in, or post-T0 stop moves overwriting T0.
  it('replays standing stops (including legacy position_closed rows and pre-move triggers) without leaking old stops', async () => {
    const base = Date.parse('2026-12-26T08:00:00Z');
    const w = world({ now: '2026-12-26T08:00:10Z', start: '20000' });
    worlds.push(w);
    const trader = person('standing-stop-trader');

    // Trade 1 (08:00..08:04): closed before Trade 2 opens; its position_closed stop at 48,000 must NEVER leak into Trade 2.
    w.live('BTC', { bid: '50000', ask: '50000', mark: '50000' });
    await send(w, trader, market('buy', { amount: '0.2', price: '51000' }));
    await send(w, trader, exit('stop_loss', 'sell', { amount: '0.2', at: '48000' }));
    w.now = Date.parse('2026-12-26T08:04:00Z');
    await send(w, trader, market('sell', { amount: '0.2', price: '49000', reduceOnly: true }));

    // Trade 2 (08:10..08:14): set a stop at 49,500 AND a second stop at 48,500 cancelled before T0 (08:10:40), then move 49,500 -> 49,100 after T0!
    w.now = Date.parse('2026-12-26T08:10:10Z');
    w.live('BTC', { bid: '50000', ask: '50000', mark: '50000' });
    await send(w, trader, market('buy', { amount: '0.5', price: '51000' }));
    const openedAt = w.now;

    const mainStopKey = key('main-stop');
    const cancelledBeforeKey = key('cancelled-before');
    w.now = Date.parse('2026-12-26T08:10:20Z');
    await send(w, trader, exit('stop_loss', 'sell', { amount: '0.5', at: '49500', clientOrderKey: mainStopKey }));
    await send(w, trader, exit('stop_loss', 'sell', { amount: '0.5', at: '48500', clientOrderKey: cancelledBeforeKey }));
    const liveOrders = await openOf(w, trader);
    const mainStopCloid = liveOrders.find((o) => o.trigger?.price === a('49500'))?.venueClientOrderId;
    expect(mainStopCloid).toBeTruthy();
    if (!mainStopCloid) return;

    // Cancel the 48,500 stop BEFORE the first full minute (08:11:00)
    w.now = Date.parse('2026-12-26T08:10:40Z');
    await send(w, trader, { kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: cancelledBeforeKey });

    // Move the 49,500 stop AFTER T0 (08:11:30) to 49,100, then close the position manually at 08:14:00 (cancelling stop with position_closed).
    w.now = Date.parse('2026-12-26T08:11:30Z');
    await send(w, trader, {
      kind: 'move_trigger',
      symbol: 'BTC-PERP',
      venueClientOrderId: mainStopCloid,
      triggerPrice: a('49100'),
      price: a('44190'),
    });
    w.now = Date.parse('2026-12-26T08:14:00Z');
    w.live('BTC', { bid: '49300', ask: '49300', mark: '49300' });
    await send(w, trader, market('sell', { amount: '0.5', price: '48000', reduceOnly: true }));
    const closedAt = w.now;

    // Strip `endedAt` from the position_closed stop row on disk to prove legacy rows already saved on beta also recover cleanly.
    w.restart(() => {
      const db = new DatabaseSync(w.path);
      try {
        const rows = db.prepare('SELECT account, cloid, body FROM orders').all();
        for (const r of rows) {
          if (typeof r.account !== 'number' || typeof r.cloid !== 'string' || typeof r.body !== 'string') continue;
          if (!r.body.includes('"position_closed"')) continue;
          const parsed: unknown = JSON.parse(r.body);
          if (parsed === null || typeof parsed !== 'object') continue;
          const stripped = Object.fromEntries(Object.entries(parsed).filter(([k]) => k !== 'endedAt'));
          db.prepare('UPDATE orders SET body = ? WHERE account = ? AND cloid = ?').run(JSON.stringify(stripped), r.account, r.cloid);
        }
      } finally {
        db.close();
      }
    });

    // Candles: steady 50,000 lead, then steady drop from 50,000 down to 48,800 across 08:11..08:25 (crossing 49,500 at 08:15!)
    w.opens.push(
      ...makeBtcCandles(base - 60 * MINUTE_MS, 60, () => ({ o: '50000', h: '50020', l: '49980', c: '50000' })),
      ...makeBtcCandles(base, 35, (i) => {
        const step = Math.max(0, i - 11);
        const o = 50_000 - step * 120;
        const c = i < 11 ? 50_000 : 50_000 - (step + 1) * 120;
        return { o: String(o), h: String(o + 10), l: String(c - 10), c: String(c) };
      }),
    );
    w.now = Date.parse('2026-12-26T08:30:00Z');

    await w.venue.replayOwnAccount('own:u6:stop', trader.account, {
      kind: 'start',
      trade: { symbol: 'BTC-PERP', openedAt, closedAt },
    });
    const settled = await waitDone(() => w.venue.replayOwnAccount('own:u6:stop', trader.account, { kind: 'poll' }));
    expect(settled.state).toBe('done');
    expect(settled.outcome?.ok).toBe(true);
    if (!settled.outcome || !settled.outcome.ok) return;

    const sc = settled.outcome.scenario;
    // Exactly ONE standing stop at T0 (08:11): the 49,500 pre-move trigger (NOT Trade 1's 48,000, NOT cancelled 48,500, NOT post-T0 49,100!).
    expect(sc.startMs).toBe(Date.parse('2026-12-26T08:11:00Z'));
    expect(sc.orders).toHaveLength(1);
    expect(sc.orders[0]?.kind).toBe('stop');
    expect(sc.orders[0]?.triggerPrice).toBe(a('49500'));
    expect(sc.gaps.join(' ')).toContain('Included 1 standing order');

    // "Do nothing" triggers the standing 49,500 stop; removing the stop in Future B holds through the crash and reconciles to the cent!
    const run = (
      await w.venue.replayRun('own:u6:stop', {
        scenarioId: sc.id,
        decisionB: { kind: 'protect', symbol: 'BTC-PERP', stopAction: 'none', stopPrice: null, targetAction: 'keep', targetPrice: null },
      })
    ).value;
    expect(run).not.toBeNull();
    if (!run) return;
    expect(run.baseline.events.some((e) => e.what === 'stop')).toBe(true);
    expect(run.changed.events.some((e) => e.what === 'stop')).toBe(false);
    expect(run.difference < ZERO).toBe(true);
    const sumCents = run.receipt.reduce((sum, line) => add(sum, line.cents), ZERO);
    expect(sumCents).toBe(run.differenceCents);
  });

  // Catches: a partial close after T0 causing a fired stop to rewrite `order.amount` and replay only the shrunk size at T0.
  it('restores full pre-reduction stop size via amountHistory and omits unverified legacy shrunk stops', async () => {
    const base = Date.parse('2026-12-26T09:00:00Z');
    const w = world({ now: '2026-12-26T09:00:10Z', start: '25000' });
    worlds.push(w);
    const trader = person('partial-close-stop');

    // Open 1 BTC long and place a full 1 BTC stop at 49,400 before T0 (09:01:00)
    w.live('BTC', { bid: '50000', ask: '50000', mark: '50000' });
    await send(w, trader, market('buy', { amount: '1', price: '51000' }));
    const openedAt = w.now;
    w.now = Date.parse('2026-12-26T09:00:25Z');
    await send(w, trader, exit('stop_loss', 'sell', { amount: '1', at: '49400' }));

    // After T0 (09:02:00), manually sell 0.6 BTC -> 0.4 BTC remains
    w.now = Date.parse('2026-12-26T09:02:00Z');
    w.live('BTC', { bid: '49700', ask: '49700', mark: '49700' });
    await send(w, trader, market('sell', { amount: '0.6', price: '49000', reduceOnly: true }));

    // At 09:04:00, market drops to 49,300 -> the 1 BTC stop fires and the engine rewrites `order.amount` to 0.4 BTC!
    w.now = Date.parse('2026-12-26T09:04:00Z');
    w.live('BTC', { bid: '49300', ask: '49300', mark: '49300' });
    const closedAt = w.now;

    w.opens.push(
      ...makeBtcCandles(base - 60 * MINUTE_MS, 60, () => ({ o: '50000', h: '50020', l: '49980', c: '50000' })),
      ...makeBtcCandles(base, 25, (i) => {
        const step = Math.max(0, i - 1);
        const o = 50_000 - step * 150;
        const c = i < 1 ? 50_000 : 50_000 - (step + 1) * 150;
        return { o: String(o), h: String(o + 10), l: String(c - 10), c: String(c) };
      }),
    );
    w.now = Date.parse('2026-12-26T09:20:00Z');

    // 1. With amountHistory stored, T0 (09:01) restores the FULL 1 BTC stop (NOT 0.4 BTC) and Do nothing closes all 1 BTC flat!
    await w.venue.replayOwnAccount('own:u7:full', trader.account, {
      kind: 'start',
      trade: { symbol: 'BTC-PERP', openedAt, closedAt },
    });
    const full = await waitDone(() => w.venue.replayOwnAccount('own:u7:full', trader.account, { kind: 'poll' }));
    expect(full.state).toBe('done');
    expect(full.outcome?.ok).toBe(true);
    if (!full.outcome || !full.outcome.ok) return;

    const scFull = full.outcome.scenario;
    expect(scFull.startMs).toBe(Date.parse('2026-12-26T09:01:00Z'));
    expect(scFull.orders).toHaveLength(1);
    expect(scFull.orders[0]?.size).toBe(a('1'));
    expect(scFull.orders[0]?.triggerPrice).toBe(a('49400'));

    const run = (await w.venue.replayRun('own:u7:full', { scenarioId: scFull.id, decisionB: null })).value;
    expect(run).not.toBeNull();
    if (run) {
      expect(run.baseline.endPositions).toHaveLength(0);
      expect(run.baseline.events.some((e) => e.what === 'stop' && e.size === a('1'))).toBe(true);
    }

    // 2. Legacy row without `amountHistory` or `endedAt` after a post-T0 partial close must NOT replay the shrunk 0.4 BTC size!
    w.restart(() => {
      const db = new DatabaseSync(w.path);
      try {
        const rows = db.prepare('SELECT account, cloid, body FROM orders').all();
        for (const r of rows) {
          if (typeof r.account !== 'number' || typeof r.cloid !== 'string' || typeof r.body !== 'string') continue;
          if (!r.body.includes('"stop_loss"')) continue;
          const parsed: unknown = JSON.parse(r.body);
          if (parsed === null || typeof parsed !== 'object') continue;
          const stripped = Object.fromEntries(Object.entries(parsed).filter(([k]) => k !== 'endedAt' && k !== 'amountHistory'));
          db.prepare('UPDATE orders SET body = ? WHERE account = ? AND cloid = ?').run(JSON.stringify(stripped), r.account, r.cloid);
        }
      } finally {
        db.close();
      }
    });

    await w.venue.replayOwnAccount('own:u7:legacy', trader.account, {
      kind: 'start',
      trade: { symbol: 'BTC-PERP', openedAt, closedAt },
    });
    const legacy = await waitDone(() => w.venue.replayOwnAccount('own:u7:legacy', trader.account, { kind: 'poll' }));
    expect(legacy.state).toBe('done');
    expect(legacy.outcome?.ok).toBe(true);
    if (!legacy.outcome || !legacy.outcome.ok) return;
    expect(legacy.outcome.scenario.orders).toHaveLength(0);
    expect(legacy.outcome.scenario.gaps.join(' ')).toContain('incomplete lifecycle history');
    expect(legacy.outcome.scenario.gaps.join(' ')).not.toContain('none stood at this minute');
  });

  // Catches: a resting limit buy entry seeded at T0 while its attached waiting stop is dropped, leaving the filled entry unprotected.
  it('seeds attached waiting exits behind a resting parent entry so Do nothing arms the stop once the entry fills', async () => {
    const base = Date.parse('2026-12-26T10:00:00Z');
    const w = world({ now: '2026-12-26T10:00:10Z', start: '30000' });
    worlds.push(w);
    const trader = person('parent-child-entry');

    // Open an existing 0.1 BTC long at 50,000 so the account holds a position at T0 (10:01:00).
    w.live('BTC', { bid: '50000', ask: '50000', mark: '50000' });
    await send(w, trader, market('buy', { amount: '0.1', price: '51000' }));
    const openedAt = w.now;

    // Place a resting limit buy at 49,500 WITH an attached stop at 49,100 before T0 (still resting at 10:01:00).
    w.now = Date.parse('2026-12-26T10:00:25Z');
    const actionKey = key('parent-group');
    const parentKey = `${actionKey}:entry`;
    const batchRes = await send(w, trader, {
      kind: 'place_orders',
      actionKey,
      orders: [
        order('buy', { amount: '0.4', price: '49500', clientOrderKey: parentKey }),
        exit('stop_loss', 'sell', { amount: '0.4', at: '49100', clientOrderKey: `${actionKey}:stop`, parentClientOrderKey: parentKey }),
      ],
    });
    expect(batchRes.definite && batchRes.accepted).toBe(true);

    // Candles drop steadily from 50,000 -> 48,800 over 10:01..10:11 (fills resting 49,500 limit, then triggers attached 49,100 stop!).
    w.opens.push(
      ...makeBtcCandles(base - 60 * MINUTE_MS, 60, () => ({ o: '50000', h: '50020', l: '49980', c: '50000' })),
      ...makeBtcCandles(base, 20, (i) => {
        const step = Math.max(0, i - 1);
        const o = 50_000 - step * 120;
        const c = i < 1 ? 50_000 : 50_000 - (step + 1) * 120;
        return { o: String(o), h: String(o + 10), l: String(c - 10), c: String(c) };
      }),
    );
    w.now = Date.parse('2026-12-26T10:15:00Z');

    await w.venue.replayOwnAccount('own:u8:parent', trader.account, {
      kind: 'start',
      trade: { symbol: 'BTC-PERP', openedAt, closedAt: Date.parse('2026-12-26T10:02:00Z') },
    });
    const settled = await waitDone(() => w.venue.replayOwnAccount('own:u8:parent', trader.account, { kind: 'poll' }));
    expect(settled.state).toBe('done');
    expect(settled.outcome?.ok).toBe(true);
    if (!settled.outcome || !settled.outcome.ok) return;

    const sc = settled.outcome.scenario;
    // Public T0 snapshot shows the resting limit entry, NOT the unarmed waiting child as protection on the existing 0.1 long.
    expect(sc.orders.map((o) => o.kind)).toEqual(['limit']);

    // In Do nothing, the 0.4 limit buy fills and arms its attached 49,100 stop, which then triggers and closes the 0.4 BTC!
    const run = (await w.venue.replayRun('own:u8:parent', { scenarioId: sc.id, decisionB: null })).value;
    expect(run).not.toBeNull();
    if (!run) return;
    expect(run.baseline.events.some((e) => e.what === 'fill' && e.side === 'buy' && e.size === a('0.4'))).toBe(true);
    expect(run.baseline.events.some((e) => e.what === 'stop' && e.side === 'sell' && e.size === a('0.4'))).toBe(true);
    // Only the original unprotected 0.1 BTC remains open at the end (not 0.5 BTC!).
    expect(run.baseline.endPositions[0]?.size).toBe(a('0.1'));

    // Protecting the existing 0.1 BTC position with a stop at 49,700 must NOT cancel the resting 0.4 entry's attached 49,100 stop!
    const protectedRun = (
      await w.venue.replayRun('own:u8:parent', {
        scenarioId: sc.id,
        decisionB: {
          kind: 'protect',
          symbol: 'BTC-PERP',
          stopAction: 'set',
          stopPrice: a('49700'),
          targetAction: 'keep',
          targetPrice: null,
        },
      })
    ).value;
    expect(protectedRun).not.toBeNull();
    if (!protectedRun) return;
    expect(protectedRun.changed.events.some((e) => e.what === 'stop' && e.side === 'sell' && e.size === a('0.1'))).toBe(true);
    expect(protectedRun.changed.events.some((e) => e.what === 'fill' && e.side === 'buy' && e.size === a('0.4'))).toBe(true);
    expect(protectedRun.changed.events.some((e) => e.what === 'stop' && e.side === 'sell' && e.size === a('0.4'))).toBe(true);
    expect(protectedRun.changed.endPositions).toHaveLength(0);
    const sumCents = protectedRun.receipt.reduce((sum, line) => add(sum, line.cents), ZERO);
    expect(sumCents).toBe(protectedRun.differenceCents);
  });
});
