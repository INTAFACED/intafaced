/**
 * P2P block/RFQ: firm quote/accept/expire. Not a book fill. Never invent a mid
 * or the house capacity model. Last look refuses with a named code.
 */
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { BlockRfqError, BlockRfqService } from './block-rfq.js';
import { MemoryBlockQuoteStore } from './block-rfq-store.js';

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const STRANGER = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-08-26T12:00:00.000Z');
const EXPIRY = '2026-08-26T12:05:00.000Z';

const maker = { userId: MAKER } as Principal;
const stranger = { userId: STRANGER } as Principal;

function service(now = NOW) {
  return new BlockRfqService(new MemoryBlockQuoteStore(), { now: () => now });
}

function quoteBody(over: Record<string, unknown> = {}) {
  return {
    takerId: TAKER,
    side: 'sell' as const,
    asset: 'USDT',
    fiatCurrency: 'USD',
    size: '1',
    price: '1',
    expiresAt: EXPIRY,
    capacity: 'principal',
    firmness: 'firm',
    ...over,
  };
}

describe('block/RFQ — quote / accept / expire', () => {
  it('a stranger accept matches a missing quote; the maker still gets the party refusal', async () => {
    const svc = service();
    const quoted = await svc.quote(maker, quoteBody());
    const shape = async (quoteId: string, who: typeof stranger) => {
      try {
        await svc.accept(who, { quoteId });
        return null;
      } catch (e) {
        const err = e as BlockRfqError;
        return { name: err.name, code: err.code, message: err.message };
      }
    };
    const missingId = '00000000-0000-4000-8000-000000000099';
    const missing = await shape(missingId, stranger);
    const strangerHit = await shape(quoted.quoteId, stranger);
    expect(strangerHit).toEqual(missing);
    expect(missing).toEqual({
      name: 'BlockRfqError',
      code: 'p2p.rfq_not_found',
      message: 'Block/RFQ quote not found',
    });
    await expect(svc.accept(maker, { quoteId: quoted.quoteId })).rejects.toMatchObject({
      code: 'p2p.rfq_not_a_party',
    });
  });

  it('a stranger expire matches a missing quote; a party may still expire', async () => {
    const svc = service();
    const quoted = await svc.quote(maker, quoteBody());
    const shape = async (quoteId: string, who: typeof stranger) => {
      try {
        await svc.expire(who, { quoteId });
        return null;
      } catch (e) {
        const err = e as BlockRfqError;
        return { name: err.name, code: err.code, message: err.message };
      }
    };
    const missingId = '00000000-0000-4000-8000-000000000099';
    const missing = await shape(missingId, stranger);
    const strangerHit = await shape(quoted.quoteId, stranger);
    expect(strangerHit).toEqual(missing);
    expect(missing).toEqual({
      name: 'BlockRfqError',
      code: 'p2p.rfq_not_found',
      message: 'Block/RFQ quote not found',
    });
    await expect(svc.expire(maker, { quoteId: quoted.quoteId })).resolves.toMatchObject({ lifecycle: 'expired' });
  });
});
