import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import type { JournalTrade, TradeJournal } from '@intafaced/contracts/trade-journal-procedures';
import { afterLoss } from './after-loss.js';

const trade = (tradeId: string, openedAt: string, closedAt: string, netPnl: string | null, rMultiple: string | null) =>
  partial<JournalTrade>({ tradeId, symbol: 'XJRN-PERP', openedAt, closedAt, netPnl, rMultiple, feeAsset: 'USDC' });

const journal = (trades: JournalTrade[]) =>
  partial<TradeJournal>({ venue: { id: 'v', name: 'TEST venue', test: true }, asOf: 'now', since: 'then', trades });

describe('afterLoss: the trades opened after a losing close', () => {
  // Catches: a trade overlapping the one before it judged by the wrong close, or a close of unknown result counted as a loss, so the Coach names trades that did not follow a loss; types and the journal's own tests miss it, since only the order of opens and closes exposes it.
  it('takes only a trade whose last close before it lost, with its minutes after that loss, and sums what they made', () => {
    const worked = afterLoss(
      journal([
        trade('won', '2026-11-20T09:00:00.000Z', '2026-11-20T09:05:00.000Z', '2', '0.4'),
        trade('loss', '2026-11-20T09:10:00.000Z', '2026-11-20T09:20:00.000Z', '-1', '-0.2'),
        trade('quick', '2026-11-20T09:31:30.000Z', '2026-11-20T09:40:00.000Z', '-3', null),
        // Overlaps the trade before it: its last close before it opened is still the loss at 09:20.
        trade('overlap', '2026-11-20T09:35:00.000Z', '2026-11-20T09:50:00.000Z', '1.5', '0.3'),
        trade('unknown', '2026-11-20T09:55:00.000Z', '2026-11-20T10:00:00.000Z', null, null),
        // After a close whose result is unknown: not counted as after a loss.
        trade('afterUnknown', '2026-11-20T10:05:00.000Z', '2026-11-20T10:10:00.000Z', '1', '0.2'),
      ]),
    );
    expect(worked.trades.map((t) => [t.tradeId, t.loss.tradeId, t.minutesAfter])).toEqual([
      ['quick', 'loss', 11],
      ['overlap', 'loss', 15],
    ]);
    expect(worked).toMatchObject({ read: 6, losingCloses: 2, netPnl: '-1.5', netUnknown: 0, r: '0.3', rCount: 1, feeAsset: 'USDC' });
  });
});
