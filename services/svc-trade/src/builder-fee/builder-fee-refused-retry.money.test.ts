import { describe, expect, it } from 'vitest';
import { MemoryLedger, houseFees, parseAmount as a } from '@intafaced/ledger-client';
import type { UserVenue, UserVenueAccount, UserVenueFill } from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { postBuilderFees } from './builder-fee-poster.js';
import { InMemoryBuilderFeeStore } from './builder-fee-store.js';
import { tradeLedgerOver } from '../ledger-client.js';

describe('postBuilderFees: a refused fill is tried again on the next run (#10046)', () => {
  it('re-fetches and posts an earlier refused fill even after a newer fill (> 60s later) was posted', async () => {
    const VENUE_ID = 'sim-venue';
    const USER = '11111111-1111-4111-8111-1111111111b7';
    const OWNER = '0x1111111111111111111111111111111111111111';
    const account: UserVenueAccount = { venueId: VENUE_ID, owner: OWNER, subAccount: null };
    const t0 = new Date('2026-11-20T00:00:00Z');
    const t1 = new Date('2026-11-20T00:01:00Z');
    const t2 = new Date('2026-11-20T00:05:00Z');

    const allFills: UserVenueFill[] = [
      {
        fillId: 'fill-1-refused-first',
        venueClientOrderId: 'cloid-1',
        symbol: 'NEWCOIN-USDC',
        side: 'sell',
        price: a('10'),
        amount: a('100'),
        role: 'taker',
        venueFee: a('0.1'),
        builderFee: a('0.5'),
        feeAsset: 'NEWCOIN',
        realisedPnl: null,
        filledAt: t1,
      },
      {
        fillId: 'fill-2-posted',
        venueClientOrderId: 'cloid-2',
        symbol: 'BTC-USDC',
        side: 'sell',
        price: a('60000'),
        amount: a('0.1'),
        role: 'taker',
        venueFee: a('1'),
        builderFee: a('0.6'),
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: t2,
      },
    ];

    const venue = partial<UserVenue>({
      venue: { id: VENUE_ID, displayName: 'TEST Sim', kind: 'external-dex', sequencedDepth: true, proofLevel: 'simulator' },
      fills: async (_acct: UserVenueAccount, since: Date) => ({
        venueId: VENUE_ID,
        value: allFills.filter((f) => f.filledAt.getTime() >= since.getTime()),
        asOf: t2,
      }),
    });

    const ledger = tradeLedgerOver(new MemoryLedger({ idempotencyConflict: 'refuse' }));
    const store = new InMemoryBuilderFeeStore(() => [{ userId: USER, account, since: t0 }]);
    const ourOrders = async () => new Set(['cloid-1', 'cloid-2']);

    let newcoinUnknown = true;
    const flakyLedger = {
      post: async (req: Parameters<MemoryLedger['post']>[0]) => {
        if (newcoinUnknown && req.entries.some((e) => e.account.assetId === 'NEWCOIN')) {
          throw Object.assign(new Error('Unknown asset NEWCOIN'), { code: 'ledger.asset_unknown' });
        }
        return ledger.post(req);
      },
    };

    const run1 = await postBuilderFees({
      venue: async () => venue,
      ledger: tradeLedgerOver(flakyLedger),
      store,
      ourOrders,
      now: () => t2,
    });
    expect(run1).toMatchObject({ posted: 1, refused: 1 });

    newcoinUnknown = false;
    const run2 = await postBuilderFees({
      venue: async () => venue,
      ledger: tradeLedgerOver(flakyLedger),
      store,
      ourOrders,
      now: () => new Date('2026-11-20T00:06:00Z'),
    });

    expect(run2.posted).toBe(1);
    expect((await ledger.balance(houseFees('builder', 'NEWCOIN'))).amount).toBe(a('0.5'));
  });
});
