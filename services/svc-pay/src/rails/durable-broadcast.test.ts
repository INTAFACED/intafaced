import { describe, expect, it, vi } from 'vitest';
import { MemoryBroadcastStore, type BroadcastStore } from './broadcast-store.js';
import { runDurableBroadcast } from './durable-broadcast.js';

describe('runDurableBroadcast — signed persist before send (D26-P1-P9)', () => {
  it('refuses RPC when hasSigned is false (putSigned skipped)', async () => {
    const inner = new MemoryBroadcastStore();
    const broadcast = vi.fn(async () => '0xshould-not');
    const store: BroadcastStore = {
      get: (k) => inner.get(k),
      hasSigned: async () => false,
      close: (k) => inner.close(k),
      claim: (k) => inner.claim(k),
      putSigned: async (k, raw) => inner.putSigned(k, raw),
      put: (k, h) => inner.put(k, h),
    };

    await expect(
      runDurableBroadcast({
        store,
        idempotencyKey: 'payout:d26:skip',
        sign: async () => '0xraw',
        broadcast,
      }),
    ).rejects.toThrow(/putSigned must precede RPC/);
    expect(broadcast).not.toHaveBeenCalled();
  });
});
