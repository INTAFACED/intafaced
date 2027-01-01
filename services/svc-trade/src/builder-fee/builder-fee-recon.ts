import {
  builderFeePayoutKey,
  earnedBuilderFeeKey,
  venueBuilderFeeReceivable,
  type LedgerClient,
  type LedgerTx,
} from '@intafaced/ledger-client';
import { div, formatAmount, mul, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import {
  isTestVenue,
  splitBuilderFee,
  VenueRefusalError,
  type BuilderFeeShare,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueBuilderClaim,
  type UserVenueFill,
} from '@intafaced/venue-contracts';
import type { MissedLeaderPart } from '../partner-desk/desk-orders.js';
import { ourPartOf, type OurOrders } from './builder-fee-poster.js';
import { builderFeeVenueAccount, type BuilderFeeStop, type BuilderFeeStore, type LoggedBuilderFee } from './builder-fee-store.js';

export type BuilderFeeLineStatus =
  'matched' | 'not_in_ledger' | 'not_reported_by_venue' | 'amounts_differ' | 'ledger_refused' | 'ledger_missing' | 'not_our_order';

export interface BuilderFeeReconLine {
  readonly fillId: string;
  readonly venueAccount: string;
  /** The order it belongs to, by the id it was sent with. Null: the venue names none, or only our books know the fill. */
  readonly venueClientOrderId: string | null;
  readonly userId: string | null;
  readonly assetId: string;
  /** What the venue credited to us: the fee without the parts that the order gave to others. */
  readonly venueAmount: string | null;
  readonly ledgerAmount: string | null;
  readonly ledgerAssetId: string | null;
  readonly filledAt: string;
  /** When its order was placed. Only asked after a comeback, for a fill since then on an order that nobody here knows. */
  readonly orderedAt: string | null;
  readonly status: BuilderFeeLineStatus;
  readonly refusalCode: string | null;
}

export interface BuilderFeeReconTotal {
  readonly assetId: string;
  readonly venueTotal: string;
  readonly ledgerTotal: string;
  readonly matched: boolean;
}

export interface BuilderFeeVenueTotalRow {
  readonly assetId: string;
  readonly ledgerEarned: string;
  readonly venueEarned: string;
  readonly ledgerOwed: string;
  readonly venueUnclaimed: string;
  readonly earnedMatched: boolean;
  readonly owedMatched: boolean;
}

export type BuilderFeeVenueTotalsUnknown = 'no_builder_address' | 'venue_reads_none' | 'venue_not_known' | 'venue_refused';

export type BuilderFeeVenueTotals =
  | { readonly state: 'known'; readonly builder: string; readonly asOf: string; readonly rows: readonly BuilderFeeVenueTotalRow[] }
  | { readonly state: 'unknown'; readonly reason: BuilderFeeVenueTotalsUnknown; readonly message: string };

export type BuilderFeeReconVerdict = 'matched' | 'break' | 'nothing_to_compare' | 'totals_unknown';

export interface BuilderFeeOwed {
  readonly assetId: string;
  readonly amount: string;
  readonly state: 'owed' | 'overpaid';
}

/**
 * A leader's part that an order didn't carry, because the partner desk's service was away when it was signed. The exchange credited it to us,
 * so our books hold it, and it's owed to the leader.
 */
export interface BuilderFeeMissedPart {
  readonly address: string;
  readonly assetId: string;
  readonly amount: string;
  readonly fills: number;
}

export interface BuilderFeeVolumeRow {
  readonly assetId: string;
  readonly quoteAsset: string;
  readonly fills: number;
  readonly volume: string;
  readonly expectedFee: string;
  readonly chargedFee: string;
  readonly gap: string;
  readonly matched: boolean;
}

export type BuilderFeeVolumeGapReason = 'fee_differs' | 'not_a_routed_order' | 'fee_asset_unknown' | 'market_unknown';

export interface BuilderFeeVolumeGap {
  readonly fillId: string;
  readonly symbol: string;
  readonly assetId: string;
  readonly volume: string;
  readonly feeBps: string | null;
  readonly expectedFee: string | null;
  readonly chargedFee: string;
  readonly gap: string | null;
  readonly reason: BuilderFeeVolumeGapReason;
}

export interface BuilderFeeLedgerRecord {
  readonly ledgerTxId: string;
  readonly idempotencyKey: string;
  readonly fillId: string;
  readonly venueAccount: string;
  readonly userId: string | null;
  readonly assetId: string;
  readonly amount: string;
  readonly postedAt: string;
}

export interface BuilderFeePosterState {
  readonly lastCompleteAt: string | null;
  readonly lastStopAt: string | null;
  readonly lastStop: BuilderFeeStop | null;
}

export type BuilderFeeReconVenue =
  | {
      readonly venueId: string;
      readonly displayName: string;
      readonly test: boolean;
      readonly state: 'read';
      readonly asOf: string;
      readonly verdict: BuilderFeeReconVerdict;
      readonly matched: boolean;
      readonly compared: number;
      readonly totals: readonly BuilderFeeReconTotal[];
      readonly venueTotals: BuilderFeeVenueTotals;
      readonly lines: readonly BuilderFeeReconLine[];
      readonly owed: readonly BuilderFeeOwed[];
      readonly missedParts: readonly BuilderFeeMissedPart[];
      readonly volume: readonly BuilderFeeVolumeRow[];
      readonly volumeGaps: readonly BuilderFeeVolumeGap[];
      readonly ledgerRecords: readonly BuilderFeeLedgerRecord[];
      readonly poster: BuilderFeePosterState;
    }
  | {
      readonly venueId: string | null;
      readonly displayName: string | null;
      readonly test: boolean | null;
      readonly state: 'unknown';
      readonly code: string;
      readonly message: string;
    };

export interface BuilderFeeRecon {
  readonly from: string;
  readonly to: string;
  readonly periodOpen: boolean;
  readonly venues: readonly BuilderFeeReconVenue[];
}

export interface BuilderFeeReconDeps {
  readonly venue: (() => Promise<UserVenue>) | null;
  readonly ledger: Pick<LedgerClient, 'getTxByKey' | 'balances'>;
  readonly store: BuilderFeeStore;
  readonly routedOrders: (venueId: string, venueClientOrderIds: readonly string[]) => Promise<ReadonlyMap<string, Amount>>;
  /** As in the poster: what the venue credited to others of an order's fee is never compared with our books as ours. */
  readonly ourOrders: OurOrders;
  /** To whom else the venue credited parts of the fee on an order that a restored database has forgotten. Absent: to nobody. */
  readonly forgottenShares?: (account: UserVenueAccount, orderedAt: Date) => Promise<readonly BuilderFeeShare[]>;
  /** Since when the database is a restored one. A stop from before can go off long after. */
  readonly cameBackAt?: Date | null;
  /** Absent: no order carries a part for anybody. */
  readonly missedParts?: (venueId: string, until: Date) => Promise<readonly MissedLeaderPart[]>;
  readonly builder: string | null;
  readonly now: () => Date;
  readonly readPace?: { wait(): Promise<void> };
}

export class BuilderFeeReconError extends Error {
  constructor(
    message: string,
    readonly code: 'trade.builder_fee_recon_period_invalid' | 'trade.builder_fee_recon_venue_not_connected',
  ) {
    super(message);
    this.name = 'BuilderFeeReconError';
  }
}

const LEDGER_READS_AT_ONCE = 8;

const BUILDER_FEE_RECON_MAX_DAYS = 31;

function earnedAmount(tx: LedgerTx): Amount {
  return tx.entries.filter((e) => e.direction === 'debit').reduce((sum, e) => sum + e.amount, 0n);
}

function earnedAsset(tx: LedgerTx): string | null {
  return tx.entries.find((e) => e.direction === 'debit')?.assetId ?? null;
}

const BPS = parseAmount('10000');

export interface FeeMarket {
  readonly baseAsset: string;
  readonly quoteAsset: string;
}

export function expectedBuilderFee(fill: UserVenueFill, market: FeeMarket, feeBps: Amount): Amount | null {
  const basis = fill.feeAsset === market.baseAsset ? fill.amount : fill.feeAsset === market.quoteAsset ? notional(fill) : null;
  return basis === null ? null : div(mul(basis, feeBps, 'ceil'), BPS, 'ceil');
}

const notional = (fill: UserVenueFill) => mul(fill.price, fill.amount, 'ceil');

function assertReconPeriod(from: Date, to: Date): void {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
    throw new BuilderFeeReconError('The period must start before it ends', 'trade.builder_fee_recon_period_invalid');
  }
  if (to.getTime() - from.getTime() > BUILDER_FEE_RECON_MAX_DAYS * 86_400_000) {
    throw new BuilderFeeReconError(`A recon covers at most ${BUILDER_FEE_RECON_MAX_DAYS} days`, 'trade.builder_fee_recon_period_invalid');
  }
}

