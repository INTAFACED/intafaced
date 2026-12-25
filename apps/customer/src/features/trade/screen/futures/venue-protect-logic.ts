import { formatAmount, parseAmount } from '../../../../shared/money';
import type { ProtectionKind, ProtectionRequest, ProtectionSource, VenuePosition } from '../../venue-api';

export const PROTECTION_FIELDS: Readonly<Record<ProtectionKind, readonly ('triggerPrice' | 'limitPrice' | 'trailingDistance')[]>> = {
  take_profit: ['triggerPrice'],
  take_profit_limit: ['triggerPrice', 'limitPrice'],
  stop_loss: ['triggerPrice'],
  stop_market: ['triggerPrice'],
  stop_limit: ['triggerPrice', 'limitPrice'],
  trailing_stop: ['trailingDistance'],
};

export function whereItRests(
  kind: ProtectionKind,
  source: ProtectionSource,
  triggerSources: readonly string[] | undefined,
): 'venue' | 'engine' | 'none' {
  if (kind !== 'trailing_stop' && (triggerSources ?? []).includes(source)) return 'venue';
  if ((kind === 'stop_market' || kind === 'trailing_stop') && (source === 'mark' || source === 'index')) return 'engine';
  return 'none';
}

export function stopKindOn({ triggerSources }: { readonly triggerSources?: readonly string[] | undefined }): ProtectionKind {
  return whereItRests('stop_loss', 'mark', triggerSources) === 'none' ? 'stop_market' : 'stop_loss';
}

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

const PROTECTION_LEG: Readonly<Record<ProtectionKind, 'take_profit' | 'stop_loss' | null>> = {
  take_profit: 'take_profit',
  take_profit_limit: 'take_profit',
  stop_loss: 'stop_loss',
  stop_market: 'stop_loss',
  stop_limit: 'stop_loss',
  trailing_stop: null,
};

export type ExitToJudge = {
  readonly kind: ProtectionKind;
  readonly side: 'buy' | 'sell';
  readonly triggerSource: string;
  readonly triggerPrice?: string | null;
};

export function firesAtOnce({ kind, side, triggerSource, triggerPrice }: ExitToJudge, mark: string | null): 'above' | 'below' | null {
  const leg = PROTECTION_LEG[kind];
  if (leg === null || !triggerPrice || mark === null || triggerSource !== 'mark') return null;
  const entry = side === 'sell' ? 'buy' : 'sell';
  if (!exitWrongSide(entry, leg, triggerPrice, mark)) return null;
  return (leg === 'take_profit') === (entry === 'buy') ? 'above' : 'below';
}

/** Where a stop stands from the moment it rests, or null for a target. One that trails starts its distance from the mark. */
export function stopStandsAt(
  { kind, triggerPrice, trailingDistance }: Pick<ProtectionRequest, 'kind' | 'triggerPrice' | 'trailingDistance'>,
  position: Pick<VenuePosition, 'side' | 'markPrice'> | null,
): string | null {
  if (PROTECTION_LEG[kind] === 'stop_loss') return triggerPrice ?? null;
  if (kind !== 'trailing_stop' || !trailingDistance || position === null) return null;
  const [mark, distance] = [parseAmount(position.markPrice), parseAmount(trailingDistance)];
  return formatAmount(position.side === 'long' ? mark - distance : mark + distance);
}

export type Coverage = { whole: true } | { whole: false; covers: string; of: string; rest: string };

export function coverage(quantity: string, positionSize: string): Coverage | null {
  let q: bigint;
  let size: bigint;
  try {
    q = parseAmount(quantity.trim());
    size = parseAmount(positionSize);
  } catch {
    return null;
  }
  if (q <= 0n || size <= 0n) return null;
  if (q >= size) return { whole: true };
  return { whole: false, covers: formatAmount(q), of: formatAmount(size), rest: formatAmount(size - q) };
}

export const sizeToClose = (typed: string | null, positionSize: string | null): string => typed ?? positionSize ?? '';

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

export function movedSize(quantity: string, positionSize: string | null): string {
  if (positionSize === null) return quantity;
  try {
    const size = parseAmount(positionSize);
    return size > 0n && size < parseAmount(quantity) ? positionSize : quantity;
  } catch {
    return quantity;
  }
}
