import { useOnDesk } from '../summit/on-desk';
import { Suspense, lazy, useState, type CSSProperties } from 'react';
import { Button, ButtonLink, Segmented, UNKNOWN } from '@intafaced/ui/lit';
import { TimeLine, subtractDecimals } from '@intafaced/ui/lit/templates';
import { loadTradingAccountSheet } from '../..';
import { navigate, useLocation } from '../../../../app/location';
import { useUnverified } from '../../venue/public-reads';
import { useAccountHistoryOf } from '../../venue/account-history';
import { useVenueRead } from '../../venue/shared-read';
import { saidBy } from '../../venue/last-said';
import { LastSaidLine } from '../../venue/LastSaidLine';
import type { VenueUp } from '../../venue-api';
import { ReadProblem, VENUE_POLL_MS, useVenueApi } from '../../venue/VenueKit';
import { amountAtStep, moneyAtStep } from '../../venue/own-step';
import { fmtPct } from '../../../../data';
import { dec, decOrNull, ratio } from '../../../../data/decimal';
import { savePreferences, usePreferences } from '../../../../shared/preferences';
import { useBalance } from '../futures/desk-view';
import { onDesk, signedText } from '../futures/signed';
import { DeskDailyLoss } from '../../risk/DailyLossParts';
import { counted, useDailyLoss } from '../../risk/daily-loss-source';
import { ACCOUNT_RANGES, READ_OF, cutRange, type AccountRange } from './account-ranges';
import { accountSheetAsked, accountSheetHref } from './account-sheet-address';
import { DeskIcon } from './desk-icons';
import { InPanelHead } from './InPanelHead';
import { deskMarketsCopy } from './markets-copy';
import './account.css';
import { stamp } from '../../../../shared/time';

export type Range = 'day' | 'week' | 'month' | 'all';

export const perpUnit = (asset: string): string => asset.replace(/-PERP$/, '');
export const NOT_OFFERED = 'trade.venue.not_offered';
export const RANGES: readonly Range[] = ['day', 'week', 'month', 'all'];
export const RANGE_WORD = { day: '1D', week: '1W', month: '1M', all: 'ALL' } as const;
export const RANGE_NAME = { day: 'Range 1D name', week: 'Range 1W name', month: 'Range 1M name', all: 'Range ALL name' } as const;

export function AccountPrivacy() {
  const { t } = deskMarketsCopy.useCopy();
  const { hideBalances } = usePreferences();
  const name = hideBalances ? t('Show figures') : t('Hide figures');
  return (
    <Button
      tone="bare"
      className="chrome-btn"
      data-testid="account-privacy"
      aria-pressed={hideBalances}
      aria-label={name}
      title={name}
      onClick={() => savePreferences({ hideBalances: !hideBalances })}
    >
      <DeskIcon name={hideBalances ? 'eye-off' : 'eye'} />
    </Button>
  );
}

const TradingAccountSheet = lazy(() => loadTradingAccountSheet().then((m) => ({ default: m.TradingAccountSheet })));

export function AccountSheet({ status, owner }: { status: VenueUp; owner: string | null }) {
  const here = useLocation();
  if (!accountSheetAsked(here) || !owner) return null;
  return (
    <Suspense fallback={null}>
      <TradingAccountSheet status={status} onClose={() => navigate(accountSheetHref(location.pathname + location.search, false), true)} />
    </Suspense>
  );
}

