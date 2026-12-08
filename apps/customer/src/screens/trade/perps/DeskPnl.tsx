import { useMemo, useState, type ReactNode } from 'react';
import { ButtonLink, Segmented } from '@intafaced/ui/lit';
import { Table, TimeLine, type TimePoint } from '@intafaced/ui/lit/templates';
import {
  TRADE_JOURNAL_CLOSED_TRADES,
  TRADE_JOURNAL_MAX_DAYS,
  TRADE_JOURNAL_MAX_TRADES,
  type JournalTrade,
} from '@intafaced/contracts/trade-journal-procedures';
import { useApi, useSession } from '../../../features/session';
import { JournalView } from '../../../features/trade/journal/Journal';
import { equityOf } from '../../../features/trade/journal/journal-model';
import { journalCopy } from '../../../features/trade/journal/journal-copy';
import { useLocation } from '../../../app/location';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import type { VenueUp } from '../../../features/trade/venue-api';
import { ReadProblem, TestMark } from '../../../features/trade/venue/VenueKit';
import { JOURNAL_POLL_MS } from '../../../features/trade/venue/poll';
import { useDeskTable, type DeskColumnKeys } from '../../../features/trade/venue/table-view';
import { displayAmount } from '../../../shared/money';
import { useBalance, useDeskView } from '../futures/desk-view';
import {
  NOT_OFFERED,
  RANGE_NAME,
  RANGE_WORD,
  RANGES,
  perpUnit,
  rangeChange,
  timeText,
  todayChange,
  useAccountHistory,
  useAccountSummary,
  type Range,
} from './DeskAccount';
import { DayCalendar } from './DeskCalendar';
import { deskMarketsCopy } from './markets-copy';
import { pnlCopy } from './pnl-copy';
import { useDeskPlace, useScrolledTo } from './places';

export type PnlView = 'lines' | 'calendar';

const signOf = (value: string) => (value.startsWith('-') ? 'down' : /[1-9]/.test(value) ? 'up' : 'flat');
const withSign = (value: string) => (value.startsWith('-') ? value : `+${value}`);
const pointsOf = (series: { known: true; value: readonly TimePoint[] } | { known: false } | undefined): readonly TimePoint[] =>
  series?.known ? series.value : [];

/**
 * The P&L layout's account panel: the venue account's value now, and its value and P&L over a day, a week, a month or all
 * time, each the venue's own series and worked out as the account panel does. A series the venue doesn't publish says so,
 * never a zero. Its other view is the calendar of daily results (DeskCalendar.tsx). Privacy mode masks every figure and the P&L's colour; each line keeps its shape.
 */
export function AccountPnl({
  status,
  owner,
  asset,
  view,
  showView,
}: {
  status: VenueUp;
  owner: string | null;
  /** The asset daily results are counted in; null where the venue doesn't settle its perpetuals in one. */
  asset: string | null;
  /** Which view the panel shows, kept with the layout. */
  view: PnlView;
  showView: (view: PnlView) => void;
}) {
  const { t } = pnlCopy.useCopy();
  if (!owner) return <p className="pdl-note">{t('Pnl no wallet')}</p>;
  const viewKeys = (
    <Segmented<PnlView>
      label={t('Pnl views')}
      value={view}
      onChange={showView}
      options={[
        { value: 'lines', label: t('View lines') },
        { value: 'calendar', label: t('View calendar') },
      ]}
    />
  );
  return view === 'calendar' ? (
    <DayCalendar status={status} owner={owner} asset={asset} viewKeys={viewKeys} />
  ) : (
    <OwnPnl status={status} owner={owner} viewKeys={viewKeys} />
  );
}

