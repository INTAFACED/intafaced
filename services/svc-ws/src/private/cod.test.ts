import { describe, expect, it } from 'vitest';
import { CodController, decideArm, type CodArmCommand, type TradeCancelPort, type TradeCancelResult } from './cod.js';

const RANGE = { minTtlMs: 1_000, maxTtlMs: 60_000 };

function arm(over: Partial<CodArmCommand> = {}): CodArmCommand {
  return {
    commandId: 'cmd-1',
    ttlMs: 5_000,
    scope: 'account',
    excludedOrderClasses: [],
    ...over,
  };
}

function appliedCancel(orderId: string): TradeCancelResult {
  return { reached: true, status: 200, orders: [{ orderId }] };
}

function holdCancelAll(): {
  cancel: TradeCancelPort;
  calls: Array<{ accessToken: string; marketId?: string }>;
  release: (index: number, result: TradeCancelResult) => void;
} {
  const releases: Array<(result: TradeCancelResult) => void> = [];
  const calls: Array<{ accessToken: string; marketId?: string }> = [];
  return {
    calls,
    cancel: {
      async cancelAll(input) {
        calls.push(input);
        return new Promise<TradeCancelResult>((resolve) => {
          releases.push(resolve);
        });
      },
    },
    release(index, result) {
      const resolve = releases[index];
      if (!resolve) throw new Error(`no cancelAll held at ${index}`);
      resolve(result);
    },
  };
}

function codController(cancel: TradeCancelPort): CodController {
  return new CodController({
    range: RANGE,
    now: () => 1_000,
    schedule: () => () => {},
    cancel,
  });
}

function armAccount(commandId: string): string {
  return JSON.stringify({ type: 'cod.arm', commandId, ttlMs: 5_000, scope: 'account' });
}

function firedFrames(frames: readonly string[]): Array<{ type: string; commandId?: string; targets?: unknown }> {
  return frames
    .map((frame) => JSON.parse(frame) as { type: string; commandId?: string; targets?: unknown })
    .filter((frame) => frame.type === 'cod.fired');
}

describe('COD arm policy', () => {
  it('refuses trade:read-only and excluded classes (owner socket)', () => {
    const write = decideArm({ command: arm(), range: RANGE, nowMs: 1, hasWrite: false, cancelPortAttached: true });
    expect(write.ok).toBe(false);
    if (write.ok) return;
    expect(write.code).toBe('cod.write_required');
    const excluded = decideArm({
      command: arm({ excludedOrderClasses: ['iceberg'] }),
      range: RANGE,
      nowMs: 1,
      hasWrite: true,
      cancelPortAttached: true,
    });
    expect(excluded.ok).toBe(false);
    if (excluded.ok) return;
    expect(excluded.code).toBe('cod.excluded_classes_unconfigured');
  });

  it('ttl outside owner range refuses', () => {
    const ttl = decideArm({ command: arm({ ttlMs: 50 }), range: RANGE, nowMs: 1, hasWrite: true, cancelPortAttached: true });
    expect(ttl.ok).toBe(false);
    if (ttl.ok) return;
    expect(ttl.code).toBe('cod.ttl_out_of_range');
  });
});

