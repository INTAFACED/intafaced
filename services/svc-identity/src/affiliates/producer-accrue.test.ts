import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { MemoryAccrualStore } from './accrual-store.js';
import { AFFILIATE_PRODUCER_PATH, registerAffiliateProducerAccrue } from './producer-accrue.js';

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

  it('pays nobody above the programme depth, also when a rate is published for them', async () => {
    const f = Fastify();
    const [first, second, third] = [1, 2, 3].map((n) => `dddddddd-dddd-4ddd-8ddd-00000000000${n}`) as [string, string, string];
    registerAffiliateProducerAccrue(f, {
      internalSecret: SECRET,
      referral: {
        loadParentMap: async () =>
          new Map([
            [PAYER, first],
            [first, second],
            [second, third],
          ]),
      },
      freeze: { frozenIds: async () => new Set<string>() },
      accruals: new MemoryAccrualStore(),
      accrualTierLaw: {
        published: true,
        tiers: [
          { hop: 0, rate: '0.130' },
          { hop: 1, rate: '0.050' },
          { hop: 2, rate: '0.020' },
        ],
      },
      programmeDepth: 2,
    });
    const body = JSON.stringify(payload({ feeEventId: 'pay.settle:depth', sourceModule: 'pay' }));
    try {
      const paid = await f.inject({
        method: 'POST',
        url: AFFILIATE_PRODUCER_PATH,
        headers: { ...serviceAuthHeadersForBody('svc-pay', SECRET, body), 'content-type': 'application/json' },
        payload: body,
      });
      expect(paid.statusCode).toBe(200);
      const rows = paid.json().rows as { beneficiaryId: string; commissionAmount: string }[];
      expect(rows.map((r) => [r.beneficiaryId, r.commissionAmount])).toEqual([
        [first, '13'],
        [second, '5'],
      ]);
    } finally {
      await f.close();
    }
  });
});
