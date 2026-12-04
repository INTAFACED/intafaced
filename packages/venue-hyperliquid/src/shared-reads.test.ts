import { describe, expect, it, vi } from 'vitest';
import { READ_FRESH_MS, READ_HOLD_MS, type FetchLike, type Json } from './core.js';
import { startHyperliquidVenueServer } from './http-server.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

/**
 * Shared reads (`shareReads`, on in the live venue server): every tester's desk reads the venue through one process,
 * so one address, which the venue limits by request weight a minute. A beta desk polling every 2 s answered 429 on
 * `userFees` mid-order (beta 93f2abe, 2026-11-25 12:31 UTC): "The venue refused it: info userFees answered HTTP 429".
 */
class Probe extends HyperliquidTestnetUserVenue {
  read(body: Record<string, Json>) {
    return this.info(body);
  }
  forget(users: readonly string[] = ['0xa'], actionType?: string) {
    this.forgetReads(users, actionType);
  }
}

function setup(shareReads: boolean, answers: number[] = []) {
  let now = Date.parse('2026-11-25T12:00:00.000Z');
  const calls: string[] = [];
  const pending: Array<() => void> = [];
  let hold = false;
  const fetch: FetchLike = async (_url, init) => {
    calls.push(String((JSON.parse(init.body) as { type: string }).type));
    if (hold) await new Promise<void>((r) => pending.push(r));
    const status = answers.shift() ?? 200;
    return { ok: status === 200, status, text: async () => JSON.stringify({ n: calls.length }) };
  };
  const venue = new Probe({ appEnv: 'test', fetch, clock: () => new Date(now), timeoutMs: 5_000, shareReads });
  return {
    venue,
    calls,
    tick: (ms: number) => (now += ms),
    holdReads: () => (hold = true),
    release: () => pending.splice(0).forEach((r) => r()),
  };
}

