/** Where this person usually puts their stop, from the first stop of each trade in the journal our service keeps. */
import { TRADE_JOURNAL_CLOSED_TRADES, TRADE_JOURNAL_MAX_DAYS, type JournalTrade } from '@intafaced/contracts/trade-journal-procedures';
import { usualAway, type Closed } from '../base/usual-stop';
import type { Dec, Live } from '../plug';
import { own, whose } from './account';
import { api } from './services';
import { live, map } from './store';

/** As many trades as the rule looks at. The journal works out each new one from the exchange's own minutes, so nobody asks for more. */
const TRADES = 16;
/** A habit doesn't change with one trade. */
const EVERY_MS = 30 * 60_000;
const AGAIN_MS = 10 * 60_000;
const since = new Date(Date.now() - (TRADE_JOURNAL_MAX_DAYS - 1) * 86_400_000).toISOString();

/** The newest first. What it opened at is its first fill: what was added later says nothing about where its first stop was put. */
export const closedOf = (trades: readonly Pick<JournalTrade, 'side' | 'closedAt' | 'fills' | 'entryPrice' | 'plannedStop'>[]): Closed[] =>
  [...trades]
    .sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt))
    .map(({ side, fills, entryPrice, plannedStop }) => {
      const opens = fills.filter((one) => one.opening).sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
      return { side, entry: opens[0]?.price ?? entryPrice, stop: plannedStop };
    });

const journal = own(
  (one) => `next-journal:${one}`,
  async (_from, one, signal) => {
    const page = await api.read().call(TRADE_JOURNAL_CLOSED_TRADES, { owner: one, since, limit: TRADES }, { signal });
    return page.ok ? { ok: true, data: { value: closedOf(page.data.trades), asOf: page.data.asOf } } : page;
  },
  EVERY_MS,
  AGAIN_MS,
);
/** Nothing is asked until a screen watches it: a trade without a stop is in front of somebody. */
export const usualStop: Live<Dec | null> = live(whose, (get) => map(journal(get), usualAway));
