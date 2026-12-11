/**
 * D26-P1-P1 Done bar — PSP path without third-party money lib; merchant durability.
 *
 * Public-door proof via tRPC createCaller on `kyb.*` / `psp.*` (merged router).
 * Break: missing live operator decide, invent fees, or a forbidden money lib dep.
 */
import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createKybPspRouter } from './kyb-router.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { PspModeError, type PspModeService } from './psp-mode.js';
import { KybError, type KybService } from './kyb-service.js';

const authConfig = {
  secret: 'a-test-signing-secret-that-is-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const USER = '66666666-6666-4666-8666-666666666666';
const CONFIRM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MERCHANT = '55555555-5555-4555-8555-555555555555';

async function ctx(scopes: string[], opts: { mfa?: boolean } = {}): Promise<Context> {
  const { token } = await issueAccessToken(
    {
      userId: USER,
      sessionId: '77777777-7777-4777-8777-777777777777',
      scopes,
      tier: 'full',
      mfa: opts.mfa ?? true,
    },
    authConfig,
  );
  return {
    principal: await verifyAccessToken(token, authConfig),
    service: null,
    region: 'DE',
    requestId: 'psp-done-bar',
  };
}

function stubKyb(): KybService {
  const events: Array<{
    id: string;
    seq: string;
    merchantId: string;
    fromStatus: 'none' | 'pending' | 'approved' | 'rejected';
    toStatus: 'none' | 'pending' | 'approved' | 'rejected';
    kybRef: string | null;
    reason: string;
    actorId: string;
    actorScope: string;
    createdAt: Date;
  }> = [];
  let status: 'none' | 'pending' | 'approved' | 'rejected' = 'none';
  let kybRef: string | null = null;

  return {
    submit: async (input: Parameters<KybService['submit']>[0]) => {
      if (status === 'pending') throw new KybError('already pending', 'pay.kyb_already_pending');
      const from = status;
      status = 'pending';
      kybRef = input.kybRef;
      const event = {
        id: '11111111-1111-4111-8111-111111111111',
        seq: String(events.length + 1),
        merchantId: input.merchantId,
        fromStatus: from,
        toStatus: 'pending' as const,
        kybRef: input.kybRef,
        reason: input.reason ?? 'submit',
        actorId: input.actorId,
        actorScope: input.actorScope,
        createdAt: new Date('2026-08-12T12:00:00.000Z'),
      };
      events.push(event);
      return { changed: true, kybStatus: status, kybRef: input.kybRef, event };
    },
    decide: async (input: Parameters<KybService['decide']>[0]) => {
      if (status !== 'pending') throw new KybError('not pending', 'pay.kyb_not_pending');
      await input.beforeWrite?.();
      const from = status;
      status = input.decision;
      const event = {
        id: '22222222-2222-4222-8222-222222222222',
        seq: String(events.length + 1),
        merchantId: input.merchantId,
        fromStatus: from,
        toStatus: input.decision,
        kybRef,
        reason: input.reason,
        actorId: input.actorId,
        actorScope: input.actorScope,
        createdAt: new Date('2026-08-12T12:05:00.000Z'),
      };
      events.push(event);
      return { changed: true, kybStatus: status, event };
    },
    history: async () => events,
    currentStatus: async () => ({ kybStatus: status, kybRef, mode: 'psp' as const }),
    decisionBinding: async (merchantId: string) => {
      const identityHash = 'sha256:' + '0'.repeat(64);
      const identity = { legalName: null, address: null, statementDescriptor: null, industry: null };
      return {
        merchantId,
        identity,
        identityHash,
        fields: (decision: 'approved' | 'rejected') => ({
          decision,
          identityHash,
          merchantId,
        }),
      };
    },
  } as unknown as KybService;
}

function stubPsp(): PspModeService {
  let feeBps = 250;
  let mode: 'gateway' | 'psp' = 'gateway';
  const pricingEvents: Array<{
    id: string;
    seq: string;
    merchantId: string;
    fromFeeBps: number;
    toFeeBps: number;
    reason: string;
    actorId: string;
    actorScope: string;
    createdAt: Date;
  }> = [];

  return {
    setPricing: async (input: Parameters<PspModeService['setPricing']>[0]) => {
      if (!input.reason?.trim()) throw new PspModeError('blank reason', 'pay.psp_pricing_reason_required');
      const from = feeBps;
      const changed = from !== input.feeBps;
      feeBps = input.feeBps;
      const event = changed
        ? {
            id: '33333333-3333-4333-8333-333333333333',
            seq: String(pricingEvents.length + 1),
            merchantId: input.merchantId,
            fromFeeBps: from,
            toFeeBps: input.feeBps,
            reason: input.reason,
            actorId: input.actorId,
            actorScope: input.actorScope,
            createdAt: new Date('2026-08-12T12:10:00.000Z'),
          }
        : null;
      if (event) pricingEvents.push(event);
      return { changed, feeBps, event };
    },
    pricingHistory: async () => pricingEvents,
    enablePspMode: async (input: Parameters<PspModeService['enablePspMode']>[0]) => {
      if (feeBps === undefined || feeBps === null) {
        throw new PspModeError('feeBps required', 'pay.psp_fee_bps_required');
      }
      const changed = mode !== 'psp';
      mode = 'psp';
      return { mode: 'psp' as const, feeBps, changed, reason: input.reason, actorId: input.actorId };
    },
  } as unknown as PspModeService;
}

describe('D26-P1-P1 PSP Done bar — public doors', () => {

  it('KYB submission refuses another merchant before changing its dossier', async () => {
    const kyb = stubKyb();
    const api = createKybPspRouter(kyb, stubPsp(), stubApprovalConsumer(CONFIRM), {
      getMerchant: async () => ({ userId: 'another-owner' }),
    }).createCaller(await ctx(['pay:onboard']));
    await expect(api.kyb.submit({ merchantId: MERCHANT, kybRef: 'dossier-other' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await kyb.history(MERCHANT, 50)).toHaveLength(0);
  });

  it('KYB submission refuses when its ownership lookup is unavailable', async () => {
    const kyb = stubKyb();
    const api = createKybPspRouter(kyb, stubPsp(), stubApprovalConsumer(CONFIRM)).createCaller(await ctx(['pay:onboard']));
    await expect(api.kyb.submit({ merchantId: MERCHANT, kybRef: 'dossier-unavailable' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await kyb.history(MERCHANT, 50)).toHaveLength(0);
  });




});
