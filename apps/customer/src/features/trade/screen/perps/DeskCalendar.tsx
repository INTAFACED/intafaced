import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { dec, roundScaled, toFixedString } from '../../../../data/decimal';
import { useVenueRead } from '../../venue/shared-read';
import type { VenueFill, VenueUp } from '../../venue-api';
import { ReadProblem, useVenueApi, VENUE_POLL_MS } from '../../venue/VenueKit';
import { displayAmount } from '../../../../shared/money';
import { moneyAtStep } from '../../venue/own-step';
import { useBalance, useDeskView } from '../futures/desk-view';
import { onDesk, signedText } from '../futures/signed';
import { dayResults, monthBy, monthFunding, monthStart, monthSum, utcMonth, weeksOf, type DayResult } from './day-results';
import { pnlCopy } from './pnl-copy';
import { HowCalculated } from './pnl-how';
import { dayHeading, monthHeading, weekdayShort } from '../../../../shared/time';

const MONTH_POLL_MS = 60_000;
const FUNDING_WINDOW_MS = 90 * 86_400_000;

const WEEK_FROM_MONDAY = [1, 2, 3, 4, 5, 6, 7].map((n) => `2024-01-0${n}`);

const signOf = (value: string) => (value.startsWith('-') ? 'down' : /[1-9]/.test(value) ? 'up' : 'flat');
const withSign = (value: string) => onDesk(signedText(value), value.startsWith('-') ? value : `+${value}`);
function inCell(result: string): string {
  const cents = toFixedString(roundScaled(dec(result) ?? 0n, 2), 2);
  return withSign(displayAmount(/[1-9]/.test(cents) || !/[1-9]/.test(result) ? cents : result));
}

export function DayCalendar({
  status,
  owner,
  asset,
  viewKeys,
}: {
  status: VenueUp;
  owner: string;
  asset: string | null;
  viewKeys: ReactNode;
}) {
  const { t } = pnlCopy.useCopy();
  const venue = useVenueApi();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const thisMonth = utcMonth(Date.now());
  const [picked, setPicked] = useState<string | null>(null);
  const month = picked ?? thisMonth;
  const step = (by: number) => {
    const next = monthBy(month, by);
    setPicked(next >= thisMonth ? null : next);
  };
  const key = `perps-day-results:${owner}:${asset}:${month}`;
  const ended = useRef(new Map<string, { asOf: string; fills: readonly VenueFill[] }>());
  const read = useVenueRead(
    async (signal) => {
      if (asset === null) return null;
      const kept = ended.current.get(key);
      if (kept) return { ok: true, data: kept };
      const fills = await venue.fills(owner, monthStart(month), signal);
      if (!fills.ok) return fills;
      const now = Date.parse(fills.data.asOf);
      const data = { asOf: fills.data.asOf, fills: fills.data.value };
      if (utcMonth(now) > month) ended.current.set(key, data);
      return { ok: true, data };
    },
    key,
    MONTH_POLL_MS,
  );
  const desktop = useAppProduct() === 'desktop';
  const since = useMemo(() => new Date(Date.now() - FUNDING_WINDOW_MS).toISOString(), []);
  const funding = useVenueRead(
    (signal) => (desktop ? venue.fundingPayments(owner, since, signal) : Promise.resolve(null)),
    desktop ? `funding:${owner}` : null,
    VENUE_POLL_MS,
  );
  const covered = desktop && monthStart(month) >= since;
  const payments = covered ? (funding.data?.value ?? null) : null;
  const days = useMemo(
    () => (read.data && asset !== null ? dayResults(read.data.fills, month, asset, Date.parse(read.data.asOf)) : []),
    [read.data, month, asset],
  );
  const results = new Map(days.map((one) => [one.day, one]));
  const sum = desktop && asset !== null && read.data ? monthSum(days, payments && monthFunding(payments, month, asset)) : null;
  const monthName = monthHeading(month);
  const weeks = weeksOf(month);
  const cell = (day: string) => {
    const one: DayResult = results.get(day) ?? { day, state: 'unknown' };
    const date = dayHeading(day);
    const exact = one.state === 'result' ? `${shown(withSign(moneyAtStep(one.result)))} ${asset}` : null;
    const words = exact ?? (one.state === 'none' ? t('Day none') : one.state === 'unknown' ? t('Day unknown') : t('Day ahead'));
    const name = t('Day name', { date, words });
    return (
      <td key={day} className="pdl-day" data-testid="perps-day" data-day={day} data-state={one.state} title={name}>
        <span aria-hidden="true" className="pdl-day-n">
          {Number(day.slice(8))}
        </span>
        {one.state === 'result' ? (
          <span aria-hidden="true" className="pdl-day-result lt-signed" data-direction={hideBalances ? 'flat' : signOf(one.result)}>
            {shown(inCell(one.result))}
          </span>
        ) : null}
        <span className="lit-sr">{name}</span>
      </td>
    );
  };
  const basis = t('Calendar day ends');
  const how = t(sum?.net ? 'Calendar note funding' : 'Calendar note', { asset: asset ?? '—' });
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
        {sum ? (
          <span className="pdl-month-sum" data-testid="perps-calendar-sum">
            <b className="lt-num lt-signed" data-direction={hideBalances ? 'flat' : signOf(sum.result)}>
              {shown(inCell(sum.result))} {asset}
            </b>{' '}
            {hideBalances ? null : t('Month sum days', { up: String(sum.up), down: String(sum.down) })}
            {sum.net !== null && sum.funding !== null ? (
              <>
                {' '}
                · {t('Month sum funding', { amount: shown(inCell(sum.funding)) })} ·{' '}
                <span data-testid="perps-calendar-net">
                  {t('Month sum net')}{' '}
                  <b className="lt-num lt-signed" data-direction={hideBalances ? 'flat' : signOf(sum.net)}>
                    {shown(inCell(sum.net))}
                  </b>
                </span>
              </>
            ) : null}
            {sum.unknown > 0 ? <> · {t('Month sum unknown', { count: sum.unknown })}</> : null}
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
        <div className="pdl-basis">
          <p className="pdl-note">{basis}</p>
          <HowCalculated>{how}</HowCalculated>
        </div>
      ) : null}
      <table className="pdl-calendar">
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
