import type { Dec, Draft, Live, MarketId, Plug, Refused, Side } from '../../../plug';
import { useFeed, usePlug, val } from '../core';

/**
 * A trade somebody shared, as the app's engine reads it from the exchange's own record (`plug/shared.ts` there; this is the part the desk uses).
 * The practice engine beside this desk has no such record, so there the example further down stands in.
 */
export interface OnRecord {
  market: MarketId;
  side: Side;
  onRecord: boolean;
  openedAt: number | null;
  closedAt: number | null;
  size: Dec | null;
  entry: Dec;
  exit: Dec | null;
  result: Dec | null;
  afterFees: boolean;
  since: { added: Dec | null; closed: Dec | null; at: number } | null;
  stop: { price: Dec; part: { covers: Dec; of: Dec } | null; late: boolean } | null;
  target: Dec | null;
  gotOut: boolean;
  taking: { is: 'open'; worst: Dec | null; needsStop: boolean } | { is: 'no'; words: string; own?: true };
}
export interface TakeHow {
  risk: Dec;
  stop?: Dec;
}
export interface SharedRecord {
  came: Live<string | null>;
  forget(): void;
  link(of: { market: MarketId; side: Side; openedAt: number | null; closedAt: number | null }): Live<string | null>;
  trade(link: string): Live<OnRecord>;
  draft(link: string, how: TakeHow): Draft | Refused;
  take(link: string, how: TakeHow): Promise<Draft | Refused>;
}
export const recordOf = (p: Plug & { shared?: SharedRecord | undefined }) => p.shared;
/** The link this page was opened with, until its trade is closed or taken. */
const NOTHING = { is: 'known', value: null, at: 0 } as const,
  NO_LINK: Live<string | null> = { read: () => NOTHING, watch: () => () => {} };
export const useCame = () => val(useFeed(recordOf(usePlug())?.came ?? NO_LINK)) ?? null;

export function sharedAddress() {
  try {
    return new URL(window.parent.location.href);
  } catch {
    return new URL(location.href);
  }
}
export function sharedAtStart() {
  const raw = sharedAddress().searchParams.get('trade');
  return raw ? { trade: raw } : null;
}
