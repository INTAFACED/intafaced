import { describe, expect, it } from 'vitest';
import type { ActionApproval, RestoreService, RestoreWatermarkRead } from '@intafaced/contracts';
import { OPS_RESTORE_WATERMARKS_DISAGREE } from '../codes.js';
import { createMemoryRestoreStore } from '../restore-store.js';
import { createRestoreDesk } from './desk.js';
import { createMemoryRestoreRunStore } from './run-store.js';
import type { PlatformHaltReader } from './platform-halt.js';
import type { WatermarkReader, WatermarkReadResult } from './watermark-reader.js';

const CUT_OFF = '2026-10-20T12:00:00.000Z';
const REQUESTER = 'founder-a';
const APPROVER = 'founder-b';
const POSITIONS: Record<RestoreService, string> = { ledger: '10', identity: '7', bank: '3', pay: '99' };
const HALTED: PlatformHaltReader = { read: async () => ({ halted: true }) };

function reads(over: Partial<Record<RestoreService, string | null>> = {}): WatermarkReader {
  return {
    async read(service): Promise<WatermarkReadResult> {
      const position = service in over ? over[service] : POSITIONS[service];
      if (position === null || position === undefined)
        return { ok: false, code: 'ops.restore_watermark_unavailable', message: `${service} is down` };
      const value: RestoreWatermarkRead = {
        service,
        kind: 'seq',
        position,
        integrity: null,
        lastWriteAt: '2026-10-20T11:00:00.000Z',
        readAt: '2026-10-20T12:01:00.000Z',
      };
      return { ok: true, value };
    },
  };
}

async function stamped(services: RestoreService[] = ['ledger', 'identity', 'bank', 'pay']) {
  const stamps = createMemoryRestoreStore();
  for (const service of services) {
    await stamps.append(`stamp-${service}`, `fp-${service}`, {
      service: service === 'ledger' ? 'svc-ledger' : service,
      kind: 'joint',
      watermark: POSITIONS[service],
      recordedAt: '2026-10-20T11:30:00.000Z',
      recordedBy: REQUESTER,
      approverId: APPROVER,
      integrity: null,
    });
  }
  return stamps;
}

function approvals(founders = true) {
  let calls = 0;
  return {
    calls: () => calls,
    async consume(input: {
      approvalId: string;
      operationId: string;
      payloadHash: string;
      targetService: string;
      targetId: string;
      expectedVersion: string;
    }) {
      calls += 1;
      return {
        ...input,
        actionType: 'ops.restore.finalize',
        requesterId: REQUESTER,
        approverId: founders ? APPROVER : REQUESTER,
        approverIsFounder: founders,
        requesterIsFounder: true,
        policyVersion: 'v1',
        createdAt: '2026-10-20T11:00:00.000Z',
        expiresAt: '2026-10-20T11:10:00.000Z',
        status: 'CONSUMED',
      } as ActionApproval;
    },
  };
}

async function desk(
  over: {
    reader?: WatermarkReader;
    halt?: PlatformHaltReader;
    stamps?: Awaited<ReturnType<typeof stamped>>;
    target?: string | null;
    archive?: string | null;
    founders?: boolean;
  } = {},
) {
  const store = createMemoryRestoreRunStore();
  const approver = approvals(over.founders ?? true);
  return {
    store,
    approver,
    desk: createRestoreDesk({
      store,
      stamps: over.stamps ?? (await stamped()),
      reader: over.reader ?? reads(),
      halt: over.halt ?? HALTED,
      approvals: approver,
      archiveUrl: () => (over.archive === undefined ? 'https://archive.example/restore' : over.archive),
      target: () => (over.target === undefined ? 'owner-target' : over.target),
      now: () => '2026-10-20T12:05:00.000Z',
    }),
  };
}

const start = (d: Awaited<ReturnType<typeof desk>>['desk'], key = 'start-key-1') =>
  d.start({ restoreNo: 'R-1', cutOff: CUT_OFF, idempotencyKey: key, actor: REQUESTER });
const step = (d: Awaited<ReturnType<typeof desk>>['desk'], s: 'restore_clean' | 'validate' | 'preview') =>
  d.step({ restoreNo: 'R-1', step: s, idempotencyKey: `step-${s}-key`, actor: REQUESTER });

describe('restore desk', () => {






  it('refuses validate when identity keeps its count but its integrity moved since the stamp (#7044)', async () => {
    const stamps = createMemoryRestoreStore();
    for (const service of ['ledger', 'identity', 'bank', 'pay'] as const) {
      await stamps.append(`stamp-${service}`, `fp-${service}`, {
        service,
        kind: 'joint',
        watermark: POSITIONS[service],
        recordedAt: '2026-10-20T11:30:00.000Z',
        recordedBy: REQUESTER,
        approverId: APPROVER,
        integrity: service === 'identity' ? 'digest-before' : null,
      });
    }
    const revoked: WatermarkReader = {
      async read(service) {
        const base = await reads().read(service);
        return base.ok && service === 'identity' ? { ok: true, value: { ...base.value, integrity: 'digest-after' } } : base;
      },
    };
    const { desk: d, store } = await desk({ stamps, reader: revoked });
    await start(d);
    await step(d, 'restore_clean');
    await expect(step(d, 'validate')).rejects.toMatchObject({
      code: OPS_RESTORE_WATERMARKS_DISAGREE,
      message: expect.stringContaining('identity: integrity_differs'),
    });
    expect((await store.steps('R-1')).map((s) => s.step)).toEqual(['restore_clean']);
  });









});
