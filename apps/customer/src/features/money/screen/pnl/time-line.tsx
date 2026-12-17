import { useMemo, useState } from 'react';
import { HistoryChart, historySteps } from '../../../../shared/HistoryChart';
import { dates } from '../../../../data/dates';
import { Key } from '@intafaced/ui/app';
import { TextField } from '@intafaced/ui/app';
import { moneyCopy } from '../copy';
import { navigate, num } from '../deps';
import { PNL_RANGES, dayOf, lineBounds, rangeFromQuery, rangeSearch, type LinePoint, type PnlRange } from '../pnl-time-model';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { Amount, Pressed } from './parts';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

const RANGE_COPY: Record<PnlRange, 'Range 1D' | 'Range 1W' | 'Range 1M' | 'Range 1Y' | 'Range all'> = {
  '1D': 'Range 1D',
  '1W': 'Range 1W',
  '1M': 'Range 1M',
  '1Y': 'Range 1Y',
  all: 'Range all',
};

export const INTERVAL_COPY: Record<
  '5m' | '1h' | '4h' | '1d' | '1w',
  'Point every 5m' | 'Point every 1h' | 'Point every 4h' | 'Point every 1d' | 'Point every 1w'
> = {
  '5m': 'Point every 5m',
  '1h': 'Point every 1h',
  '4h': 'Point every 4h',
  '1d': 'Point every 1d',
  '1w': 'Point every 1w',
};

export function go(search: string) {
  navigate(`/money/pnl${search === '' ? '' : `?${search}`}`, true);
}

export function RangePicker({ search, offset, copy }: { search: string; offset: number; copy: Copy }) {
  const { t } = copy;
  const ask = rangeFromQuery(search);
  const today = dayOf(Date.now(), offset);
  const [fromDay, setFromDay] = useState(ask.kind === 'custom' ? ask.fromDay : '');
  const [toDay, setToDay] = useState(ask.kind === 'custom' ? ask.toDay : today);
  const ready = fromDay !== '' && toDay !== '' && fromDay <= toDay;
  return (
    <>
      <div className="app-pnl-row">
        <Pressed
          label={t('Pnl range')}
          options={PNL_RANGES}
          value={ask.kind === 'preset' ? ask.range : null}
          words={(option) => t(RANGE_COPY[option])}
          onChoose={(option) => go(rangeSearch(search, { range: option }))}
        />
      </div>
      <form
        className="app-pnl-row"
        aria-label={t('Pnl custom range')}
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) go(rangeSearch(search, { fromDay, toDay }));
        }}
      >
        <TextField label={t('Range from')} type="date" value={fromDay} max={today} onChange={(event) => setFromDay(event.target.value)} />
        <TextField label={t('Range to')} type="date" value={toDay} max={today} onChange={(event) => setToDay(event.target.value)} />
        <Key variant="line" type="submit" disabled={!ready}>
          {t('Show range')}
        </Key>
      </form>
    </>
  );
}

export function TimeLine({
  points,
  from,
  to,
  label,
  chart: id,
  interval,
  signed,
  hidden,
  copy,
}: {
  points: readonly LinePoint[];
  from: string;
  to: string;
  label: string;
  chart: string;
  interval: keyof typeof historySteps;
  signed: boolean;
  hidden: boolean;
  copy: Copy;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const ends = useMemo(() => lineBounds(points), [points]);
  const line = useMemo(
    () =>
      points.map((p) => ({
        time: Date.parse(p.at),
        at: stamp(p.at, timeZone),
        tick: Date.parse(to) - Date.parse(from) <= 86400000 ? dates.clock(p.at, timeZone, { bare: true }) : dates.day(p.at, timeZone),
        value: p.usd,
      })),
    [points, timeZone, to, from],
  );
  const usd = (value: string) => (signed ? num.moneyChange(value) : num.money(value));
  if (hidden)
    return (
      <figure className="app-pnl-plot" aria-label={label} data-hidden="true">
        <Amount value="" hidden />
      </figure>
    );
  if (!ends)
    return (
      <figure className="app-pnl-plot" aria-label={label} data-empty="true">
        <p className="app-pline" role="status">
          {t('Pnl chart none')}
        </p>
      </figure>
    );
  const sameLabel = ends.low !== ends.high && usd(ends.low) === usd(ends.high);
  const bound = (v: string) => (sameLabel ? num.historyMoney(v, signed) : usd(v));
  return (
    <figure className="app-pnl-plot">
      <HistoryChart interval={historySteps[interval]} points={line} kind={signed ? 'pnl' : 'balance'} chart={id} label={label} />
      <figcaption>
        <span>{stamp(from, timeZone)}</span>
        <span className="app-pnl-bounds">
          <span className="app-num">
            {t('Pnl chart low')} <Amount value={bound(ends.low)} hidden={hidden} />
          </span>
          <span className="app-num">
            {t('Pnl chart high')} <Amount value={bound(ends.high)} hidden={hidden} />
          </span>
        </span>
        <span>{stamp(to, timeZone)}</span>
      </figcaption>
    </figure>
  );
}