interface Side {
  venueAccount: string;
  fillId: string;
  venue: (UserVenueFill & { userId: string; ourPart: Amount; ours: boolean; orderedAt: Date | null }) | null;
  logged: LoggedBuilderFee | null;
}

const orderTimes = async (venue: UserVenue, account: UserVenueAccount): Promise<ReadonlyMap<string | null, Date>> =>
  new Map(((await venue.orderHistory?.(account))?.value ?? []).map(({ order, placedAt }) => [order.venueClientOrderId, placedAt]));

const sideId = (venueAccount: string, fillId: string) => `${venueAccount}\u0000${fillId}`;

export async function builderFeeRecon(deps: BuilderFeeReconDeps, from: Date, to: Date): Promise<BuilderFeeRecon> {
  assertReconPeriod(from, to);
  const now = deps.now();
  const head = { from: from.toISOString(), to: to.toISOString(), periodOpen: to > now };
  if (!deps.venue) {
    throw new BuilderFeeReconError(
      'No venue is connected, so there is nothing to reconcile',
      'trade.builder_fee_recon_venue_not_connected',
    );
  }

  let venue: UserVenue;
  const reported: (UserVenueFill & { userId: string; venueAccount: string; ourPart: Amount; ours: boolean; orderedAt: Date | null })[] = [];
  const inPeriod: UserVenueFill[] = [];
  let asOf = now;
  let markets: ReadonlyMap<string, FeeMarket>;
  let venueSide: VenueSide;
  try {
    venue = await deps.venue();
    markets = new Map((await venue.markets(null)).value.map((m) => [m.symbol, m]));
    for (const { userId, account } of await deps.store.accounts(venue.venue.id)) {
      await deps.readPace?.wait();
      const fills = await venue.fills(account, from);
      if (fills.asOf < asOf) asOf = fills.asOf;
      const these = fills.value.filter((fill) => fill.filledAt >= from && fill.filledAt < to);
      const ids = [...new Set(these.map((f) => f.venueClientOrderId).filter((id): id is string => id !== null))];
      const ours = await deps.ourOrders(venue.venue.id, account, ids);
      const unknownSince = (fill: UserVenueFill) =>
        !!deps.cameBackAt && fill.filledAt >= deps.cameBackAt && fill.builderFee > 0n && ourPartOf(fill, ours) === null;
      const ordered = these.some(unknownSince) ? await orderTimes(venue, account) : null;
      for (const fill of these) {
        inPeriod.push(fill);
        const part = ourPartOf(fill, ours);
        const orderedAt = (unknownSince(fill) ? ordered?.get(fill.venueClientOrderId ?? '') : null) ?? null;
        if (fill.builderFee > 0n)
          reported.push({
            ...fill,
            ourPart: part ?? splitBuilderFee(fill.builderFee, await deps.forgottenShares?.(account, orderedAt ?? fill.filledAt)).kept,
            ours: part !== null,
            orderedAt,
            userId,
            venueAccount: builderFeeVenueAccount(account),
          });
      }
    }
    venueSide = await readVenueTotals(venue, deps.builder);
    if (venueSide.state === 'known' && venueSide.asOf < asOf) asOf = venueSide.asOf;
  } catch (error) {
    if (!(error instanceof VenueRefusalError)) throw error;
    return {
      ...head,
      venues: [
        { venueId: null, displayName: null, test: null, state: 'unknown', code: `venue.${error.refusal.code}`, message: error.message },
      ],
    };
  }

  const venueId = venue.venue.id;
  const sides = new Map<string, Side>();
  for (const fill of reported) {
    sides.set(sideId(fill.venueAccount, fill.fillId), { venueAccount: fill.venueAccount, fillId: fill.fillId, venue: fill, logged: null });
  }
  for (const logged of await deps.store.inPeriod(venueId, from, to)) {
    const venueAccount = builderFeeVenueAccount(logged.account);
    const side = sides.get(sideId(venueAccount, logged.fillId));
    if (side) side.logged = logged;
    else sides.set(sideId(venueAccount, logged.fillId), { venueAccount, fillId: logged.fillId, venue: null, logged });
  }

  const lines: BuilderFeeReconLine[] = [];
  const ledgerRecords: BuilderFeeLedgerRecord[] = [];
  const totals = new Map<string, { venue: Amount; ledger: Amount }>();
  const entries = [...sides.entries()];
  const txs = new Map<string, LedgerTx | null>();
  for (let i = 0; i < entries.length; i += LEDGER_READS_AT_ONCE) {
    const batch = entries.slice(i, i + LEDGER_READS_AT_ONCE);
    const read = await Promise.all(
      batch.map(([, side]) => deps.ledger.getTxByKey(earnedBuilderFeeKey(venueId, side.venueAccount, side.fillId))),
    );
    batch.forEach(([id], j) => txs.set(id, read[j] ?? null));
  }
  const add = (assetId: string, venue: Amount, ledger: Amount) => {
    const sum = totals.get(assetId) ?? { venue: 0n, ledger: 0n };
    totals.set(assetId, { venue: sum.venue + venue, ledger: sum.ledger + ledger });
  };
  for (const [id, side] of entries) {
    const { fillId, venueAccount } = side;
    const tx = txs.get(id) ?? null;
    const ledgerAmount = tx ? earnedAmount(tx) : null;
    const ledgerAsset = tx ? earnedAsset(tx) : null;
    const venueAmount = side.venue ? side.venue.ourPart : null;
    const assetId = side.venue?.feeAsset ?? ledgerAsset ?? side.logged!.assetId;
    let status: BuilderFeeLineStatus;
    if (venueAmount === null && ledgerAmount === null) {
      if (side.logged?.status !== 'posted') continue;
      status = 'ledger_missing';
    } else if (venueAmount === null) status = 'not_reported_by_venue';
    else if (ledgerAmount === null)
      status = side.logged?.status === 'refused' ? 'ledger_refused' : side.venue?.ours ? 'not_in_ledger' : 'not_our_order';
    else status = ledgerAmount === venueAmount && ledgerAsset === side.venue!.feeAsset ? 'matched' : 'amounts_differ';
    if (venueAmount !== null && status !== 'not_our_order') add(side.venue!.feeAsset, venueAmount, 0n);
    if (ledgerAmount !== null) add(ledgerAsset ?? assetId, 0n, ledgerAmount);
    if (tx && ledgerAmount !== null) {
      ledgerRecords.push({
        ledgerTxId: tx.id,
        idempotencyKey: tx.idempotencyKey,
        fillId,
        venueAccount,
        userId: typeof tx.meta.userId === 'string' ? tx.meta.userId : null,
        assetId: ledgerAsset ?? assetId,
        amount: formatAmount(ledgerAmount),
        postedAt: tx.postedAt.toISOString(),
      });
    }
    lines.push({
      fillId,
      venueAccount,
      venueClientOrderId: side.venue?.venueClientOrderId ?? null,
      userId: side.venue?.userId ?? side.logged?.userId ?? null,
      assetId,
      venueAmount: venueAmount === null ? null : formatAmount(venueAmount),
      ledgerAmount: ledgerAmount === null ? null : formatAmount(ledgerAmount),
      ledgerAssetId: ledgerAsset,
      filledAt: (side.venue?.filledAt ?? side.logged!.filledAt).toISOString(),
      orderedAt: side.venue?.orderedAt?.toISOString() ?? null,
      status,
      refusalCode: status === 'ledger_refused' ? (side.logged?.refusalCode ?? null) : null,
    });
  }
  lines.sort(
    (a, b) => a.filledAt.localeCompare(b.filledAt) || a.fillId.localeCompare(b.fillId) || a.venueAccount.localeCompare(b.venueAccount),
  );
  ledgerRecords.sort(
    (a, b) => a.postedAt.localeCompare(b.postedAt) || a.fillId.localeCompare(b.fillId) || a.venueAccount.localeCompare(b.venueAccount),
  );

  const ids = [...new Set(inPeriod.map((f) => f.venueClientOrderId).filter((id): id is string => id !== null))];
  const [balances, received, rates, runs] = await Promise.all([
    deps.ledger.balances('treasury', venueBuilderFeeReceivable(venueId, '').ownerId),
    venueSide.state === 'known' ? receivedPayouts(deps.ledger, venueId, venueSide.claims) : new Map<string, Amount>(),
    deps.routedOrders(venueId, ids),
    deps.store.runState(venueId),
  ]);
  const owed: BuilderFeeOwed[] = balances
    .filter((b) => b.account.kind === 'available' && b.amount !== 0n)
    .map((b) => ({
      assetId: b.account.assetId,
      amount: formatAmount(-b.amount),
      state: b.amount < 0n ? ('owed' as const) : ('overpaid' as const),
    }))
    .sort((a, b) => a.assetId.localeCompare(b.assetId));

  const volumeSums = new Map<
    string,
    { assetId: string; quoteAsset: string; fills: number; volume: Amount; expected: Amount; charged: Amount; gaps: number }
  >();
  const volumeGaps: BuilderFeeVolumeGap[] = [];
  for (const fill of [...inPeriod].sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime() || a.fillId.localeCompare(b.fillId))) {
    const rate = fill.venueClientOrderId === null ? undefined : rates.get(fill.venueClientOrderId);
    if (rate === undefined && fill.builderFee <= 0n) continue;
    const market = markets.get(fill.symbol);
    const expected = rate === undefined ? 0n : market ? expectedBuilderFee(fill, market, rate) : null;
    const reason: BuilderFeeVolumeGapReason | null =
      rate === undefined
        ? 'not_a_routed_order'
        : !market
          ? 'market_unknown'
          : expected === null
            ? 'fee_asset_unknown'
            : fill.builderFee !== expected
              ? 'fee_differs'
              : null;
    if (rate !== undefined) {
      const quote = market?.quoteAsset ?? fill.feeAsset;
      const id = `${fill.feeAsset}\u0000${quote}`;
      const sum = volumeSums.get(id) ?? {
        assetId: fill.feeAsset,
        quoteAsset: quote,
        fills: 0,
        volume: 0n,
        expected: 0n,
        charged: 0n,
        gaps: 0,
      };
      volumeSums.set(id, {
        ...sum,
        fills: sum.fills + 1,
        volume: sum.volume + notional(fill),
        expected: sum.expected + (expected ?? 0n),
        charged: sum.charged + fill.builderFee,
        gaps: sum.gaps + (reason === null ? 0 : 1),
      });
    }
    if (reason !== null) {
      volumeGaps.push({
        fillId: fill.fillId,
        symbol: fill.symbol,
        assetId: fill.feeAsset,
        volume: formatAmount(notional(fill)),
        feeBps: rate === undefined ? null : formatAmount(rate),
        expectedFee: expected === null ? null : formatAmount(expected),
        chargedFee: formatAmount(fill.builderFee),
        gap: expected === null ? null : formatAmount(fill.builderFee - expected),
        reason,
      });
    }
  }
  const volume = [...volumeSums.values()]
    .sort((a, b) => a.assetId.localeCompare(b.assetId) || a.quoteAsset.localeCompare(b.quoteAsset))
    .map((v) => ({
      assetId: v.assetId,
      quoteAsset: v.quoteAsset,
      fills: v.fills,
      volume: formatAmount(v.volume),
      expectedFee: formatAmount(v.expected),
      chargedFee: formatAmount(v.charged),
      gap: formatAmount(v.charged - v.expected),
      matched: v.gaps === 0,
    }));

  const venueTotals = compareVenueTotals(venueSide, balances, received);
  const compared = lines.filter((l) => l.status !== 'not_our_order').length;
  const linesBreak = lines.some((l) => l.status !== 'matched' && l.status !== 'not_our_order');
  const totalsBreak = venueTotals.state === 'known' && venueTotals.rows.some((r) => !r.earnedMatched || !r.owedMatched);
  const verdict: BuilderFeeReconVerdict =
    linesBreak || totalsBreak
      ? 'break'
      : compared === 0
        ? 'nothing_to_compare'
        : venueTotals.state === 'unknown'
          ? 'totals_unknown'
          : 'matched';

  const totalRows = [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([assetId, t]) => ({
      assetId,
      venueTotal: formatAmount(t.venue),
      ledgerTotal: formatAmount(t.ledger),
      matched: t.venue === t.ledger,
    }));
  return {
    ...head,
    venues: [
      {
        venueId,
        displayName: venue.venue.displayName,
        test: isTestVenue(venue.venue),
        state: 'read',
        asOf: asOf.toISOString(),
        verdict,
        matched: verdict === 'matched',
        compared,
        totals: totalRows,
        venueTotals,
        lines,
        owed,
        missedParts: missedPartsOf(inPeriod, (await deps.missedParts?.(venueId, to)) ?? []),
        volume,
        volumeGaps,
        ledgerRecords,
        poster: {
          lastCompleteAt: runs.lastCompleteAt?.toISOString() ?? null,
          lastStopAt: runs.lastStopAt?.toISOString() ?? null,
          lastStop: runs.lastStop,
        },
      },
    ],
  };
}