describe('CodController', () => {
  it('delivers cod.fired to a later listener after the earlier unsubscribe runs again', async () => {
    let nowMs = 1_000;
    const scheduled: Array<{ fn: () => void }> = [];
    const first: string[] = [];
    const second: string[] = [];
    const conn = {};
    const controller = new CodController({
      range: RANGE,
      now: () => nowMs,
      schedule: (fn) => {
        scheduled.push({ fn });
        return () => {};
      },
      cancel: null,
    });

    const unsubscribeFirst = controller.listen('user-a', (frame) => {
      first.push(frame);
    });
    unsubscribeFirst();
    const unsubscribeSecond = controller.listen('user-a', (frame) => {
      second.push(frame);
    });
    unsubscribeFirst();

    controller.handleText(
      conn,
      JSON.stringify({
        type: 'cod.arm',
        commandId: 'c-listen',
        ttlMs: 5_000,
        scope: 'session',
      }),
      { userId: 'user-a', accessToken: 'tok', hasWrite: true, send: () => {} },
    );
    nowMs = 6_000;
    scheduled[0]!.fn();
    await new Promise<void>((r) => setImmediate(r));

    expect(first).toEqual([]);
    expect(second.map((frame) => JSON.parse(frame) as { type: string; userId: string })).toEqual([
      expect.objectContaining({
        type: 'cod.fired',
        userId: 'user-a',
        activation: 'lease_expired',
        commandId: 'c-listen',
      }),
    ]);

    unsubscribeSecond();
    expect(controller.listenerCount).toBe(0);
  });

  it('delivers one cod.fired frame when no newer arm or fire arrives during cancelAll', async () => {
    const held = holdCancelAll();
    const controller = codController(held.cancel);
    const seat: string[] = [];
    const heard: string[] = [];
    const conn = {};
    controller.listen('user-a', (frame) => heard.push(frame));
    controller.handleText(conn, armAccount('only-lease'), {
      userId: 'user-a',
      accessToken: 'tok',
      hasWrite: true,
      send: (frame) => seat.push(frame),
    });

    const firing = controller.disconnect(conn);
    expect(held.calls).toEqual([{ accessToken: 'tok' }]);
    expect(firedFrames(seat)).toEqual([]);

    held.release(0, appliedCancel('kept-order'));
    await firing;

    const fired = {
      type: 'cod.fired',
      commandId: 'only-lease',
      userId: 'user-a',
      activation: 'disconnect',
      tradeReached: true,
      complete: true,
      targets: [{ selector: 'kept-order', outcome: 'APPLIED' }],
    };
    expect(firedFrames(seat)).toEqual([expect.objectContaining(fired)]);
    expect(firedFrames(heard)).toEqual([expect.objectContaining(fired)]);
    const replayed: string[] = [];
    controller.replayLastFire('user-a', (frame) => replayed.push(frame));
    expect(firedFrames(replayed)).toEqual([expect.objectContaining(fired)]);
    expect(held.calls).toHaveLength(1);
  });

  it('reports the original completed cancel after a newer arm without touching its lease', async () => {
    const held = holdCancelAll();
    const controller = codController(held.cancel);
    const oldSeat: string[] = [];
    const newSeat: string[] = [];
    const heard: string[] = [];
    const oldConn = {};
    const newConn = {};
    controller.listen('user-a', (frame) => heard.push(frame));
    controller.handleText(oldConn, armAccount('old-lease'), {
      userId: 'user-a',
      accessToken: 'tok-old',
      hasWrite: true,
      send: (frame) => oldSeat.push(frame),
    });

    const firing = controller.disconnect(oldConn);
    expect(held.calls).toEqual([{ accessToken: 'tok-old' }]);

    controller.handleText(newConn, armAccount('new-lease'), {
      userId: 'user-a',
      accessToken: 'tok-new',
      hasWrite: true,
      send: (frame) => newSeat.push(frame),
    });
    expect(controller.armedCount).toBe(1);
    expect(JSON.parse(newSeat[0]!) as { type: string; commandId: string }).toMatchObject({
      type: 'cod.armed',
      commandId: 'new-lease',
    });

    held.release(0, appliedCancel('stale-order'));
    await firing;

    const originalReceipt = expect.objectContaining({
      commandId: 'old-lease',
      complete: true,
      targets: [{ selector: 'stale-order', outcome: 'APPLIED' }],
    });
    expect(firedFrames(oldSeat)).toEqual([originalReceipt]);
    expect(firedFrames(newSeat)).toEqual([]);
    expect(firedFrames(heard)).toEqual([originalReceipt]);
    const replayed: string[] = [];
    controller.replayLastFire('user-a', (frame) => replayed.push(frame));
    expect(firedFrames(replayed)).toEqual([originalReceipt]);
    expect(controller.armedCount).toBe(1);
    expect(held.calls).toEqual([{ accessToken: 'tok-old' }]);
  });

  it('does not let an older fire overwrite lastFire when a newer fire already published', async () => {
    const held = holdCancelAll();
    const controller = codController(held.cancel);
    const oldSeat: string[] = [];
    const newSeat: string[] = [];
    const heard: string[] = [];
    const oldConn = {};
    const newConn = {};
    controller.listen('user-a', (frame) => heard.push(frame));
    controller.handleText(oldConn, armAccount('old-lease'), {
      userId: 'user-a',
      accessToken: 'tok-old',
      hasWrite: true,
      send: (frame) => oldSeat.push(frame),
    });
    controller.handleText(newConn, armAccount('new-lease'), {
      userId: 'user-a',
      accessToken: 'tok-new',
      hasWrite: true,
      send: (frame) => newSeat.push(frame),
    });

    const older = controller.disconnect(oldConn);
    const newer = controller.disconnect(newConn);
    expect(held.calls).toEqual([{ accessToken: 'tok-old' }, { accessToken: 'tok-new' }]);

    held.release(1, appliedCancel('new-order'));
    await newer;

    const newerFired = {
      type: 'cod.fired',
      commandId: 'new-lease',
      userId: 'user-a',
      activation: 'disconnect',
      tradeReached: true,
      complete: true,
      targets: [{ selector: 'new-order', outcome: 'APPLIED' }],
    };
    expect(firedFrames(newSeat)).toEqual([expect.objectContaining(newerFired)]);
    expect(firedFrames(heard)).toEqual([expect.objectContaining(newerFired)]);

    held.release(0, appliedCancel('stale-order'));
    await older;

    const olderReceipt = expect.objectContaining({
      commandId: 'old-lease',
      complete: true,
      targets: [{ selector: 'stale-order', outcome: 'APPLIED' }],
    });
    expect(firedFrames(oldSeat)).toEqual([olderReceipt]);
    expect(firedFrames(heard)).toEqual([expect.objectContaining(newerFired), olderReceipt]);
    const replayed: string[] = [];
    controller.replayLastFire('user-a', (frame) => replayed.push(frame));
    expect(firedFrames(replayed)).toEqual([expect.objectContaining(newerFired)]);
    expect(held.calls).toHaveLength(2);
  });
});

