import { expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { MemoryLedger, formatAmount, parseAmount, recipes, treasuryWallet, venueBuilderAccount } from '@intafaced/ledger-client';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { tradeLedgerOver } from '../ledger-client.js';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { SqlOwnFundsSweepStore } from './own-funds-sweep-store.js';
import { ownMoneyTroubles } from './own-money.js';
import { bookForgottenSweeps, sweepOwnFunds } from './own-funds-sweep.js';

const KEY = privateKeyToAccount(keccak256(toHex('intafaced TEST own-funds-sweep two workers')));
const builder = KEY.address.toLowerCase();
const wallet = { walletId: 'test-chain:rewards', address: '0x00000000000000000000000000000000000ce510' };

// Catches: two workers that each send our money, because each of them saw that none was on its way.
it('our fee leaves for our wallet once, however many workers look at the same moment, and a restart knows it', async () => {
  const db = await createTradeDatabase();
  try {
    let clock = Date.UTC(2026, 10, 14, 13);
    const venue = new TestVenueSimulator({ clock: () => new Date((clock += 1000)), markets: TEST_VENUE_MARKETS });
    const account = { venueId: venue.venue.id, owner: builder, subAccount: null };
    const ledger = tradeLedgerOver(new MemoryLedger());
    const [venueId, assetId, amount] = [venue.venue.id, 'USDC', parseAmount('10')];
    venue.deposit(account, assetId, amount, 'TEST-claim');
    await ledger.post(recipes.builderFeeEarn({ venueId, venueAccount: '0xtrader', fillId: 'f', assetId, amount, userId: 'u' }));
    await ledger.post(recipes.builderFeeReceive({ venueId, claimId: 'c', assetId, amount }));
    const worker = () => ({
      venue,
      builder,
      signer: {
        address: builder,
        sign: async (typedData: unknown) => {
          const { domain, types, primaryType, message } = typedData as TestVenueTypedData;
          return KEY.signTypedData({ domain, types, primaryType, message });
        },
      },
      float: parseAmount('2'),
      wallet,
      store: new SqlOwnFundsSweepStore(db.sql),
      ledger,
      settled: new Set<string>(),
    });

    const runs = await Promise.allSettled([1, 2, 3, 4].map(() => sweepOwnFunds(worker())));
    expect(venue.pendingWithdrawals()).toHaveLength(1);
    expect(runs.filter((run) => run.status === 'fulfilled' && run.value.status === 'sent')).toHaveLength(1);

    const [pending] = venue.pendingWithdrawals();
    venue.settleWithdrawal(account, pending!.nonce, { outcome: 'done', txHash: '0xtwo' });
    expect(await bookForgottenSweeps(worker())).toEqual({ status: 'nothing_forgotten' });
    await Promise.allSettled([1, 2, 3].map(() => sweepOwnFunds(worker())));
    expect(await bookForgottenSweeps(worker())).toEqual({ status: 'nothing_forgotten' });
    expect(ledger.journal().filter((tx) => tx.reason === 'treasury.own_funds.moved')).toHaveLength(1);
    const of = async (ref: Parameters<MemoryLedger['balance']>[0]) => formatAmount((await ledger.balance(ref)).amount);
    expect([await of(venueBuilderAccount(venueId, assetId)), await of(treasuryWallet(wallet.walletId, assetId))]).toEqual(['-1', '-7.75']);
  } finally {
    await db.drop();
  }
}, 120_000);

// Catches: a trouble that is over and still rings, or one that starts anew at every look and so never gets old enough to ring.
it('what is wrong with our own money is one row with the time it began, and gone once it is well', async () => {
  const db = await createTradeDatabase();
  try {
    const troubles = ownMoneyTroubles(db.sql);
    const rows = () => db.sql`SELECT kind, says, looks, since FROM trade.own_money_troubles ORDER BY kind`;
    expect(await troubles.note('v', 'wallet_apart', '5')).toBe(true);
    const [first] = await rows();
    expect(await troubles.note('v', 'wallet_apart', '6')).toBe(false);
    expect(await troubles.note('v', 'venue_apart', null)).toBe(false);
    expect(await rows()).toMatchObject([{ kind: 'wallet_apart', says: '6', looks: 2, since: first!.since }]);
    // Catches: the founders told "over" while the money is still missing, because one look had nothing to compare.
    expect(await troubles.note('v', 'wallet_apart', undefined)).toBe(false);
    expect(await rows()).toMatchObject([{ kind: 'wallet_apart', says: '6', looks: 2, since: first!.since }]);
    await troubles.note('v', 'wallet_apart', null);
    expect(await rows()).toHaveLength(0);
  } finally {
    await db.drop();
  }
}, 120_000);
