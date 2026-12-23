import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { breakevenAt } from '@intafaced/venue-contracts';

export interface BreakevenInput {
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly openingFees: Amount;
  readonly closeFeeBps: Amount;
  readonly tick: Amount;
}

export interface Breakeven {
  readonly exact: Amount;
  readonly price: Amount;
}

export function feeAdjustedBreakeven({ tick, ...input }: BreakevenInput): Breakeven {
  const exact = breakevenAt(input);
  const price = parseAmount(onVenuePriceRule(formatAmount(exact), formatAmount(tick), input.side === 'long' ? 'up' : 'down'));
  return { exact, price };
}
