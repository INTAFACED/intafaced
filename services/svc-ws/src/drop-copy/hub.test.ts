import { describe, expect, it } from 'vitest';
import { DROP_COPY_CHANNEL, DROP_COPY_GAP, DropCopyHub, type DropCopyExecutionInput } from './hub.js';

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function fill(partial: Partial<DropCopyExecutionInput> = {}): DropCopyExecutionInput {
  return {
    fillId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    orderId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    userId: USER,
    marketId: 'btc-usdt',
    side: 'buy',
    liquidity: 'maker',
    price: '100.5',
    qty: '0.01',
    quoteAmount: '1.005',
    feeAsset: 'USDT',
    feeAmount: '0.001005',
    engineSequence: 7,
    ts: '2026-07-31T00:00:00.000Z',
    ...partial,
  };
}

class FakeSink {
  readonly frames: string[] = [];
  closed: { code: number; reason: string } | null = null;
  bufferedBytes = 0;

  send(frame: string): void {
    this.frames.push(frame);
  }

  close(code: number, reason: string): void {
    this.closed ??= { code, reason };
  }

  parsed(): Array<Record<string, unknown>> {
    return this.frames.map((f) => JSON.parse(f) as Record<string, unknown>);
  }
}

function hub(recentLimit = 10): DropCopyHub {
  return new DropCopyHub({
    highWaterBytes: 1_000_000,
    maxLagTicks: 3,
    maxConnections: 8,
    maxConnectionsPerUser: 8,
    recentLimit,
  });
}

