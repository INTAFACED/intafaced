import { useSummit } from '../summit/summit-context';
import { Suspense, useState, type CSSProperties } from 'react';
import { Button, ButtonLink, Segmented } from '@intafaced/ui/lit';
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
import { amountAtStep, moneyAtCent, moneyDownToCent } from '../../venue/own-step';
import { fmtPct } from '../../../../data';
import { dec, decOrNull, ratio } from '../../../../data/decimal';
import { lazyPart, STAY_ON_PAGE } from '../../../../shared/lazy-room';
import { savePreferences, usePreferences } from '../../../../shared/preferences';
import { useBalance } from '../futures/desk-view';
import { onDesk, signedText } from '../futures/signed';
import { DeskDailyLoss } from '../../risk/DailyLossParts';
import { counted, useDailyLoss } from '../../risk/daily-loss-source';
import { ACCOUNT_RANGES, READ_OF, cutRange, type AccountRange } from './account-ranges';
import { accountSheetAsked, accountSheetHref } from './account-sheet-address';
import { DeskIcon } from './desk-icons';
import { HeadTitle } from './HeadTitle';
import { useSaidForTheDesk } from './read-problem';
import { deskMarketsCopy } from './markets-copy';
import { pnlCopy } from './pnl-copy';
import { clockTime, stamp } from '../../../../shared/time';
import { usePractice } from '../../../../shared/practice';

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

const TradingAccountSheet = lazyPart(() => loadTradingAccountSheet().then((m) => ({ default: m.TradingAccountSheet })), STAY_ON_PAGE);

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
  // Practice money can't be deposited, so there is nothing to press here.
  const practice = usePractice();
  return (
    <>
      <HeadTitle
        name={t('Perp account')}
        keys={
          practice ? null : (
            <ButtonLink tone="quiet" size="sm" className="deposit" href={accountSheetHref(here, true)}>
              {t('Deposit')}
            </ButtonLink>
          )
        }
      />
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

function Summary({ status, owner, figures }: { status: VenueUp; owner: string; figures?: React.ReactNode }) {
  const { t } = deskMarketsCopy.useCopy();
  const pnlWords = pnlCopy.useCopy().t;
  const shown = useBalance();
  const [range, setRange] = useState<AccountRange>('1D');
  const summary = useAccountSummary(owner);
  const said = saidBy(summary);
  const equity = said.data?.value ?? null;
  const day = useAccountHistory(owner, 'day');
  const all = useAccountHistory(owner, 'all');
  const ranged = useAccountHistory(owner, READ_OF[range]);
  const dayChange = dayPnlSince(day.data?.value.pnl ?? null);
  const today = dayChange && moneyAtCent(dayChange.change);
  const todayRatio = dayChangeRatio(day.data?.value ?? null);
  const history = ranged.data?.value ?? null;
  const now = new Date();
  const whole = all.data?.value.accountValue;
  const ranges = ACCOUNT_RANGES.filter((r) => READ_OF[r] !== 'all' || r === 'ALL' || (whole?.known && cutRange(whole.value, r, now)));
  const points = history?.accountValue.known ? (cutRange(history.accountValue.value, range, now) ?? []) : [];
  const asset = perpUnit(history?.asset ?? equity?.asset ?? '');
  const rows = equity
    ? [
        { name: t('Free to trade'), value: equity.free, inCents: moneyDownToCent },
        { name: t('Can withdraw'), value: equity.withdrawable, inCents: moneyDownToCent },
        { name: t('Margin in use'), value: equity.usedMargin, inCents: moneyAtCent },
      ].flatMap(({ name, value, inCents }) => (value === undefined ? [] : [{ name, text: inCents(value) }]))
    : [];
  const summit = useSummit();
  const unavailable = (message: string, retry: () => void) =>
    summit ? (
      <span className="sm-account-unavailable" role="status">
        {message}
        <Button tone="bare" size="sm" onClick={retry}>
          {t('Try again')}
        </Button>
      </span>
    ) : undefined;
  const dayFailed = summit && day.failure && day.failure.code !== NOT_OFFERED;
  // The desk says why its reads stopped once; the box then says "Not read." once too, for all it is missing.
  const nothingRead = useSaidForTheDesk(summary.failure) && said.data === null;
  const daySilent = useSaidForTheDesk(day.failure) && nothingRead;
  const rangeSilent = useSaidForTheDesk(ranged.failure) && nothingRead;
  const rangeFailed = summit && ranged.failure && ranged.failure.code !== NOT_OFFERED;
  const risk = <div className="account-risk">{figures}</div>;
  const overview = (
    <div className="account-overview">
      {!summit && <h3 className="overview-title">{t('Overview')}</h3>}
      {rows.map((row) => (
        <div key={row.name} className="overview-row">
          <span className="overview-label">{row.name}</span>
          <span className="overview-value lt-num">
            {shown(row.text)} {asset}
          </span>
        </div>
      ))}
    </div>
  );
  return (
    <>
      <p className="account-balance lt-num">
        <span className="lt-sr">{t('Equity')} </span>
        <span data-testid="perps-account-equity">
          {equity ? <Rolling text={`${shown(moneyAtCent(equity.equity))} ${perpUnit(equity.asset)}`} /> : '—'}
        </span>
      </p>
      {dayFailed && daySilent ? null : dayFailed ? (
        <div className="account-change" data-testid="perps-account-today">
          <ReadProblem
            failure={day.failure}
            venueName={status.venue.displayName}
            fallback={unavailable(t('Today unread short'), day.reload)}
          />
        </div>
      ) : today === null ? (
        <p className="account-change" data-testid="perps-account-today">
          <span className="muted">
            {t(
              day.failure && day.failure.code !== NOT_OFFERED
                ? 'Today unread'
                : !day.data && !day.failure
                  ? 'Today reading'
                  : 'Today unknown',
            )}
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
          <span className="muted">
            {dayChange?.since ? pnlWords('Pnl since', { time: sinceText(dayChange.since, dayChange.sameDay) }) : t('Today')}
          </span>
        </p>
      )}
      {summit && overview}
      {!summit && risk}
      <ReadProblem
        failure={summary.failure}
        venueName={status.venue.displayName}
        fallback={unavailable(t('Summary unavailable'), summary.reload)}
        kept={said.data !== null}
      />
      {said.quiet ? <LastSaidLine of={said.data} /> : null}
      {!(dayFailed && READ_OF[range] === 'day') && !rangeSilent && (
        <ReadProblem
          failure={ranged.failure?.code === NOT_OFFERED ? null : ranged.failure}
          venueName={status.venue.displayName}
          fallback={unavailable(t('History unavailable'), ranged.reload)}
        />
      )}
      {summit && risk}
      {!rangeFailed && (
        <div className="account-line">
          <TimeLine
            label={t('Value chart', { range: t(`Range ${range} name`) })}
            points={points}
            keys={t('Value keys')}
            empty={t('Value empty')}
            readout={(p) => t('Value point', { value: p.value === null ? '—' : shown(moneyAtCent(p.value)), asset, time: timeText(p.at) })}
            marks={{ 'data-testid': 'perps-account-chart' }}
          />
        </div>
      )}
      <div className="account-timeframes" data-lit-segmented="ranges">
        <Segmented<AccountRange>
          label={t('Ranges')}
          value={range}
          onChange={setRange}
          options={ranges.map((r) => ({ value: r, label: r, name: t(`Range ${r} name`) }))}
        />
      </div>
      {!summit && overview}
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

export const sinceText = (since: string, sameDay: boolean): string => (sameDay ? clockTime(since) : stamp(since));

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
