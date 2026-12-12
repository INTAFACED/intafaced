export type MoneyPart = 'trading';

export function moneyPart(search: string): MoneyPart | undefined {
  return new URLSearchParams(search).get('at') === 'trading' ? 'trading' : undefined;
}
