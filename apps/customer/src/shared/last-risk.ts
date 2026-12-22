export type RiskAmount = { in: 'dollars'; amount: string } | { in: 'share'; percent: string };

const KEY = 'intafaced.customer.trade.last-risk.v1';
const AMOUNT = /^\d{1,12}(\.\d{1,8})?$/;

const kept = (value: unknown): value is string => typeof value === 'string' && AMOUNT.test(value) && /[1-9]/.test(value);

export function rememberRisk(risk: RiskAmount): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(risk));
  } catch {
    return;
  }
}

export function lastRisk(): RiskAmount | null {
  try {
    const read = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { in?: unknown; amount?: unknown; percent?: unknown } | null;
    if (read?.in === 'dollars' && kept(read.amount)) return { in: 'dollars', amount: read.amount };
    if (read?.in === 'share' && kept(read.percent)) return { in: 'share', percent: read.percent };
    return null;
  } catch {
    return null;
  }
}
