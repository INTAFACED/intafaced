// @vitest-environment happy-dom
import { act, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseIncoming, useCandleStream, type CandleStream } from './live-candles';
import type { SocketLike } from '../../../shared/live-socket';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const envelope = (data: object, market = 'm1', interval = '1m') => JSON.stringify({ ch: 'candles', market, interval, data });
const frame = (t: number, c: string, extra: object = {}) =>
  envelope({ type: 'candle', marketId: 'm1', interval: '1m', t, o: '1', h: '3', l: '1', c, v: '5', closed: false, ...extra });

describe('parseIncoming', () => {
  it('ignores a candle frame that is not inside the channel envelope, as the door never sends one', () => {
    expect(
      parseIncoming(JSON.stringify({ type: 'candle', marketId: 'm1', interval: '1m', t: 1, o: '1', h: '1', l: '1', c: '1', v: '1' })),
    ).toEqual({ kind: 'other' });
  });
  it('drops frames that are not JSON, not objects, or carry a price that is not a decimal', () => {
    expect(parseIncoming('nope')).toEqual({ kind: 'other' });
    expect(parseIncoming('[]')).toEqual({ kind: 'other' });
    expect(parseIncoming(frame(1, '1e9'))).toEqual({ kind: 'other' });
    expect(parseIncoming(frame(1, 'NaN'))).toEqual({ kind: 'other' });
    expect(parseIncoming(envelope({ type: 'candle', marketId: 'm1' }))).toEqual({ kind: 'other' });
  });
  it('reads the acknowledgement, a refusal and the unavailable notice', () => {
    expect(parseIncoming(JSON.stringify({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: true, market: 'm1' }] }))).toEqual({
      kind: 'ack',
      ok: true,
      marketId: 'm1',
    });
    expect(parseIncoming(JSON.stringify({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: false, code: 'unknown_market' }] }))).toEqual({
      kind: 'ack',
      ok: false,
      marketId: null,
    });
    expect(parseIncoming(JSON.stringify({ op: 'error', code: 'unavailable' }))).toEqual({ kind: 'ack', ok: false, marketId: null });
    expect(parseIncoming(envelope({ type: 'status', code: 'candles.unavailable', marketId: 'm1', interval: '1m' }))).toEqual({
      kind: 'unavailable',
    });
  });
});

class FakeSocket implements SocketLike {
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onerror: SocketLike['onerror'] = null;
  onclose: SocketLike['onclose'] = null;
  sent: string[] = [];
  closedByUs = false;
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closedByUs = true;
  }
}

describe('useCandleStream', () => {
  let host: HTMLDivElement;
  let sockets: FakeSocket[];
  let seen: CandleStream;
  let rendered: { interval: string; state: CandleStream }[] = [];
  const open = (url: string) => {
    expect(url).toMatch(/^wss?:\/\/.+\/ws\/stream$/);
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  };
  function Probe({ symbol, interval }: { symbol: string; interval: '1m' | '3m' }) {
    const state = useCandleStream(symbol, interval, open);
    rendered.push({ interval, state });
    useEffect(() => {
      seen = state;
    });
    return null;
  }
  const mount = async (interval: '1m' | '3m' = '1m', symbol = 'BTC/USDT') => {
    const root = createRoot(host);
    await act(async () => root.render(createElement(Probe, { symbol, interval })));
    return root;
  };
  const say = (socket: FakeSocket, text: string) => act(async () => socket.onmessage?.({ data: text }));

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.append(host);
    sockets = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    host.remove();
  });

  it('goes back to polling when a live feed reports itself unavailable', async () => {
    await mount();
    await say(sockets[0]!, JSON.stringify({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: true, market: 'm1' }] }));
    await say(sockets[0]!, frame(60_000, '2.5'));
    expect(seen.mode).toBe('stream');
    await say(sockets[0]!, envelope({ type: 'status', code: 'candles.unavailable', marketId: 'm1', interval: '1m' }));
    expect(seen.mode).toBe('poll');
  });

  it('never shows a frame held from the interval before a change', async () => {
    const root = await mount();
    await say(sockets[0]!, JSON.stringify({ op: 'ack', for: 'subscribe', results: [{ i: 0, ok: true, market: 'm1' }] }));
    await say(sockets[0]!, frame(60_000, '2.5'));
    expect(seen.live?.c).toBe('2.5');
    rendered = [];
    await act(async () => root.render(createElement(Probe, { symbol: 'BTC/USDT', interval: '3m' })));
    expect(rendered.filter((row) => row.interval === '3m').map((row) => row.state)).not.toContainEqual(
      expect.objectContaining({ mode: 'stream' }),
    );
    expect(rendered.filter((row) => row.interval === '3m').every((row) => row.state.live === null)).toBe(true);
    expect(seen).toEqual({ mode: 'poll', live: null });
    expect(sockets[0]!.closedByUs).toBe(true);
  });
});
