import { LedgerError, formatAmount, venueBuilderAccount, type Amount, type LedgerClient } from '@intafaced/ledger-client';
import type { PostRecipeCall, RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { compare, min, sub, ZERO } from '@intafaced/ledger-client/money';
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
  const amount = sub(held, deps.float);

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
  const move = moveOf(deps.venue.venue, wallet, read);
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
