import type { AddressInfo } from 'node:net';
import { deflateRawSync } from 'node:zlib';
import { readServerEvents } from '@intafaced/contracts/push-stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startHyperliquidVenueServer } from './http-server.js';
import type { MarketStreamSocket } from './market-stream.js';

class FakeSocket implements MarketStreamSocket {
  sent: Array<{ method: string; subscription?: { type: string } }> = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data) as FakeSocket['sent'][number]);
  }
  close() {}
  push(channel: string, data: unknown) {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }
  marks(changed: unknown) {
    this.push('fastAssetCtxs', deflateRawSync(JSON.stringify(changed)).toString('base64'));
  }
  open() {
    this.onopen?.();
    for (const m of this.sent) if (m.method === 'subscribe') this.push('subscriptionResponse', m);
  }
}

const META = {
  universe: [
    { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
    { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
  ],
};
const SPOT = {
  tokens: [
    { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 },
    { name: 'PURR', szDecimals: 0, weiDecimals: 5, index: 1 },
  ],
  universe: [{ tokens: [1, 0], name: 'PURR/USDC', index: 0, isCanonical: true }],
};
/** Looks every millisecond: the default of 50 was most of this file's time. */
const seen = (check: () => void) => vi.waitFor(check, { interval: 1 });

const closers: Array<() => void> = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

describe('every mark from one venue subscription', () => {
  // Catches: a mark left standing after the connection dropped, a middle price or a spot price shown as a mark, or one subscription for each reader; the push is packed and carries only what changed, so no type or schema can see any of it.
  it('serves all listed markets to every reader, then only changes, and everything again after a drop', async () => {
    const sockets: FakeSocket[] = [];
    const later: Array<() => void> = [];
    const { server, url } = await startHyperliquidVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      fetch: async (_url, init) => {
        const { type } = JSON.parse(init.body) as { type?: string };
        return { ok: true, status: 200, text: async () => JSON.stringify(type === 'meta' ? META : type === 'spotMeta' ? SPOT : []) };
      },
      marketStream: {
        connect: () => {
          sockets.push(new FakeSocket());
          return sockets.at(-1)!;
        },
        every: () => () => {},
        after: (_ms, run) => {
          later.push(run);
          return () => {};
        },
      },
    });
    closers.push(() => {
      server.closeAllConnections();
      server.close();
    });
    expect((server.address() as AddressInfo).port).toBeGreaterThan(0);
    const read = () => {
      const heard: unknown[] = [];
      const abort = new AbortController();
      closers.push(() => abort.abort());
      void fetch(`${url}/marks-stream`, { signal: abort.signal })
        .then((res) =>
          readServerEvents(res.body!, (e) =>
            heard.push(e.event === 'refusal' ? 'refusal' : (JSON.parse(e.data) as { value: unknown }).value),
          ),
        )
        .catch(() => {});
      return heard;
    };
    const [one, two] = [read(), read()];
    await seen(() => expect(sockets).toHaveLength(1));
    sockets[0]!.open();
    const asked = () => sockets[0]!.sent.filter((m) => m.subscription?.type === 'fastAssetCtxs');
    expect(asked()).toHaveLength(1);
    sockets[0]!.marks({
      BTC: { markPx: '100.5', midPx: '100.4' },
      ETH: { markPx: '20', midPx: null },
      'PURR/USDC': { markPx: '4', midPx: '4.1' },
      OTHER: { markPx: '1' },
    });
    const all = (btc: string) => ({
      whole: true,
      marks: [
        { symbol: 'BTC-PERP', mark: btc },
        { symbol: 'ETH-PERP', mark: '20' },
      ],
    });
    await seen(() => expect(one).toEqual([all('100.5')]));
    await seen(() => expect(two).toEqual([all('100.5')]));
    sockets[0]!.marks({ BTC: { midPx: '100.6' }, OTHER: { markPx: '2' } });
    sockets[0]!.marks({ BTC: { markPx: '100.7' } });
    await seen(() =>
      expect(one.slice(1)).toEqual([
        { whole: false, marks: [] },
        { whole: false, marks: [{ symbol: 'BTC-PERP', mark: '100.7' }] },
      ]),
    );
    const third = read();
    await seen(() => expect(third).toEqual([all('100.7')]));
    expect(asked()).toHaveLength(1);
    sockets[0]!.onclose?.();
    await seen(() => expect(one.at(-1)).toBe('refusal'));
    later.at(-1)!();
    await seen(() => expect(sockets).toHaveLength(2));
    sockets[1]!.open();
    sockets[1]!.marks({ BTC: { markPx: '90', midPx: '90.1' } });
    await seen(() => expect(one.at(-1)).toEqual({ whole: true, marks: [{ symbol: 'BTC-PERP', mark: '90' }] }));
  });
});
