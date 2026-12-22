import { useMemo, type ReactNode } from 'react';
import {
  TRADE_JOURNAL_CLOSED_TRADES,
  TRADE_JOURNAL_MAX_DAYS,
  TRADE_JOURNAL_MAX_TRADES,
} from '@intafaced/contracts/trade-journal-procedures';
import { useAppProduct } from '@intafaced/ui/product';
import { Table } from '@intafaced/ui/lit/templates';
import { useApi } from '../../../session';
import { amountAtStep } from '../../venue/own-step';
import { JOURNAL_POLL_MS } from '../../venue/poll';
import { useVenueRead } from '../../venue/shared-read';
import { useDeskTable, type DeskColumnKeys } from '../../venue/table-view';
import { displayCents } from '../../../../shared/money';
import { useBalance, useDeskView } from '../futures/desk-view';
import { MoreRows, useRowsInSteps } from '../futures/history-steps';
import { ROWS_COMING } from '../futures/OwnWait';
import { signedText } from '../futures/signed';
import type { ClosedTrade } from '../futures/venue-history-logic';
import { resultSign } from './HowTraded';
import { pnlCopy } from './pnl-copy';

const DAY_MS = 86_400_000;
const CLOCK_MS = 300_000;

export function useJournalTrades(owner: string | null) {
  const api = useApi();
  return useVenueRead(
    (signal) => {
      if (owner === null) return Promise.resolve(null);
      const since = new Date(Date.now() - TRADE_JOURNAL_MAX_DAYS * DAY_MS + CLOCK_MS).toISOString();
      return api.call(TRADE_JOURNAL_CLOSED_TRADES, { owner, since, limit: TRADE_JOURNAL_MAX_TRADES }, { signal });
    },
    owner === null ? null : `perps-closed-trades:${owner}`,
    JOURNAL_POLL_MS,
  );
}

export type Journal = NonNullable<ReturnType<typeof useJournalTrades>['data']>;

const NOT_YET: readonly never[] = [];
const tradeKey = (r: ClosedTrade) => `${r.symbol}:${r.closedAt}`;

export function TradeRows<Trade extends ClosedTrade>({
  list,
  trades,
  journal,
  caption,
  empty,
  heading,
  resultOf,
  missing,
  closedAt,
}: {
  list: string;
  trades: readonly Trade[] | null;
  journal: Journal | null;
  caption: string;
  empty: string;
  heading: string;
  resultOf: (trade: Trade) => string | null;
  missing: ReactNode;
  closedAt: (iso: string) => string;
}) {
  const { t } = pnlCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const desktop = useAppProduct() === 'desktop';
  const pages = useMemo(() => new Map(journal?.trades.map((one) => [`${one.symbol}:${Date.parse(one.closedAt)}`, one.tradeId])), [journal]);
  const pageOf = (trade: Trade) => pages.get(`${trade.symbol}:${Date.parse(trade.closedAt)}`);
  const sort: DeskColumnKeys<Trade> = {
    market: { type: 'text', value: (r) => r.symbol },
    side: { type: 'text', value: (r) => r.side },
    closed: { type: 'text', value: (r) => r.closedAt },
    net: { type: 'decimal', value: resultOf },
  };
  const sorting = useDeskTable('closed-trades', trades ?? NOT_YET, sort, true);
  const steps = useRowsInSteps(sorting.rows, list);
  const result = (trade: Trade) => {
    const value = resultOf(trade);
    if (value === null) return missing;
    const cents = displayCents(value);
    return (
      <span
        className="lt-signed"
        data-direction={hideBalances ? 'flat' : resultSign(cents)}
        title={hideBalances ? undefined : signedText(amountAtStep(value, trade.feeAsset ?? ''))}
      >
        {shown(signedText(cents))} {trade.feeAsset}
      </span>
    );
  };
  return (
    <>
      <Table
        caption={caption}
        dense
        scroll
        {...sorting.tableProps}
        columns={sorting.columns([
          {
            key: 'market',
            label: t('Market'),
            cell: (r: Trade) => {
              const page = pageOf(r);
              return page ? (
                <a className="lt-row-link" href={`/trade/journal?trade=${encodeURIComponent(page)}`}>
                  {r.symbol}
                </a>
              ) : (
                r.symbol
              );
            },
          },
          { key: 'side', label: t('Side'), cell: (r) => (r.side === 'long' ? t('Long') : t('Short')) },
          { key: 'closed', label: t('Closed'), cell: (r) => closedAt(r.closedAt) },
          { key: 'net', label: heading, align: 'end', cell: result, cellMarks: () => ({ 'data-cell': 'net' }) },
        ])}
        rows={steps.drawn}
        rowKey={tradeKey}
        rowMarks={(r) => ({ 'data-testid': 'perps-closed-trade', 'data-trade': pageOf(r), 'data-closed-at': r.closedAt })}
        coming={trades === null ? ROWS_COMING : 0}
        empty={
          desktop ? (
            <div className="pd-none">
              <p>{empty}</p>
            </div>
          ) : (
            empty
          )
        }
      />
      <MoreRows {...steps} />
    </>
  );
}
