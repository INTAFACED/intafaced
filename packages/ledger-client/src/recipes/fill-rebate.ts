import { mulBps, type Amount } from '../money.js';
import type { EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { houseFees, userAvailable } from '../accounts.js';
import type { TradeFillInput } from './index.js';

export interface TradeFillMakerRebateInput extends TradeFillInput {
  makerRebateBps: number;
}

export interface MakerRebate {
  readonly assetId: string;
  readonly amount: Amount;
}

type RebateAccount = ReturnType<typeof houseFees> | ReturnType<typeof userAvailable>;
const debit = (account: RebateAccount, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: RebateAccount, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requireBps(label: string, bps: number): void {
  if (!Number.isInteger(bps) || bps < 0) throw new InvalidEntryError(`${label} must be a whole number of bps, got ${bps}`);
}

export function makerRebateFor(input: TradeFillMakerRebateInput): MakerRebate {
  requireBps('makerRebateBps', input.makerRebateBps);
  requireBps('takerFeeBps', input.takerFeeBps);
  requireBps('makerFeeBps', input.makerFeeBps);
  if (input.makerRebateBps === 0) throw new InvalidEntryError('A maker rebate of 0 bps is no rebate');
  if (input.makerFeeBps !== 0) throw new InvalidEntryError('A maker rebate needs a maker fee of 0 bps');
  if (input.makerRebateBps >= input.takerFeeBps) {
    throw new InvalidEntryError('A maker rebate must be below the taker fee on the same fill');
  }
  if (input.qty <= 0n || input.quoteAmount <= 0n) throw new InvalidEntryError('fill qty and quote amount must be positive');
  const takerBuys = input.takerSide === 'buy';
  return {
    assetId: takerBuys ? input.baseAsset : input.quoteAsset,
    amount: mulBps(takerBuys ? input.qty : input.quoteAmount, input.makerRebateBps, 'floor'),
  };
}

export function tradeFillMakerRebate(input: TradeFillMakerRebateInput): PostRequest {
  const fillId = input.fillId ?? '';
  if (!fillId.trim() || fillId.trim() !== fillId) throw new InvalidEntryError('fillId is required, with no surrounding spaces');
  if (!input.makerId?.trim()) throw new InvalidEntryError('makerId is required');
  const rebate = makerRebateFor(input);
  if (rebate.amount <= 0n) throw new InvalidEntryError('This maker rebate rounds to nothing on this fill; post none');

  return {
    idempotencyKey: `trade.fill.rebate:${fillId}`,
    module: 'trade',
    reason: 'trade.fill.rebate',
    meta: {
      fillId,
      makerOrderId: input.makerOrderId,
      makerRebateBps: input.makerRebateBps,
      takerFeeBps: input.takerFeeBps,
      makerRebate: rebate.amount.toString(),
    },
    entries: [
      credit(houseFees('trade', rebate.assetId), rebate.amount),
      debit(userAvailable(input.makerId, rebate.assetId), rebate.amount),
    ],
  };
}
