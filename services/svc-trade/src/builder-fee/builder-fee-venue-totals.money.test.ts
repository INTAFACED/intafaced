import { beforeEach, describe, expect, it } from 'vitest';
import { houseFees, MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { operatorReverse } from '@intafaced/ledger-client/recipes';
import {
  VenueRefusalError,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueBuilderClaim,
  type BuilderFeeShare,
  type UserVenueFill,
  type VenueBuilderTotal,
} from '@intafaced/venue-contracts';
import { postBuilderFees } from './builder-fee-poster.js';
import { builderFeeRecon } from './builder-fee-recon.js';
import { InMemoryBuilderFeeStore, type BuilderFeeAccount } from './builder-fee-store.js';
import { tradeLedgerOver } from '../ledger-client.js';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';

const a = parseAmount;
const VENUE = 'test-venue-totals';
const USER = '11111111-1111-4111-8111-1111111111e1';
const BUILDER = '0x00000000000000000000000000000000000000e0';
const A: UserVenueAccount = { venueId: VENUE, owner: '0x00000000000000000000000000000000000000a1', subAccount: null };
const since = new Date('2026-11-10T00:00:00.000Z');
const to = new Date('2026-11-10T03:00:00.000Z');
const READ_AT = new Date('2026-11-10T02:30:00.000Z');
const TOTALS_AT = new Date('2026-11-10T02:20:00.000Z');

const fill = (fillId: string, builderFee: string): UserVenueFill => ({
  fillId,
  venueClientOrderId: `c-${fillId}`,
  symbol: 'BTC-PERP',
  side: 'sell',
  price: a('60000'),
  amount: a('0.01'),
  role: 'taker',
  venueFee: a('0.1'),
  builderFee: a(builderFee),
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: new Date('2026-11-10T01:00:00.000Z'),
});
const twoFills = () => [fill('t1', '0.25'), fill('t2', '0.4')];

type Totals = 'none' | 'not_known' | 'refused' | 'down' | readonly VenueBuilderTotal[];

let claims: UserVenueBuilderClaim[] = [];
const claim = (claimId: string, amount: string): UserVenueBuilderClaim => ({
  claimId,
  builder: BUILDER,
  asset: 'USDC',
  amount: a(amount),
  claimedAt: new Date('2026-11-10T01:30:00.000Z'),
});

function venueWith(fills: UserVenueFill[], totals: Totals): () => Promise<UserVenue> {
  const venue = {
    venue: { id: VENUE, displayName: 'TEST totals venue', kind: 'test' },
    async fills() {
      return { value: fills, asOf: READ_AT };
    },
    async markets() {
      return { value: [], asOf: READ_AT };
    },
    ...(totals === 'none'
      ? {}
      : {
          async builderTotals(builder: string) {
            if (totals === 'refused') throw new VenueRefusalError({ venueId: VENUE, code: 'not_offered', detail: 'TEST' } as never);
            if (totals === 'down') throw new VenueRefusalError({ venueId: VENUE, code: 'venue_down', detail: 'TEST' } as never);
            if (totals === 'not_known') return { value: { known: false }, asOf: TOTALS_AT };
            return { value: { known: true, value: { builder, assets: totals } }, asOf: TOTALS_AT };
          },
          async builderClaims() {
            return { value: claims, asOf: TOTALS_AT };
          },
        }),
  } as unknown as UserVenue;
  return async () => venue;
}

let ledger: MemoryLedger & RecipePoster;
let store: InMemoryBuilderFeeStore;
const accounts = (): BuilderFeeAccount[] => [{ userId: USER, account: A, since }];
beforeEach(() => {
  claims = [];
  shares = {};
  ledger = tradeLedgerOver(new MemoryLedger({ idempotencyConflict: 'refuse' }));
  store = new InMemoryBuilderFeeStore(accounts);
});
/** The order `c-t2` was signed for a member of a desk whose leader gets 60% of the fee. */
let shares: Readonly<Record<string, readonly BuilderFeeShare[]>> = {};
const LEADER = '0x00000000000000000000000000000000000000d1';
const ours = async (_v: string, _a: UserVenueAccount, ids: readonly string[]) => new Map(ids.map((id) => [id, shares[id] ?? []]));
const venueTotals = (earned: string, unclaimed = earned): VenueBuilderTotal[] => [
  { asset: 'USDC', earned: a(earned), unclaimed: a(unclaimed) },
];

async function recon(
  fills: UserVenueFill[],
  totals: Totals,
  builder: string | null = BUILDER,
  missed: readonly { venueClientOrderIds: readonly string[]; shares: readonly BuilderFeeShare[] }[] = [],
) {
  const venue = venueWith(fills, totals);
  await postBuilderFees({ venue, ledger, store, ourOrders: ours, now: () => READ_AT });
  const read = await builderFeeRecon(
    {
      venue,
      ledger,
      store,
      routedOrders: async () => new Map(),
      ourOrders: ours,
      missedParts: async () => missed,
      builder,
      now: () => READ_AT,
    },
    since,
    to,
  );
  const v = read.venues[0]!;
  if (v.state !== 'read') throw new Error(`venue not read: ${JSON.stringify(v)}`);
  return v;
}

describe("the leader's part of a fee is never ours", () => {
  const booked = async () => (await ledger.balance(houseFees('builder', 'USDC'))).amount;

  // Catches: our income read more than twice too high, because the whole fee of a member's trade was booked as ours.
  it('books what is left after it, to the last digit and fill by fill, and the exchange agrees', async () => {
    shares = { 'c-t2': [{ address: LEADER, perHundredThousand: 60_000 }] };
    const parts = [fill('t1', '0.25'), fill('t2', '0.000001'), { ...fill('t3', '0.399999'), venueClientOrderId: 'c-t2' }];
    // 0.25 + 0.0000004 + 0.1599996
    const v = await recon(parts, venueTotals('0.41'));
    expect(await booked()).toBe(a('0.41'));
    expect(v.lines.map((l) => [l.fillId, l.venueAmount, l.ledgerAmount, l.status])).toEqual([
      ['t1', '0.25', '0.25', 'matched'],
      ['t2', '0.0000004', '0.0000004', 'matched'],
      ['t3', '0.1599996', '0.1599996', 'matched'],
    ]);
    expect(v).toMatchObject({ verdict: 'matched', totals: [{ venueTotal: '0.41', ledgerTotal: '0.41', matched: true }] });
    expect((await store.inPeriod(VENUE, since, to)).map((r) => r.amount)).toEqual([a('0.25'), a('0.0000004'), a('0.1599996')]);
  });

  // Catches: a second run, or one after a crash between the post and the record, that books the fill again or for another amount.
  it('the same fill again books nothing, also when the first run ended between the post and the record', async () => {
    shares = { 'c-t2': [{ address: LEADER, perHundredThousand: 60_000 }] };
    const record = store.record.bind(store);
    store.record = async () => Promise.reject(new Error('stopped here'));
    await expect(recon(twoFills(), venueTotals('0.41'))).rejects.toThrow('stopped here');
    store.record = record;
    await recon(twoFills(), venueTotals('0.41'));
    expect((await recon(twoFills(), venueTotals('0.41'))).verdict).toBe('matched');
    expect(await booked()).toBe(a('0.41'));
    expect(ledger.journal()).toHaveLength(2);
  });

  // Catches: a leader's money that stays with us in silence, because the order went out while nobody could say whose member it was.
  it('a part that an order did not carry is named as owed to the leader, and our books still agree with the exchange', async () => {
    const parts = [fill('t1', '0.25'), fill('t2', '0.000001'), { ...fill('t3', '0.399999'), venueClientOrderId: 'c-t2' }];
    const missed = [{ venueClientOrderIds: ['c-t2'], shares: [{ address: LEADER, perHundredThousand: 60_000 }] }];
    const v = await recon(parts, venueTotals('0.65'), BUILDER, missed);
    // 0.0000006 + 0.2399994
    expect(v.missedParts).toEqual([{ address: LEADER, assetId: 'USDC', amount: '0.24', fills: 2 }]);
    expect(v.verdict).toBe('matched');
    expect((await recon(parts, venueTotals('0.65'))).missedParts).toEqual([]);
  });

  // Catches: a leader the exchange did not pay, unseen because our books are compared with themselves.
  it('an exchange that credits us the whole fee all the same is a break', async () => {
    shares = { 'c-t2': [{ address: LEADER, perHundredThousand: 60_000 }] };
    const v = await recon(twoFills(), venueTotals('0.65'));
    expect(v).toMatchObject({ verdict: 'break', matched: false });
    expect(v.venueTotals).toMatchObject({ rows: [{ ledgerEarned: '0.41', venueEarned: '0.65', earnedMatched: false }] });
  });
});

describe("the venue's own totals decide", () => {
  it('J-derivatives-17 #1: our collected fees swept on from the builder account to our wallet leave the earned total matched', async () => {
    claims = [claim('claim-1', '0.65')];
    await ledger.post(recipes.builderFeeReceive({ venueId: VENUE, claimId: 'claim-1', assetId: 'USDC', amount: a('0.65') }));
    await ledger.post(
      recipes.ownFundsMove({
        from: { kind: 'venue-builder-account', venueId: VENUE },
        to: { kind: 'treasury-wallet', walletId: 'test-chain:rewards' },
        assetId: 'USDC',
        amount: a('0.6'),
        reference: '0xsweep1',
      }),
    );
    const v = await recon(twoFills(), venueTotals('0.65', '0'));
    expect(v.venueTotals).toMatchObject({
      rows: [{ ledgerEarned: '0.65', venueEarned: '0.65', ledgerOwed: '0', venueUnclaimed: '0', earnedMatched: true, owedMatched: true }],
    });
    expect(v).toMatchObject({ verdict: 'matched', matched: true });
  });

  it('a claim the venue records that the ledger has not received yet keeps the earned total and stays owed, a break', async () => {
    claims = [claim('claim-1', '0.1')];
    const v = await recon(twoFills(), venueTotals('0.65', '0.55'));
    expect(v.venueTotals).toMatchObject({
      rows: [
        { ledgerEarned: '0.65', venueEarned: '0.65', earnedMatched: true, ledgerOwed: '0.65', venueUnclaimed: '0.55', owedMatched: false },
      ],
    });
    expect(v.verdict).toBe('break');
  });

  // Catches: two wrong bookings that cancel each other out, so that every sum agrees.
  it('a fee that our books hold at another amount than the exchange is a break, also when the sums agree', async () => {
    const book = (fillId: string, amount: string) =>
      ledger.post(
        recipes.builderFeeEarn({ venueId: VENUE, venueAccount: A.owner, fillId, assetId: 'USDC', amount: a(amount), userId: USER }),
      );
    await book('t1', '0.2');
    await book('t2', '0.45');
    const read = await builderFeeRecon(
      {
        venue: venueWith(twoFills(), venueTotals('0.65')),
        ledger,
        store,
        routedOrders: async () => new Map(),
        ourOrders: ours,
        builder: BUILDER,
        now: () => READ_AT,
      },
      since,
      to,
    );
    expect(read.venues[0]).toMatchObject({
      verdict: 'break',
      venueTotals: { rows: [{ earnedMatched: true, owedMatched: true }] },
      lines: [
        { fillId: 't1', venueAmount: '0.25', ledgerAmount: '0.2', status: 'amounts_differ' },
        { fillId: 't2', venueAmount: '0.4', ledgerAmount: '0.45', status: 'amounts_differ' },
      ],
    });
  });

  // Catches: a booking taken back by mistake that no check sees. Its entries do balance, and its line is still found under its name.
  it.each([
    [
      'our fee',
      recipes.builderFeeEarn({ venueId: VENUE, venueAccount: A.owner, fillId: 't1', assetId: 'USDC', amount: a('0.25'), userId: USER }),
      { ledgerEarned: '0.4', venueEarned: '0.65', earnedMatched: false },
    ],
    [
      'its claim',
      recipes.builderFeeReceive({ venueId: VENUE, claimId: 'claim-1', assetId: 'USDC', amount: a('0.1') }),
      { ledgerOwed: '0.1', venueUnclaimed: '0', owedMatched: false },
    ],
  ])('a booking of %s that was reversed is a break, run after run', async (_what, { idempotencyKey, entries }, row) => {
    claims = [claim('claim-1', '0.1'), claim('claim-2', '0.55')];
    for (const { claimId, amount } of claims)
      await ledger.post(recipes.builderFeeReceive({ venueId: VENUE, claimId, assetId: 'USDC', amount }));
    const now = () => recon(twoFills(), venueTotals('0.65', '0'));
    expect((await now()).verdict).toBe('matched');
    const { id: originalTxId } = (await ledger.getTxByKey(idempotencyKey))!;
    await ledger.post(operatorReverse({ originalTxId, entries, ordinal: '1', why: 'TEST mistake', caseRef: 'TEST-1' }));
    for (let run = 0; run < 2; run += 1) {
      const v = await now();
      expect(v.verdict).toBe('break');
      expect(v.venueTotals).toMatchObject({ rows: [row] });
    }
  });
});
