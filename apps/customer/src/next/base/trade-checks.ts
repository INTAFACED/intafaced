/** Which checklist belongs to which closed trade: the last one that was sent in its market between the trade before it and its own opening. */
import type { MarketId, Time } from '../plug';
import type { Checked } from '../plug/checks';
import { tradeKey } from './trade-key';

export interface CheckKept {
  readonly market: MarketId;
  readonly open: readonly string[];
  readonly at: Time;
}
interface Span {
  readonly market: MarketId;
  readonly openedAt: Time;
  readonly closedAt: Time;
}
/** Two clocks tell the time here: our service's, for the press, and the exchange's, for the trade. */
const CLOCKS_MS = 2_000;
/** An order that turns a position round ends one trade and opens the next in the same moment, so its press lies within the one before. */
const TURNS_MS = 15_000;
/** An order that waited longer than this was most likely cancelled, and the trade came from somewhere else. */
const WAITS_MS = 7 * 86_400_000;

/** One added to an open trade says nothing about how that trade began, and never goes to the next one. */
export function checkedOf(checks: readonly CheckKept[], trades: readonly Span[]): Checked {
  const of = new Map<string, boolean>(),
    last = new Map<MarketId, Time>(),
    newest = [...checks].sort((a, b) => b.at - a.at);
  for (const one of [...trades].sort((a, b) => a.openedAt - b.openedAt)) {
    const before = last.get(one.market) ?? -Infinity,
      from = Math.max(before >= one.openedAt ? one.openedAt - TURNS_MS : before, one.openedAt - WAITS_MS),
      check = newest.find(({ market, at }) => market === one.market && at <= one.openedAt + CLOCKS_MS);
    if (check && check.at >= from) of.set(tradeKey(one), check.open.length === 0);
    last.set(one.market, Math.max(before, one.closedAt));
  }
  return of;
}
/** Each trade with its answer. Null: there was no list, or nobody knows. */
export const withChecks = <T extends { readonly market: MarketId; readonly openedAt: Time }>(
  trades: readonly T[],
  checked: Checked,
): (T & { checked: boolean | null })[] => trades.map((one) => ({ ...one, checked: checked.get(tradeKey(one)) ?? null }));
