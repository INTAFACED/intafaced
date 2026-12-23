import { coinName } from '@intafaced/contracts/coin-name';
import { useMemo, useState, type ReactNode } from 'react';
import { localeNumber } from '@intafaced/i18n/display';
import { ButtonLink, Segmented } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { Table, TimeLine, type TimePoint } from '@intafaced/ui/lit/templates';
import {
  TRADE_JOURNAL_CLOSED_TRADES,
  TRADE_JOURNAL_MAX_DAYS,
  TRADE_JOURNAL_MAX_TRADES,
  TRADE_JOURNAL_NOT_SIGNED,
  type JournalTrade,
} from '@intafaced/contracts/trade-journal-procedures';
import { useApi, useSession } from '../../../session';
import { JournalView } from '../../journal/Journal';
import { equityOf } from '../../journal/journal-model';
import { journalCopy } from '../../journal/journal-copy';
import { useLocation } from '../../../../app/location';
import { usePublicStep } from '../../venue/public-reads';
import { useVenueRead } from '../../venue/shared-read';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { ReadProblem, useVenueAccount } from '../../venue/VenueKit';
import { JOURNAL_POLL_MS } from '../../venue/poll';
import { useDeskTable, type DeskColumnKeys } from '../../venue/table-view';
import { displayCents } from '../../../../shared/money';
import { amountAtStep, moneyAtStep } from '../../venue/own-step';
import { UNKNOWN } from '../../../../data';
import { clockTime, stamp } from '../../../../shared/time';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import { useBalance, useDeskView } from '../futures/desk-view';
import { historyCopy } from '../futures/history-copy';
import { historyShown, type HistoryFilter, type HistoryTrade } from '../futures/history-model';
import { useHistoryReads } from '../futures/history-reads';
import { MoreRows, useRowsInSteps } from '../futures/history-steps';
import { SignInLink, WalletStep } from '../futures/NextStep';
import { onDesk, signedText } from '../futures/signed';
import {
  NOT_OFFERED,
  RANGE_NAME,
  RANGE_WORD,
  RANGES,
  rangeChange,
  dayPnlSince,
  timeText,
  useAccountHistory,
  useAccountSummary,
  type Range,
} from './DeskAccount';
import { VENUE_FILLS_KEPT } from '../../venue/venue-fill-result';
import { DayCalendar } from './DeskCalendar';
import { MarketResults } from './DeskPnlMarkets';
import { deskMarketsCopy } from './markets-copy';
import { pnlCopy } from './pnl-copy';
import type { PnlView } from './pnl-view';
import { useDeskPlace, useScrolledTo } from './places';
import { deskName } from '../../venue/desk-name';

export type { PnlView };

const signOf = (value: string) => (value.startsWith('-') ? 'down' : /[1-9]/.test(value) ? 'up' : 'flat');
const withSign = (value: string) => onDesk(signedText(value), value.startsWith('-') ? value : `+${value}`);
const pointsOf = (series: { known: true; value: readonly TimePoint[] } | { known: false } | undefined): readonly TimePoint[] =>
  series?.known ? series.value : [];

const drawsNothing = ({ data, failure }: ReturnType<typeof useAccountHistory>) =>
  data?.value ? [data.value.accountValue, data.value.pnl].every((one) => pointsOf(one).length === 0) : failure?.code === NOT_OFFERED;