describe('completed COD operation scope', () => {
  it('reports a completed BTC cancel after a separate ETH lease is armed', async () => {
    const held = holdCancelAll();
    const controller = codController(held.cancel);
    const oldConn = {},
      newConn = {};
    const original: string[] = [],
      newer: string[] = [],
      heard: string[] = [];
    controller.listen('user-a', (frame) => heard.push(frame));
    const marketArm = (commandId: string, marketId: string) =>
      JSON.stringify({ type: 'cod.arm', commandId, ttlMs: 5000, scope: 'market', marketId });
    controller.handleText(oldConn, marketArm('btc-lease', 'BTC-USDT'), {
      userId: 'user-a',
      accessToken: 'old-token',
      hasWrite: true,
      send: (frame) => original.push(frame),
    });
    const firing = controller.disconnect(oldConn);
    controller.handleText(newConn, marketArm('eth-lease', 'ETH-USDT'), {
      userId: 'user-a',
      accessToken: 'new-token',
      hasWrite: true,
      send: (frame) => newer.push(frame),
    });
    held.release(0, appliedCancel('btc-cancelled'));
    await firing;
    const receipt = expect.objectContaining({
      commandId: 'btc-lease',
      scope: 'market',
      marketId: 'BTC-USDT',
      complete: true,
      targets: [{ selector: 'btc-cancelled', outcome: 'APPLIED' }],
    });
    expect(firedFrames(original)).toEqual([receipt]);
    expect(firedFrames(heard)).toEqual([receipt]);
    const replay: string[] = [];
    controller.replayLastFire('user-a', (frame) => replay.push(frame));
    expect(firedFrames(replay)).toEqual([receipt]);
    expect(controller.armedCount).toBe(1);
    expect(firedFrames(newer)).toEqual([]);
    expect(held.calls).toEqual([{ accessToken: 'old-token', marketId: 'BTC-USDT' }]);
    controller.dispose();
  });
});

describe('COD latest-issued fire replay slot', () => {
  it('emits an older receipt while a newer fire is pending without assigning it the newer replay slot', async () => {
    const held = holdCancelAll();
    const controller = codController(held.cancel);
    const a = {},
      b = {};
    const original: string[] = [],
      newer: string[] = [],
      heard: string[] = [];
    controller.listen('user-a', (frame) => heard.push(frame));
    controller.handleText(a, armAccount('old-fire'), {
      userId: 'user-a',
      accessToken: 'old',
      hasWrite: true,
      send: (frame) => original.push(frame),
    });
    const older = controller.disconnect(a);
    controller.handleText(b, armAccount('new-fire'), {
      userId: 'user-a',
      accessToken: 'new',
      hasWrite: true,
      send: (frame) => newer.push(frame),
    });
    const pending = controller.disconnect(b);
    held.release(0, appliedCancel('old-order'));
    await older;
    expect(firedFrames(original)).toEqual([expect.objectContaining({ commandId: 'old-fire', complete: true })]);
    expect(firedFrames(heard)).toEqual([expect.objectContaining({ commandId: 'old-fire' })]);
    const replay: string[] = [];
    controller.replayLastFire('user-a', (frame) => replay.push(frame));
    expect(replay).toEqual([]);
    held.release(1, appliedCancel('new-order'));
    await pending;
    controller.replayLastFire('user-a', (frame) => replay.push(frame));
    expect(firedFrames(replay)).toEqual([expect.objectContaining({ commandId: 'new-fire', complete: true })]);
    expect(firedFrames(heard).map((frame) => frame.commandId)).toEqual(['old-fire', 'new-fire']);
    controller.dispose();
  });
});
