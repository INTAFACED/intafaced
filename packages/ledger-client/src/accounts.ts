import type { AccountRef } from './types.js';

export function userAvailable(userId: string, assetId: string): AccountRef {
  return { ownerType: 'user', ownerId: userId, assetId, kind: 'available' };
}

export function userHold(userId: string, assetId: string, purpose: string): AccountRef {
  if (!purpose?.trim()) throw new Error('userHold requires a purpose (P0-3) — e.g. `order:<id>` or `withdraw:<id>`');
  return { ownerType: 'user', ownerId: userId, assetId, kind: 'hold', purpose: purpose.trim() };
}

export function orderHoldAccount(userId: string, assetId: string, orderId: string): AccountRef {
  return userHold(userId, assetId, `order:${orderId}`);
}

export function withdrawalHoldAccount(userId: string, assetId: string, withdrawalId: string): AccountRef {
  return userHold(userId, assetId, `withdraw:${withdrawalId}`);
}

export function userEscrow(userId: string, assetId: string, purpose: string): AccountRef {
  if (!purpose?.trim()) throw new Error('userEscrow requires a purpose (L3-4) — e.g. `trade:<id>`');
  return { ownerType: 'user', ownerId: userId, assetId, kind: 'escrow', purpose: purpose.trim() };
}

export function tradeEscrowAccount(sellerId: string, assetId: string, tradeId: string): AccountRef {
  return userEscrow(sellerId, assetId, `trade:${tradeId}`);
}

export function userStake(userId: string, assetId: string, purpose: string): AccountRef {
  if (!purpose?.trim()) throw new Error('userStake requires a purpose (L1/L3-5) — e.g. `token:stake:<id>` or `bank:earn:<id>`');
  return { ownerType: 'user', ownerId: userId, assetId, kind: 'stake', purpose: purpose.trim() };
}

export function tokenStakeAccount(userId: string, assetId: string, stakeId: string): AccountRef {
  return userStake(userId, assetId, `token:stake:${stakeId}`);
}

export function earnStakeAccount(userId: string, assetId: string, positionId: string): AccountRef {
  return userStake(userId, assetId, `bank:earn:${positionId}`);
}

export function userCollateral(userId: string, assetId: string, purpose: string): AccountRef {
  if (!purpose?.trim()) throw new Error('userCollateral requires a purpose (P0-3) — e.g. `loan:<id>` or `position:<id>`');
  return { ownerType: 'user', ownerId: userId, assetId, kind: 'collateral', purpose: purpose.trim() };
}

export function loanCollateralAccount(userId: string, assetId: string, loanId: string): AccountRef {
  return userCollateral(userId, assetId, `loan:${loanId}`);
}

export function positionCollateralAccount(userId: string, assetId: string, positionId: string): AccountRef {
  return userCollateral(userId, assetId, `position:${positionId}`);
}

export function loanReserve(assetId: string): AccountRef {
  return moduleAccount('bank', 'loan-reserve', assetId);
}

export function subAccountAvailable(subAccountId: string, assetId: string): AccountRef {
  return { ownerType: 'subaccount', ownerId: subAccountId, assetId, kind: 'available' };
}

export function subAccountHold(subAccountId: string, assetId: string, purpose: string): AccountRef {
  if (!purpose?.trim()) {
    throw new Error('subAccountHold requires a purpose (P0-3) — e.g. `business-approval:<id>`');
  }
  return {
    ownerType: 'subaccount',
    ownerId: subAccountId,
    assetId,
    kind: 'hold',
    purpose: purpose.trim(),
  };
}

export function subAccountCollateral(subAccountId: string, assetId: string, purpose: string): AccountRef {
  if (!purpose?.trim()) {
    throw new Error('subAccountCollateral requires a purpose (P0-3) — e.g. `position:<id>`');
  }
  return {
    ownerType: 'subaccount',
    ownerId: subAccountId,
    assetId,
    kind: 'collateral',
    purpose: purpose.trim(),
  };
}

export function subAccountPositionCollateral(subAccountId: string, assetId: string, positionId: string): AccountRef {
  return subAccountCollateral(subAccountId, assetId, `position:${positionId}`);
}

export function futuresOrderMarginAccount(userId: string, assetId: string, orderId: string): AccountRef {
  return userHold(userId, assetId, `futures-order:${orderId}`);
}

export function subAccountFuturesOrderMargin(subAccountId: string, assetId: string, orderId: string): AccountRef {
  return subAccountHold(subAccountId, assetId, `futures-order:${orderId}`);
}

export function houseFees(module: string, assetId: string): AccountRef {
  return { ownerType: 'house', ownerId: `fees:${module}`, assetId, kind: 'available' };
}

export function insuranceFund(assetId: string): AccountRef {
  return { ownerType: 'house', ownerId: 'insurance-fund', assetId, kind: 'available' };
}

export function futuresLossSink(assetId: string): AccountRef {
  return { ownerType: 'house', ownerId: 'futures-loss', assetId, kind: 'available' };
}

export function rewardsEngine(assetId: string): AccountRef {
  return { ownerType: 'house', ownerId: 'rewards-engine', assetId, kind: 'available' };
}

export function burnAccount(assetId: string): AccountRef {
  return { ownerType: 'house', ownerId: 'burn', assetId, kind: 'available' };
}

export function marketMaker(assetId: string): AccountRef {
  return { ownerType: 'house', ownerId: 'market-maker', assetId, kind: 'available' };
}

