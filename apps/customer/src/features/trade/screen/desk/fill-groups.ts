import type { Trade } from '@intafaced/exchange-contract/schemas';
import { div } from '@intafaced/money-math';
import { formatAmount, parseAmount } from '../../../../shared/money';

export interface FillGroup {
  readonly order: string | null;
  readonly fills: readonly Trade[];
  readonly amount: string;
  readonly cost: string;
  readonly average: string | null;
  readonly fee: { readonly cost: string; readonly currency: string } | null;
  readonly rebate: { readonly cost: string; readonly currency: string } | null;
}

function oneCoinTotal(amounts: readonly { cost: string; currency: string }[]): { cost: string; currency: string } | null {
  const currency = amounts[0]?.currency;
  if (currency === undefined || !amounts.every((one) => one.currency === currency)) return null;
  return { cost: formatAmount(amounts.reduce((sum, one) => sum + parseAmount(one.cost), 0n)), currency };
}

export function groupFillsByOrder(rows: readonly Trade[]): FillGroup[] {
  const newest = [...rows].sort((a, b) => b.timestamp - a.timestamp);
  const byOrder = new Map<string, Trade[]>();
  const groups: Trade[][] = [];
  for (const fill of newest) {
    const known = fill.order ? byOrder.get(fill.order) : undefined;
    if (known) {
      known.push(fill);
      continue;
    }
    const group = [fill];
    if (fill.order) byOrder.set(fill.order, group);
    groups.push(group);
  }
  return groups.map((fills) => {
    const amount = fills.reduce((sum, fill) => sum + parseAmount(fill.amount), 0n);
    const cost = fills.reduce((sum, fill) => sum + parseAmount(fill.cost), 0n);
    const fee = oneCoinTotal(fills.flatMap((fill) => (fill.fee ? [fill.fee] : [])));
    const rebate = oneCoinTotal(fills.flatMap((fill) => (fill.rebate ? [fill.rebate] : [])));
    return {
      order: fills[0]!.order,
      fills,
      amount: formatAmount(amount),
      cost: formatAmount(cost),
      average: amount > 0n ? formatAmount(div(cost, amount, 'half-up')) : null,
      fee,
      rebate,
    };
  });
}
