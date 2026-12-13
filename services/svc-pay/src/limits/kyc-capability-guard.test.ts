import { describe, expect, it } from 'vitest';
import {
  KYC_CAPABILITIES,
  type KycCapability,
  type KycCapabilityState,
  type KycGatesOutput,
} from '@intafaced/contracts/identity-kyc-capabilities';
import { parseAmount } from '@intafaced/ledger-client';
import { composeGuards, PayGuardRefusal, type UserMoneyWithdrawalContext } from '../seams/guards.js';
import { createIdentityKycGatesClient } from './identity-kyc-gates.js';
import {
  createKycCapabilityGuards,
  GUARD_CAPABILITY_INACTIVE,
  GUARD_CAPABILITY_REQUIRED,
  GUARD_KYC_GATES_UNWIRED,
} from './kyc-capability-guard.js';

const USER = '11111111-1111-4111-8111-111111116536';

function gatesFor(userId: string, overrides: Partial<Record<KycCapability, KycCapabilityState>> = {}): KycGatesOutput {
  return {
    userId,
    mapped: true,
    capabilities: KYC_CAPABILITIES.map((capability) => ({
      capability,
      state: overrides[capability] ?? 'active',
      grantedAt: 'basic',
      reasonCode: overrides[capability] === 'inactive' ? 'compliance_hold' : null,
      reasonText: null,
      changedAt: null,
    })),
  };
}

function withdrawalCtx(overrides: { assetId?: string; replayKind?: 'fresh' | 'replay' | 'recovery' } = {}): UserMoneyWithdrawalContext {
  return {
    tx: {} as never,
    userId: USER,
    assetId: overrides.assetId ?? 'USDC',
    amount: parseAmount('100'),
    clientRef: 'wd-1',
    destination: { kind: 'address', ref: '0xabc' },
    rail: 'crypto-native',
    replay:
      overrides.replayKind === 'replay'
        ? ({ kind: 'replay', reason: 'withdrawal_already_sent' } as const)
        : overrides.replayKind === 'recovery'
          ? ({ kind: 'recovery', reason: 'withdrawal_hold_booked' } as const)
          : ({ kind: 'fresh' } as const),
  };
}

