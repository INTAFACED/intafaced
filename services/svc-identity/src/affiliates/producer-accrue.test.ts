import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { BOOT_TIMEOUT_MS, BOOT_INTERNAL_SECRET, bootIdentity } from '../boot.testkit.js';
import { MemoryAccrualStore } from './accrual-store.js';
import { AFFILIATE_PRODUCER_PATH, registerAffiliateProducerAccrue } from './producer-accrue.js';
import { AFFILIATE_PROGRAMME_DEPTH_UNSET } from './programme-depth.js';

const SECRET = 'test-internal-service-secret-32ch!!';
const PAYER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BENE0 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FEE = 'fee-evt-o2-producer';

const publishedLaw = {
  published: true as const,
  tiers: [{ hop: 0, rate: '0.130' }],
};

function payload(over: Record<string, unknown> = {}) {
  return {
    feeEventId: FEE,
    userId: PAYER,
    feeAmount: '100',
    asset: 'USDT',
    sourceModule: 'trade' as const,
    ...over,
  };
}


describe('D26-P1-O2 S2S producer accrue', () => {
  it(
    'the booted service serves this door (not a second copy)',
    async () => {
      const { app: booted } = await bootIdentity({ IDENTITY_PARTNER_PROGRAMME_DEPTH: undefined });
      const unsigned = await booted.inject({ method: 'POST', url: AFFILIATE_PRODUCER_PATH, payload: payload() });
      expect(unsigned.statusCode).toBe(401);
      expect(unsigned.json()).toMatchObject({ code: 'identity.unauthenticated' });

      const body = JSON.stringify(payload());
      const notProducer = await booted.inject({
        method: 'POST',
        url: AFFILIATE_PRODUCER_PATH,
        headers: { ...serviceAuthHeadersForBody('svc-academy', BOOT_INTERNAL_SECRET, body), 'content-type': 'application/json' },
        payload: body,
      });
      expect(notProducer.statusCode).toBe(403);
      expect(notProducer.json()).toMatchObject({ code: 'affiliate.accrual.producer_forbidden' });

      const producer = await booted.inject({
        method: 'POST',
        url: AFFILIATE_PRODUCER_PATH,
        headers: { ...serviceAuthHeadersForBody('svc-trade', BOOT_INTERNAL_SECRET, body), 'content-type': 'application/json' },
        payload: body,
      });
      expect(producer.statusCode).toBe(412);
      expect(producer.json()).toMatchObject({ code: AFFILIATE_PROGRAMME_DEPTH_UNSET });
    },
    BOOT_TIMEOUT_MS,
  );










  it('preserves commission attribution when a settled fee is redelivered after a referrer rebind (#9938)', async () => {
    const f = Fastify();
    const parent = new Map([[PAYER, BENE0]]);
    registerAffiliateProducerAccrue(f, {
      internalSecret: SECRET,
      referral: { loadParentMap: async () => parent },
      freeze: { frozenIds: async () => new Set<string>() },
      accruals: new MemoryAccrualStore(),
      accrualTierLaw: publishedLaw,
      programmeDepth: 5,
    });
    const report = () => {
      const body = JSON.stringify(payload({ feeEventId: 'pay.settle:test', sourceModule: 'pay' }));
      return f.inject({
        method: 'POST',
        url: AFFILIATE_PRODUCER_PATH,
        headers: { ...serviceAuthHeadersForBody('svc-pay', SECRET, body), 'content-type': 'application/json' },
        payload: body,
      });
    };
    try {
      expect((await report()).statusCode).toBe(200);
      parent.set(PAYER, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
      const replay = await report();
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toMatchObject({ inserted: 0 });
      expect(replay.json().rows).toEqual([expect.objectContaining({ beneficiaryId: BENE0, hop: 0, commissionAmount: '13' })]);
    } finally {
      await f.close();
    }
  });
});