function missedPartsOf(fills: readonly UserVenueFill[], missed: readonly MissedLeaderPart[]): BuilderFeeMissedPart[] {
  const sharesOfOrder = new Map(missed.flatMap((one) => one.venueClientOrderIds.map((id) => [id, one.shares] as const)));
  const sums = new Map<string, { address: string; assetId: string; amount: Amount; fills: number }>();
  for (const fill of fills) {
    const shares = fill.venueClientOrderId === null ? undefined : sharesOfOrder.get(fill.venueClientOrderId);
    if (!shares || fill.builderFee <= 0n) continue;
    for (const { address, amount } of splitBuilderFee(fill.builderFee, shares).given) {
      const id = `${address}\u0000${fill.feeAsset}`;
      const sum = sums.get(id) ?? { address, assetId: fill.feeAsset, amount: 0n, fills: 0 };
      sums.set(id, { ...sum, amount: sum.amount + amount, fills: sum.fills + 1 });
    }
  }
  return [...sums.values()]
    .sort((a, b) => a.address.localeCompare(b.address) || a.assetId.localeCompare(b.assetId))
    .map((sum) => ({ ...sum, amount: formatAmount(sum.amount) }));
}

type VenueSide =
  | {
      readonly state: 'known';
      readonly builder: string;
      readonly asOf: Date;
      readonly byAsset: ReadonlyMap<string, { earned: Amount; unclaimed: Amount }>;
      readonly claims: readonly UserVenueBuilderClaim[];
    }
  | { readonly state: 'unknown'; readonly reason: BuilderFeeVenueTotalsUnknown; readonly message: string };

