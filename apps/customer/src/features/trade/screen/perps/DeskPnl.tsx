import { useMemo, useState, type ReactNode } from 'react';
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
import type { VenueUp } from '../../venue-api';
import { ReadProblem } from '../../venue/VenueKit';
import { JOURNAL_POLL_MS } from '../../venue/poll';
import { useDeskTable, type DeskColumnKeys } from '../../venue/table-view';
import { displayAmount } from '../../../../shared/money';
import { clockTime, stamp } from '../../../../shared/time';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import { useBalance, useDeskView } from '../futures/desk-view';
import { SignInLink, WalletStep } from '../futures/NextStep';
import { onDesk, signedText } from '../futures/signed';
import {
  NOT_OFFERED,
  RANGE_NAME,
  RANGE_WORD,
  RANGES,
  perpUnit,
  rangeChange,
  dayPnlSince,
  timeText,
  useAccountHistory,
  useAccountSummary,
  type Range,
} from './DeskAccount';
import { DayCalendar } from './DeskCalendar';
import { MarketResults } from './DeskPnlMarkets';
import { deskMarketsCopy } from './markets-copy';
import { pnlCopy } from './pnl-copy';
import type { PnlView } from './pnl-view';
import { useDeskPlace, useScrolledTo } from './places';

export type { PnlView };

const signOf = (value: string) => (value.startsWith('-') ? 'down' : /[1-9]/.test(value) ? 'up' : 'flat');
const withSign = (value: string) => onDesk(signedText(value), value.startsWith('-') ? value : `+${value}`);
const pointsOf = (series: { known: true; value: readonly TimePoint[] } | { known: false } | undefined): readonly TimePoint[] =>
  series?.known ? series.value : [];

export function AccountPnl({
  status,
  owner,
  asset,
  view,
  showView,
}: {
  status: VenueUp;
  owner: string | null;
  asset: string | null;
  view: PnlView;
  showView: (view: PnlView) => void;
}) {
  const { t } = pnlCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  if (!owner) return <WaitsForAccount signedOut={t('Pnl signed out')} noWallet={t('Pnl no wallet')} />;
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
  const asset = perpUnit(history?.asset ?? '');
  const day = range === 'day' ? dayPnlSince(history?.pnl ?? null) : null;
  const change = range === 'day' ? (day ? displayAmount(day.change) : null) : rangeChange(history?.pnl ?? null);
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

export function ClosedTrades({ status, owner }: { status: VenueUp; owner: string | null }) {
  const { t } = pnlCopy.useCopy();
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
  return <OwnTrades status={status} owner={owner} masked={journal} />;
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
  const unsigned = read.failure?.code === TRADE_JOURNAL_NOT_SIGNED;
  const sorting = useDeskTable('closed-trades', journal?.trades ?? NO_TRADES, TRADE_SORT, true);
  const rules = useMemo(() => (journal && journal.trades.length > 0 ? equityOf(journal) : null), [journal]);
  const words = journalCopy.useCopy().t;
  const net = (trade: JournalTrade) =>
    trade.netPnl === null ? (
      t('Not reported')
    ) : (
      <span className="lt-signed" data-direction={hideBalances ? 'flat' : signOf(trade.netPnl)}>
        {shown(withSign(displayAmount(trade.netPnl, 2)))} {trade.feeAsset}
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
          <p className="pdl-note">
            <a className="lt-link" data-testid="trade-history-link" href={TRADE_HISTORY_HREF}>
              {t('Trade history link')}
            </a>
          </p>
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