export function houseHold(ownerId: string, assetId: string, purpose: string): AccountRef {
  if (!purpose?.trim()) throw new Error('houseHold requires a purpose — e.g. `order:<id>`');
  return { ownerType: 'house', ownerId, assetId, kind: 'hold', purpose: purpose.trim() };
}

export function marketMakerOrderHoldAccount(assetId: string, orderId: string): AccountRef {
  return houseHold('market-maker', assetId, `order:${orderId}`);
}

export function moduleAccount(module: string, purpose: string, assetId: string): AccountRef {
  return { ownerType: 'module', ownerId: `${module}:${purpose}`, assetId, kind: 'available' };
}

export function merchantClearing(merchantId: string, assetId: string): AccountRef {
  return { ownerType: 'module', ownerId: `pay:clearing:${merchantId}`, assetId, kind: 'available' };
}

export function merchantProceeds(merchantId: string, assetId: string): AccountRef {
  return { ownerType: 'module', ownerId: `pay:proceeds:${merchantId}`, assetId, kind: 'available' };
}

export function merchantProceedsPayoutHold(merchantId: string, assetId: string, withdrawalId: string): AccountRef {
  if (!withdrawalId?.trim()) throw new Error('merchantProceedsPayoutHold requires a withdrawalId — e.g. `<settlementId>:<attempt>`');
  return {
    ownerType: 'module',
    ownerId: `pay:proceeds:${merchantId}`,
    assetId,
    kind: 'hold',
    purpose: `payout:${withdrawalId.trim()}`,
  };
}

export function merchantClearingHold(merchantId: string, assetId: string, conversionId: string): AccountRef {
  if (!conversionId?.trim()) throw new Error('merchantClearingHold requires a conversion id');
  return {
    ownerType: 'module',
    ownerId: `pay:clearing:${merchantId}`,
    assetId,
    kind: 'hold',
    purpose: `conversion:${conversionId.trim()}`,
  };
}

export function conversionInventory(assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: 'pay:fx-inventory', assetId, kind: 'available' };
}

export function earnPoolReserve(poolId: string, assetId: string): AccountRef {
  return moduleAccount('bank', `earn:${poolId}`, assetId);
}

export function railBoundary(rail: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `rail:${rail}`, assetId, kind: 'available' };
}

export function mintBoundary(assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: 'mint', assetId, kind: 'available' };
}

export function bridgeBoundary(chain: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `bridge:${chain}`, assetId, kind: 'available' };
}

export function venueBoundary(venue: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `venue:${venue}`, assetId, kind: 'available' };
}

export function venueBuilderFeeReceivable(venueId: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `venue-builder-fee:${venueId}`, assetId, kind: 'available' };
}

export function venueBuilderAccount(venueId: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `venue-builder-account:${venueId}`, assetId, kind: 'available' };
}

export function partnerReserve(partnerId: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `partner-reserve:${partnerId}`, assetId, kind: 'available' };
}

export function treasuryWallet(walletId: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `treasury-wallet:${walletId}`, assetId, kind: 'available' };
}

export const OWN_FUNDS_COST_PREFIX = 'own-funds-cost:';

export function ownFundsCostAccount(kind: 'venue-withdrawal-fee' | 'network-fee', paidTo: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `${OWN_FUNDS_COST_PREFIX}${kind}:${paidTo}`, assetId, kind: 'available' };
}

export const OWN_FUNDS_PLACE_PREFIXES = ['venue-builder-account:', 'partner-reserve:', 'treasury-wallet:'] as const;

export function isOwnFundsPlace(ref: Pick<AccountRef, 'ownerType' | 'ownerId'>): boolean {
  return ref.ownerType === 'treasury' && OWN_FUNDS_PLACE_PREFIXES.some((p) => ref.ownerId.startsWith(p));
}

export const CHARGE_RECEIVABLE_PREFIX = 'charge-receivable:';

export function chargeReceivable(module: string, userId: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `${CHARGE_RECEIVABLE_PREFIX}${module}.${userId}`, assetId, kind: 'available' };
}

export function isChargeReceivable(ref: Pick<AccountRef, 'ownerType' | 'ownerId'>): boolean {
  return ref.ownerType === 'treasury' && ref.ownerId.startsWith(CHARGE_RECEIVABLE_PREFIX);
}

export const PARTNER_FEE_RECEIVABLE_PREFIX = 'partner-fee-receivable:';

export function partnerFeeReceivable(partnerId: string, assetId: string): AccountRef {
  return { ownerType: 'treasury', ownerId: `${PARTNER_FEE_RECEIVABLE_PREFIX}${partnerId}`, assetId, kind: 'available' };
}

export function isPartnerFeeReceivable(ref: Pick<AccountRef, 'ownerType' | 'ownerId'>): boolean {
  return ref.ownerType === 'treasury' && ref.ownerId.startsWith(PARTNER_FEE_RECEIVABLE_PREFIX);
}

function heldAsNegative(ref: Pick<AccountRef, 'ownerType' | 'ownerId'>): boolean {
  return isOwnFundsPlace(ref) || isChargeReceivable(ref) || isPartnerFeeReceivable(ref);
}

export function balanceAllowed(ref: Pick<AccountRef, 'ownerType' | 'ownerId'>, next: bigint): boolean {
  if (heldAsNegative(ref)) return next <= 0n;
  return next >= 0n || ref.ownerType === 'treasury';
}

export function heldForRefusal(ref: Pick<AccountRef, 'ownerType' | 'ownerId'>, balance: bigint): bigint {
  return heldAsNegative(ref) ? -balance : balance;
}