describe('createKycCapabilityGuards (I-kyc-compliance-07)', () => {
  it('allows a fresh crypto withdrawal when transfer_crypto is active', async () => {
    const guards = composeGuards(createKycCapabilityGuards({ mode: 'required', kycGatesOf: async (id) => gatesFor(id) }));
    await expect(guards.beforeUserMoneyWithdrawal(withdrawalCtx({ assetId: 'USDC' }))).resolves.toBeUndefined();
  });

  it('refuses a fresh crypto withdrawal with pay.guard_capability_inactive when transfer_crypto is switched off', async () => {
    const guards = composeGuards(
      createKycCapabilityGuards({
        mode: 'required',
        kycGatesOf: async (id) => gatesFor(id, { transfer_crypto: 'inactive' }),
      }),
    );
    await expect(guards.beforeUserMoneyWithdrawal(withdrawalCtx({ assetId: 'USDC' }))).rejects.toMatchObject({
      code: GUARD_CAPABILITY_INACTIVE,
      kind: 'refused',
    });
  });

  it('checks transfer_fiat for fiat withdrawals and transfer_crypto for crypto withdrawals', async () => {
    const guards = composeGuards(
      createKycCapabilityGuards({
        mode: 'required',
        kycGatesOf: async (id) => gatesFor(id, { transfer_fiat: 'inactive', transfer_crypto: 'active' }),
      }),
    );
    await expect(guards.beforeUserMoneyWithdrawal(withdrawalCtx({ assetId: 'EUR' }))).rejects.toMatchObject({
      code: GUARD_CAPABILITY_INACTIVE,
      kind: 'refused',
    });
    await expect(guards.beforeUserMoneyWithdrawal(withdrawalCtx({ assetId: 'USDC' }))).resolves.toBeUndefined();
  });

  it('refuses with pay.guard_capability_required when the required capability is unrequested or pending', async () => {
    for (const state of ['unrequested', 'pending'] as const) {
      const guards = composeGuards(
        createKycCapabilityGuards({
          mode: 'required',
          kycGatesOf: async (id) => gatesFor(id, { transfer_crypto: state }),
        }),
      );
      await expect(guards.beforeUserMoneyWithdrawal(withdrawalCtx({ assetId: 'USDC' }))).rejects.toMatchObject({
        code: GUARD_CAPABILITY_REQUIRED,
        kind: 'refused',
      });
    }
  });

  it('never refuses a replay or recovery of an already-held withdrawal', async () => {
    let calls = 0;
    const guards = composeGuards(
      createKycCapabilityGuards({
        mode: 'required',
        kycGatesOf: async (id) => {
          calls++;
          return gatesFor(id, { transfer_crypto: 'inactive' });
        },
      }),
    );
    await expect(guards.beforeUserMoneyWithdrawal(withdrawalCtx({ replayKind: 'replay' }))).resolves.toBeUndefined();
    await expect(guards.beforeUserMoneyWithdrawal(withdrawalCtx({ replayKind: 'recovery' }))).resolves.toBeUndefined();
    expect(calls).toBe(0);
  });

  it('fails closed when unwired or when identity throws', async () => {
    const unwired = composeGuards(createKycCapabilityGuards({ mode: 'required' }));
    await expect(unwired.beforeUserMoneyWithdrawal(withdrawalCtx())).rejects.toMatchObject({
      code: GUARD_KYC_GATES_UNWIRED,
      kind: 'unavailable',
    });
    const down = composeGuards(
      createKycCapabilityGuards({
        mode: 'required',
        kycGatesOf: async () => {
          throw new Error('identity down');
        },
      }),
    );
    await expect(down.beforeUserMoneyWithdrawal(withdrawalCtx())).rejects.toBeInstanceOf(PayGuardRefusal);
    await expect(down.beforeUserMoneyWithdrawal(withdrawalCtx())).rejects.toMatchObject({
      code: 'pay.guard_unavailable',
      kind: 'unavailable',
    });
  });
});

describe('createIdentityKycGatesClient', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('reads /trpc/kyc.gates.read and verifies the contract and userId', async () => {
    const asked: string[] = [];
    const client = createIdentityKycGatesClient({
      s2s: undefined,
      baseUrl: 'http://identity.test/',
      internalSecret: 'a-pay-kyc-gates-test-secret-32chars',
      fetchImpl: (async (url: string | URL | Request) => {
        asked.push(String(url));
        return json({ result: { data: gatesFor(USER, { transfer_crypto: 'inactive' }) } });
      }) as typeof fetch,
    });
    const out = await client(USER);
    expect(out.userId).toBe(USER);
    expect(out.capabilities.find((c) => c.capability === 'transfer_crypto')?.state).toBe('inactive');
    expect(asked[0]).toContain('/trpc/kyc.gates.read?input=');
  });

  it('throws on wrong userId, non-2xx, or off-contract reply', async () => {
    const make = (reply: () => Response) =>
      createIdentityKycGatesClient({
        s2s: undefined,
        baseUrl: 'http://identity.test',
        internalSecret: 'a-pay-kyc-gates-test-secret-32chars',
        fetchImpl: (async () => reply()) as typeof fetch,
      });
    await expect(make(() => json({ error: 'nope' }, 404))(USER)).rejects.toThrow(/identity refused/);
    await expect(make(() => json({ result: { data: gatesFor('22222222-2222-4222-8222-222222222222') } }))(USER)).rejects.toThrow(
      /different user/,
    );
    await expect(make(() => json({ result: { data: { userId: USER } } }))(USER)).rejects.toThrow(/off the published/);
  });
});