describe('DropCopyHub', () => {
  it('refuses a blank or non-decimal price, qty, or fee before fan-out and does not copy a numeric quote amount', () => {
    const h = hub();
    h.announceBus(true);
    const sink = new FakeSink();
    h.attach(USER, sink);
    const before = sink.frames.length;

    const blankPrice = '11111111-1111-4111-8111-111111111111';
    const refused: DropCopyExecutionInput[] = [
      fill({ fillId: blankPrice, price: '' }),
      fill({ fillId: '22222222-2222-4222-8222-222222222222', price: 'not-a-price' }),
      fill({ fillId: '33333333-3333-4333-8333-333333333333', qty: '' }),
      fill({ fillId: '44444444-4444-4444-8444-444444444444', qty: '1.2.3' }),
      fill({ fillId: '55555555-5555-4555-8555-555555555555', feeAmount: '' }),
      fill({ fillId: '66666666-6666-4666-8666-666666666666', feeAmount: 'nope' }),
      fill({ fillId: '77777777-7777-4777-8777-777777777777', quoteAmount: 1.005 as unknown as string }),
      fill({ fillId: '88888888-8888-4888-8888-888888888888', quoteAmount: '' }),
    ];
    for (const input of refused) {
      expect(h.publishExecution(input)).toBeNull();
    }

    expect(
      sink
        .parsed()
        .slice(before)
        .filter((frame) => frame.type === 'execution'),
    ).toEqual([]);
    expect(h.lastSeq(USER)).toBe(0);
    expect(h.recentFor(USER)).toEqual([]);

    const later = new FakeSink();
    h.attach(USER, later);
    expect(later.parsed().find((frame) => frame.type === 'snapshot')).toMatchObject({ executions: [] });

    const published = h.publishExecution(fill({ fillId: blankPrice }));
    expect(published).toMatchObject({
      fillId: blankPrice,
      price: '100.5',
      qty: '0.01',
      quoteAmount: '1.005',
      feeAmount: '0.001005',
      dropCopySeq: 1,
    });
    const live = sink
      .parsed()
      .slice(before)
      .filter((frame) => frame.type === 'execution');
    expect(live).toEqual([
      expect.objectContaining({
        fillId: blankPrice,
        price: '100.5',
        qty: '0.01',
        quoteAmount: '1.005',
        feeAmount: '0.001005',
        dropCopySeq: 1,
      }),
    ]);
    expect(typeof live[0]!.price).toBe('string');
    expect(typeof live[0]!.qty).toBe('string');
    expect(typeof live[0]!.quoteAmount).toBe('string');
    expect(typeof live[0]!.feeAmount).toBe('string');
    const raw = sink.frames.slice(before).find((frame) => frame.includes('"type":"execution"'));
    expect(raw).toContain('"price":"100.5"');
    expect(raw).toContain('"quoteAmount":"1.005"');
  });

  it('surfaces DROP_COPY_GAP when a high-water drop drains with no later fill', () => {
    const h = new DropCopyHub({
      highWaterBytes: 10,
      maxLagTicks: 50,
      maxConnections: 8,
      maxConnectionsPerUser: 8,
      recentLimit: 10,
    });
    h.announceBus(true);
    const sink = new FakeSink();
    sink.bufferedBytes = 100;
    h.attach(USER, sink);
    const before = sink.frames.length;

    const dropped = h.publishExecution(fill());
    expect(dropped).toMatchObject({
      price: '100.5',
      qty: '0.01',
      quoteAmount: '1.005',
      feeAmount: '0.001005',
      dropCopySeq: 1,
    });
    expect(typeof dropped!.price).toBe('string');
    expect(typeof dropped!.qty).toBe('string');
    expect(typeof dropped!.quoteAmount).toBe('string');
    expect(typeof dropped!.feeAmount).toBe('string');

    h.sweepLag();
    const whileSlow = sink.parsed().slice(before);
    expect(whileSlow.filter((frame) => frame.type === 'execution')).toEqual([]);
    expect(whileSlow.some((frame) => frame.code === DROP_COPY_GAP)).toBe(false);

    sink.bufferedBytes = 0;
    h.sweepLag();

    const drained = sink.parsed().slice(before);
    expect(drained.filter((frame) => frame.type === 'status' && frame.code === DROP_COPY_GAP)).toEqual([
      expect.objectContaining({
        channel: DROP_COPY_CHANNEL,
        type: 'status',
        code: DROP_COPY_GAP,
        userId: USER,
        replayDurable: false,
        lastSeq: 1,
      }),
    ]);
    expect(drained.filter((frame) => frame.type === 'execution')).toEqual([]);
    const gapFrame = sink.frames.slice(before).find((frame) => frame.includes(DROP_COPY_GAP));
    expect(gapFrame).toBeDefined();
    expect(gapFrame).not.toContain('"price"');

    const later = h.publishExecution(
      fill({
        fillId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        price: '101.25',
        qty: '0.02',
        quoteAmount: '2.025',
        feeAmount: '0.002',
        engineSequence: 8,
      }),
    );
    expect(later).toMatchObject({ price: '101.25', qty: '0.02', quoteAmount: '2.025', feeAmount: '0.002', dropCopySeq: 2 });
    expect(typeof later!.price).toBe('string');

    const live = sink.parsed().slice(before);
    expect(live.filter((frame) => frame.type === 'status' && frame.code === DROP_COPY_GAP)).toHaveLength(1);
    const executions = live.filter((frame) => frame.type === 'execution');
    expect(executions).toEqual([
      expect.objectContaining({
        fillId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        price: '101.25',
        qty: '0.02',
        quoteAmount: '2.025',
        feeAmount: '0.002',
        dropCopySeq: 2,
      }),
    ]);
    expect(typeof executions[0]!.price).toBe('string');
    expect(typeof executions[0]!.qty).toBe('string');
    expect(typeof executions[0]!.quoteAmount).toBe('string');
    expect(typeof executions[0]!.feeAmount).toBe('string');
    expect(h.recentFor(USER).map((row) => [row.price, row.qty, row.quoteAmount, row.feeAmount])).toEqual([
      ['100.5', '0.01', '1.005', '0.001005'],
      ['101.25', '0.02', '2.025', '0.002'],
    ]);
  });
});