async function readVenueTotals(venue: UserVenue, builder: string | null): Promise<VenueSide> {
  if (!builder) {
    return {
      state: 'unknown',
      reason: 'no_builder_address',
      message: 'Our builder address on the venue is blank, so its totals are not read',
    };
  }
  if (!venue.builderTotals) {
    return { state: 'unknown', reason: 'venue_reads_none', message: "This venue adapter does not read the venue's builder totals yet" };
  }
  let read;
  try {
    read = await venue.builderTotals(builder);
  } catch (error) {
    if (!(error instanceof VenueRefusalError) || error.refusal.code === 'venue_down') throw error;
    return { state: 'unknown', reason: 'venue_refused', message: `venue.${error.refusal.code}: ${error.message}` };
  }
  if (!read.value.known) {
    return { state: 'unknown', reason: 'venue_not_known', message: 'The venue does not report builder totals for our address' };
  }
  const byAsset = new Map<string, { earned: Amount; unclaimed: Amount }>();
  for (const a of read.value.value.assets) byAsset.set(a.asset, { earned: a.earned, unclaimed: a.unclaimed });
  let claims: readonly UserVenueBuilderClaim[] = [];
  if (venue.builderClaims) {
    try {
      const ours = builder.trim().toLowerCase();
      claims = (await venue.builderClaims(builder)).value.filter((c) => c.builder.trim().toLowerCase() === ours);
    } catch (error) {
      if (!(error instanceof VenueRefusalError) || error.refusal.code === 'venue_down') throw error;
      return { state: 'unknown', reason: 'venue_refused', message: `venue.${error.refusal.code}: ${error.message}` };
    }
  }
  return { state: 'known', builder: read.value.value.builder, asOf: read.asOf, byAsset, claims };
}

