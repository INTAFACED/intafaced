import { describe, expect, it } from 'vitest';
import { READ_FRESH_MS, type FetchLike, type Json } from './core.js';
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
});
