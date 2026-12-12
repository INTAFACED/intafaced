import { useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Key } from '@intafaced/ui/app';
import { TextField } from '@intafaced/ui/app';
import { moneyCopy } from '../copy';
import { navigate, num } from '../deps';
import { PNL_RANGES, dayOf, lineChart, rangeFromQuery, rangeKey, rangeSearch, type LinePoint, type PnlRange } from '../pnl-time-model';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { Amount, Pressed } from './parts';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

const LINE_W = 1000;
const LINE_H = 240;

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
  const key = rangeKey(ask);
  const [daysTyped, setDaysTyped] = useState<{ key: string; fromDay: string; toDay: string } | null>(null);
  const days = daysTyped?.key === key ? daysTyped : ask.kind === 'custom' ? { key, ...ask } : { key, fromDay: '', toDay: today };
  const { fromDay, toDay } = days;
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
        <TextField
          label={t('Range from')}
          type="date"
          value={fromDay}
          max={today}
          onChange={(event) => setDaysTyped({ key, fromDay: event.target.value, toDay })}
        />
        <TextField
          label={t('Range to')}
          type="date"
          value={toDay}
          max={today}
          onChange={(event) => setDaysTyped({ key, fromDay, toDay: event.target.value })}
        />
        <Key variant="line" type="submit" disabled={!ready}>
          {t('Show range')}
        </Key>
      </form>
    </>
  );
}

type TimePoint = { at: string; value: string | null };

function places(points: readonly TimePoint[]) {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  const t0 = Date.parse(first.at);
  const span = Date.parse(last.at) - t0;
  if (!(span > 0)) return null;
  const known = points.flatMap((p) => (p.value === null ? [] : [parseFloat(p.value)]));
  if (known.length === 0) return null;
  const top = Math.max(...known);
  const bottom = Math.min(...known);
  const range = top - bottom;
  const y = (v: number) => (range === 0 ? LINE_H / 2 : LINE_H - Math.floor(((v - bottom) * LINE_H) / range));
  const xs = points.map((p) => Math.floor(((Date.parse(p.at) - t0) * LINE_W) / span));
  const runs: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  points.forEach((p, i) => {
    if (p.value === null) {
      if (run.length > 0) runs.push(run);
      run = [];
      return;
    }
    run.push({ x: xs[i] ?? 0, y: y(parseFloat(p.value)) });
  });
  if (run.length > 0) runs.push(run);
  const lastKnown = known[known.length - 1] ?? 0;
  return { runs, xs, zeroY: bottom <= 0 && top >= 0 ? y(0) : null, lastKnown };
}

export function nearest(points: readonly { at: string }[], share: number): number {
  const t0 = Date.parse(points[0]?.at ?? '');
  const at = t0 + share * (Date.parse(points[points.length - 1]?.at ?? '') - t0);
  let best = 0;
  let gap = Infinity;
  points.forEach((p, i) => {
    const off = Math.abs(Date.parse(p.at) - at);
    if (off < gap) [best, gap] = [i, off];
  });
  return best;
}

export function step(key: string, current: number | null, count: number): number | null | undefined {
  const last = count - 1;
  if (key === 'Escape') return null;
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  if (key === 'ArrowRight') return current === null ? last : Math.min(last, current + 1);
  if (key === 'ArrowLeft') return current === null ? last : Math.max(0, current - 1);
  return undefined;
}

function AppTimeLine({
  label,
  points,
  readout,
  keys,
  empty,
  caption,
  signed,
  chart: id,
}: {
  label: string;
  points: readonly TimePoint[];
  readout: (point: TimePoint) => ReactNode;
  keys: string;
  empty: ReactNode;
  caption?: ReactNode;
  signed: boolean;
  chart: string;
}) {
  const drawn = useMemo(() => places(points), [points]);
  const [at, setAt] = useState<number | null>(null);
  if (!drawn)
    return (
      <figure className="app-pnl-plot" aria-label={label} data-empty="true">
        <p className="app-pline" role="status">
          {empty}
        </p>
      </figure>
    );
  const focus = at === null ? null : (points[at] ?? null);
  const trend = !signed || drawn.lastKnown === 0 ? ' app-pnlchart--flat' : drawn.lastKnown > 0 ? ' app-pnlchart--gain' : '';
  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width > 0) setAt(nearest(points, (event.clientX - box.left) / box.width));
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = step(event.key, at, points.length);
    if (next === undefined) return;
    event.preventDefault();
    setAt(next);
  };
  const x = at === null ? 0 : (drawn.xs[at] ?? 0);
  return (
    <figure className="app-pnl-plot">
      <div
        className={`app-pnlchart${trend}${at === null ? '' : ' app-pnlchart--scrubbing'}`}
        role="group"
        aria-label={keys}
        tabIndex={0}
        onKeyDown={key}
        onBlur={() => setAt(null)}
      >
        <svg
          viewBox={`0 0 ${LINE_W} ${LINE_H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={label}
          data-chart={id}
          onPointerMove={pick}
          onPointerLeave={() => setAt(null)}
        >
          {drawn.zeroY !== null ? <line className="app-pnlchart__zero" x1="0" x2={LINE_W} y1={drawn.zeroY} y2={drawn.zeroY} /> : null}
          {drawn.runs.map((run, index) =>
            run.length === 1 && run[0] ? (
              <line key={index} className="app-pnlchart__line" x1={run[0].x} x2={run[0].x} y1={run[0].y} y2={run[0].y} data-run={index} />
            ) : (
              <polyline key={index} className="app-pnlchart__line" points={run.map((p) => `${p.x},${p.y}`).join(' ')} data-run={index} />
            ),
          )}
          {at !== null ? <line className="app-pnlchart__x" x1={x} x2={x} y1="0" y2={LINE_H} /> : null}
        </svg>
        <p
          className="app-pnlchart__pill"
          role="status"
          data-at={focus?.at}
          style={{ insetInlineStart: `${Math.max(10, Math.min(90, x / (LINE_W / 100)))}%` }}
        >
          {focus ? readout(focus) : null}
        </p>
      </div>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

export function TimeLine({
  points,
  from,
  to,
  label,
  chart: id,
  signed,
  hidden,
  copy,
}: {
  points: readonly LinePoint[];
  from: string;
  to: string;
  label: string;
  chart: string;
  signed: boolean;
  hidden: boolean;
  copy: Copy;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const ends = useMemo(() => lineChart(points, LINE_W, LINE_H), [points]);
  const line = useMemo<TimePoint[]>(() => points.map((point) => ({ at: point.at, value: point.usd })), [points]);
  const usd = (value: string) => (signed ? num.moneyChange(value) : num.money(value));
  return (
    <AppTimeLine
      label={label}
      keys={t('Pnl chart keys')}
      points={line}
      signed={signed}
      readout={(point) => (
        <>
          {stamp(point.at, timeZone)}: {point.value === null ? t('Pnl point missing') : <Amount value={usd(point.value)} hidden={hidden} />}
        </>
      )}
      empty={t('Pnl chart none')}
      caption={
        ends ? (
          <>
            <span>{stamp(from, timeZone)}</span>
            <span className="app-num">
              {t('Pnl chart low')} <Amount value={usd(ends.low)} hidden={hidden} /> · {t('Pnl chart high')}{' '}
              <Amount value={usd(ends.high)} hidden={hidden} />
            </span>
            <span>{stamp(to, timeZone)}</span>
          </>
        ) : undefined
      }
      chart={id}
    />
  );
}
