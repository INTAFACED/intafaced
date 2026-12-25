import { beforeEach, describe, expect, it } from 'vitest';
import { TRADE_PRINT_KIND_UNKNOWN, TRADE_PRINT_PUBLIC_KEYS, type FillLike, type TradePrint } from '@intafaced/market-data';
import { CLOSE_TRY_LATER } from '../depth/hub.js';
import { TradeHub, type TradeSink } from './hub.js';

const MARKET = 'BTC-USDT';
const OTHER = 'ETH-USDT';

const MAKER_ORDER_ID = '11111111-1111-1111-1111-111111111111';
const TAKER_ORDER_ID = '22222222-2222-2222-2222-222222222222';
const MAKER_ACCOUNT_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const TAKER_ACCOUNT_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

function fill(sequence: number, marketId = MARKET, price = '100', qty = '1'): FillLike {
  return {
    marketId,
    makerOrderId: MAKER_ORDER_ID,
    takerOrderId: TAKER_ORDER_ID,
    price,
    qty,
    sequence,
    ts: `2026-07-29T12:00:${String(sequence % 60).padStart(2, '0')}.000Z`,
    makerAccountId: MAKER_ACCOUNT_ID,
    takerAccountId: TAKER_ACCOUNT_ID,
    house: true,
    houseFlag: 'internal',
    side: 'buy',
  } as FillLike & Record<string, unknown> as FillLike;
}

function expectPublicTapeFrame(wire: string): TradePrint {
  const print = JSON.parse(wire) as TradePrint;
  expect(Object.keys(print).sort()).toEqual([...TRADE_PRINT_PUBLIC_KEYS].sort());
  expect(print).not.toHaveProperty('side');
  expect(print).not.toHaveProperty('makerOrderId');
  expect(print).not.toHaveProperty('takerOrderId');
  expect(print).not.toHaveProperty('makerAccountId');
  expect(print).not.toHaveProperty('takerAccountId');
  expect(print).not.toHaveProperty('house');
  expect(print).not.toHaveProperty('houseFlag');
  for (const secret of [
    MAKER_ORDER_ID,
    TAKER_ORDER_ID,
    MAKER_ACCOUNT_ID,
    TAKER_ACCOUNT_ID,
    'makerOrderId',
    'takerOrderId',
    'makerAccountId',
    'takerAccountId',
    'houseFlag',
  ]) {
    expect(wire).not.toContain(secret);
  }
  expect(wire).not.toMatch(/"side"/);
  return print;
}

class FakeSink implements TradeSink {
  readonly frames: string[] = [];
  closed: { code: number; reason: string } | null = null;
  bufferedBytes = 0;
  broken = false;

  send(frame: string): void {
    if (this.broken) throw new Error('EPIPE');
    this.frames.push(frame);
  }

  close(code: number, reason: string): void {
    this.closed ??= { code, reason };
  }

  prints(): TradePrint[] {
    return this.frames.map((f) => JSON.parse(f) as TradePrint);
  }
}

const settle = (): Promise<void> => new Promise<void>((resolve) => setImmediate(resolve));

function hubFor(known: readonly string[] = [MARKET, OTHER], overrides: Partial<ConstructorParameters<typeof TradeHub>[0]> = {}): TradeHub {
  return new TradeHub({
    highWaterBytes: 1_000,
    maxLagTicks: 3,
    maxConnections: 100,
    recentLimit: 5,
    ensureKnownMarket: async (id) => known.includes(id),
    ...overrides,
  });
}

describe('TradeHub fan-out', () => {
  let hub: TradeHub;

  beforeEach(() => {
    hub = hubFor();
  });

  it('public tape frames never carry order ids, account ids, house flags, or invented side', async () => {
    const sink = new FakeSink();
    hub.attach(MARKET, sink);
    await settle();

    const print = hub.ingest(fill(1));
    expect(print).not.toBeNull();
    expect(Object.keys(print!).sort()).toEqual([...TRADE_PRINT_PUBLIC_KEYS].sort());
    expect(print).not.toHaveProperty('side');

    expect(sink.frames).toHaveLength(1);
    const onWire = expectPublicTapeFrame(sink.frames[0]!);
    expect(onWire).toEqual({
      type: 'trade',
      marketId: MARKET,
      sequence: 1,
      price: '100',
      quantity: '1',
      ts: '2026-07-29T12:00:01.000Z',
      kind: TRADE_PRINT_KIND_UNKNOWN,
    });
  });

  it('closes when the market lookup throws, without the exception text on the close frame', async () => {
    const leaked = 'postgres password in the lookup';
    hub = hubFor([], {
      ensureKnownMarket: async () => {
        throw new Error(leaked);
      },
    });
    const sink = new FakeSink();
    hub.attach(MARKET, sink);
    await settle();

    expect(sink.closed?.code).toBe(CLOSE_TRY_LATER);
    expect(sink.closed?.reason).toBe('ws.close.trades_unavailable');
    expect(sink.closed?.reason).not.toContain(leaked);
    expect(hub.connections).toBe(0);
  });

  // Catches: market-indexed trade fan-out leaking frames across markets, skipping siblings when a sink unsubscribes mid-tick, or serving stale cached recent frames; types and lint cannot verify runtime Set iteration or ring cache eviction.
  it('routes prints only to matching market subscribers, handles unsubscribe during delivery, and updates cached recent frames', async () => {
    const btcA = new FakeSink();
    const btcB = new FakeSink();
    const btcC = new FakeSink();
    const eth = new FakeSink();

    let detachA: (() => void) | null = null;
    let detachB: (() => void) | null = null;
    const origSendA = btcA.send.bind(btcA);
    btcA.send = (frame: string) => {
      origSendA(frame);
      if (btcA.frames.length === 1) {
        detachA?.();
        detachB?.();
      }
    };

    detachA = hub.attach(MARKET, btcA);
    detachB = hub.attach(MARKET, btcB);
    hub.attach(MARKET, btcC);
    hub.attach(OTHER, eth);
    await settle();

    hub.ingest(fill(1, MARKET, '101', '2'));
    expect(btcA.frames).toHaveLength(1);
    expect(btcB.frames).toHaveLength(0);
    expect(btcC.frames).toHaveLength(1);
    expect(eth.frames).toHaveLength(0);

    // Fill beyond recentLimit=5 so cached recent frames rotate out seq 1.
    for (let seq = 2; seq <= 7; seq += 1) {
      hub.ingest(fill(seq, MARKET, String(100 + seq), '1'));
    }
    const lateA = new FakeSink();
    const lateB = new FakeSink();
    hub.attach(MARKET, lateA);
    hub.attach(MARKET, lateB);
    await settle();

    expect(lateA.prints().map((p) => p.sequence)).toEqual([3, 4, 5, 6, 7]);
    expect(lateB.frames).toEqual(lateA.frames);
    expect(eth.frames).toHaveLength(0);
  });
});
