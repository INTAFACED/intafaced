import { formatAmount, parseAmount } from '../../../../shared/money';

export function exitSource(triggerSources: readonly ('mark' | 'last')[] | undefined): 'mark' | 'last' | null {
  const sources = triggerSources ?? [];
  return sources.includes('mark') ? 'mark' : (sources[0] ?? null);
}

export function limitRests(side: 'buy' | 'sell', timeInForce: 'GTC' | 'IOC' | 'ALO', price: string, meets: string | null): boolean {
  if (timeInForce !== 'GTC') return timeInForce === 'ALO';
  if (meets === null) return true;
  return side === 'buy' ? parseAmount(price) < parseAmount(meets) : parseAmount(price) > parseAmount(meets);
}

export function exitWrongSide(entry: 'buy' | 'sell', leg: 'take_profit' | 'stop_loss', price: string, against: string): boolean {
  let at: bigint;
  let now: bigint;
  try {
    at = parseAmount(price);
    now = parseAmount(against);
  } catch {
    return false;
  }
  const above = (leg === 'take_profit') === (entry === 'buy');
  return above ? at <= now : at >= now;
}

export const closingSide = (side: 'long' | 'short'): 'buy' | 'sell' => (side === 'long' ? 'sell' : 'buy');

export function canonical(value: string): string {
  try {
    return formatAmount(parseAmount(value.trim()));
  } catch {
    return value;
  }
}

export function protectionClientId(now: number, counter: number): string {
  return `p-${now.toString(36)}${counter.toString(36)}`;
}
