import type http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { loadOrderRecording, RECORDED_ORDER_NOW_MS, replayRecording, startHyperliquidVenueServer } from '@intafaced/venue-hyperliquid';
import { encodeVenueWire, venueWireText } from '@intafaced/venue-contracts';
import { HttpUserVenue } from './http-user-venue.js';
import { inOrderLane, inWatchLane } from './venue-lane.js';

let server: http.Server | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

describe('the Hyperliquid test network behind the HTTP venue protocol (hl-recorded)', () => {
  // Catches: a list of markets read out once and then shown with an old price or an old time; no other test reads it twice over HTTP.
  it('a list of markets that has not moved is read out once and carries its own time, and a moved mark shows at once', async () => {
    const replay = replayRecording(loadOrderRecording());
    let now = RECORDED_ORDER_NOW_MS;
    let moved = false;
    const started = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      clock: () => new Date(now),
      fetch: async (url, init) => {
        const answer = await replay(url, init);
        if (!moved || !init.body.includes('"metaAndAssetCtxs"')) return answer;
        const text = (await answer.text()).replace(/"markPx":"\d/g, '"markPx":"9');
        return { ...answer, text: async () => text };
      },
    });
    server = started.server;
    const venue = await HttpUserVenue.connect({ baseUrl: started.url, timeoutMs: 5_000 });
    const btcMark = async () => {
      const mark = (await venue.markets(null)).value.find((m) => m.symbol === 'BTC-PERP')?.mark;
      return mark?.known ? formatAmount(mark.value) : null;
    };
    const before = await btcMark();
    const first = await venue.markets(null);
    now += 1_000;
    const second = await venue.markets(null);
    expect(second.value).toBe(first.value);
    expect(second.asOf).toEqual(new Date(now));
    moved = true;
    expect(before).toMatch(/^[1-8]/);
    expect(await btcMark()).toBe(before?.replace(/^\d/, '9'));
  });
});

describe('the long lists of accounts', () => {
  const fillsOf = (owner: string) =>
    Array.from({ length: 600 }, (_, i) => ({
      fillId: `${owner}-${i}`,
      venueClientOrderId: null,
      symbol: 'BTC-PERP',
      side: 'buy',
      price: '60000.5',
      amount: '0.1',
      realisedPnl: '4.9',
      ...(i === 7 ? { settledPnl: '5' } : {}),
      filledAt: new Date(i * 1_000).toISOString(),
    }));

  // Catches: one person's trades shown to another who asks right after, a list kept with an old time, and a booked result lost on the way.
  it('are read out once for each account, and nobody gets the list of another', async () => {
    let now = 0;
    const said = vi.fn(async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === '/venue')
        return Response.json({ venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator' }, chainId: 1, deposit: null });
      const { account } = JSON.parse(String(init?.body)) as { account: { owner: string } };
      const at = new Date((now += 1_000)).toISOString();
      return Response.json({ venueId: 'practice', value: fillsOf(account.owner), asOf: at, reportedAt: at });
    });
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 1_000, fetch: said });
    const read = (owner: string) => venue.fills({ venueId: 'practice', owner, subAccount: null }, new Date(0), true);
    const [mine, theirs, again] = [await read('0x01'), await read('0x02'), await read('0x01')];
    expect(new Set(mine.value.map((f) => f.fillId.split('-')[0]))).toEqual(new Set(['0x01']));
    expect(new Set(theirs.value.map((f) => f.fillId.split('-')[0]))).toEqual(new Set(['0x02']));
    expect(again.value).toBe(mine.value);
    expect(again.value.slice(6, 8).map((f) => f.realisedPnl && formatAmount(f.realisedPnl))).toEqual(['4.9', '5']);
    expect(again.asOf).toEqual(new Date(3_000));
    expect(venueWireText(theirs)).toBe(JSON.stringify(encodeVenueWire(theirs)));
  });
});

