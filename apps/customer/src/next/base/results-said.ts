/** What stands beside a list of results in words, the same on the desk and the phone: how few they are, and what is in none of the sums. */
import type { Dec, MarketId, Side } from '../plug.ts';
import { money } from './format.ts';
import { dayDate } from './shared.ts';
import { FEW, type TradeResults } from './trade-results.ts';

export const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
export const factorSaid = (r: { readonly profitFactor: Dec | null; readonly won: number }): string =>
  r.profitFactor === null ? (r.won ? 'No losses' : '–') : money(r.profitFactor);
/** "+0.42R": what a trade made against what its first stop could have lost. */
export const riskSaid = (r: Dec | null): string => (r === null ? '–' : `${money(r, { plus: true })}R`);
const fewSaid = (count: number): string | null =>
  count && count < FEW ? `${counted(count, 'trade')}: fewer than ${FEW} say little about the next one` : null;

export function resultsNotes({
  of,
  all,
  from,
  market = null,
  side = null,
  untold,
  cut,
  whole,
  judged = true,
}: {
  /** What the sums are of, and the list they were chosen from. */
  of: Pick<TradeResults, 'count'>;
  all: readonly { readonly closedAt: number }[];
  from: number;
  market?: MarketId | null;
  side?: Side | null;
  /** Trades that ended and stand in no sum. Null: not read. Absent: nobody keeps such a list for these. */
  untold?: readonly { readonly market: MarketId; readonly at: number }[] | null | undefined;
  /** The exchange lists no more of them than these. */
  cut: boolean;
  /** Every trade is read here, and not only those of the last week. */
  whole: boolean;
  /** Something is concluded from them here, and they aren't only listed. */
  judged?: boolean;
}): string[] {
  const missing = untold?.filter((one) => one.at >= from && (!market || one.market === market)).length ?? 0,
    oldest = all.reduce((first, one) => Math.min(first, one.closedAt), Infinity);
  return [
    of.count ? null : all.length ? `No ${side ? `${side} ` : ''}trade closed in this selection` : 'No closed trades yet',
    judged ? fewSaid(of.count) : null,
    missing
      ? `${counted(missing, 'more trade')}${side ? ', long or short,' : ''} closed and can’t be counted: the exchange doesn’t list all of it`
      : null,
    untold === null ? 'Whether trades are missing here isn’t known yet' : null,
    cut && oldest > from ? `The exchange lists no trade before ${dayDate(oldest)}` : null,
    whole ? null : 'Only trades that began in the last 7 days are read here',
  ].filter((one) => one !== null);
}
