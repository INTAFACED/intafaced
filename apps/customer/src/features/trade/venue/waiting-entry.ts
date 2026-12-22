import { triggerFiresAbove } from '@intafaced/venue-contracts';
import { parseAmount } from '../../../shared/money';
import { canonicalDecimal, type OrderIntent, type VenueOrder } from '../venue-api';

export const ENTRY_KINDS = ['breakout', 'touch'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const isEntryKind = (x: unknown): x is EntryKind => ENTRY_KINDS.some((kind) => kind === x);

export interface WaitingEntry {
  readonly kind: EntryKind;
  readonly price: string;
}

type Side = 'buy' | 'sell';

const ROLE = { breakout: 'stop_loss', touch: 'take_profit' } as const;

function positive(text: string): bigint | null {
  try {
    const value = parseAmount(text.trim());
    return value > 0n ? value : null;
  } catch {
    return null;
  }
}

/** External: On a spot market nothing is reduce-only, and a stop there still sells what is held: the venue names it a stop, not the trader's own entry. */
export function entryKindOf(order: Pick<VenueOrder, 'trigger' | 'reduceOnly' | 'origin'>): EntryKind | null {
  if (!order.trigger || order.reduceOnly || order.origin !== 'user') return null;
  return order.trigger.role === 'stop_loss' ? 'breakout' : 'touch';
}

export function entryAsked(intent: Pick<OrderIntent, 'trigger' | 'reduceOnly'>): WaitingEntry | null {
  if (!intent.trigger || intent.reduceOnly) return null;
  return { kind: intent.trigger.role === 'stop_loss' ? 'breakout' : 'touch', price: intent.trigger.price };
}

export function triggerOf({ kind, price }: WaitingEntry): NonNullable<OrderIntent['trigger']> {
  return { price: canonicalDecimal(price), source: 'mark', role: ROLE[kind] };
}

export const waitsAbove = (side: Side, kind: EntryKind): boolean => triggerFiresAbove(side, ROLE[kind]);

export function firesNow(side: Side, { kind, price }: WaitingEntry, mark: string): boolean {
  const at = positive(price);
  const now = positive(mark);
  if (at === null || now === null) return false;
  return waitsAbove(side, kind) ? now >= at : now <= at;
}

export function kindThatWaits(side: Side, price: string, mark: string): EntryKind | null {
  return ENTRY_KINDS.find((kind) => !firesNow(side, { kind, price }, mark)) ?? null;
}

export function bookAtTrigger(price: string): { readonly bid: string | null; readonly ask: string | null } {
  const at = positive(price) === null ? null : price.trim();
  return { bid: at, ask: at };
}
