import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { partial } from '@intafaced/service-kit/testing';
import { MemoryAccrualStore } from './affiliates/accrual-store.js';
import { AFFILIATE_PRODUCER_PAYOUT_PATH, registerAffiliateProducerPayout } from './affiliates/producer-payout.js';
import type { AuthService } from './auth/auth-service.js';
import { BOOT_TIMEOUT_MS, bootIdentity, contextWith } from './boot.testkit.js';
import type { RankService } from './rank/rank-service.js';
import { createIdentityRouter } from './router.js';
import { KYC_VAULT_UNPROBED, KYC_VAULT_UNWIRED, LEDGER_PAYOUT_UNPROBED, LEDGER_PAYOUT_UNWIRED, flagEnvPin, identityReadyHonesty } from './ready-honesty.js';

const USER = '11111111-1111-4111-8111-111111111111';
const PAYOUT_SECRET = 'p'.repeat(32);


describe('identity /ready honesty — key-set is not a live vault or ledger', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    while (apps.length) {
      const app = apps.pop();
      if (app) await app.close();
    }
  });






  it('unwired codes match the refuse strings already on the procedures', async () => {
    expect(KYC_VAULT_UNWIRED).toBe('kyc_doc.unwired');
    expect(LEDGER_PAYOUT_UNWIRED).toBe('affiliate.payout.ledger_unwired');
    const router = createIdentityRouter(partial<AuthService>({}), partial<RankService>({}), {});
    const op = router.createCaller(await contextWith(['admin:compliance'], { mfa: true }));
    const listed = await op.kyc.listDocuments({ userId: USER, limit: 10 }).catch((e: unknown) => e);
    expect(listed).toMatchObject({ code: 'PRECONDITION_FAILED' });
    expect(String((listed as Error).message)).toContain(KYC_VAULT_UNWIRED);
    const app = Fastify({ logger: false });
    registerAffiliateProducerPayout(app, {
      internalSecret: PAYOUT_SECRET,
      freeze: { frozenIds: async () => new Set<string>() },
      accounts: { accountState: async () => null } as never,
      accruals: new MemoryAccrualStore(),
      accrualTierLaw: { published: true, tiers: [{ hop: 0, rate: '0.130' }] },
      programmeDepth: 5,
      ledger: undefined,
    });
    await app.ready();
    apps.push(app);
    const body = JSON.stringify({ feeEventId: 'fee-evt-ready-honesty' });
    const res = await app.inject({
      method: 'POST',
      url: AFFILIATE_PRODUCER_PAYOUT_PATH,
      headers: { ...serviceAuthHeadersForBody('svc-trade', PAYOUT_SECRET, body), 'content-type': 'application/json' },
      payload: body,
    });
    expect(res.json()).toMatchObject({ code: LEDGER_PAYOUT_UNWIRED });
  });

  it(
    'the booted GET /ready serves the honesty helpers from env, not argon2-only ready',
    async () => {
      const ready = async (env: Record<string, string | undefined>) => {
        const { app } = await bootIdentity(env);
        const res = await app.inject({ method: 'GET', url: '/ready' });
        expect(res.statusCode).toBe(200);
        return res.json() as Record<string, unknown>;
      };
      const blank = await ready({ IDENTITY_KYC_DOC_KEY: undefined, LEDGER_URL: undefined });
      expect(blank).toMatchObject({
        ready: true,
        kycVault: { status: 'absent', code: KYC_VAULT_UNWIRED },
        ledgerPayout: { status: 'absent', code: LEDGER_PAYOUT_UNWIRED },
      });
      expect(typeof blank.argon2).toBe('boolean');
      const set = await ready({ IDENTITY_KYC_DOC_KEY: Buffer.alloc(32, 7).toString('base64'), LEDGER_URL: 'http://127.0.0.1:1' });
      expect(set).toMatchObject({
        ready: true,
        kycVault: { status: 'configured', code: KYC_VAULT_UNPROBED },
        ledgerPayout: { status: 'configured', code: LEDGER_PAYOUT_UNPROBED },
      });
    },
    BOOT_TIMEOUT_MS,
  );
});

describe('identity /ready honesty — registration / waitlist env pins', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    while (apps.length) {
      const app = apps.pop();
      if (app) await app.close();
    }
  });

  it('flagEnvPin is the env pin, not drop-clock isEnabled', () => {
    expect(flagEnvPin(undefined)).toBeNull();
    expect(flagEnvPin(null)).toBeNull();
    expect(flagEnvPin('on')).toBe(true);
    expect(flagEnvPin('true')).toBe(true);
    expect(flagEnvPin('1')).toBe(true);
    expect(flagEnvPin('yes')).toBe(true);
    expect(flagEnvPin('ON')).toBe(true);
    expect(flagEnvPin('off')).toBe(false);
    expect(flagEnvPin('')).toBeNull();
    expect(flagEnvPin('   ')).toBeNull();
    expect(flagEnvPin('0')).toBe(false);
    expect(flagEnvPin('false')).toBe(false);
    expect(flagEnvPin('no')).toBe(false);
    expect(flagEnvPin('maybe')).toBe(false);
  });

  it('a blank compose pin is not reported as waitlist off', () => {
    const body = identityReadyHonesty({
      kycDocKey: '',
      ledgerUrl: undefined,
      registrationOpen: true,
      waitlistEnabled: '',
      referralQueue: '   ',
      launchDrop: '0',
    });
    expect(body.waitlistEnabled).toBeNull();
    expect(body.referralQueue).toBeNull();
    expect(body.launchDrop).toBe('0');
  });




  it(
    'the booted GET /ready pins the actual env, not JWT/TOTP/max-subs',
    async () => {
      const { app } = await bootIdentity({
        REGISTRATION_OPEN: 'false',
        INTAFACED_FLAG_WAITLIST_ENABLED: 'on',
        INTAFACED_FLAG_REFERRAL_QUEUE: 'off',
        LAUNCH_DROP: 'I',
        JWT_ACCESS_TTL_SECONDS: '600',
        IDENTITY_MAX_SUB_ACCOUNTS: '7',
      });
      const res = await app.inject({ method: 'GET', url: '/ready' });
      expect(res.statusCode).toBe(200);
      const body = res.json() as Record<string, unknown>;
      expect(body).toMatchObject({ ready: true, registrationOpen: false, waitlistEnabled: true, referralQueue: false, launchDrop: 'I' });
      const unset = (
        await (
          await bootIdentity({
            REGISTRATION_OPEN: undefined,
            INTAFACED_FLAG_WAITLIST_ENABLED: undefined,
            INTAFACED_FLAG_REFERRAL_QUEUE: undefined,
          })
        ).app.inject({ method: 'GET', url: '/ready' })
      ).json() as Record<string, unknown>;
      expect(unset).toMatchObject({ registrationOpen: null, waitlistEnabled: null, referralQueue: null });
      expect(JSON.stringify(body)).not.toMatch(/jwt|totp|webauthn|maxSub|max_sub/i);
    },
    BOOT_TIMEOUT_MS,
  );
});
