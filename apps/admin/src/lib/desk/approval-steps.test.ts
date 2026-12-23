import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodePacket, type DeskRequest } from './approval-packet';
import { proposeInputFor } from './approval-hash';
import { runStep, type ExecuteFn, type StepBody } from './approval-steps';
import type { FounderCallContext } from './founder-call';

const ctx: FounderCallContext = {
  session: {
    userId: '11111111-1111-4111-8111-111111111111',
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    expiresAt: '2030-01-01T00:00:00.000Z',
    issuedAt: '2026-01-01T00:00:00.000Z',
    csrf: 'c'.repeat(43),
  },
  config: { origin: 'https://admin.example', edgeUrl: 'http://edge:4000', key: Buffer.alloc(32, 1) },
};
const kill: DeskRequest = { kind: 'edge.kill', module: 'trade', disabled: true, reason: 'market integrity incident' };

const row = (request: DeskRequest, over: Record<string, unknown> = {}) => {
  const p = proposeInputFor(request);
  return {
    approvalId: 'appr_1',
    operationId: 'op_1',
    actionType: p.actionType,
    targetService: p.targetService,
    targetId: p.targetId,
    expectedVersion: p.expectedVersion,
    payloadHash: p.payloadHash,
    requesterId: ctx.session.userId,
    approverId: null,
    policyVersion: 'v1',
    createdAt: '2026-10-17T03:00:00.000Z',
    expiresAt: '2026-10-17T03:10:00.000Z',
    status: 'PENDING',
    ...over,
  };
};
const trpcOk = (data: unknown) => Response.json({ result: { data } });

afterEach(() => vi.unstubAllGlobals());
const stub = (handler: (url: string, init: RequestInit) => Response | Promise<Response>) => {
  const fn = vi.fn(async (url: string, init: RequestInit) => handler(url, init));
  vi.stubGlobal('fetch', fn);
  return fn;
};
const neverExecute: ExecuteFn = async () => {
  throw new Error('execute must not be called');
};
const body = (over: Partial<StepBody>): StepBody => ({
  step: 'propose',
  request: kill,
  confirm: 'KILL trade',
  approvalId: null,
  operationId: null,
  ...over,
});

describe('propose', () => {
  describe('when the answer to a propose is lost', () => {
    const lost = () => {
      throw new Error('The operation was aborted due to timeout');
    };
    const asked = Date.now();
    const at = (offsetMs: number) => new Date(asked + offsetMs).toISOString();
    const listed = (rows: unknown[]) => trpcOk({ approvals: rows, pageFull: false });
    const run = async (list: (n: number) => Response) => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      let reads = 0;
      const fn = stub((url) => (url.includes('actionApproval.propose') ? lost() : list(++reads)));
      try {
        const pending = runStep(ctx, body({}), neverExecute);
        await vi.advanceTimersByTimeAsync(10_000);
        return { reply: await pending, fn, reads: () => reads };
      } finally {
        vi.useRealTimers();
      }
    };
    const proposes = (fn: ReturnType<typeof stub>) =>
      fn.mock.calls.filter(([url]) => String(url).includes('actionApproval.propose')).length;

    it("makes the packet for the PENDING row identity stored for exactly this request, read from the founder's own list", async () => {
      const { reply, fn } = await run(() =>
        listed([row(kill, { approvalId: 'appr_stored', operationId: 'op_stored', createdAt: at(200), expiresAt: at(600_000) })]),
      );
      const listCall = fn.mock.calls.find(([url]) => String(url).includes('actionApproval.list'))!;
      expect(decodeURIComponent(String(listCall[0]))).toContain('"view":"mine"');
      expect((listCall[1].headers as Record<string, string>).authorization).toBe('Bearer founder-access-token');
      expect(proposes(fn)).toBe(1);
      expect(reply.ok && reply.step === 'propose').toBe(true);
      if (reply.ok && reply.step === 'propose') {
        const read = decodePacket(reply.packet ?? '');
        expect(read.ok && read.packet.request).toEqual(kill);
        expect(read.ok && read.packet.approvalId).toBe('appr_stored');
        expect(read.ok && read.packet.operationId).toBe('op_stored');
      }
    });
    it('stays "not known" when no row matches: another request, another founder, an old row, or one no longer pending', async () => {
      const other: DeskRequest = { ...kill, reason: 'a different reason entirely' };
      const { reply, fn, reads } = await run(() =>
        listed([
          row(other, { approvalId: 'appr_other', createdAt: at(100) }),
          row(kill, { approvalId: 'appr_theirs', requesterId: '22222222-2222-4222-8222-222222222222', createdAt: at(100) }),
          row(kill, { approvalId: 'appr_old', createdAt: at(-3_600_000) }),
          row(kill, { approvalId: 'appr_used', status: 'CONSUMED', createdAt: at(100) }),
        ]),
      );
      expect(reads()).toBe(3);
      expect(proposes(fn)).toBe(1);
      expect(!reply.ok && reply.refusal.changed).toBe('unknown');
    });
  });
  it('any other 5xx is still "not known" and is not asked again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const fn = stub(() => Response.json({ error: 'upstream', code: 'edge.upstream_unavailable' }, { status: 502 }));
      const pending = runStep(ctx, body({}), neverExecute);
      await vi.advanceTimersByTimeAsync(10_000);
      const reply = await pending;
      expect(fn.mock.calls.filter(([url]) => String(url).includes('actionApproval.propose'))).toHaveLength(1);
      expect(!reply.ok && reply.refusal.changed).toBe('unknown');
    } finally {
      vi.useRealTimers();
    }
  });
});
