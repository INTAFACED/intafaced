export type MoneyPart = 'trading';
export type MovePart = 'assets';

export function moneyPart(search: string): MoneyPart | undefined {
  return new URLSearchParams(search).get('at') === 'trading' ? 'trading' : undefined;
}

export function movePart(search: string): MovePart | undefined {
  return new URLSearchParams(search).get('at') === 'assets' ? 'assets' : undefined;
}
