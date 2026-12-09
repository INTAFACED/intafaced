import { describe, expect, it } from 'vitest';
import { NotRecordedError, replayRecording, type HlRecordedCall, type HlRecording } from './recorded.js';

// A live run's answers, kept with the trader as <trader>, are answered again to a run of the same steps by
// another TEST wallet, its own address and order ids written in; a request the recording has no answer for is refused
// and listed, never given another request's answer. The "test network" here is a fake: no test reaches the internet.

describe('replaying a write priced from a book that moved between two polls', () => {
  // Live, a desk can price its close from a book the service still keeps from the poll before the last cancel (bid
  // 1627.9; a kept read reaches no network, so nothing records it again) and send p 1465.2, 10% under that bid. The
  // recording's only book after that cancel has bid 1627.1, which is what the replay answers, so the replayed desk sends
  // p 1464.4, which is not the recorded write's price.
  const INFO = 'https://api.hyperliquid-testnet.xyz/info';
  const EXCHANGE = 'https://api.hyperliquid-testnet.xyz/exchange';
  const sent = (body: unknown) => ({ method: 'POST', headers: {}, body: JSON.stringify(body), signal: new AbortController().signal });
  const BOOK = { type: 'l2Book', coin: 'ETH' };
  const book = (bid: string, ask: string) => ({
    coin: 'ETH',
    time: 1,
    levels: [[{ px: bid, sz: '1', n: 1 }], [{ px: ask, sz: '1', n: 1 }]],
  });
  const CANCEL = { action: { type: 'cancelByCloid', cancels: [{ asset: 4, cloid: `0x${'c1'.repeat(16)}` }] }, nonce: 1 };
  const close = (p: string, s = '0.0074') => ({
    action: {
      type: 'order',
      orders: [{ a: 4, b: false, p, s, r: true, t: { limit: { tif: 'Ioc' } }, c: `0x${'e7'.repeat(16)}` }],
      grouping: 'na',
    },
    nonce: 2,
  });
  const FILLED = {
    status: 'ok',
    response: { type: 'order', data: { statuses: [{ filled: { totalSz: '0.0074', avgPx: '1627.1', oid: 7 } }] } },
  };
  const call = (path: '/info' | '/exchange', request: unknown, answer: unknown): HlRecordedCall => ({
    path,
    request,
    status: 200,
    answer,
    source: 'testnet',
  });
  const recording: HlRecording = {
    label: 'TEST',
    note: 'TEST',
    calls: [
      call('/info', BOOK, book('1627.9', '1628.8')),
      call('/exchange', CANCEL, { status: 'ok' }),
      call('/info', BOOK, book('1627.1', '1628.8')),
      call('/exchange', close('1465.2'), FILLED),
    ],
  };

  async function replayClose(p: string, s?: string) {
    const replay = replayRecording(recording);
    await replay(INFO, sent(BOOK));
    await replay(EXCHANGE, sent(CANCEL));
    const bid = (JSON.parse(await (await replay(INFO, sent(BOOK))).text()) as ReturnType<typeof book>).levels[0]![0]!.px;
    expect(bid).toBe('1627.1');
    const answer = await replay(EXCHANGE, sent(close(p, s))).then(
      async (r) => JSON.parse(await r.text()) as unknown,
      (err: unknown) => err,
    );
    return { answer, misses: replay.misses };
  }

  it('answers the recorded write when its price stands to the book the replay answered as the recorded price stood to a recorded book', async () => {
    // 1464.4 is 10% under 1627.1 on the price rule, as 1465.2 is 10% under 1627.9.
    expect(await replayClose('1464.4')).toEqual({ answer: FILLED, misses: [] });
  });

  it('refuses a price no recorded book accounts for, and a write that differs in anything but its price', async () => {
    const off = await replayClose('1460');
    expect(off.answer).toBeInstanceOf(NotRecordedError);
    expect(off.misses.map((m) => m.path)).toEqual(['/exchange']);
    const bigger = await replayClose('1464.4', '0.0075');
    expect(bigger.answer).toBeInstanceOf(NotRecordedError);
  });

  // J-derivatives-03's 4 Dec run read its book once (bid 1627.9 then), then approved an agent and set a leverage, then
  // priced its close from that read. The replay answers that epoch's last book (bid 1627.5), and a later one by the close.
  const AGENT = { action: { type: 'approveAgent', agentAddress: `0x${'a9'.repeat(20)}` }, nonce: 3 };
  const LEVERAGE = { action: { type: 'updateLeverage', asset: 4, isCross: true, leverage: 3 }, nonce: 4 };
  async function replayAfter(first: readonly [string, ...string[]], later: string, p: string) {
    const replay = replayRecording({
      label: 'TEST',
      note: 'TEST',
      calls: [
        ...first.map((bid) => call('/info', BOOK, book(bid, '1628.8'))),
        call('/exchange', AGENT, { status: 'ok' }),
        call('/exchange', LEVERAGE, { status: 'ok' }),
        call('/info', BOOK, book(later, '1628.8')),
        call('/exchange', close('1465.2'), FILLED),
      ],
    });
    await replay(INFO, sent(BOOK));
    await replay(EXCHANGE, sent(AGENT));
    await replay(EXCHANGE, sent(LEVERAGE));
    await replay(INFO, sent(BOOK));
    const answer = await replay(EXCHANGE, sent(close(p))).then(
      async (r) => JSON.parse(await r.text()) as unknown,
      (err: unknown) => err,
    );
    return { answer, misses: replay.misses.length };
  }
});

