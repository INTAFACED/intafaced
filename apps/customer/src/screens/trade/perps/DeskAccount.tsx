import { Suspense, lazy, useState, type CSSProperties } from 'react';
import { Button, ButtonLink, Segmented } from '@intafaced/ui/lit';
import { TimeLine, subtractDecimals } from '@intafaced/ui/lit/templates';
import { dateTimeFormatter } from '@intafaced/i18n/display';
import { loadTradingAccountSheet } from '../../../features/trade';
import { navigate, useLocation } from '../../../app/location';
import { useUnverified } from '../../../features/trade/venue/public-reads';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import type { VenueUp } from '../../../features/trade/venue-api';
import { ReadProblem, TestMark, VENUE_POLL_MS, useVenueApi } from '../../../features/trade/venue/VenueKit';
import { displayAmount } from '../../../shared/money';
import { fmtPct } from '../../../data';
import { dec, decOrNull, ratio } from '../../../data/decimal';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { useBalance } from '../futures/desk-view';
import { DeskDailyLoss } from '../../../features/trade/risk/DailyLossParts';
import { counted, useDailyLoss } from '../../../features/trade/risk/daily-loss-source';
import { ACCOUNT_RANGES, READ_OF, cutRange, type AccountRange } from './account-ranges';
import { accountSheetAsked, accountSheetHref } from './account-sheet-address';
import { DeskIcon } from './desk-icons';
import { deskMarketsCopy } from './markets-copy';

export type Range = 'day' | 'week' | 'month' | 'all';

/**
 * The unit of a perp account's figures: the venue names its perpetual account's USDC apart from spot's (`USDC-PERP`, the
 * adapter's `marginBalance`), and the panel's heading already says which account it is, so the figures read in USDC.
 */
export const perpUnit = (asset: string): string => asset.replace(/-PERP$/, '');
/** A venue that publishes no account history: the chart says so in its empty line, not as a read problem. */
export const NOT_OFFERED = 'trade.venue.not_offered';
export const RANGES: readonly Range[] = ['day', 'week', 'month', 'all'];
export const RANGE_WORD = { day: '1D', week: '1W', month: '1M', all: 'ALL' } as const;
export const RANGE_NAME = { day: 'Range 1D name', week: 'Range 1W name', month: 'Range 1M name', all: 'Range ALL name' } as const;

/**
 * The account panel's eye key: one press flips the desk's privacy mode, the one `hideBalances` setting the top bar's
 * Settings menu and the settings page show too. An open eye while the figures show, a crossed eye while they are hidden;
 * its name says what a press does.
 */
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

/**
 * The trading account's move-money sheet over the desk (deposit, withdraw, and moves between spot and perps, each with its
 * own review), open while the address asks for it. It waits for the connected wallet: the desk's own wallet bar, under it,
 * connects one, and the Account panel says so meanwhile. Closing it takes the ask off the address.
 */
export function AccountSheet({ status, owner }: { status: VenueUp; owner: string | null }) {
  const here = useLocation();
  if (!accountSheetAsked(here) || !owner) return null;
  return (
    <Suspense fallback={null}>
      <TradingAccountSheet status={status} onClose={() => navigate(accountSheetHref(location.pathname + location.search, false), true)} />
    </Suspense>
  );
}

/**
 * The desk's account panel, the redesign's: the venue account's equity large, today's change, `figures` (the desk's risk
 * totals and the flatten hold, seen with nothing scrolled), its value over a range, then the overview (what it can still
 * use). Every figure is the venue's own; one it doesn't publish says so. Privacy mode masks every figure; the line keeps its shape.
 */