export function AccountPnl({
  status,
  owner,
  asset,
  view: picked,
  showView,
}: {
  status: VenueUp;
  owner: string | null;
  asset: string | null;
  view: PnlView | null;
  showView: (view: PnlView) => void;
}) {
  const { t } = pnlCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const [openedOn, setOpenedOn] = useState<{ owner: string; view: PnlView } | null>(null);
  const first = openedOn?.owner === owner ? openedOn.view : null;
  const choosing = desktop && picked === null && first === null ? owner : null;
  const day = useAccountHistory(choosing, 'day');
  if (choosing !== null && (day.data?.value || day.failure))
    setOpenedOn({ owner: choosing, view: drawsNothing(day) ? 'calendar' : 'lines' });
  if (!owner) return <WaitsForAccount signedOut={t('Pnl signed out')} noWallet={t('Pnl no wallet')} />;
  const view = desktop ? (picked ?? first) : (picked ?? 'lines');
  if (view === null)
    return (
      <p className="pdl-note" role="status">
        {t('Reading')}
      </p>
    );
  const viewKeys = (
    <Segmented<PnlView>
      label={t('Pnl views')}
      value={view}
      onChange={showView}
      options={[
        { value: 'lines', label: t('View lines') },
        { value: 'calendar', label: t('View calendar') },
        ...(desktop || view === 'markets' ? [{ value: 'markets' as const, label: t('View markets') }] : []),
      ]}
    />
  );
  return view === 'markets' ? (
    <MarketResults status={status} owner={owner} asset={asset} viewKeys={viewKeys} />
  ) : view === 'calendar' ? (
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
  const asset = coinName(history?.asset ?? '');
  const day = range === 'day' ? dayPnlSince(history?.pnl ?? null) : null;
  const change = range === 'day' ? (day ? amountAtStep(day.change, 'USDC') : null) : rangeChange(history?.pnl ?? null);
  const sign = change === null ? 'flat' : signOf(change);
  const tone = hideBalances ? 'flat' : sign;
  const problem = read.failure?.code === NOT_OFFERED ? null : read.failure;
  const empty = (none: string) => (history || read.failure?.code === NOT_OFFERED ? none : problem ? t('Not read') : t('Reading'));
  const readout = (p: TimePoint) =>
    words('Value point', { value: p.value === null ? '—' : shown(moneyAtStep(p.value)), asset, time: timeText(p.at) });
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
      </div>
      <ReadProblem
        failure={summary.failure ?? problem}
        venueName={status.venue.displayName}
        retry={summary.failure ? summary.reload : read.reload}
      />
      <div className="pdl-lines">
        <section aria-label={t('Value')}>
          <p className="pdl-note">{t('Value')}</p>
          <p className="pdl-figure lt-num" data-testid="perps-pnl-value">
            {equity ? `${shown(moneyAtStep(equity.equity))} ${coinName(equity.asset)}` : '—'}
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
          {day?.since ? (
            <p className="pdl-note" data-testid="perps-pnl-since">
              {t('Pnl since', { time: day.sameDay ? clockTime(day.since) : stamp(day.since) })}
            </p>
          ) : null}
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

function WaitsForAccount({ signedOut, noWallet }: { signedOut: string; noWallet: string }) {
  const { t } = pnlCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const step = usePublicStep();
  if (!desktop) return <p className="pdl-note">{noWallet}</p>;
  return (
    <div className="pdl" data-waits="">
      <p className="pdl-note">{step === 'sign-in' ? signedOut : noWallet}</p>
      {step === 'sign-in' ? (
        <SignInLink tone="secondary">{t('Sign in')}</SignInLink>
      ) : step === null ? (
        <WalletStep testId="perps-pnl-wallet" tone="secondary" />
      ) : null}
    </div>
  );
}

type TradesProps = { status: VenueUp; owner: string; masked: boolean };

export function ClosedTrades({ status, owner, perps }: { status: VenueUp; owner: string | null; perps: readonly VenueMarket[] }) {
  const { t } = pnlCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const { userId } = useSession();
  const journal = useDeskPlace() === 'journal';
  const path = useLocation();
  const { hideBalances } = useDeskView();
  const shown = useScrolledTo<HTMLDivElement>(journal && !hideBalances && owner !== null && userId !== null);
  if (!owner) return <WaitsForAccount signedOut={t('Trades signed out')} noWallet={t('Trades no wallet')} />;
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
  if (desktop) return <VenueTrades status={status} owner={owner} masked={journal} perps={perps} />;
  return <JournalTrades status={status} owner={owner} masked={journal} />;
}

const DAY_MS = 86_400_000;
const CLOCK_MS = 300_000;

const NO_TRADES: JournalTrade[] = [];

const TRADE_SORT: DeskColumnKeys<JournalTrade> = {
  market: { type: 'text', value: (r) => r.symbol },
  side: { type: 'text', value: (r) => r.side },
  closed: { type: 'text', value: (r) => r.closedAt },
  net: { type: 'decimal', value: (r) => r.netPnl },
};

function useJournalTrades(owner: string) {
  const api = useApi();
  return useVenueRead(
    (signal) => {
      const since = new Date(Date.now() - TRADE_JOURNAL_MAX_DAYS * DAY_MS + CLOCK_MS).toISOString();
      return api.call(TRADE_JOURNAL_CLOSED_TRADES, { owner, since, limit: TRADE_JOURNAL_MAX_TRADES }, { signal });
    },
    `perps-closed-trades:${owner}`,
    JOURNAL_POLL_MS,
  );
}

const TRADES_DAYS = 90;
const EVERY_TRADE: HistoryFilter = { range: `${TRADES_DAYS}D`, market: null, side: null };
const NO_VENUE_TRADES: HistoryTrade[] = [];
const venueTradeKey = (r: HistoryTrade) => `${r.symbol}:${r.closedAt}`;
const netOf = (r: HistoryTrade) => r.net;
const afterFeesOf = (r: HistoryTrade) => r.afterFees;
const venueTradeSort = (net: (r: HistoryTrade) => string | null): DeskColumnKeys<HistoryTrade> => ({
  market: { type: 'text', value: (r) => r.symbol },
  side: { type: 'text', value: (r) => r.side },
  closed: { type: 'text', value: (r) => r.closedAt },
  net: { type: 'decimal', value: net },
});
const NET_SORT = venueTradeSort(netOf);
const AFTER_FEES_SORT = venueTradeSort(afterFeesOf);

function VenueTrades({ status, owner, masked, perps }: TradesProps & { perps: readonly VenueMarket[] }) {
  const { t } = pnlCopy.useCopy();
  const h = historyCopy.useCopy().t;
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const recent = useVenueAccount(owner, { positions: true }).fills;
  const { older, payments, fundingFailed, settledIn, fills, minute } = useHistoryReads({
    owner,
    recent: recent.data,
    perps,
    range: EVERY_TRADE.range,
  });
  const trades = useMemo(
    () => (minute === null ? null : historyShown(fills, payments, settledIn, EVERY_TRADE, minute).trades),
    [fills, payments, settledIn, minute],
  );
  const journal = useJournalTrades(owner);
  const pages = useMemo(
    () => new Map(journal.data?.trades.map((one) => [`${one.symbol}:${Date.parse(one.closedAt)}`, one.tradeId])),
    [journal.data],
  );
  const pageOf = (trade: HistoryTrade) => pages.get(`${trade.symbol}:${Date.parse(trade.closedAt)}`);
  const sorting = useDeskTable('closed-trades', trades ?? NO_VENUE_TRADES, fundingFailed ? AFTER_FEES_SORT : NET_SORT, true);
  const steps = useRowsInSteps(sorting.rows, owner);
  const failed = recent.failure ? recent : older;
  const reading = failed.failure === null && (trades === null || older.data === null);
  const net = (trade: HistoryTrade) => {
    const value = fundingFailed ? trade.afterFees : trade.net;
    if (value === null) return payments === null && !fundingFailed ? UNKNOWN : t('Not reported');
    const cents = displayCents(value);
    return (
      <span
        className="lt-signed"
        data-direction={hideBalances ? 'flat' : signOf(cents)}
        title={hideBalances ? undefined : signedText(amountAtStep(value, trade.feeAsset ?? ''))}
      >
        {shown(signedText(cents))} {trade.feeAsset}
      </span>
    );
  };
  const none = trades !== null && trades.length === 0;
  return (
    <div className="pdl">
      <ReadProblem failure={failed.failure} venueName={status.venue.displayName} retry={failed.reload} />
      {masked ? <p className="pdl-note">{t('Journal masked')}</p> : null}
      {reading ? (
        <p className="pdl-note" role="status">
          {t('Reading trades')}
        </p>
      ) : null}
      {trades === null || (none && (reading || failed.failure)) ? null : none && journal.failure?.code === TRADE_JOURNAL_NOT_SIGNED ? (
        <p className="pdl-note" data-testid="perps-closed-trades-none">
          {t('Trades not signed')}
        </p>
      ) : (
        <>
          <p className="pdl-note">
            {t('Trades since', { count: TRADES_DAYS })}{' '}
            {fills.length >= VENUE_FILLS_KEPT ? h('Fills kept', { limit: localeNumber(VENUE_FILLS_KEPT) }) : null}
            {fundingFailed && !none ? t('Trades before funding') : null}
          </p>
          <Table
            caption={t('Closed trades')}
            dense
            scroll
            {...sorting.tableProps}
            columns={sorting.columns([
              {
                key: 'market',
                label: t('Market'),
                cell: (r: HistoryTrade) => {
                  const page = pageOf(r);
                  return page ? (
                    <a className="lt-row-link" href={`/trade/journal?trade=${encodeURIComponent(page)}`}>
                      {deskName(r.symbol)}
                    </a>
                  ) : (
                    r.symbol
                  );
                },
              },
              { key: 'side', label: t('Side'), cell: (r) => (r.side === 'long' ? t('Long') : t('Short')) },
              { key: 'closed', label: t('Closed'), cell: (r) => timeText(r.closedAt) },
              {
                key: 'net',
                label: fundingFailed ? h('Sum after fees') : t('Net result'),
                align: 'end',
                cell: net,
                cellMarks: () => ({ 'data-cell': 'net' }),
              },
            ])}
            rows={steps.drawn}
            rowKey={venueTradeKey}
            rowMarks={(r) => ({ 'data-testid': 'perps-closed-trade', 'data-trade': pageOf(r), 'data-closed-at': r.closedAt })}
            empty={t('Trades none')}
          />
          <MoreRows {...steps} />
        </>
      )}
      <TradesFoot journal={journal.data} />
    </div>
  );
}

type Journal = NonNullable<ReturnType<typeof useJournalTrades>['data']>;

function TradesFoot({ journal }: { journal: Journal | null }) {
  const { t } = pnlCopy.useCopy();
  const words = journalCopy.useCopy().t;
  const shown = useBalance();
  const rules = useMemo(() => (journal && journal.trades.length > 0 ? equityOf(journal) : null), [journal]);
  return (
    <>
      <p className="pdl-note">
        <a className="lt-link" data-testid="trade-history-link" href={TRADE_HISTORY_HREF}>
          {t('Trade history link')}
        </a>
      </p>
      {rules && journal ? (
        <p className="pdl-note" data-testid="perps-rules-line">
          {words('endMade', { amount: `${shown(moneyAtStep(rules.made))} ${journal.trades[0]!.feeAsset}` })} ·{' '}
          {words('endRules', { amount: `${shown(moneyAtStep(rules.rules))} ${journal.trades[0]!.feeAsset}` })}{' '}
          <a className="lt-link" href="/trade/journal?view=equity">
            {t('Rules line open')}
          </a>
        </p>
      ) : null}
    </>
  );
}

function JournalTrades({ status, owner, masked }: TradesProps) {
  const { t } = pnlCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const read = useJournalTrades(owner);
  const journal = read.data;
  const unsigned = read.failure?.code === TRADE_JOURNAL_NOT_SIGNED;
  const sorting = useDeskTable('closed-trades', journal?.trades ?? NO_TRADES, TRADE_SORT, true);
  const net = (trade: JournalTrade) =>
    trade.netPnl === null ? (
      t('Not reported')
    ) : (
      <span className="lt-signed" data-direction={hideBalances ? 'flat' : signOf(trade.netPnl)}>
        {shown(withSign(moneyAtStep(trade.netPnl)))} {trade.feeAsset}
      </span>
    );
  return (
    <div className="pdl">
      <ReadProblem failure={unsigned ? null : read.failure} venueName={status.venue.displayName} retry={read.reload} />
      {masked ? <p className="pdl-note">{t('Journal masked')}</p> : null}
      {journal ? (
        <>
          <p className="pdl-note">
            {t('Trades bound', {
              trades: t('Trades bound trades', { count: TRADE_JOURNAL_MAX_TRADES }),
              days: t('Trades bound days', { count: TRADE_JOURNAL_MAX_DAYS }),
            })}{' '}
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
          <TradesFoot journal={journal} />
        </>
      ) : unsigned ? (
        <p className="pdl-note" data-testid="perps-closed-trades-none">
          {t('Trades not signed')}
        </p>
      ) : read.failure ? null : (
        <p className="pdl-note" role="status">
          {t('Reading trades')}
        </p>
      )}
    </div>
  );
}