describe('concurrent read singleflight', () => {
  const venueInfo = { venue: { id: 'practice', displayName: 'TEST', proofLevel: 'simulator' }, chainId: 1, deposit: null };
  const acct = (owner: string) => ({ venueId: 'practice', owner, subAccount: null });

  function deferredFetch() {
    const pending: Array<{ path: string; body: string; release: (res: Response) => void }> = [];
    const calls: Array<{ path: string; body: string }> = [];
    const fetchImpl = vi.fn(async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (path === '/venue') return Response.json(venueInfo);
      const body = String(init?.body ?? '');
      calls.push({ path, body });
      return new Promise<Response>((resolve) => {
        pending.push({ path, body, release: resolve });
      });
    });
    return { pending, calls, fetchImpl };
  }

  // Catches: duplicate concurrent reads storming the venue, different accounts sharing a response, or /prepare and /submit ever coalescing.
  it('coalesces identical concurrent pure reads within the same lane, isolates accounts and lanes, and never deduplicates /prepare or /submit', async () => {
    const { pending, calls, fetchImpl } = deferredFetch();
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2_000, fetch: fetchImpl });
    const at = '2026-12-24T10:00:00.000Z';

    const p1 = venue.balances(acct('0x01'));
    const p2 = venue.balances(acct('0x01'));
    const pOther = venue.balances(acct('0x02'));
    const pOrderLane = inOrderLane(() => venue.balances(acct('0x01')));
    const pWatchLane = inWatchLane(() => venue.balances(acct('0x01')));
    expect(calls).toHaveLength(4);
    expect(pending).toHaveLength(4);

    for (const item of pending.splice(0)) {
      const { account } = JSON.parse(item.body) as { account: { owner: string } };
      const free = account.owner === '0x01' ? '100' : '250';
      item.release(
        Response.json({
          venueId: 'practice',
          value: [{ asset: 'USDC', free, locked: '0', total: free }],
          asOf: at,
          reportedAt: at,
        }),
      );
    }

    const [r1, r2, rOther, rOrder, rWatch] = await Promise.all([p1, p2, pOther, pOrderLane, pWatchLane]);
    expect(r2).toBe(r1);
    expect(r1.value.map((b) => formatAmount(b.free))).toEqual(['100']);
    expect(rOther.value.map((b) => formatAmount(b.free))).toEqual(['250']);
    expect(rOrder.value.map((b) => formatAmount(b.free))).toEqual(['100']);
    expect(rWatch.value.map((b) => formatAmount(b.free))).toEqual(['100']);

    // A sequential read after completion fires a fresh request (singleflight only, no TTL caching).
    const p3 = venue.balances(acct('0x01'));
    expect(calls).toHaveLength(5);
    pending
      .splice(0)[0]
      ?.release(
        Response.json({
          venueId: 'practice',
          value: [{ asset: 'USDC', free: '101', locked: '0', total: '101' }],
          asOf: at,
          reportedAt: at,
        }),
      );
    const r3 = await p3;
    expect(r3.value.map((b) => formatAmount(b.free))).toEqual(['101']);

    // Concurrent /fills page reads coalesce within the same lane and account.
    const f1 = venue.fills(acct('0x01'), new Date(0), true);
    const f2 = venue.fills(acct('0x01'), new Date(0), true);
    expect(calls.filter((c) => c.path === '/fills')).toHaveLength(1);
    pending.splice(0)[0]?.release(Response.json({ venueId: 'practice', value: [], asOf: at, reportedAt: at }));
    const [fills1, fills2] = await Promise.all([f1, f2]);
    expect(fills1.value).toEqual([]);
    expect(fills2.value).toEqual([]);

    // /prepare and /submit MUST NEVER coalesce even with identical concurrent inputs.
    const signer = { role: 'owner' as const, address: '0x01' };
    const intent = { kind: 'cancel_order' as const, symbol: 'BTC-PERP', clientOrderKey: 'k1' };
    const prep1 = venue.prepare(acct('0x01'), signer, intent);
    const prep2 = venue.prepare(acct('0x01'), signer, intent);
    expect(calls.filter((c) => c.path === '/prepare')).toHaveLength(2);
    for (const [i, item] of pending.splice(0).entries()) {
      item.release(
        Response.json({
          venueId: 'practice',
          account: acct('0x01'),
          signer,
          intent,
          nonce: String(i + 1),
          venueClientOrderId: null,
          typedData: { domain: {}, types: {}, primaryType: 'T', message: {} },
          digest: `0x${String(i + 1).repeat(64)}`,
          builderFee: null,
          preparedAt: at,
        }),
      );
    }
    const [prepared1, prepared2] = await Promise.all([prep1, prep2]);
    expect(prepared1.nonce).toBe('1');
    expect(prepared2.nonce).toBe('2');

    const sig = { signedBy: '0x01', digest: prepared1.digest, signature: '0xabcd' };
    const sub1 = venue.submit(prepared1, sig);
    const sub2 = venue.submit(prepared1, sig);
    expect(calls.filter((c) => c.path === '/submit')).toHaveLength(2);
    for (const item of pending.splice(0))
      item.release(Response.json({ definite: true, accepted: true, venueRef: '1', order: null, asOf: at }));
    const [o1, o2] = await Promise.all([sub1, sub2]);
    expect(o1).toEqual({ definite: true, accepted: true, venueRef: '1', order: null, asOf: new Date(at) });
    expect(o2).toEqual({ definite: true, accepted: true, venueRef: '1', order: null, asOf: new Date(at) });
  });

  it('clears the in-flight entry after a failure so the next retry sends a fresh request', async () => {
    const { pending, calls, fetchImpl } = deferredFetch();
    const venue = await HttpUserVenue.connect({ baseUrl: 'http://test.invalid', timeoutMs: 2_000, fetch: fetchImpl });
    const at = '2026-12-24T10:00:00.000Z';

    const p1 = venue.positions(acct('0x01'));
    const p2 = venue.positions(acct('0x01'));
    expect(calls).toHaveLength(1);
    pending.splice(0)[0]?.release(new Response('bad gateway', { status: 502 }));
    await expect(p1).rejects.toThrow();
    await expect(p2).rejects.toThrow();

    const retry = venue.positions(acct('0x01'));
    expect(calls).toHaveLength(2);
    pending.splice(0)[0]?.release(Response.json({ venueId: 'practice', value: [], asOf: at, reportedAt: at }));
    expect((await retry).value).toEqual([]);
  });
});
