import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { useVenueRead } from '../../venue/shared-read';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { ReadProblem, useVenueApi, VENUE_POLL_MS } from '../../venue/VenueKit';
import { displayAmount } from '../../../../shared/money';
import { useBalance, useDeskView } from '../futures/desk-view';
import { DayKey, useDayKeys } from './DayKey';
import { DayTrades } from './DayTrades';
import { useDayPicked, type DayLink } from './day-picked';
import { monthBy, monthFunding, monthStart, monthSum, utcMonth, weeksOf, type DayResult } from './day-results';
import { closedOn } from './how-traded';
import { HowTraded, HowTradedCounted, resultSign, resultText, withSign } from './HowTraded';
import { useMonthTraded } from './month-traded';
import { pnlCopy } from './pnl-copy';
import { HowCalculated } from './pnl-how';
import { tradedCopy } from './traded-copy';
import { dayHeading, monthHeading, utcDay, weekdayShort } from '../../../../shared/time';

const FUNDING_WINDOW_MS = 90 * 86_400_000;

const WEEK_FROM_MONDAY = [1, 2, 3, 4, 5, 6, 7].map((n) => `2024-01-0${n}`);

export function DayCalendar({
  status,
  owner,
  asset,
  perps,
  link,
  viewKeys,
}: {
  status: VenueUp;
  owner: string;
  asset: string | null;
  perps: readonly VenueMarket[];
  link: DayLink;
  viewKeys: ReactNode;
}) {
  const { t } = pnlCopy.useCopy();
  const w = tradedCopy.useCopy().t;
  const venue = useVenueApi();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const thisMonth = utcMonth(Date.now());
  const [picked, setPicked] = useState<string | null>(null);
  const month = picked ?? thisMonth;
  const showMonth = (next: string) => setPicked(next >= thisMonth ? null : next);
  const step = (by: number) => showMonth(monthBy(month, by));
  const { read, days, closed } = useMonthTraded({ owner, asset, perps, month });
  const desktop = useAppProduct() === 'desktop';
  const since = useMemo(() => new Date(Date.now() - FUNDING_WINDOW_MS).toISOString(), []);
  const funding = useVenueRead(
    (signal) => (desktop ? venue.fundingPayments(owner, since, signal) : Promise.resolve(null)),
    desktop ? `funding:${owner}` : null,
    VENUE_POLL_MS,
  );
  const covered = desktop && monthStart(month) >= since;
  const payments = covered ? (funding.data?.value ?? null) : null;
  const results = new Map(days.map((one) => [one.day, one]));
  const sum = desktop && asset !== null && read.data ? monthSum(days, payments && monthFunding(payments, month, asset)) : null;
  const total = sum?.result ?? (read.data && days.every((one) => one.state !== 'unknown') ? '0' : null);
  const today = utcDay(Date.now());
  const [dayOpen, pickDay] = useDayPicked(link, owner);
  const [pressed, setPressed] = useState(false);
  const keys = useDayKeys(month, today, dayOpen, showMonth);
  const opened = desktop && !link.listed ? dayOpen : null;
  const monthName = monthHeading(month);
  const weeks = weeksOf(month);
  const cell = (day: string) => {
    const one: DayResult = results.get(day) ?? { day, state: 'unknown' };
    const trades = closed && closedOn(closed, day);
    const date = trades?.length ? w('Day name', { day: dayHeading(day), count: trades.length }) : dayHeading(day);
    const exact = one.state === 'result' ? `${shown(withSign(displayAmount(one.result, 2)))} ${asset}` : null;
    const words = exact ?? (one.state === 'none' ? t('Day none') : one.state === 'unknown' ? t('Day unknown') : t('Day ahead'));
    const name = t('Day name', { date, words });
    const result =
      one.state === 'result' ? (
        <span aria-hidden="true" className="pdl-day-result lt-signed" data-direction={hideBalances ? 'flat' : resultSign(one.result)}>
          {shown(resultText(one.result))}
        </span>
      ) : null;
    return (
      <td key={day} className="pdl-day" data-testid="perps-day" data-day={day} data-state={one.state} title={name}>
        {desktop && day <= today ? (
          <DayKey
            one={one}
            name={name}
            result={result}
            trades={trades}
            today={today}
            picked={dayOpen}
            keys={keys}
            pick={(next) => {
              setPressed(true);
              pickDay(next);
            }}
          />
        ) : (
          <>
            <span aria-hidden="true" className="pdl-day-n">
              {Number(day.slice(8))}
            </span>
            {result}
            <span className="lit-sr">{name}</span>
          </>
        )}
      </td>
    );
  };
  const basis = t('Calendar day ends');
  const how = t(sum?.net ? 'Calendar note funding' : 'Calendar note', { asset: asset ?? '—' });
  if (opened !== null)
    return (
      <div className="pdl" data-testid="perps-calendar-day">
        <div className="pdl-bar">{viewKeys}</div>
        <DayTrades
          status={status}
          owner={owner}
          asset={asset}
          perps={perps}
          day={opened}
          back="Back to calendar"
          onBack={() => {
            keys.focus(opened);
            pickDay(null);
          }}
          takesFocus={pressed}
        />
      </div>
    );
  const facts =
    sum &&
    [
      t('Month sum days', { up: String(sum.up), down: String(sum.down) }),
      sum.funding === null ? null : t('Month sum funding', { amount: shown(resultText(sum.funding)) }),
      sum.net === null ? null : (
        <span data-testid="perps-calendar-net">
          {t('Month sum net')}{' '}
          <b className="lt-num lt-signed" data-direction={hideBalances ? 'flat' : resultSign(sum.net)}>
            {shown(resultText(sum.net))}
          </b>
        </span>
      ),
      sum.unknown > 0 ? t('Month sum unknown', { count: sum.unknown }) : null,
    ].filter((fact) => fact !== null);
  return (
    <div className="pdl" data-testid="perps-calendar">
      <div className="pdl-bar">{viewKeys}</div>
      <div className="pdl-bar">
        <Button size="sm" tone="quiet" aria-label={t('Month before')} onClick={() => step(-1)}>
          <ChevronLeft size={16} aria-hidden="true" />
        </Button>
        <span aria-live="polite" data-testid="perps-calendar-month">
          {monthName}
        </span>
        <Button size="sm" tone="quiet" aria-label={t('Month after')} disabled={month >= thisMonth} onClick={() => step(1)}>
          <ChevronRight size={16} aria-hidden="true" />
        </Button>
        {desktop ? (
          <span className="pdl-month-sum" data-testid="perps-calendar-sum">
            {facts?.map((fact, i) => (
              <Fragment key={i}>
                {i > 0 ? ' · ' : null}
                {fact}
              </Fragment>
            ))}
          </span>
        ) : null}
      </div>
      <ReadProblem failure={read.failure} venueName={status.venue.displayName} retry={read.reload} />
      {asset === null ? <p className="pdl-note">{t('Calendar no asset')}</p> : null}
      {asset !== null && !read.data && !read.failure ? (
        <p className="pdl-note" role="status">
          {t('Reading')}
        </p>
      ) : null}
      {desktop ? (
        <>
          {asset === null ? null : <HowTraded month={month} asset={asset} result={total} days={days} closed={closed} />}
          <div className="pdl-basis">
            <p className="pdl-note">{basis}</p>
            <HowCalculated>
              <HowTradedCounted />
              {how}
            </HowCalculated>
          </div>
        </>
      ) : null}
      <table className="pdl-calendar" role={desktop ? 'grid' : undefined}>
        <caption className="lit-sr">{t('Calendar caption', { month: monthName })}</caption>
        <thead>
          <tr>
            {WEEK_FROM_MONDAY.map((day) => (
              <th key={day} scope="col">
                {weekdayShort(day)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, w) => (
            <tr key={w}>{week.map((day, i) => (day ? cell(day) : <td key={i} />))}</tr>
          ))}
        </tbody>
      </table>
      {desktop ? null : (
        <p className="pdl-note">
          {basis} {how}
        </p>
      )}
    </div>
  );
}
