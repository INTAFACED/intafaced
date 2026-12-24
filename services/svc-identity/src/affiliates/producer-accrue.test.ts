import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { MemoryAccrualStore } from './accrual-store.js';
import { AFFILIATE_PRODUCER_PATH, registerAffiliateProducerAccrue } from './producer-accrue.js';

const SECRET = 'test-internal-service-secret-32ch!!';
const PAYER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FEE = 'fee-evt-o2-producer';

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
