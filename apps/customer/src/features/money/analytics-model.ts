import { formatAmount, parseAmount } from '../../shared/money';

export type AnalyticsSplit = {
  outflow: Array<{ category: string; amount: string }>;
  moneyInDeposits: string | null;
  exact: boolean;
};

export function splitAnalytics(summary: { outflowByCategory: Readonly<Record<string, string>>; totalOutflow: string }): AnalyticsSplit {
  const entries = Object.entries(summary.outflowByCategory);
  const others = entries.filter(([category]) => category !== 'deposits');
  const bucket = summary.outflowByCategory.deposits ?? null;
  const asOutflow = (rows: typeof others) => rows.map(([category, amount]) => ({ category, amount }));
  if (bucket === null) return { outflow: asOutflow(others), moneyInDeposits: null, exact: true };
  try {
    const total = parseAmount(summary.totalOutflow);
    const sumOthers = others.reduce((sum, [, amount]) => sum + parseAmount(amount), 0n);
    const depositOutflow = total - sumOthers;
    const moneyIn = parseAmount(bucket) - depositOutflow;
    if (depositOutflow < 0n || moneyIn < 0n) throw new Error('does not reconcile');
    return {
      outflow: [...asOutflow(others), ...(depositOutflow > 0n ? [{ category: 'deposits', amount: formatAmount(depositOutflow) }] : [])],
      moneyInDeposits: formatAmount(moneyIn),
      exact: true,
    };
  } catch {
    return { outflow: asOutflow(others), moneyInDeposits: bucket, exact: false };
  }
}
