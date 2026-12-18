import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader, type ActionApproval } from '@intafaced/contracts';
import { OpsService } from './ops-service.js';
import { createMemoryRestoreStore } from './restore-store.js';
import { createOpsRouter } from './router.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-ops-mount-test-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const APPROVER = '44444444-4444-4444-8444-444444444444';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-ops' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:read'],
    tier: 'none',
    mfa: true,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

function founderApprovals() {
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
    }): Promise<ActionApproval> {
      calls += 1;
      return {
        ...input,
        actionType: 'ops.restore.record',
        requesterId: USER,
        approverId: APPROVER,
        approverIsFounder: true,
        requesterIsFounder: true,
        policyVersion: 'v1',
        createdAt: '2026-10-17T00:00:00.000Z',
        expiresAt: '2026-10-17T00:10:00.000Z',
        status: 'CONSUMED',
      };
    },
  };
}

describe('founder custody / restore / alerts desks', () => {
  it('stores the integrity a service reports with the stamped position, and none when the live position differs or no read is wired (#7044)', async () => {
    const reader = (position: string) => ({
      read: async (service: string) =>
        service === 'ledger'
          ? {
              ok: true as const,
              value: {
                service: 'ledger' as const,
                kind: 'joint',
                position,
                integrity: 'hash-at-9',
                lastWriteAt: null,
                readAt: '2026-10-17T01:00:00.000Z',
              },
            }
          : { ok: false as const, code: 'ops.restore_watermark_unavailable', message: `${service} is not wired` },
    });
    const record = async (restoreReader: ReturnType<typeof reader> | undefined, key: string) => {
      const api = createOpsRouter(new OpsService(), undefined, {
        now: () => '2026-10-17T01:00:00.000Z',
        restoreArchiveUrl: 'https://archive.example/restore',
        restoreStamps: createMemoryRestoreStore(),
        ...(restoreReader ? { restoreReader } : {}),
        approvals: founderApprovals(),
      }).createCaller(await signed(principal({ scopes: ['admin:read', 'admin:treasury'], mfa: true })));
      return api.restore.record({
        service: 'svc-ledger',
        kind: 'joint',
        watermark: '9',
        idempotencyKey: key,
        approvalId: 'appr-9',
        operationId: 'op-9',
      });
    };
    expect(await record(reader('9'), 'restore-key-i1')).toMatchObject({ watermark: '9', integrity: 'hash-at-9' });
    expect(await record(reader('10'), 'restore-key-i2')).toMatchObject({ watermark: '9', integrity: null });
    expect(await record(undefined, 'restore-key-i3')).toMatchObject({ watermark: '9', integrity: null });
  });
});
