import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RealAccount, RealCoins, RealFill, RealPosition, RealRecord } from '@intafaced/address-reader';
import { add, ZERO } from '@intafaced/ledger-client/money';
import type { ReplayLookupState } from '@intafaced/venue-contracts';
import { a, market, person, send, world, type World } from '../practice.testkit.js';
import type { PublicReads } from '../venue.js';
import type { ReplayAddressReads } from './from-address.js';
import { MINUTE_MS } from './types.js';

const COPIED_PUBLIC = '0x92cbb22a9b9fc01da9914c9b39ed904dd61b859c';
const COINS: RealCoins = {
  prices: new Map([[0, a('1')]]),
  pairs: new Map(),
  named: new Map([['USDC', 0]]),
};

async function waitDone(
  poll: () => Promise<{ readonly value: ReplayLookupState | null }>,
): Promise<ReplayLookupState> {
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
      positions: vi.fn(async () => realAccount.lists),
      fills: vi.fn(async () => ({ lines: [realFill], fromMs: null })),
      fillsByTime: vi.fn(async () => ({ lines: [realFill], fromMs: null, truncated: false })),
      record: vi.fn(async () => record),
      role: vi.fn(async () => ({ is: 'account' as const })),
      others: vi.fn(async () => []),
      volume: vi.fn(async () => new Map()),
      coins: vi.fn(async () => COINS),
      traders: vi.fn(async () => []),
      funding: vi.fn(async () => []),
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
});