describe('shared venue reads', () => {
  it('off (the default), every read goes to the venue', async () => {
    const s = setup(false);
    await s.venue.read({ type: 'openOrders', user: '0xa' });
    await s.venue.read({ type: 'openOrders', user: '0xa' });
    expect(s.calls).toEqual(['openOrders', 'openOrders']);
  });

  it('keeps an answer by its weight: a light read 2 s, a heavy one 15 s, the listing 30 s, order history 45 s, fee rates, approvals, agents and leverage 5 minutes', async () => {
    const s = setup(true);
    expect(READ_FRESH_MS.rare).toBe(300_000);
    expect(READ_FRESH_MS.history).toBe(45_000);
    for (const [type, fresh] of [
      ['clearinghouseState', READ_FRESH_MS.light],
      ['openOrders', READ_FRESH_MS.heavy],
      ['meta', READ_FRESH_MS.slow],
      ['historicalOrders', READ_FRESH_MS.history],
      ['portfolio', READ_FRESH_MS.history],
      ['userFees', READ_FRESH_MS.rare],
      ['maxBuilderFee', READ_FRESH_MS.rare],
      ['extraAgents', READ_FRESH_MS.rare],
      ['activeAssetData', READ_FRESH_MS.rare],
    ] as const) {
      s.calls.length = 0;
      const first = await s.venue.read({ type, user: '0xa' });
      s.tick(fresh - 1);
      expect(await s.venue.read({ type, user: '0xa' })).toEqual(first);
      await s.venue.read({ type, user: '0xb' }); // another account is its own read
      expect(s.calls).toEqual([type, type]);
      s.tick(1);
      await s.venue.read({ type, user: '0xa' });
      expect(s.calls).toEqual([type, type, type]);
    }
  });

  it('funding is kept 45 s, and never past the hour it is paid at (#12839)', async () => {
    const s = setup(true);
    s.tick(3_600_000 - 50_000);
    await s.venue.read({ type: 'predictedFundings' });
    s.tick(READ_FRESH_MS.history - 1);
    await s.venue.read({ type: 'predictedFundings' });
    expect(s.calls).toHaveLength(1);
    s.tick(1);
    await s.venue.read({ type: 'predictedFundings' });
    expect(s.calls).toHaveLength(2);
    s.tick(5_000); // 13:00, 5 s after that read
    await s.venue.read({ type: 'predictedFundings' });
    expect(s.calls).toHaveLength(3);
  });

  it("the account's own order or cancel drops its kept order history, so the desk shows its own action at once", async () => {
    const s = setup(true);
    await s.venue.read({ type: 'historicalOrders', user: '0xa' });
    await s.venue.read({ type: 'historicalOrders', user: '0xb' });
    s.venue.forget(['0xa'], 'order');
    await s.venue.read({ type: 'historicalOrders', user: '0xa' });
    await s.venue.read({ type: 'historicalOrders', user: '0xb' });
    expect(s.calls).toEqual(['historicalOrders', 'historicalOrders', 'historicalOrders']);
  });

  it('one read is in flight per request, however many desks ask', async () => {
    const s = setup(true);
    s.holdReads();
    const both = Promise.all([s.venue.read({ type: 'openOrders', user: '0xa' }), s.venue.read({ type: 'openOrders', user: '0xa' })]);
    await Promise.resolve();
    s.release();
    const [a, b] = await both;
    expect(a).toEqual(b);
    expect(s.calls).toEqual(['openOrders']);
  });

  it("a signed action drops its own accounts' kept answers, and a read of them begun before it is not kept after it", async () => {
    const s = setup(true);
    await s.venue.read({ type: 'openOrders', user: '0xa' });
    s.venue.forget();
    await s.venue.read({ type: 'openOrders', user: '0xa' });
    expect(s.calls).toHaveLength(2);
    s.holdReads();
    const before = s.venue.read({ type: 'frontendOpenOrders', user: '0xa' });
    await Promise.resolve();
    s.venue.forget();
    s.release();
    await before;
    s.release();
    const after = s.venue.read({ type: 'frontendOpenOrders', user: '0xa' });
    await Promise.resolve();
    s.release();
    await after;
    expect(s.calls.filter((c) => c === 'frontendOpenOrders')).toHaveLength(2);
  });

  it("one tester's signed action leaves every other account's and every market read kept (#11028)", async () => {
    const s = setup(true);
    const reads: Array<Record<string, Json>> = [
      { type: 'openOrders', user: '0xa' },
      { type: 'openOrders', user: '0xb' },
      { type: 'clearinghouseState', user: '0xB' },
      { type: 'recentTrades', coin: 'BTC' },
    ];
    for (const r of reads) await s.venue.read(r);
    expect(s.calls).toHaveLength(4);
    s.venue.forget(['0xA']);
    for (const r of reads) await s.venue.read(r);
    // Only 0xa's read went to the venue again; 0xb's and the market's were served as kept.
    expect(s.calls).toEqual(['openOrders', 'openOrders', 'clearinghouseState', 'recentTrades', 'openOrders']);
    // A read of another account in flight across the action is still kept.
    s.holdReads();
    s.tick(READ_FRESH_MS.heavy);
    const other = s.venue.read({ type: 'openOrders', user: '0xb' });
    await Promise.resolve();
    s.venue.forget(['0xa']);
    s.release();
    await other;
    await s.venue.read({ type: 'openOrders', user: '0xb' });
    expect(s.calls.filter((c) => c === 'openOrders')).toHaveLength(4);
  });

  it("an order or a cancel re-reads only the account's orders, positions, balances and fills; any other action also re-reads the rare read it changes", async () => {
    const s = setup(true);
    const rare = ['userFees', 'maxBuilderFee', 'extraAgents', 'activeAssetData'];
    const often = ['frontendOpenOrders', 'clearinghouseState', 'spotClearinghouseState', 'userFillsByTime', 'historicalOrders'];
    const readAll = async () => {
      for (const type of [...rare, ...often]) await s.venue.read({ type, user: '0xa' });
    };
    await readAll();
    for (const action of ['order', 'cancel', 'cancelByCloid', 'modify', 'batchModify', 'scheduleCancel', 'twapOrder', 'twapCancel']) {
      s.calls.length = 0;
      s.venue.forget(['0xA'], action);
      await readAll();
      expect(s.calls, action).toEqual(often);
    }
    // Any other action re-reads the rare read it changes, and only that: a new tester's agent, approval and USDC move each
    // re-read all five, a fifth of the box's minute with six testers starting together.
    for (const [action, changes] of [
      ['approveAgent', ['extraAgents']],
      ['approveBuilderFee', ['maxBuilderFee']],
      ['updateLeverage', ['activeAssetData']],
      ['updateIsolatedMargin', ['activeAssetData']],
      ['usdClassTransfer', []],
      ['usdSend', []],
      ['spotSend', []],
      ['withdraw3', []],
      // An action this list doesn't name, or none named, re-reads every one.
      ['tokenDelegate', rare],
      [undefined, rare],
    ] as const) {
      s.calls.length = 0;
      s.venue.forget(['0xa'], action);
      await readAll();
      expect(s.calls, String(action)).toEqual([...rare.filter((t) => (changes as readonly string[]).includes(t)), ...often]);
    }
  });

  it('a fee or leverage read in flight across an order is kept; one in flight across a leverage change is not (#11041)', async () => {
    const s = setup(true);
    s.holdReads();
    const across = s.venue.read({ type: 'activeAssetData', user: '0xa', coin: 'BTC' });
    await Promise.resolve();
    s.venue.forget(['0xa'], 'order');
    s.release();
    await across;
    await s.venue.read({ type: 'activeAssetData', user: '0xa', coin: 'BTC' });
    expect(s.calls).toEqual(['activeAssetData']);
    s.holdReads();
    s.tick(READ_FRESH_MS.rare);
    const changed = s.venue.read({ type: 'activeAssetData', user: '0xa', coin: 'BTC' });
    await Promise.resolve();
    s.venue.forget(['0xa'], 'updateLeverage');
    s.release();
    await changed;
    const after = s.venue.read({ type: 'activeAssetData', user: '0xa', coin: 'BTC' });
    await Promise.resolve();
    s.release();
    await after;
    expect(s.calls).toEqual(['activeAssetData', 'activeAssetData', 'activeAssetData']);
  });

  it('a read the venue answers 429 is tried once more; a second 429 is venue_down, and nothing is kept', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const once = setup(true, [429, 200]);
      const first = once.venue.read({ type: 'userFees', user: '0xa' });
      await vi.advanceTimersByTimeAsync(READ_HOLD_MS);
      expect(await first).toEqual({ n: 2 });
      const twice = setup(true, [429, 429]);
      const refused = expect(twice.venue.read({ type: 'userFees', user: '0xa' })).rejects.toMatchObject({
        refusal: { code: 'venue_down' },
      });
      await vi.advanceTimersByTimeAsync(READ_HOLD_MS);
      await refused;
      // The second 429 holds reads again; once that hold has passed, the read goes and nothing was kept from before.
      twice.tick(READ_HOLD_MS);
      await twice.venue.read({ type: 'userFees', user: '0xa' });
      expect(twice.calls).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
    const off = setup(false, [429]);
    await expect(off.venue.read({ type: 'userFees', user: '0xa' })).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    expect(off.calls).toHaveLength(1);
  });

  // Past the venue's 1,200 a minute, every read answers 429; were none held back, each desk's next poll would send it
  // again and keep the box over the limit for as long as the desks stay open.
  it('once the venue answers 429, no other read leaves the box until the hold ends; a kept answer still serves', async () => {
    const s = setup(true, [200, 429, 200, 200]);
    const kept = await s.venue.read({ type: 'clearinghouseState', user: '0xk' });
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const limited = s.venue.read({ type: 'historicalOrders', user: '0xa' });
      await vi.advanceTimersByTimeAsync(0);
      // Inside the hold: another account's read, and the market-wide one every desk asks for, are refused without a send.
      await expect(s.venue.read({ type: 'historicalOrders', user: '0xb' })).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
      await expect(s.venue.read({ type: 'metaAndAssetCtxs' })).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
      expect(await s.venue.read({ type: 'clearinghouseState', user: '0xk' })).toEqual(kept);
      expect(s.calls).toEqual(['clearinghouseState', 'historicalOrders']);
      // The limited read is tried once more when the hold ends (the venue lets one request through every 10 s), then reads go.
      s.tick(READ_HOLD_MS);
      await vi.advanceTimersByTimeAsync(READ_HOLD_MS);
      expect(await limited).toEqual({ n: 3 });
      await s.venue.read({ type: 'metaAndAssetCtxs' });
      expect(s.calls).toEqual(['clearinghouseState', 'historicalOrders', 'historicalOrders', 'metaAndAssetCtxs']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the venue server shares reads whenever its answers are live', () => {
  /** A server whose venue reads go to `fetch`, counted by type, and a person's open orders read twice through its door. */
  async function openOrdersTwice(live: boolean | undefined) {
    const calls: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      calls.push(String((JSON.parse(init.body) as { type: string }).type));
      return { ok: true, status: 200, text: async () => JSON.stringify([]) };
    };
    const started = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      fetch,
      ...(live === undefined ? {} : { live }),
    });
    try {
      const account = { venueId: started.venue.venue.id, owner: '0x00000000000000000000000000000000000000ab' };
      for (let i = 0; i < 2; i += 1) {
        const res = await globalThis.fetch(`${started.url}/open-orders`, { method: 'POST', body: JSON.stringify({ account }) });
        expect(res.status, await res.text()).toBe(200);
      }
    } finally {
      started.server.close();
    }
    return calls.filter((type) => type === 'frontendOpenOrders').length;
  }

  it('live while recording: two reads of the same account inside their freshness are one call to the venue', async () => {
    expect(await openOrdersTwice(true)).toBe(1);
  });

  it('a recording played back (a fetch, not live) answers every read itself, one call each', async () => {
    expect(await openOrdersTwice(undefined)).toBe(2);
  });
});
