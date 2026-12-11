import { formatAmount, isNegative, parseAmount, sum } from '@intafaced/ledger-client/money';
import {
  TRADE_JOURNAL_MAX_DAYS,
  TRADE_JOURNAL_MAX_TRADES,
  type JournalAfterLoss,
  type TradeJournal,
} from '@intafaced/contracts/trade-journal-procedures';
import { readTradeJournal, type TradeJournalDeps } from './trade-journal.js';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/**
 * The journal's trades opened after a losing close: a trade whose last close before it opened lost money (its net result
 * below zero). Each carries that loss and the whole minutes between it and its opening (J-portfolio-19 #7).
 */
export function afterLoss(journal: TradeJournal): JournalAfterLoss {
  const trades = [...journal.trades].sort((a, b) => Date.parse(a.openedAt) - Date.parse(b.openedAt));
  const closes = [...journal.trades].sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt));
  const lost = (net: string | null) => net !== null && isNegative(parseAmount(net));
  const after = trades.flatMap((t) => {
    const opened = Date.parse(t.openedAt);
    const before = closes.filter((c) => c.tradeId !== t.tradeId && Date.parse(c.closedAt) <= opened).at(-1);
    if (!before || before.netPnl === null || !lost(before.netPnl)) return [];
    return [
      {
        tradeId: t.tradeId,
        symbol: t.symbol,
        openedAt: t.openedAt,
        netPnl: t.netPnl,
        rMultiple: t.rMultiple,
        loss: { tradeId: before.tradeId, closedAt: before.closedAt, netPnl: before.netPnl },
        minutesAfter: Math.floor((opened - Date.parse(before.closedAt)) / MINUTE_MS),
      },
    ];
  });
  const known = after.flatMap((t) => (t.netPnl === null ? [] : [parseAmount(t.netPnl)]));
  const rs = after.flatMap((t) => (t.rMultiple === null ? [] : [parseAmount(t.rMultiple)]));
  return {
    venue: journal.venue,
    asOf: journal.asOf,
    since: journal.since,
    read: journal.trades.length,
    losingCloses: journal.trades.filter((t) => lost(t.netPnl)).length,
    feeAsset: journal.trades[0]?.feeAsset ?? null,
    trades: after,
    netPnl: formatAmount(sum(known)),
    netUnknown: after.length - known.length,
    r: formatAmount(sum(rs)),
    rCount: rs.length,
  };
}

/** The person's own journal, read as the Journal reads it (its last days and most trades), and its trades after a loss. */
export async function readAfterLoss(deps: TradeJournalDeps, input: { userId: string; owner: string }): Promise<JournalAfterLoss> {
  const since = new Date(deps.now().getTime() - (TRADE_JOURNAL_MAX_DAYS - 1) * DAY_MS).toISOString();
  const journal = await readTradeJournal(deps, { owner: input.owner, since, limit: TRADE_JOURNAL_MAX_TRADES }, input.userId);
  return afterLoss(journal);
}
