import type { Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { isOwnFundsPlace, ownFundsCostAccount, partnerReserve, treasuryWallet, venueBuilderAccount } from '../accounts.js';

export const OWN_FUNDS_MODULE = 'treasury';

export type OwnFundsPlace =
  | { readonly kind: 'venue-builder-account'; readonly venueId: string }
  | { readonly kind: 'partner-reserve'; readonly partnerId: string }
  | { readonly kind: 'treasury-wallet'; readonly walletId: string };

export interface OwnFundsMoveInput {
  readonly from: OwnFundsPlace;
  readonly to: OwnFundsPlace;
  readonly assetId: string;
  readonly amount: Amount;
  readonly reference: string;
  readonly costs?: readonly OwnFundsMoveCost[];
}

export interface OwnFundsMoveCost {
  readonly kind: 'venue-withdrawal-fee' | 'network-fee';
  readonly paidTo: string;
  readonly amount: Amount;
}

const PLACE_ID = /^[a-z0-9][a-z0-9:_-]*$/;
const REFERENCE = /^[^\s]+$/;

export function ownFundsPlaceAccount(place: OwnFundsPlace, assetId: string): AccountRef {
  const id = place.kind === 'venue-builder-account' ? place.venueId : place.kind === 'partner-reserve' ? place.partnerId : place.walletId;
  if (!PLACE_ID.test(id)) throw new InvalidEntryError(`${place.kind} needs a lower-case id, got ${JSON.stringify(id)}`);
  const account =
    place.kind === 'venue-builder-account'
      ? venueBuilderAccount(id, assetId)
      : place.kind === 'partner-reserve'
        ? partnerReserve(id, assetId)
        : treasuryWallet(id, assetId);
  if (!isOwnFundsPlace(account)) throw new InvalidEntryError(`${place.kind} is not an own-funds place`);
  return account;
}

export function ownFundsMoveKey(from: OwnFundsPlace, assetId: string, reference: string): string {
  return `own-funds-move:${ownFundsPlaceAccount(from, assetId).ownerId}:${assetId}:${reference}`;
}

export function ownFundsMove(input: OwnFundsMoveInput): PostRequest {
  if (!input.assetId?.trim() || input.assetId.trim() !== input.assetId) {
    throw new InvalidEntryError('assetId is required, with no surrounding spaces');
  }
  if (typeof input.amount !== 'bigint' || input.amount <= 0n) throw new InvalidEntryError('an own-funds move must be above zero');
  if (!REFERENCE.test(input.reference ?? '')) {
    throw new InvalidEntryError('reference must be the chain transaction or the partner statement line, with no spaces');
  }
  const from = ownFundsPlaceAccount(input.from, input.assetId);
  const to = ownFundsPlaceAccount(input.to, input.assetId);
  if (from.ownerId === to.ownerId) throw new InvalidEntryError('an own-funds move needs two different places');
  const costs = input.costs ?? [];
  const seen = new Set<string>();
  let costTotal = 0n;
  const costEntries: EntryInput[] = costs.map((cost) => {
    if (cost.kind !== 'venue-withdrawal-fee' && cost.kind !== 'network-fee') {
      throw new InvalidEntryError('a cost is a venue-withdrawal-fee or a network-fee');
    }
    if (!PLACE_ID.test(cost.paidTo ?? '')) throw new InvalidEntryError('a cost names who was paid, in lower case with no spaces');
    if (typeof cost.amount !== 'bigint' || cost.amount <= 0n)
      throw new InvalidEntryError('a cost must be above zero; leave out one that is zero');
    const name = `${cost.kind}:${cost.paidTo}`;
    if (seen.has(name)) throw new InvalidEntryError(`a move names each cost once (${name} twice)`);
    seen.add(name);
    costTotal += cost.amount;
    return { account: ownFundsCostAccount(cost.kind, cost.paidTo, input.assetId), direction: 'credit', amount: cost.amount };
  });
  const entries: EntryInput[] = [
    { account: from, direction: 'debit', amount: input.amount + costTotal },
    { account: to, direction: 'credit', amount: input.amount },
    ...costEntries,
  ];
  return {
    idempotencyKey: ownFundsMoveKey(input.from, input.assetId, input.reference),
    module: OWN_FUNDS_MODULE,
    reason: 'treasury.own_funds.moved',
    meta: {
      from: from.ownerId,
      to: to.ownerId,
      reference: input.reference,
      ...(costs.length > 0 ? { costs: costs.map((c) => ({ kind: c.kind, paidTo: c.paidTo, amount: c.amount.toString() })) } : {}),
    },
    entries,
  };
}