export function AccountInfo({
  status,
  owner,
  nextStep,
  figures,
  warning,
}: {
  status: VenueUp;
  owner: string | null;
  /** What the person does next before they can trade, the panel's main key. */
  nextStep?: React.ReactNode;
  figures?: React.ReactNode;
  /** The daily loss limit's warning (AccountDailyLoss), under the next step. */
  warning?: React.ReactNode;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const unverified = useUnverified();
  const here = useLocation();
  return (
    <>
      <div className="account-head">
        <h2 data-panel-title="">
          {t('Perp account')} <TestMark test={status.test} />
        </h2>
        <ButtonLink tone="quiet" size="sm" className="deposit" href={accountSheetHref(here, true)}>
          {t('Deposit')}
        </ButtonLink>
      </div>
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

/**
 * The Account panel's daily loss limit warning once today's loss has reached it (J-derivatives-35), as the ticket shows
 * it: the ticket's read, shared, so it asks nothing more.
 */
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

/** The account's value and P&L over a range, one read however many panels show it. */
export function useAccountHistory(owner: string | null, range: Range) {
  const venue = useVenueApi();
  return useVenueRead(
    (signal) => (owner ? venue.accountHistory(owner, range, signal) : Promise.resolve(null)),
    `perps-account-history:${owner ?? ''}:${range}`,
    VENUE_POLL_MS,
  );
}

function Summary({ status, owner, figures }: { status: VenueUp; owner: string; figures?: React.ReactNode }) {
  const { t } = deskMarketsCopy.useCopy();
  const shown = useBalance();
  const [range, setRange] = useState<AccountRange>('1D');
  const summary = useAccountSummary(owner);
  const equity = summary.data?.value ?? null;
  const day = useAccountHistory(owner, 'day');
  const all = useAccountHistory(owner, 'all');
  const ranged = useAccountHistory(owner, READ_OF[range]);
  const today = todayChange(day.data?.value.pnl ?? null);
  const todayRatio = dayChangeRatio(day.data?.value ?? null);
  const history = ranged.data?.value ?? null;
  const now = new Date();
  const whole = all.data?.value.accountValue;
  const ranges = ACCOUNT_RANGES.filter((r) => READ_OF[r] !== 'all' || r === 'ALL' || (whole?.known && cutRange(whole.value, r, now)));
  const points = history?.accountValue.known ? (cutRange(history.accountValue.value, range, now) ?? []) : [];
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
          {equity ? <Rolling text={`${shown(displayAmount(equity.equity, 2))} ${perpUnit(equity.asset)}`} /> : '—'}
        </span>
      </p>
      {today === null ? (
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
            {shown(today.startsWith('-') ? today : `+${today}`)} {asset}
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
      <ReadProblem failure={summary.failure} venueName={status.venue.displayName} />
      <ReadProblem failure={ranged.failure?.code === NOT_OFFERED ? null : ranged.failure} venueName={status.venue.displayName} />
      <div className="account-line">
        <TimeLine
          label={t('Value chart', { range: t(`Range ${range} name`) })}
          points={points}
          keys={t('Value keys')}
          empty={t('Value empty')}
          readout={(p) =>
            t('Value point', { value: p.value === null ? '—' : shown(displayAmount(p.value, 2)), asset, time: timeText(p.at) })
          }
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
              {shown(displayAmount(row.value, 2))} {asset}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

type PnlSeries = { known: true; value: readonly { at: string; value: string }[] } | { known: false };

const DAY_MS = 86_400_000;
/**
 * How far from 00:00 UTC a point of the venue's day series may stand and still mark where the day began. The venue's day
 * series has a point about every 2h20m (its recorded answer, `portfolio-account.json`), so one always stands within 70 minutes.
 */
const DAY_START_NEAR_MS = 90 * 60_000;

/**
 * The account's result today: the venue's cumulative P&L series' last point less its point at the start of that
 * point's UTC day, the day the daily loss limit counts (00:00 UTC). The venue's "day" series is a rolling window of about 26
 * hours, so its first point is not the day's start. The point taken is the last at or before 00:00 UTC within
 * `DAY_START_NEAR_MS`, else the first after it within that; with neither, or none published, null: never the window's change.
 */
export function dayPnl(pnl: PnlSeries | null): string | null {
  const span = daySpan(pnl);
  return span ? subtractDecimals(span.last.value, span.from.value) : null;
}

/** The two points of the P&L series today's change is taken between (dayPnl), or null. */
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

/**
 * Today's change as a ratio of the account's value where the day began: dayPnl over the venue's own account value at the
 * very point the change is taken from. Null when the venue publishes no value at that point, or it is zero: never a
 * value from another time.
 */
function dayChangeRatio(history: { pnl: PnlSeries; accountValue: PnlSeries } | null): string | null {
  const span = daySpan(history?.pnl ?? null);
  const values = history?.accountValue;
  if (!span || !values?.known) return null;
  const at = Date.parse(span.from.at);
  const start = dec(values.value.find((p) => Date.parse(p.at) === at)?.value);
  const change = dec(subtractDecimals(span.last.value, span.from.value));
  return start === null || change === null ? null : decOrNull(ratio(change, start));
}

/** Today's change as the account panels show it. */
export function todayChange(pnl: PnlSeries | null): string | null {
  const change = dayPnl(pnl);
  return change === null ? null : displayAmount(change);
}

/** The change over a range: the venue's series, its last point less its first, exact; null with fewer than two points or none published. */
export function rangeChange(pnl: PnlSeries | null): string | null {
  if (!pnl?.known || pnl.value.length < 2) return null;
  return displayAmount(subtractDecimals(pnl.value[pnl.value.length - 1]!.value, pnl.value[0]!.value));
}

export function timeText(iso: string): string {
  try {
    return dateTimeFormatter({ dateStyle: 'medium', timeStyle: 'short' }, 'en-GB').format(new Date(iso));
  } catch {
    return iso;
  }
}

/**
 * A figure whose digits roll to their new value, as the redesign's equity does: each digit stays in the text,
 * drawn by a column of 0 to 9 that slides by its transform (perps.css `.pd-roll`). Digits are keyed from the end, so a
 * figure that grows a digit rolls the ones it kept.
 */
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