describe("naming a repriced order's new price in later answers", () => {
  // Once a repriced write is answered, only that order's prices read as sent. Another order the recording holds
  // at the same price is a different order, and keeps its own.
  const INFO = 'https://api.hyperliquid-testnet.xyz/info';
  const EXCHANGE = 'https://api.hyperliquid-testnet.xyz/exchange';
  const sent = (body: unknown) => ({ method: 'POST', headers: {}, body: JSON.stringify(body), signal: new AbortController().signal });
  const BOOK = { type: 'l2Book', coin: 'ETH' };
  const book = (bid: string, ask: string) => ({
    coin: 'ETH',
    time: 1,
    levels: [[{ px: bid, sz: '1', n: 1 }], [{ px: ask, sz: '1', n: 1 }]],
  });
  const call = (path: '/info' | '/exchange', request: unknown, answer: unknown): HlRecordedCall => ({
    path,
    request,
    status: 200,
    answer,
    source: 'testnet',
  });
  const MOVED = `0x${'e7'.repeat(16)}`;
  const OTHER = `0x${'f0'.repeat(16)}`;
  const close = (p: string) => ({
    action: {
      type: 'order',
      orders: [{ a: 4, b: false, p, s: '0.0074', r: true, t: { limit: { tif: 'Gtc' } }, c: MOVED }],
      grouping: 'na',
    },
    nonce: 2,
  });
  const RESTING = { status: 'ok', response: { type: 'order', data: { statuses: [{ resting: { oid: 7, cloid: MOVED } }] } } };
  const OPEN = { type: 'frontendOpenOrders', user: `0x${'ab'.repeat(20)}` };
  const HISTORY = { type: 'historicalOrders', user: `0x${'ab'.repeat(20)}` };

  it('swaps the price only on the order the replay sent repriced, found by its client id or its order id', async () => {
    const replay = replayRecording({
      label: 'TEST',
      note: 'TEST',
      calls: [
        call('/info', BOOK, book('1627.9', '1628.8')),
        call('/info', BOOK, book('1627.5', '1628.8')),
        call('/exchange', close('1465.2'), RESTING),
        call('/info', OPEN, [
          { coin: 'ETH', limitPx: '1465.2', triggerPx: '0.0', oid: 7, cloid: MOVED },
          { coin: 'ETH', limitPx: '1465.2', triggerPx: '1465.2', oid: 8, cloid: OTHER },
          { coin: 'ETH', limitPx: '1465.2', triggerPx: '0.0', oid: 9, cloid: null },
        ]),
        call('/info', HISTORY, [{ order: { coin: 'ETH', limitPx: '1465.2', oid: 7, cloid: null }, status: 'canceled' }]),
      ],
    });
    await replay(INFO, sent(BOOK));
    await replay(EXCHANGE, sent(close('1464.8')));
    const open = JSON.parse(await (await replay(INFO, sent(OPEN))).text()) as { limitPx: string; triggerPx: string; oid: number }[];
    expect(open.map((o) => [o.oid, o.limitPx, o.triggerPx])).toEqual([
      [7, '1464.8', '0.0'],
      [8, '1465.2', '1465.2'],
      [9, '1465.2', '0.0'],
    ]);
    const history = JSON.parse(await (await replay(INFO, sent(HISTORY))).text()) as { order: { limitPx: string } }[];
    expect(history[0]!.order.limitPx).toBe('1464.8');
    expect(replay.misses).toEqual([]);
  });
});
