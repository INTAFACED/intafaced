import { LedgerError, formatAmount, ownFundsMoveKey, venueBuilderAccount, type Amount, type LedgerClient } from '@intafaced/ledger-client';
import type { PostRecipeCall, RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { DECIMALS, compare, min, sub, ZERO } from '@intafaced/ledger-client/money';
import {
  withdrawalAssetOf,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueDescriptor,
  type UserVenueWithdrawal,
  type VenueSignature,
  type WithdrawIntent,
} from '@intafaced/venue-contracts';

export const OWN_FUNDS_ASSET = 'USDC';

export type OwnFundsSweepState = 'sent' | 'held' | 'posted' | 'failed';

export interface OwnFundsSweepRow {
  readonly key: string;
  readonly venueId: string;
  readonly prepared: PreparedVenueAction;
  readonly signature: VenueSignature;
  readonly state: OwnFundsSweepState;
  readonly reason: string | null;
  readonly txHash: string | null;
  readonly ledgerTxId: string | null;
}

export interface OwnFundsSweepStore {
  open(venueId: string): Promise<OwnFundsSweepRow | null>;
  count(venueId: string): Promise<number>;
  /** Our rows for these signed nonces, by nonce. */
  signed(venueId: string, nonces: readonly string[]): Promise<ReadonlyMap<string, OwnFundsSweepRow>>;
  insert(row: OwnFundsSweepRow): Promise<void>;
  update(key: string, patch: Partial<Pick<OwnFundsSweepRow, 'state' | 'reason' | 'txHash' | 'ledgerTxId'>>): Promise<void>;
}

export interface OwnFundsWallet {
  readonly walletId: string;
  readonly address: string;
}

export interface OwnFundsSweepDeps {
  readonly venue: UserVenue;
  readonly builder: string;
  readonly signer: { readonly address: string; sign(typedData: unknown): Promise<string> } | null;
  readonly float: Amount | null;
  readonly wallet: OwnFundsWallet | null;
  readonly store: OwnFundsSweepStore;
  readonly ledger: RecipePoster & Pick<LedgerClient, 'balance'>;
}

export type OwnFundsSweepRun =
  | {
      readonly status: 'waiting';
      readonly reason:
        | 'trade.own_funds_float_unset'
        | 'trade.own_funds_wallet_unset'
        | 'trade.builder_signer_unset'
        | 'trade.builder_signer_mismatch'
        | 'trade.builder_address_unset';
    }
  | { readonly status: 'nothing_above_float'; readonly held: Amount }
  | { readonly status: 'sent' | 'resent' | 'pending'; readonly key: string }
  | { readonly status: 'refused'; readonly key: string; readonly code: string }
  | { readonly status: 'failed'; readonly key: string }
  | { readonly status: 'held'; readonly key: string; readonly reason: string }
  | { readonly status: 'posted'; readonly key: string; readonly ledgerTxId: string; readonly moved: string };

const ADDRESS = /^0x[0-9a-f]{40}$/;

export async function sweepOwnFunds(deps: OwnFundsSweepDeps): Promise<OwnFundsSweepRun> {
  const builder = deps.builder.trim().toLowerCase();
  if (!ADDRESS.test(builder)) return { status: 'waiting', reason: 'trade.builder_address_unset' };
  if (deps.float === null) return { status: 'waiting', reason: 'trade.own_funds_float_unset' };
  if (deps.wallet === null) return { status: 'waiting', reason: 'trade.own_funds_wallet_unset' };
  if (deps.signer === null) return { status: 'waiting', reason: 'trade.builder_signer_unset' };
  if (deps.signer.address.toLowerCase() !== builder) return { status: 'waiting', reason: 'trade.builder_signer_mismatch' };

  const venueId = deps.venue.venue.id;
  const venueAsset = withdrawalAssetOf(deps.venue.venue, OWN_FUNDS_ASSET);
  const account: UserVenueAccount = { venueId, owner: builder, subAccount: null };
  const open = await deps.store.open(venueId);
  if (open) return settleOpen(deps, deps.wallet, { account, row: open });

  const free = (await deps.venue.balances(account)).value.find((b) => b.asset === venueAsset)?.free ?? ZERO;
  const book = -(await deps.ledger.balance(venueBuilderAccount(venueId, OWN_FUNDS_ASSET))).amount;
  const held = min(free, book);
  if (compare(held, deps.float) <= 0) return { status: 'nothing_above_float', held };
  // What the exchange takes is coarser than our books. What is less stays for the next time.
  const unit = 10n ** BigInt(DECIMALS - (deps.venue.venue.withdrawalDecimals ?? DECIMALS));
  const amount = (sub(held, deps.float) / unit) * unit;
  if (compare(amount, ZERO) <= 0) return { status: 'nothing_above_float', held };

  const key = `own-funds-sweep:${venueId}:${(await deps.store.count(venueId)) + 1}`;
  const intent: WithdrawIntent = {
    kind: 'withdraw',
    asset: venueAsset,
    amount,
    destination: deps.wallet.address.toLowerCase(),
    withdrawalKey: key,
  };
  const prepared = await deps.venue.prepare(account, { role: 'owner', address: builder }, intent);
  const signature: VenueSignature = { digest: prepared.digest, signature: await deps.signer.sign(prepared.typedData), signedBy: builder };
  await deps.store.insert({ key, venueId, prepared, signature, state: 'sent', reason: null, txHash: null, ledgerTxId: null });
  const outcome = await deps.venue.submit(prepared, signature);
  if (outcome.definite && !outcome.accepted) {
    await deps.store.update(key, { state: 'failed', reason: outcome.refusal.code });
    return { status: 'refused', key, code: outcome.refusal.code };
  }
  return { status: 'sent', key };
}

async function settleOpen(
  deps: OwnFundsSweepDeps,
  wallet: OwnFundsWallet,
  open: { readonly account: UserVenueAccount; readonly row: OwnFundsSweepRow },
): Promise<OwnFundsSweepRun> {
  const { account, row } = open;
  const read = (await deps.venue.withdrawal(account, row.prepared.nonce)).value;
  if (read === null) {
    const outcome = await deps.venue.submit(row.prepared, row.signature);
    if (outcome.definite && !outcome.accepted) {
      await deps.store.update(row.key, { state: 'failed', reason: outcome.refusal.code });
      return { status: 'refused', key: row.key, code: outcome.refusal.code };
    }
    return { status: 'resent', key: row.key };
  }
  if (read.status === 'pending') return { status: 'pending', key: row.key };
  if (read.status === 'failed') {
    await deps.store.update(row.key, { state: 'failed', reason: 'venue.withdrawal_failed' });
    return { status: 'failed', key: row.key };
  }
  const move = moveOf(deps.venue.venue, wallet, { ...read, destination: read.destination ?? sentTo(row) });
  if ('held' in move) {
    if (row.state !== 'held' || row.reason !== move.held) await deps.store.update(row.key, { state: 'held', reason: move.held });
    return { status: 'held', key: row.key, reason: move.held };
  }
  try {
    const tx = await deps.ledger.postRecipe(move.call);
    await deps.store.update(row.key, { state: 'posted', reason: null, txHash: move.txHash, ledgerTxId: tx.id });
    return { status: 'posted', key: row.key, ledgerTxId: tx.id, moved: formatAmount(read.amount) };
  } catch (error) {
    const code = error instanceof LedgerError ? error.code : 'ledger.answer_lost';
    await deps.store.update(row.key, { state: 'held', reason: code, txHash: move.txHash });
    return { status: 'held', key: row.key, reason: code };
  }
}

const sentTo = ({ prepared: { intent } }: OwnFundsSweepRow): string | null => (intent.kind === 'withdraw' ? intent.destination : null);

export type OwnFundsForgottenRun =
  | { readonly status: 'nothing_forgotten' }
  | { readonly status: 'booked'; readonly nonces: readonly string[] }
  | { readonly status: 'unexplained'; readonly withdrawals: readonly { readonly nonce: string; readonly reason: string }[] };

/**
 * A withdrawal from our account that the exchange lists and our books don't have: one sent after the minute a lost database came back to, or
 * one whose last answer was a no although it had left. It is booked from the exchange's own list, under its transaction, so it counts once
 * however often this runs. Where the exchange doesn't say where it went and no row of ours does, nothing is booked and a person is told.
 * `settled` holds the nonces that need no second look while this process runs.
 */
export async function bookForgottenSweeps(
  deps: Pick<OwnFundsSweepDeps, 'venue' | 'builder' | 'wallet' | 'store'> & {
    readonly ledger: RecipePoster & Pick<LedgerClient, 'getTxByKey'>;
    readonly settled: Set<string>;
  },
): Promise<OwnFundsForgottenRun> {
  const { venue, wallet, store, ledger, settled } = deps;
  const builder = deps.builder.trim().toLowerCase();
  if (!ADDRESS.test(builder) || wallet === null || !venue.departures) return { status: 'nothing_forgotten' };
  const venueId = venue.venue.id;
  const account: UserVenueAccount = { venueId, owner: builder, subAccount: null };
  const nonces = (await venue.departures(account)).value.flatMap(({ kind, nonce }) =>
    kind === 'withdrawal' && nonce !== undefined && !settled.has(nonce) ? [nonce] : [],
  );
  if (nonces.length === 0) return { status: 'nothing_forgotten' };
  const rows = await store.signed(venueId, nonces);
  const booked: string[] = [];
  const unexplained: { nonce: string; reason: string }[] = [];
  for (const nonce of nonces) {
    const row = rows.get(nonce);
    // An open one is settled by the sweep itself.
    if (row && row.state !== 'failed' && row.state !== 'posted') continue;
    if (row?.state !== 'posted') {
      const read = (await venue.withdrawal(account, nonce)).value;
      if (read?.status !== 'done') continue;
      const known = read.txHash && ownFundsMoveKey({ kind: 'venue-builder-account', venueId }, OWN_FUNDS_ASSET, read.txHash);
      if (!known || !(await ledger.getTxByKey(known))) {
        const destination = read.destination ?? (row ? sentTo(row) : null);
        const move =
          destination === null ? { held: 'trade.own_funds_destination_unknown' } : moveOf(venue.venue, wallet, { ...read, destination });
        if ('held' in move) {
          unexplained.push({ nonce, reason: move.held });
          continue;
        }
        const tx = await ledger.postRecipe(move.call);
        if (row) await store.update(row.key, { state: 'posted', reason: null, txHash: move.txHash, ledgerTxId: tx.id });
        booked.push(nonce);
      }
    }
    settled.add(nonce);
  }
  if (unexplained.length > 0) return { status: 'unexplained', withdrawals: unexplained };
  return booked.length > 0 ? { status: 'booked', nonces: booked } : { status: 'nothing_forgotten' };
}

/**
 * How much more our books say we hold at the exchange than lies there. Zero while a withdrawal of ours is on its way: until it is booked the
 * books are ahead. Anything else is a wrong book that no check of ours on entries can see, as its entries do balance.
 */
export async function shortAtVenue(
  deps: Pick<OwnFundsSweepDeps, 'venue' | 'builder' | 'store'> & { readonly ledger: Pick<LedgerClient, 'balance'> },
): Promise<Amount> {
  const builder = deps.builder.trim().toLowerCase();
  const { venue } = deps.venue;
  if (!ADDRESS.test(builder)) return ZERO;
  const book = -(await deps.ledger.balance(venueBuilderAccount(venue.id, OWN_FUNDS_ASSET))).amount;
  const sides = new Set([OWN_FUNDS_ASSET, withdrawalAssetOf(venue, OWN_FUNDS_ASSET)]);
  const { value } = await deps.venue.balances({ venueId: venue.id, owner: builder, subAccount: null });
  const there = value.reduce((sum, one) => (sides.has(one.asset) ? sum + one.free + one.locked : sum), ZERO);
  if (compare(book, there) <= 0 || (await deps.store.open(venue.id))) return ZERO;
  return sub(book, there);
}

function moveOf(
  venue: Pick<UserVenueDescriptor, 'id' | 'withdrawalAssets'>,
  wallet: OwnFundsWallet,
  read: UserVenueWithdrawal,
): { readonly call: PostRecipeCall; readonly txHash: string } | { readonly held: string } {
  const venueId = venue.id;
  if (read.asset !== withdrawalAssetOf(venue, OWN_FUNDS_ASSET)) return { held: 'trade.own_funds_sweep_asset_mismatch' };
  if (!read.txHash) return { held: 'trade.own_funds_sweep_tx_unreported' };
  if (!read.fee.known || !read.networkFee.known) return { held: 'trade.own_funds_sweep_fee_unknown' };
  if (read.destination !== null && read.destination !== wallet.address.toLowerCase()) {
    return { held: 'trade.own_funds_sweep_destination_mismatch' };
  }
  const network = wallet.walletId.split(':')[0]!;
  const arrived = sub(read.amount, read.networkFee.value);
  if (compare(arrived, ZERO) <= 0) return { held: 'trade.own_funds_sweep_nothing_arrived' };
  const costs = [
    ...(compare(read.fee.value, ZERO) > 0
      ? [{ kind: 'venue-withdrawal-fee' as const, paidTo: venueId, amount: formatAmount(read.fee.value) }]
      : []),
    ...(compare(read.networkFee.value, ZERO) > 0
      ? [{ kind: 'network-fee' as const, paidTo: network, amount: formatAmount(read.networkFee.value) }]
      : []),
  ];
  return {
    txHash: read.txHash,
    call: {
      recipe: 'ownFundsMove',
      input: {
        from: { kind: 'venue-builder-account', venueId },
        to: { kind: 'treasury-wallet', walletId: wallet.walletId },
        assetId: OWN_FUNDS_ASSET,
        amount: formatAmount(arrived),
        reference: read.txHash,
        costs,
      },
    },
  };
}
