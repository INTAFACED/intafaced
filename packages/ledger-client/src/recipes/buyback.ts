import { houseFees, houseHold, rewardsEngine, orderHoldAccount, userAvailable } from '../accounts.js';
import { mulBps, sub, type Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';

export interface BuybackOrderHoldInput {
  orderId: string;
  quoteAsset: string;
  amount: Amount;
}

export interface BuybackOrderHoldReleaseInput extends BuybackOrderHoldInput {
  sequence?: number;
}

export interface BuybackTakerFillInput {
  fillId: string;
  makerId: string;
  makerOrderId: string;
  takerOrderId: string;
  baseAsset: string;
  quoteAsset: string;
  qty: Amount;
  quoteAmount: Amount;
  makerFeeBps: number;
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

function requireId(name: string, value: string | undefined): string {
  const id = value ?? '';
  if (!id.trim() || id.trim() !== id) throw new InvalidEntryError(`${name} is required, with no surrounding spaces`);
  return id;
}

export function buybackOrderHoldAccount(assetId: string, orderId: string): AccountRef {
  return houseHold(rewardsEngine(assetId).ownerId, assetId, `order:${requireId('orderId', orderId)}`);
}

export function buybackOrderHold(input: BuybackOrderHoldInput): PostRequest {
  const orderId = requireId('orderId', input.orderId);
  requireId('quoteAsset', input.quoteAsset);
  requirePositive('buyback order hold amount', input.amount);
  return {
    idempotencyKey: `order.hold.buyback:${orderId}`,
    module: 'trade',
    reason: 'order.hold.buyback',
    meta: { orderId, house: 'buyback' },
    entries: [
      credit(rewardsEngine(input.quoteAsset), input.amount),
      debit(buybackOrderHoldAccount(input.quoteAsset, orderId), input.amount),
    ],
  };
}

export function buybackOrderHoldRelease(input: BuybackOrderHoldReleaseInput): PostRequest {
  const orderId = requireId('orderId', input.orderId);
  requireId('quoteAsset', input.quoteAsset);
  requirePositive('buyback order release amount', input.amount);
  const sequence = input.sequence ?? 0;
  if (!Number.isInteger(sequence) || sequence < 0) throw new InvalidEntryError(`sequence must be a whole number, got ${sequence}`);
  return {
    idempotencyKey: `order.release.buyback:${orderId}:${sequence}`,
    module: 'trade',
    reason: 'order.hold.buyback.released',
    meta: { orderId, house: 'buyback' },
    entries: [
      credit(buybackOrderHoldAccount(input.quoteAsset, orderId), input.amount),
      debit(rewardsEngine(input.quoteAsset), input.amount),
    ],
  };
}

export function buybackTakerFill(input: BuybackTakerFillInput): PostRequest {
  const fillId = requireId('fillId', input.fillId);
  const makerId = requireId('makerId', input.makerId);
  const makerOrderId = requireId('makerOrderId', input.makerOrderId);
  const takerOrderId = requireId('takerOrderId', input.takerOrderId);
  requireId('baseAsset', input.baseAsset);
  requireId('quoteAsset', input.quoteAsset);
  requirePositive('fill qty', input.qty);
  requirePositive('fill quote amount', input.quoteAmount);
  if (!Number.isInteger(input.makerFeeBps) || input.makerFeeBps < 0) {
    throw new InvalidEntryError(`makerFeeBps must be a whole number of bps, got ${input.makerFeeBps}`);
  }
  if (input.baseAsset === input.quoteAsset) throw new InvalidEntryError('A buyback fill needs two different assets');

  const makerFee = mulBps(input.quoteAmount, input.makerFeeBps);
  const makerReceives = sub(input.quoteAmount, makerFee);
  if (makerReceives <= 0n) throw new InvalidEntryError('Fee exceeds fill value — check fee bps configuration');

  return {
    idempotencyKey: `trade.fill.buyback:${fillId}`,
    module: 'trade',
    reason: 'trade.fill.buyback',
    meta: {
      fillId,
      takerSide: 'buy',
      makerFeeBps: input.makerFeeBps,
      takerFeeBps: 0,
      makerOrderId,
      takerOrderId,
      house: 'buyback',
    },
    entries: [
      credit(buybackOrderHoldAccount(input.quoteAsset, takerOrderId), input.quoteAmount),
      debit(userAvailable(makerId, input.quoteAsset), makerReceives),
      ...(makerFee > 0n ? [debit(houseFees('trade', input.quoteAsset), makerFee)] : []),
      credit(orderHoldAccount(makerId, input.baseAsset, makerOrderId), input.qty),
      debit(rewardsEngine(input.baseAsset), input.qty),
    ],
  };
}