function OwnPnl({ status, owner, viewKeys }: { status: VenueUp; owner: string; viewKeys: ReactNode }) {
  const { t } = pnlCopy.useCopy();
  const words = deskMarketsCopy.useCopy().t;
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const [range, setRange] = useState<Range>('day');
  const summary = useAccountSummary(owner);
  const read = useAccountHistory(owner, range);
  const equity = summary.data?.value ?? null;
  const history = read.data?.value ?? null;
  const asset = perpUnit(history?.asset ?? '');
  const change = range === 'day' ? todayChange(history?.pnl ?? null) : rangeChange(history?.pnl ?? null);
  const sign = change === null ? 'flat' : signOf(change);
  const tone = hideBalances ? 'flat' : sign;
  const problem = read.failure?.code === NOT_OFFERED ? null : read.failure;
  const empty = (none: string) => (history || read.failure?.code === NOT_OFFERED ? none : problem ? t('Not read') : t('Reading'));
  const readout = (p: TimePoint) =>
    words('Value point', { value: p.value === null ? '—' : shown(displayAmount(p.value, 2)), asset, time: timeText(p.at) });
  return (
    <div className="pdl">
      <div className="pdl-bar">
        {viewKeys}
        <Segmented<Range>
          label={t('Pnl ranges')}
          value={range}
          onChange={setRange}
          options={RANGES.map((r) => ({ value: r, label: RANGE_WORD[r], name: words(RANGE_NAME[r]) }))}
        />
        <TestMark test={status.test} />
      </div>
      <ReadProblem failure={summary.failure ?? problem} venueName={status.venue.displayName} />
      <div className="pdl-lines">
        <section aria-label={t('Value')}>
          <p className="pdl-note">{t('Value')}</p>
          <p className="pdl-figure lt-num" data-testid="perps-pnl-value">
            {equity ? `${shown(displayAmount(equity.equity, 2))} ${perpUnit(equity.asset)}` : '—'}
          </p>
          <TimeLine
            label={words('Value chart', { range: words(RANGE_NAME[range]) })}
            points={pointsOf(history?.accountValue)}
            keys={words('Value keys')}
            empty={empty(words('Value empty'))}
            readout={readout}
            marks={{ 'data-testid': 'perps-pnl-value-line' }}
          />
        </section>
        <section aria-label={t('Pnl')}>
          <p className="pdl-note">{t('Pnl')}</p>
          <p className="pdl-figure lt-num lt-signed" data-direction={tone} data-testid="perps-pnl-change">
            {change === null ? '—' : `${shown(withSign(change))} ${asset}`}
          </p>
          <TimeLine
            label={t('Pnl chart', { range: words(RANGE_NAME[range]) })}
            points={pointsOf(history?.pnl)}
            keys={words('Value keys')}
            empty={empty(t('Pnl empty'))}
            readout={readout}
            tone={tone === 'flat' ? 'neutral' : tone}
            marks={{ 'data-testid': 'perps-pnl-line' }}
          />
        </section>
      </div>
    </div>
  );
}

/**
 * The P&L layout's closed trades, the journal's place on the desk: what the trade journal reads for this wallet, newest
 * first, each opening in the journal, and under them the rules line, what keeping your own rules would have made beside
 * what you made. The journal returns a bounded number of trades and days, and the panel says which. A result the venue
 * didn't report reads as not reported, never zero. Where the address is `/trade/journal` the panel holds the whole
 * journal (Journal.tsx); in privacy mode it keeps this masked list instead, and says why.
 */
export function ClosedTrades({ status, owner }: { status: VenueUp; owner: string | null }) {
  const { t } = pnlCopy.useCopy();
  const { userId } = useSession();
  const journal = useDeskPlace() === 'journal';
  const path = useLocation();
  const { hideBalances } = useDeskView();
  const shown = useScrolledTo<HTMLDivElement>(journal && !hideBalances && owner !== null && userId !== null);
  if (!owner) return <p className="pdl-note">{t('Trades no wallet')}</p>;
  if (!userId)
    return (
      <div className="pdl">
        <p className="pdl-note">{t('Trades signed out')}</p>
        <ButtonLink tone="secondary" size="sm" href={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}>
          {t('Sign in')}
        </ButtonLink>
      </div>
    );
  if (journal && !hideBalances)
    return (
      <div className="pdl" data-testid="perps-journal" ref={shown}>
        <JournalView owner={owner} path={path} />
      </div>
    );
  return <OwnTrades status={status} owner={owner} masked={journal} />;
}