export function AccountInfo({
  status,
  owner,
  nextStep,
  figures,
  warning,
}: {
  status: VenueUp;
  owner: string | null;
  nextStep?: React.ReactNode;
  figures?: React.ReactNode;
  warning?: React.ReactNode;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const unverified = useUnverified();
  const here = useLocation();
  return (
    <>
      <InPanelHead>
        <div className="account-head">
          <h2 data-panel-title="">{t('Perp account')}</h2>
          <ButtonLink tone="quiet" size="sm" className="deposit" href={accountSheetHref(here, true)}>
            {t('Deposit')}
          </ButtonLink>
        </div>
      </InPanelHead>
      <div className="account-step">{nextStep}</div>
      {warning}
      {accountSheetAsked(here) && !owner && !unverified ? (
        <p className="account-note" role="status" data-testid="perps-account-move-waits">
          {t('Move waits for wallet')}
        </p>
      ) : null}
      {owner ? (
        <Summary status={status} owner={owner} figures={figures} />
      ) : unverified ? null : (
        <p className="account-note">{t('No wallet')}</p>
      )}
    </>
  );
}

export function AccountDailyLoss({ owner }: { owner: string | null }) {
  const read = useDailyLoss(owner, { terms: true });
  return <DeskDailyLoss view={read.status === 'ready' ? counted(read.data) : null} where="account" />;
}

export function useAccountSummary(owner: string | null) {
  const venue = useVenueApi();
  return useVenueRead(
    (signal) => (owner ? venue.accountSummary(owner, signal) : Promise.resolve(null)),
    `perps-account-summary:${owner ?? ''}`,
    VENUE_POLL_MS,
  );
}

export function useAccountHistory(owner: string | null, range: Range) {
  return useAccountHistoryOf(useVenueApi(), owner, range);
}

function useSummary(owner: string) {
  const [range, setRange] = useState<AccountRange>('1D');
  const summary = useAccountSummary(owner);
  const said = saidBy(summary);
  const day = useAccountHistory(owner, 'day');
  const all = useAccountHistory(owner, 'all');
  const ranged = useAccountHistory(owner, READ_OF[range]);
  const history = ranged.data?.value ?? null;
  const now = new Date();
  const whole = all.data?.value.accountValue;
  const ranges = ACCOUNT_RANGES.filter((r) => READ_OF[r] !== 'all' || r === 'ALL' || (whole?.known && cutRange(whole.value, r, now)));
  const points = history?.accountValue.known ? (cutRange(history.accountValue.value, range, now) ?? []) : [];
  return { range, setRange, summary, said, day, ranged, history, ranges, points, today: dayPnl(day.data?.value.pnl ?? null) };
}

function Summary(props: { status: VenueUp; owner: string; figures?: React.ReactNode }) {
  return useOnDesk() ? <DeskSummary {...props} /> : <PhoneSummary {...props} />;
}

const missed = (failure: { code?: string } | null) => failure !== null && failure.code !== NOT_OFFERED;

function DeskSummary({ status, owner, figures }: { status: VenueUp; owner: string; figures?: React.ReactNode }) {
  const { t } = deskMarketsCopy.useCopy();
  const shown = useBalance();
  const { range, setRange, summary, said, day, ranged, history, ranges, points, today } = useSummary(owner);
  const equity = said.data?.value ?? null;
  const unit = perpUnit(equity?.asset ?? history?.asset ?? '');
  const ratio = dayChangeRatio(day.data?.value ?? null);
  const again = (retry: () => void) => (
    <Button tone="bare" className="ac-again" onClick={retry}>
      {t('Try again')}
    </Button>
  );
  const problem = (read: { failure: typeof summary.failure; reload: () => void }, words: string, kept = false) => (
    <ReadProblem
      failure={read.failure}
      venueName={status.venue.displayName}
      kept={kept}
      fallback={
        <p className="ac-note" role="status">
          {words} {again(read.reload)}
        </p>
      }
    />
  );
  const amount = (value: string | undefined) => (value === undefined ? UNKNOWN : shown(moneyAtStep(value)));
  return (
    <div className="ac">
      <p className="ac-balance lt-num">
        <span className="lt-sr">{t('Equity')} </span>
        <span data-testid="perps-account-equity">
          {equity ? (
            <>
              <Rolling text={amount(equity.equity)} /> <small>{unit}</small>
            </>
          ) : (
            UNKNOWN
          )}
        </span>
      </p>
      {problem(summary, t('Summary unavailable'), said.data !== null)}
      {said.quiet ? <LastSaidLine of={said.data} /> : null}
      <dl className="ac-rows">
        <div className="ac-row">
          <dt>{t('Today result')}</dt>
          <dd
            data-testid="perps-account-today"
            data-sign={today === null ? undefined : today.startsWith('-') ? 'down' : /[1-9]/.test(today) ? 'up' : 'flat'}
          >
            {today === null ? (
              missed(day.failure) ? (
                <>
                  {t('Unavailable')} {again(day.reload)}
                </>
              ) : (
                t(!day.data && !day.failure ? 'Reading' : 'Unavailable')
              )
            ) : (
              <>
                <span>{shown(signedText(moneyAtStep(today)))}</span>
                {ratio === null ? null : (
                  <>
                    {' '}
                    <span data-testid="perps-account-today-pct">({shown(fmtPct(ratio))})</span>
                  </>
                )}
              </>
            )}
          </dd>
        </div>
      </dl>
      <dl className="ac-rows ac-part" data-testid="perps-account-money">
        <div className="ac-row">
          <dt>{t('Free to trade')}</dt>
          <dd>{amount(equity?.free)}</dd>
        </div>
        {equity?.withdrawable !== undefined && equity.withdrawable !== equity.free ? (
          <div className="ac-row">
            <dt>{t('Can withdraw')}</dt>
            <dd>{amount(equity.withdrawable)}</dd>
          </div>
        ) : null}
        <div className="ac-row">
          <dt>{t('Margin in use')}</dt>
          <dd>{amount(equity?.usedMargin)}</dd>
        </div>
      </dl>
      {figures}
      <div className="ac-history ac-part">
        <div className="ac-ranges" data-lit-segmented="ranges">
          <span aria-hidden="true">{t('History')}</span>
          <Segmented<AccountRange>
            label={t('Ranges')}
            value={range}
            onChange={setRange}
            options={ranges.map((r) => ({ value: r, label: r === 'ALL' ? t('Range all') : r, name: t(`Range ${r} name`) }))}
          />
        </div>
        {missed(ranged.failure) ? (
          missed(day.failure) && READ_OF[range] === 'day' ? (
            <p className="ac-note">{t('History unavailable')}</p>
          ) : (
            problem(ranged, t('History unavailable'))
          )
        ) : (
          <TimeLine
            label={t('Value chart', { range: t(`Range ${range} name`) })}
            points={points}
            keys={t('Value keys')}
            empty={t('No history')}
            readout={(p) =>
              t('Value point', { value: p.value === null ? UNKNOWN : shown(moneyAtStep(p.value)), asset: unit, time: timeText(p.at) })
            }
            marks={{ 'data-testid': 'perps-account-chart' }}
          />
        )}
      </div>
    </div>
  );
}

function PhoneSummary({ status, owner, figures }: { status: VenueUp; owner: string; figures?: React.ReactNode }) {
  const { t } = deskMarketsCopy.useCopy();
  const shown = useBalance();
  const { range, setRange, summary, said, day, ranged, history, ranges, points } = useSummary(owner);
  const equity = said.data?.value ?? null;
  const today = todayChange(day.data?.value.pnl ?? null);
  const todayRatio = dayChangeRatio(day.data?.value ?? null);
  const asset = perpUnit(history?.asset ?? equity?.asset ?? '');
  const rows = equity
    ? [
        [t('Free to trade'), equity.free],
        [t('Can withdraw'), equity.withdrawable],
        [t('Margin in use'), equity.usedMargin],
      ].flatMap(([name, value]) => (name && value !== undefined ? [{ name, value }] : []))
    : [];
  return (
    <>
      <p className="account-balance lt-num">
        <span className="lt-sr">{t('Equity')} </span>
        <span data-testid="perps-account-equity">
          {equity ? <Rolling text={`${shown(moneyAtStep(equity.equity))} ${perpUnit(equity.asset)}`} /> : '—'}
        </span>
      </p>
      {today === null ? (
        <p className="account-change" data-testid="perps-account-today">
          <span className="muted">
            {t(missed(day.failure) ? 'Today unread' : !day.data && !day.failure ? 'Today reading' : 'Today unknown')}
          </span>
        </p>
      ) : (
        <p className="account-change" data-testid="perps-account-today" data-sign={today.startsWith('-') ? 'down' : 'up'}>
          <DeskIcon name="triangle" />
          <span className="pos lt-num">
            {shown(onDesk(signedText(today), today.startsWith('-') ? today : `+${today}`))} {asset}
          </span>
          {todayRatio === null ? null : (
            <>
              {' '}
              <span className="pos lt-num" data-testid="perps-account-today-pct">
                ({shown(fmtPct(todayRatio))})
              </span>
            </>
          )}{' '}
          <span className="muted">{t('Today')}</span>
        </p>
      )}
      <div className="account-risk">{figures}</div>
      <ReadProblem failure={summary.failure} venueName={status.venue.displayName} kept={said.data !== null} />
      {said.quiet ? <LastSaidLine of={said.data} /> : null}
      <ReadProblem failure={missed(ranged.failure) ? ranged.failure : null} venueName={status.venue.displayName} />
      <div className="account-line">
        <TimeLine
          label={t('Value chart', { range: t(`Range ${range} name`) })}
          points={points}
          keys={t('Value keys')}
          empty={t('Value empty')}
          readout={(p) => t('Value point', { value: p.value === null ? '—' : shown(moneyAtStep(p.value)), asset, time: timeText(p.at) })}
          marks={{ 'data-testid': 'perps-account-chart' }}
        />
      </div>
      <div className="account-timeframes" data-lit-segmented="ranges">
        <Segmented<AccountRange>
          label={t('Ranges')}
          value={range}
          onChange={setRange}
          options={ranges.map((r) => ({ value: r, label: r, name: t(`Range ${r} name`) }))}
        />
      </div>
      <div className="account-overview">
        <h3 className="overview-title">{t('Overview')}</h3>
        {rows.map((row) => (
          <div key={row.name} className="overview-row">
            <span className="overview-label">{row.name}</span>
            <span className="overview-value lt-num">
              {shown(moneyAtStep(row.value))} {asset}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

type PnlSeries = { known: true; value: readonly { at: string; value: string }[] } | { known: false };

const DAY_MS = 86_400_000;
const DAY_START_NEAR_MS = 90 * 60_000;

export function dayPnl(pnl: PnlSeries | null): string | null {
  const span = daySpan(pnl);
  return span ? subtractDecimals(span.last.value, span.from.value) : null;
}

function daySpan(pnl: PnlSeries | null): { from: { at: string; value: string }; last: { at: string; value: string } } | null {
  if (!pnl?.known || pnl.value.length === 0) return null;
  const last = pnl.value[pnl.value.length - 1]!;
  const lastAt = Date.parse(last.at);
  if (Number.isNaN(lastAt)) return null;
  const start = Math.floor(lastAt / DAY_MS) * DAY_MS;
  const near = (p: { at: string }) => Math.abs(Date.parse(p.at) - start) <= DAY_START_NEAR_MS;
  const before = pnl.value.filter((p) => Date.parse(p.at) <= start && near(p)).at(-1);
  const from = before ?? pnl.value.find((p) => Date.parse(p.at) > start && near(p));
  return from ? { from, last } : null;
}

export function dayPnlSince(pnl: PnlSeries | null): { change: string; since: string | null; sameDay: boolean } | null {
  const exact = dayPnl(pnl);
  if (exact !== null) return { change: exact, since: null, sameDay: true };
  if (!pnl?.known || pnl.value.length < 2) return null;
  const last = pnl.value[pnl.value.length - 1]!;
  const lastAt = Date.parse(last.at);
  if (Number.isNaN(lastAt)) return null;
  const start = Math.floor(lastAt / DAY_MS) * DAY_MS;
  const today = pnl.value.find((p) => Date.parse(p.at) >= start);
  const sameDay = today !== undefined && today !== last;
  const from = sameDay ? today : pnl.value[0]!;
  return { change: subtractDecimals(last.value, from.value), since: from.at, sameDay };
}

function dayChangeRatio(history: { pnl: PnlSeries; accountValue: PnlSeries } | null): string | null {
  const span = daySpan(history?.pnl ?? null);
  const values = history?.accountValue;
  if (!span || !values?.known) return null;
  const at = Date.parse(span.from.at);
  const start = dec(values.value.find((p) => Date.parse(p.at) === at)?.value);
  const change = dec(subtractDecimals(span.last.value, span.from.value));
  return start === null || change === null ? null : decOrNull(ratio(change, start));
}

export function todayChange(pnl: PnlSeries | null): string | null {
  const change = dayPnl(pnl);
  return change === null ? null : amountAtStep(change, 'USDC');
}

export function rangeChange(pnl: PnlSeries | null): string | null {
  if (!pnl?.known || pnl.value.length < 2) return null;
  return amountAtStep(subtractDecimals(pnl.value[pnl.value.length - 1]!.value, pnl.value[0]!.value), 'USDC');
}

export function timeText(iso: string): string {
  return Number.isNaN(Date.parse(iso)) ? iso : stamp(iso);
}

function Rolling({ text }: { text: string }) {
  const chars = [...text];
  return (
    <>
      {chars.map((c, i) =>
        /\d/.test(c) ? (
          <span key={chars.length - i} className="pd-roll" style={{ '--pd-roll': c } as CSSProperties}>
            {c}
          </span>
        ) : (
          c
        ),
      )}
    </>
  );
}
