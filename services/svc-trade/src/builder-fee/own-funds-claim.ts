import { venueBuilderAccount } from '@intafaced/ledger-client';
import { compare, formatAmount, min, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { withdrawalAssetOf, type UserVenueAccount, type VenueIntent, type VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { OWN_FUNDS_ASSET, type OwnFundsSweepDeps } from './own-funds-sweep.js';

/** External: Hyperliquid pays out from one dollar on (docs, "Referrals"). Every coin that our fee comes in is a dollar. */
const LEAST = parseAmount('1');
/** External: what the exchange moves between its two sides has at most six decimals. What is less stays for the next time. */
const MOVES_IN = parseAmount('0.000001');

type Signing = Pick<OwnFundsSweepDeps, 'venue' | 'builder' | 'signer'>;
type Unsigned = { readonly status: 'waiting'; readonly reason: 'trade.builder_signer_unset' | 'trade.builder_signer_mismatch' };

async function signed({ venue, builder: named, signer }: Signing, intent: VenueIntent): Promise<Unsigned | VenueSubmitOutcome> {
  const builder = named.trim().toLowerCase();
  if (signer === null) return { status: 'waiting', reason: 'trade.builder_signer_unset' };
  if (signer.address.toLowerCase() !== builder) return { status: 'waiting', reason: 'trade.builder_signer_mismatch' };
  const account: UserVenueAccount = { venueId: venue.venue.id, owner: builder, subAccount: null };
  const prepared = await venue.prepare(account, { role: 'owner', address: builder }, intent);
  const signature = await signer.sign(prepared.typedData);
  return venue.submit(prepared, { digest: prepared.digest, signature, signedBy: builder });
}

export type OwnFundsClaimRun =
  | Unsigned
  | {
      readonly status: 'waiting';
      readonly reason: 'trade.builder_address_unset' | 'trade.builder_fee_totals_missing' | 'trade.builder_fee_totals_unknown';
    }
  | { readonly status: 'nothing_to_claim' }
  | { readonly status: 'claimed' | 'unanswered'; readonly owed: readonly { readonly asset: string; readonly amount: Amount }[] }
  | { readonly status: 'refused'; readonly code: string };

/**
 * Our fee stands at the exchange as owed to us until somebody asks for it. This asks, and books nothing: what came is booked from the exchange's own
 * list of payments (`collectBuilderFees`), each under its own name. So a lost answer needs no memory either. Either the money came and nothing is owed
 * any more, or it didn't and the next run asks again.
 */
export async function claimOwnFees(deps: Signing): Promise<OwnFundsClaimRun> {
  const { venue } = deps;
  const builder = deps.builder.trim().toLowerCase();
  if (builder === '') return { status: 'waiting', reason: 'trade.builder_address_unset' };
  if (!venue.builderTotals) return { status: 'waiting', reason: 'trade.builder_fee_totals_missing' };
  const totals = (await venue.builderTotals(builder)).value;
  if (!totals.known) return { status: 'waiting', reason: 'trade.builder_fee_totals_unknown' };
  const owed = totals.value.assets.flatMap(({ asset, unclaimed }) =>
    compare(unclaimed, LEAST) >= 0 ? [{ asset, amount: unclaimed }] : [],
  );
  if (owed.length === 0) return { status: 'nothing_to_claim' };
  const outcome = await signed(deps, { kind: 'claim_rewards' });
  if ('status' in outcome) return outcome;
  if (!outcome.definite) return { status: 'unanswered', owed };
  return outcome.accepted ? { status: 'claimed', owed } : { status: 'refused', code: outcome.refusal.code };
}

export type OwnFundsMoveRun =
  | Unsigned
  | { readonly status: 'nothing_to_move' }
  | { readonly status: 'moved' | 'unanswered'; readonly amount: Amount }
  | { readonly status: 'refused'; readonly code: string };

/**
 * External: Hyperliquid pays a claim into the coins' side of the account, and only what stands on the futures' side can be withdrawn (two large
 * builders move each claim over themselves, public ledger updates of December 2026). Both sides are our own account, so this is no move of our books.
 * It never takes more than they say we hold there, and a lost answer is settled by looking again: what came over is no longer here.
 */
export async function bringClaimsOver(deps: Signing & Pick<OwnFundsSweepDeps, 'ledger'>): Promise<OwnFundsMoveRun> {
  const { venue, ledger } = deps;
  const owner = deps.builder.trim().toLowerCase();
  if (owner === '' || withdrawalAssetOf(venue.venue, OWN_FUNDS_ASSET) === OWN_FUNDS_ASSET) return { status: 'nothing_to_move' };
  const held = -(await ledger.balance(venueBuilderAccount(venue.venue.id, OWN_FUNDS_ASSET))).amount;
  if (compare(held, LEAST) < 0) return { status: 'nothing_to_move' };
  const { value: balances } = await venue.balances({ venueId: venue.venue.id, owner, subAccount: null });
  const here = min(balances.find(({ asset }) => asset === OWN_FUNDS_ASSET)?.free ?? 0n, held);
  const amount = (here / MOVES_IN) * MOVES_IN;
  if (compare(amount, LEAST) < 0) return { status: 'nothing_to_move' };
  const moveKey = `own-funds-move:${venue.venue.id}:${formatAmount(held)}`;
  const outcome = await signed(deps, { kind: 'spot_perps_transfer', direction: 'spot_to_perps', asset: OWN_FUNDS_ASSET, amount, moveKey });
  if ('status' in outcome) return outcome;
  if (!outcome.definite) return { status: 'unanswered', amount };
  return outcome.accepted ? { status: 'moved', amount } : { status: 'refused', code: outcome.refusal.code };
}