async function receivedPayouts(
  ledger: Pick<LedgerClient, 'getTxByKey'>,
  venueId: string,
  claims: readonly UserVenueBuilderClaim[],
): Promise<Map<string, Amount>> {
  const received = new Map<string, Amount>();
  for (let i = 0; i < claims.length; i += LEDGER_READS_AT_ONCE) {
    const txs = await Promise.all(
      claims.slice(i, i + LEDGER_READS_AT_ONCE).map((c) => ledger.getTxByKey(builderFeePayoutKey(venueId, c.claimId))),
    );
    for (const tx of txs) {
      for (const e of tx?.entries ?? []) {
        if (e.direction === 'credit') received.set(e.assetId, (received.get(e.assetId) ?? 0n) + e.amount);
      }
    }
  }
  return received;
}

type Balance = Awaited<ReturnType<LedgerClient['balances']>>[number];

function compareVenueTotals(side: VenueSide, receivable: readonly Balance[], paid: ReadonlyMap<string, Amount>): BuilderFeeVenueTotals {
  if (side.state === 'unknown') return side;
  const available = (bs: readonly Balance[]) =>
    new Map(bs.filter((b) => b.account.kind === 'available').map((b) => [b.account.assetId, -b.amount] as const));
  const owed = available(receivable);
  const assets = [...new Set([...owed.keys(), ...paid.keys(), ...side.byAsset.keys()])].sort();
  const rows: BuilderFeeVenueTotalRow[] = [];
  for (const assetId of assets) {
    const ledgerOwed = owed.get(assetId) ?? 0n;
    const ledgerEarned = ledgerOwed + (paid.get(assetId) ?? 0n);
    const venue = side.byAsset.get(assetId) ?? { earned: 0n, unclaimed: 0n };
    if (ledgerOwed === 0n && ledgerEarned === 0n && venue.earned === 0n && venue.unclaimed === 0n) continue;
    rows.push({
      assetId,
      ledgerEarned: formatAmount(ledgerEarned),
      venueEarned: formatAmount(venue.earned),
      ledgerOwed: formatAmount(ledgerOwed),
      venueUnclaimed: formatAmount(venue.unclaimed),
      earnedMatched: ledgerEarned === venue.earned,
      owedMatched: ledgerOwed === venue.unclaimed,
    });
  }
  return { state: 'known', builder: side.builder, asOf: side.asOf.toISOString(), rows };
}
