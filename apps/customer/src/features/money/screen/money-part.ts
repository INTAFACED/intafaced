export type MoneyPart = 'trading' | 'wallet';
export type MovePart = 'assets' | 'partner';

export function moneyPart(search: string): MoneyPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return at === 'wallet' || at === 'trading' ? at : undefined;
}

export function movePart(search: string): MovePart | undefined {
  const at = new URLSearchParams(search).get('at');
  return at === 'assets' || at === 'partner' ? at : undefined;
}

export function moveOpensAt(at: MovePart | undefined, addMoneyOff: boolean): MovePart | 'form' {
  if (at === 'partner' && addMoneyOff) return 'form';
  return at ?? 'form';
}
