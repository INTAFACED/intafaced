import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DepthSink } from '../depth/hub.js';
import { PriceHub } from './price-hub.js';
import { VenuePrices } from './venue-prices.js';

type Frame = { type: string; code?: string; prices?: Record<string, [string | null, string | null]> };

class Desk implements DepthSink {
  readonly frames: Frame[] = [];
  bufferedBytes = 0;
  closed: string | null = null;
  send(frame: string): void {
    this.frames.push(JSON.parse(frame) as Frame);
  }
  close(_code: number, reason: string): void {
    this.closed = reason;
  }
}

const closers: Array<() => void> = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

async function world() {
  const streams: http.ServerResponse[] = [];
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.flushHeaders();
    streams.push(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const tradeUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const hub = new PriceHub({ highWaterBytes: 1000, maxLagTicks: 3, maxConnections: 4, onWatched: (watched) => feed.want(watched) });
  const feed = new VenuePrices({ tradeUrl, retryMs: 10, log: { info: () => undefined, warn: () => undefined } }, hub);
  closers.push(() => {
    feed.want(false);
    server.closeAllConnections();
    server.close();
  });
  const push = (whole: boolean, prices: Record<string, [string | null, string | null]>) => {
    const rows = Object.entries(prices).map(([symbol, [mark, mid]]) => ({ symbol, mark, mid }));
    streams.at(-1)!.write(`data: ${JSON.stringify({ asOf: '2026-12-22T10:00:00.000Z', value: { whole, prices: rows } })}\n\n`);
  };
  return { hub, streams, push };
}

describe('every price, over one stream', () => {
  // Catches: a desk that opens later, or that fell behind, keeping a price the others have already replaced; the hub merges changes that arrive one at a time, which no type or schema can see.
  it('gives a late desk every price, sends only what changed, and repairs a desk that fell behind', async () => {
    const { hub, streams, push } = await world();
    const [first, late] = [new Desk(), new Desk()];
    hub.attach(first);
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    push(true, { 'BTC-PERP': ['100', '100.5'], 'ETH-PERP': ['20', null] });
    push(false, { 'BTC-PERP': ['101', '101.5'] });
    await vi.waitFor(() => expect(first.frames).toHaveLength(2));
    expect(first.frames[1]).toMatchObject({ type: 'update', prices: { 'BTC-PERP': ['101', '101.5'] } });
    hub.attach(late);
    const whole = { 'BTC-PERP': ['101', '101.5'], 'ETH-PERP': ['20', null] };
    expect(late.frames).toMatchObject([{ type: 'snapshot', prices: whole }]);
    late.bufferedBytes = 5000;
    push(false, { 'ETH-PERP': ['21', '21.5'] });
    await vi.waitFor(() => expect(first.frames).toHaveLength(3));
    late.bufferedBytes = 0;
    push(false, { 'BTC-PERP': ['102', '102.5'] });
    await vi.waitFor(() => expect(first.frames).toHaveLength(4));
    expect(late.frames.at(-1)).toMatchObject({ type: 'snapshot', prices: { 'BTC-PERP': ['102', '102.5'], 'ETH-PERP': ['21', '21.5'] } });
    expect(streams).toHaveLength(1);
  });

  // Catches: a broken feed that leaves the last price standing as if it were live, or never comes back; only a dropped connection shows it.
  it('says so when the feed breaks, and sends every price again when it is back', async () => {
    const { hub, streams, push } = await world();
    const desk = new Desk();
    hub.attach(desk);
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    push(true, { 'BTC-PERP': ['100', '100.5'] });
    await vi.waitFor(() => expect(desk.frames).toHaveLength(1));
    streams[0]!.destroy();
    await vi.waitFor(() => expect(desk.frames.at(-1)).toEqual({ type: 'status', code: 'prices.unavailable' }));
    await vi.waitFor(() => expect(streams).toHaveLength(2));
    push(true, { 'BTC-PERP': ['99', '99.5'] });
    await vi.waitFor(() => expect(desk.frames.at(-1)).toMatchObject({ type: 'snapshot', prices: { 'BTC-PERP': ['99', '99.5'] } }));
  });
});
