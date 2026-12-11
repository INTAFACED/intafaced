import { describe, expect, it } from 'vitest';
import { OPS_IDEMPOTENCY_CONFLICT } from './codes.js';
import { createMemoryRestoreStore, stampFingerprint, type RestoreStampStore } from './restore-store.js';
import type { WatermarkStamp } from './operator-desks.js';

const stamp = (watermark: string): WatermarkStamp => ({
  service: 'svc-ledger',
  kind: 'joint',
  watermark,
  recordedAt: '2026-10-20T06:00:00.000Z',
  recordedBy: 'founder-a',
  approverId: 'founder-b',
  integrity: `digest-${watermark}`,
});

function contract(
  name: string,
  open: () => Promise<{ store: RestoreStampStore; reopen: () => RestoreStampStore; close: () => Promise<void> }>,
) {
  describe(name, () => {
    it('keeps the first row for a key and conflicts a different body', async () => {
      const { store, close } = await open();
      try {
        const fingerprint = stampFingerprint({ watermark: 'seq-1' });
        expect(await store.find('restore-key-1', fingerprint)).toBeNull();
        const first = await store.append('restore-key-1', fingerprint, stamp('seq-1'));
        expect(await store.find('restore-key-1', fingerprint)).toEqual(first);
        expect(await store.append('restore-key-1', fingerprint, stamp('seq-1'))).toEqual(first);
        const other = stampFingerprint({ watermark: 'seq-2' });
        await expect(store.find('restore-key-1', other)).rejects.toMatchObject({ code: OPS_IDEMPOTENCY_CONFLICT });
        await expect(store.append('restore-key-1', other, stamp('seq-2'))).rejects.toMatchObject({ code: OPS_IDEMPOTENCY_CONFLICT });
        expect(await store.list()).toEqual([first]);
        const second = await store.append('restore-key-2', stampFingerprint({ watermark: 'seq-3' }), {
          ...stamp('seq-3'),
          recordedAt: '2026-10-20T06:00:01.000Z',
        });
        expect(await store.list()).toEqual([second, first]);
        expect(first.integrity).toBe('digest-seq-1');
        const bare = await store.append('restore-key-3', stampFingerprint({ watermark: 'seq-4' }), {
          ...stamp('seq-4'),
          integrity: null,
          recordedAt: '2026-10-20T06:00:02.000Z',
        });
        expect(bare.integrity).toBeNull();
      } finally {
        await close();
      }
    });
  });
}

contract('memory restore store', async () => {
  const store = createMemoryRestoreStore();
  return { store, reopen: () => store, close: async () => undefined };
});

