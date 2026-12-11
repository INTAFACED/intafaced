import { formatAmount } from '@intafaced/ledger-client/money';
import {
  REPLAY_BARS_BEFORE_ENTRY,
  TRADE_JOURNAL_MAX_TRADES,
  type ReplayBar,
  type TradeReplay,
} from '@intafaced/contracts/trade-journal-procedures';
import { VENUE_CANDLE_INTERVALS, type VenueCandleInterval } from '@intafaced/venue-contracts';
import { JOURNAL_CANDLES_PER_READ, TradeJournalError, workTradeJournal, type TradeJournalDeps } from './trade-journal.js';

export class TradeReplayError extends Error {
  readonly code = 'trade.journal_trade_unknown';
  constructor(message: string) {
    super(message);
    this.name = 'TradeReplayError';
  }
}

const LADDER: readonly VenueCandleInterval[] = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d', '1w'];

function replayIntervalFor(openedAt: Date, now: Date): { interval: VenueCandleInterval; since: Date } {
  for (const interval of LADDER) {
    const step = VENUE_CANDLE_INTERVALS[interval] * 1000;
    const since = Math.floor(openedAt.getTime() / step) * step - REPLAY_BARS_BEFORE_ENTRY * step;
    if (Math.floor((now.getTime() - since) / step) + 1 <= JOURNAL_CANDLES_PER_READ) return { interval, since: new Date(since) };
  }
  throw new TradeJournalError('the trade opened too long ago to read its bars', 'trade.journal_request_invalid');
}

function replayCut(
  bars: readonly Pick<ReplayBar, 'openAt'>[],
  openedAt: Date,
  interval: VenueCandleInterval,
): { entryIndex: number; startIndex: number } | null {
  const step = VENUE_CANDLE_INTERVALS[interval] * 1000;
  const bucket = Math.floor(openedAt.getTime() / step) * step;
  const entryIndex = bars.findIndex((c) => Date.parse(c.openAt) === bucket);
  if (entryIndex < 0) return null;
  return { entryIndex, startIndex: Math.max(0, entryIndex - REPLAY_BARS_BEFORE_ENTRY) };
}

const isInterval = (x: string): x is VenueCandleInterval => Object.hasOwn(VENUE_CANDLE_INTERVALS, x);

export interface TradeReplayInput {
  readonly owner: string;
  readonly subAccount?: string | null;
  readonly since: string;
  readonly tradeId: string;
}

export async function readTradeReplay(deps: TradeJournalDeps, input: TradeReplayInput, userId: string): Promise<TradeReplay> {
  const { journal, book } = await workTradeJournal(deps, { ...input, limit: TRADE_JOURNAL_MAX_TRADES }, userId);
  const trade = journal.trades.find((t) => t.tradeId === input.tradeId);
  if (!trade) throw new TradeReplayError(`there is no closed trade ${input.tradeId} in this journal`);
  const kept = await deps.store.replayOf(book, trade.tradeId);
  const openedAt = new Date(trade.openedAt);

  const venue = await deps.venue();
  const candlesOf = venue.candles?.bind(venue);
  const [markets, read] = await Promise.all([
    venue.markets(null),
    (async () => {
      if (!candlesOf) return null;
      const { interval, since } = replayIntervalFor(openedAt, deps.now());
      const r = await candlesOf(trade.symbol, interval, { limit: JOURNAL_CANDLES_PER_READ, since });
      const candles = [...r.value]
        .sort((a, b) => a.openAt.getTime() - b.openAt.getTime())
        .map((c) => ({
          openAt: c.openAt.toISOString(),
          openPrice: formatAmount(c.openPrice),
          highPrice: formatAmount(c.highPrice),
          lowPrice: formatAmount(c.lowPrice),
          closePrice: formatAmount(c.closePrice),
          baseVolume: formatAmount(c.baseVolume),
        }));
      return { interval, asOf: r.asOf, candles };
    })(),
  ]);
  const tickSize = markets.value.find((m) => m.symbol === trade.symbol)?.tickSize ?? null;
  const base = {
    venue: journal.venue,
    trade,
    tickSize: tickSize === null ? null : formatAmount(tickSize),
    stops: kept?.stops.map((s) => ({ price: s.price, placedAt: s.placedAt })) ?? [],
  };

  const onVenue = read ? replayCut(read.candles, openedAt, read.interval) : null;
  if (read && onVenue)
    return {
      ...base,
      interval: read.interval,
      bars: { source: 'venue', asOf: read.asOf.toISOString(), candles: read.candles, ...onVenue },
    };
  const keptCut = kept && isInterval(kept.interval) ? replayCut(kept.bars, openedAt, kept.interval) : null;
  if (kept && keptCut)
    return {
      ...base,
      interval: kept.interval,
      bars: { source: 'record', storedAt: kept.storedAt.toISOString(), candles: [...kept.bars], ...keptCut },
    };
  return { ...base, interval: read?.interval ?? kept?.interval ?? '1m', bars: { source: 'none' } };
}