const DAY_MS = 86_400_000;
/** The journal refuses a start past its limit: five minutes inside it, for a clock a little behind the service's. */
const CLOCK_MS = 300_000;

const NO_TRADES: JournalTrade[] = [];

/** The closed trades' sortable and filterable columns: the market, its side, when it closed and its net result. */
const TRADE_SORT: DeskColumnKeys<JournalTrade> = {
  market: { type: 'text', value: (r) => r.symbol },
  side: { type: 'text', value: (r) => r.side },
  closed: { type: 'text', value: (r) => r.closedAt },
  net: { type: 'decimal', value: (r) => r.netPnl },
};

function OwnTrades({ status, owner, masked }: { status: VenueUp; owner: string; masked: boolean }) {
  const { t } = pnlCopy.useCopy();
  const api = useApi();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const read = useVenueRead(
    (signal) => {
      const since = new Date(Date.now() - TRADE_JOURNAL_MAX_DAYS * DAY_MS + CLOCK_MS).toISOString();
      return api.call(TRADE_JOURNAL_CLOSED_TRADES, { owner, since, limit: TRADE_JOURNAL_MAX_TRADES }, { signal });
    },
    `perps-closed-trades:${owner}`,
    JOURNAL_POLL_MS,
  );
  const journal = read.data;
  const sorting = useDeskTable('closed-trades', journal?.trades ?? NO_TRADES, TRADE_SORT, true);
  const rules = useMemo(() => (journal && journal.trades.length > 0 ? equityOf(journal) : null), [journal]);
  const words = journalCopy.useCopy().t;
  const net = (trade: JournalTrade) =>
    trade.realisedPnl === null ? (
      t('Not reported')
    ) : (
      <span className="lt-signed" data-direction={hideBalances ? 'flat' : signOf(trade.realisedPnl)}>
        {shown(withSign(displayAmount(trade.realisedPnl, 2)))} {trade.feeAsset}
      </span>
    );
  return (
    <div className="pdl">
      <ReadProblem failure={read.failure} venueName={status.venue.displayName} />
      {masked ? <p className="pdl-note">{t('Journal masked')}</p> : null}
      {journal ? (
        <>
          <p className="pdl-note">
            {t('Trades bound', {
              trades: t('Trades bound trades', { count: TRADE_JOURNAL_MAX_TRADES }),
              days: t('Trades bound days', { count: TRADE_JOURNAL_MAX_DAYS }),
            })}{' '}
            <TestMark test={journal.venue.test} />
          </p>
          <Table
            caption={t('Closed trades')}
            dense
            scroll
            {...sorting.tableProps}
            columns={sorting.columns([
              { key: 'market', label: t('Market'), cell: (r: JournalTrade) => r.symbol },
              { key: 'side', label: t('Side'), cell: (r) => (r.side === 'long' ? t('Long') : t('Short')) },
              { key: 'closed', label: t('Closed'), cell: (r) => timeText(r.closedAt) },
              { key: 'net', label: t('Net result'), align: 'end', cell: net, cellMarks: () => ({ 'data-cell': 'net' }) },
            ])}
            rows={sorting.rows}
            rowKey={(r) => r.tradeId}
            rowHref={(r) => `/trade/journal?trade=${encodeURIComponent(r.tradeId)}`}
            rowMarks={(r) => ({ 'data-testid': 'perps-closed-trade', 'data-trade': r.tradeId })}
            empty={t('Trades none')}
          />
          {rules ? (
            <p className="pdl-note" data-testid="perps-rules-line">
              {words('endMade', { amount: `${shown(displayAmount(rules.made, 2))} ${journal.trades[0]!.feeAsset}` })} ·{' '}
              {words('endRules', { amount: `${shown(displayAmount(rules.rules, 2))} ${journal.trades[0]!.feeAsset}` })}{' '}
              <a className="lt-link" href="/trade/journal?view=equity">
                {t('Rules line open')}
              </a>
            </p>
          ) : null}
        </>
      ) : read.failure ? null : (
        <p className="pdl-note" role="status">
          {t('Reading trades')}
        </p>
      )}
    </div>
  );
}
