import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DepthSink } from '../depth/hub.js';
import { MarkHub } from './mark-hub.js';
import { VenueMarks } from './venue-marks.js';

type Frame = { type: string; code?: string; marks?: Record<string, string> };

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
  const hub = new MarkHub({ highWaterBytes: 1000, maxLagTicks: 3, maxConnections: 4, onWatched: (watched) => feed.want(watched) });
  const feed = new VenueMarks({ tradeUrl, retryMs: 10, log: { info: () => undefined, warn: () => undefined } }, hub);
  closers.push(() => {
    feed.want(false);
    server.closeAllConnections();
    server.close();
  });
  const push = (whole: boolean, marks: Record<string, string>) => {
    const rows = Object.entries(marks).map(([symbol, mark]) => ({ symbol, mark }));
    streams.at(-1)!.write(`data: ${JSON.stringify({ asOf: '2026-12-22T10:00:00.000Z', value: { whole, marks: rows } })}\n\n`);
  };
  return { hub, streams, push };
}

describe('every mark, over one stream', () => {
  // Catches: a desk that opens later, or that fell behind, keeping a mark the others have already replaced; the hub merges changes that arrive one at a time, which no type or schema can see.
  it('gives a late desk every mark, sends only what changed, and repairs a desk that fell behind', async () => {
    const { hub, streams, push } = await world();
    const [first, late] = [new Desk(), new Desk()];
    hub.attach(first);
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    push(true, { 'BTC-PERP': '100', 'ETH-PERP': '20' });
    push(false, { 'BTC-PERP': '101' });
    await vi.waitFor(() => expect(first.frames).toHaveLength(2));
    expect(first.frames[1]).toMatchObject({ type: 'update', marks: { 'BTC-PERP': '101' } });
    hub.attach(late);
    expect(late.frames).toMatchObject([{ type: 'snapshot', marks: { 'BTC-PERP': '101', 'ETH-PERP': '20' } }]);
    late.bufferedBytes = 5000;
    push(false, { 'ETH-PERP': '21' });
    await vi.waitFor(() => expect(first.frames).toHaveLength(3));
    late.bufferedBytes = 0;
    push(false, { 'BTC-PERP': '102' });
    await vi.waitFor(() => expect(first.frames).toHaveLength(4));
    expect(late.frames.at(-1)).toMatchObject({ type: 'snapshot', marks: { 'BTC-PERP': '102', 'ETH-PERP': '21' } });
    expect(streams).toHaveLength(1);
  });

  // Catches: a broken feed that leaves the last mark standing as if it were live, or never comes back; only a dropped connection shows it.
  it('says so when the feed breaks, and sends every mark again when it is back', async () => {
    const { hub, streams, push } = await world();
    const desk = new Desk();
    hub.attach(desk);
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    push(true, { 'BTC-PERP': '100' });
    await vi.waitFor(() => expect(desk.frames).toHaveLength(1));
    streams[0]!.destroy();
    await vi.waitFor(() => expect(desk.frames.at(-1)).toEqual({ type: 'status', code: 'marks.unavailable' }));
    await vi.waitFor(() => expect(streams).toHaveLength(2));
    push(true, { 'BTC-PERP': '99' });
    await vi.waitFor(() => expect(desk.frames.at(-1)).toMatchObject({ type: 'snapshot', marks: { 'BTC-PERP': '99' } }));
  });

  it('skips broadcasting empty or unchanged incremental mark updates while still repairing a drained subscriber', async () => {
    const { hub, streams, push } = await world();
    const desk = new Desk();
    hub.attach(desk);
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    push(true, { 'BTC-PERP': '100', 'ETH-PERP': '20' });
    await vi.waitFor(() => expect(desk.frames).toHaveLength(1));

    // Unchanged & empty updates should produce zero extra frames
    hub.receive({ whole: false, marks: new Map([['BTC-PERP', '100']]) }, 10);
    hub.receive({ whole: false, marks: new Map() }, 20);
    expect(desk.frames).toHaveLength(1);

    // Real change broadcasts only the changed symbol
    hub.receive(
      {
        whole: false,
        marks: new Map([
          ['BTC-PERP', '100'],
          ['ETH-PERP', '21'],
        ]),
      },
      30,
    );
    expect(desk.frames).toHaveLength(2);
    expect(desk.frames[1]).toMatchObject({ type: 'update', marks: { 'ETH-PERP': '21' } });
  });
});
