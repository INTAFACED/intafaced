import type { Amount } from '../money.js';
import { formatAmount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError, LedgerError, isValidOwnerId } from '../types.js';
import { chargeReceivable, houseFees } from '../accounts.js';
import { ownFundsPlaceAccount, type OwnFundsPlace } from './own-funds.js';

const KEY_MAX = 200;

const MODULE_ID = /^[a-z0-9][a-z0-9_-]*$/;
const REF = /^[^\s:]+$/;

export const CHARGE_PRICE_UNSET_CODE = 'ledger.charge_price_unset';

export class ChargePriceUnsetError extends LedgerError {
  constructor(readonly module: string) {
    super(
      `A charge for ${module} cannot be earned while its price is unset. The price is the owner's number; it has no default, so ` +
        'every charge is refused until it is set.',
      CHARGE_PRICE_UNSET_CODE,
    );
    this.name = 'ChargePriceUnsetError';
  }
}

export interface ChargePrice {
  readonly perUnit?: Amount | null;
}

export const CHARGE_PRICE_UNSET: ChargePrice = Object.freeze({ perUnit: null });

function requireModule(module: unknown): string {
  if (typeof module !== 'string' || !MODULE_ID.test(module)) throw new InvalidEntryError('module must be a lower-case module id');
  return module;
}

function requireRef(name: string, value: unknown): string {
  if (typeof value !== 'string' || !REF.test(value)) throw new InvalidEntryError(`${name} must be an id with no spaces or colons`);
  return value;
}

function requireAsset(assetId: unknown): string {
  if (typeof assetId !== 'string' || !assetId.trim() || assetId.trim() !== assetId) {
    throw new InvalidEntryError('assetId is required, with no surrounding spaces');
  }
  return assetId;
}

function requireUser(userId: unknown): string {
  if (typeof userId !== 'string' || !isValidOwnerId('user', userId)) {
    throw new InvalidEntryError("userId must be the customer's id as stored (a lowercase UUID)");
  }
  return userId;
}

function requireKey(key: string): string {
  if (key.length > KEY_MAX) throw new InvalidEntryError(`the post key would be longer than ${KEY_MAX} characters`);
  return key;
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

export function chargeReceivableAccount(module: string, userId: string, assetId: string): AccountRef {
  return chargeReceivable(requireModule(module), requireUser(userId), requireAsset(assetId));
}

export function earnedChargeKey(module: string, saleId: string): string {
  return `charge:earned:${module}:${saleId}`;
}

export interface ChargeEarnInput {
  readonly module: string;
  readonly saleId: string;
  readonly userId: string;
  readonly assetId: string;
  readonly price: ChargePrice;
  readonly units: bigint;
  readonly memberUserId?: string;
}

export function chargeEarn(input: ChargeEarnInput): PostRequest {
  const module = requireModule(input.module);
  const saleId = requireRef('saleId', input.saleId);
  const userId = requireUser(input.userId);
  const assetId = requireAsset(input.assetId);
  if (typeof input.units !== 'bigint' || input.units < 1n) throw new InvalidEntryError('units must be a whole number, at least one');

  const perUnit = input.price?.perUnit ?? null;
  if (perUnit === null) throw new ChargePriceUnsetError(module);
  if (typeof perUnit !== 'bigint' || perUnit < 0n) throw new InvalidEntryError('the price must be an amount, zero or more');
  const amount = perUnit * input.units;
  if (amount === 0n) throw new InvalidEntryError('a charge must be above zero; a free sale posts nothing');

  const member = input.memberUserId === undefined ? null : requireUser(input.memberUserId);

  return {
    idempotencyKey: requireKey(earnedChargeKey(module, saleId)),
    module,
    reason: 'charge.earned',
    meta: { saleId, userId, perUnit: formatAmount(perUnit), units: input.units.toString(), ...(member ? { memberUserId: member } : {}) },
    entries: [debit(houseFees(module, assetId), amount), credit(chargeReceivableAccount(module, userId, assetId), amount)],
  };
}

export interface ChargeCollectInput {
  readonly module: string;
  readonly userId: string;
  readonly to: OwnFundsPlace;
  readonly paymentId: string;
  readonly assetId: string;
  readonly amount: Amount;
}

export function chargeCollect(input: ChargeCollectInput): PostRequest {
  const module = requireModule(input.module);
  const userId = requireUser(input.userId);
  const assetId = requireAsset(input.assetId);
  const paymentId = requireRef('paymentId', input.paymentId);
  if (paymentId.length > 128) throw new InvalidEntryError('paymentId must be at most 128 characters');
  if (typeof input.amount !== 'bigint' || input.amount <= 0n) throw new InvalidEntryError('a collected charge must be above zero');
  const place = ownFundsPlaceAccount(input.to, assetId);
  return {
    idempotencyKey: requireKey(`charge:collected:${place.ownerId}:${assetId}:${paymentId}`),
    module,
    reason: 'charge.collected',
    meta: { userId, to: place.ownerId, paymentId },
    entries: [debit(chargeReceivableAccount(module, userId, assetId), input.amount), credit(place, input.amount)],
  };
}
