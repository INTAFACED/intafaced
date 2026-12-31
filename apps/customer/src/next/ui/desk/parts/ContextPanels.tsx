import { useMemo } from 'react';
import type { BoxProps } from '../parts';
import { Age, base, clock, number, pct, State, tone, useFeed, usePlug } from '../core';
import { NO_DAYS } from '../chart';
import { usePart } from '../../../base/use-live';
import { Head } from '../look';
import { comparison, hoursOf, intervals, periods, readings } from './market-context';
import { HOUR } from './scanner-rules';
import './context-panels.css';

function useStudy(id: string, step: (typeof intervals)[number]) {
  const plug = usePlug(),
    live = useMemo(() => plug.candles(id, step), [plug, id, step]);
  // Skip changes to the unfinished candle. A longer history or a corrected close refreshes the readings.
  const closed = usePart(live, (list) => {
    const b = list.at(-2);
    return b ? [list.length, b.t, b.o, b.h, b.l, b.c].join('/') : '';
  });
  const result = useMemo(() => {
    if (closed.is !== 'known') return null;
    const read = live.read();
    return read.is === 'known' ? readings(read.value) : null;
  }, [live, closed]);
  return { step, closed, result };
}

function Reading({ value, kind, scale = 1 }: { value: number | null; kind: 'signed' | 'rsi' | 'range'; scale?: number }) {
  if (value === null || !Number.isFinite(value)) {
    return (
      <td className="muted" aria-label="Unavailable" title="No reading">
        –
      </td>
    );
  }
  if (kind === 'range') return <td>{pct(value, 2, false)}</td>;
  const rsi = kind === 'rsi';
  const direction = rsi ? '' : tone(value, 'percent');
  return (
    <td className={direction}>
      <div className="studyReading">
        {rsi ? (
          <span className="studyRsi" aria-hidden="true">
            <i style={{ left: value + '%' }} />
          </span>
        ) : (
          <span className="studyDistance" aria-hidden="true" title={'Center 0% · Full bar in this row ' + pct(scale, 2, false)}>
            {direction && <i style={{ width: (Math.abs(value) / scale) * 50 + '%' }} />}
          </span>
        )}
        <bdi dir="ltr">{rsi ? number(value, 1) : pct(value)}</bdi>
      </div>
    </td>
  );
}

export function Technicals({ market }: BoxProps) {
  const studies = [useStudy(market, intervals[0]), useStudy(market, intervals[1]), useStudy(market, intervals[2])];
  // Compare intervals within a row. A slow average can sit much farther from the close than a fast one.
  const extent = (values: (number | null)[]) =>
    Math.max(0.0001, ...values.map((v) => (v !== null && Number.isFinite(v) ? Math.abs(v) : 0)));
  const changeScale = extent(studies.map(({ result }) => result?.change ?? null));
  const distances = periods.map((_, i) => extent(studies.map(({ result }) => result?.distances[i] ?? null)));
  return (
    <section className="panel contextPanel">
      <Head name="Technicals">
        <i className="grow" />
        <small>Closed candles · Bars scaled per row</small>
      </Head>
      <div className="scroll studyGrid">
        <table aria-label="Technicals by interval">
          <thead>
            <tr>
              <th scope="col">Interval</th>
              {studies.map(({ step }) => (
                <th scope="col" key={step}>
                  {step}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="studyTime">
              <th scope="row">Candle start</th>
              {studies.map(({ step, result, closed }) => (
                <td key={step}>
                  {result ? (
                    clock(result.at)
                  ) : closed.is === 'known' ? (
                    'No close'
                  ) : closed.is === 'old' ? (
                    <Age at={closed.at} say />
                  ) : (
                    <State of={closed} />
                  )}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row">Change</th>
              {studies.map(({ step, result }) => (
                <Reading key={step} kind="signed" value={result?.change ?? null} scale={changeScale} />
              ))}
            </tr>
            <tr>
              <th scope="row" title="Relative strength index · 0 to 100">
                RSI 14
              </th>
              {studies.map(({ step, result }) => (
                <Reading key={step} kind="rsi" value={result?.strength ?? null} />
              ))}
            </tr>
            <tr>
              <th scope="row" title="Average true range as a share of the closing price">
                ATR 14 %
              </th>
              {studies.map(({ step, result }) => (
                <Reading key={step} kind="range" value={result?.range ?? null} />
              ))}
            </tr>
          </tbody>
          <tbody>
            {periods.map((n, i) => (
              <tr key={n}>
                <th scope="row" title="Closing price relative to the exponential average">
                  vs EMA {n}
                </th>
                {studies.map(({ step, result }) => (
                  <Reading key={step} kind="signed" value={result?.distances[i] ?? null} scale={distances[i]!} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function HourlyVolume({ market }: BoxProps) {
  const live = useFeed(usePlug().lately ?? NO_DAYS),
    bars = live.is === 'known' ? live.value[market] : undefined,
    last = bars?.at(-1)?.t,
    hours = bars && last !== undefined ? hoursOf(bars, last - HOUR) : [],
    valid = hours.flatMap((b) => (b && b.v >= 0 && Number.isFinite(b.v) ? [b] : [])),
    max = Math.max(0, ...valid.map((b) => b.v)),
    mean = valid.reduce((s, b) => s + b.v, 0) / valid.length,
    recent = hours.at(-1);
  return (
    <section className="panel contextPanel">
      <Head name="Hourly volume">
        <i className="grow" />
        <small>Closed hours</small>
      </Head>
      {max > 0 && last !== undefined ? (
        <div className="marketGraph">
          <div className="graphLegend">
            <span>
              Last hour{' '}
              <b>
                {recent ? number(recent.v, 2, 0) : '–'} {base(market)}
              </b>
            </span>
            <span title={'Average of ' + valid.length + ' reported hours'}>
              Avg <b>{number(mean, 2, 0)}</b>
            </span>
          </div>
          <div className="volBins">
            {hours.map((b, i) => (
              <span key={i} title={b ? clock(b.t) + ' · ' + number(b.v, 6, 0) + ' ' + base(market) : 'No reading'}>
                {b && b.v > 0 && <i style={{ height: (b.v / max) * 100 + '%', background: b.c >= b.o ? 'var(--up)' : 'var(--down)' }} />}
              </span>
            ))}
            <div className="meanLine" style={{ bottom: (mean / max) * 100 + '%' }} />
          </div>
          <div className="graphTime">
            {[24, 18, 12, 6, 0].map((n) => (
              <span key={n}>{clock(last - n * HOUR)}</span>
            ))}
          </div>
        </div>
      ) : (
        <div className="pending">{live.is === 'known' ? 'Hourly volume unavailable' : <State of={live} />}</div>
      )}
    </section>
  );
}
const inks = ['#e4ba7a', '#79bfff', '#a291f2', '#50c7ae'];
export function Performance({ market, show }: BoxProps) {
  const live = useFeed(usePlug().lately ?? NO_DAYS);
  const group = useMemo(() => (live.is === 'known' ? comparison(live.value, market) : null), [live, market]);
  const y = (v: number) => (group && group.high !== group.low ? 5 + (90 * (group.high - v)) / (group.high - group.low) : 50);
  return (
    <section className="panel contextPanel">
      <Head name="Performance">
        <i className="grow" />
        {group && <small>{(group.to - group.from) / HOUR}h · Closed hours</small>}
      </Head>
      {group ? (
        <div className="marketGraph">
          <div className="graphLegend">
            {group.series.map(({ id, change }, i) => (
              <button key={id} data-goes={'coin ' + id} title={id} onClick={() => show(id)} style={{ color: inks[i] }}>
                <b>{base(id)}</b> {pct(change)}
              </button>
            ))}
          </div>
          <div className="relativeLines">
            <svg viewBox="0 0 400 100" preserveAspectRatio="none" role="img" aria-label="Returns from the same hour">
              <path className="zeroLine" d={'M0 ' + y(0) + 'H400'} />
              {group.series.map(({ id, points }, i) => (
                <path
                  key={id}
                  stroke={inks[i]}
                  strokeWidth={i === 0 ? 1.7 : 1.25}
                  vectorEffect="non-scaling-stroke"
                  fill="none"
                  d={points
                    .map((v, k) => (v === null ? '' : (points[k - 1] == null ? 'M' : 'L') + (400 * k) / (points.length - 1) + ' ' + y(v)))
                    .join(' ')}
                />
              ))}
            </svg>
            <small>{pct(group.high)}</small>
            <small>{pct(group.low)}</small>
          </div>
          <div className="graphTime">
            {[0, 1, 2, 3, 4].map((n) => (
              <span key={n}>{clock(group.from + ((group.to - group.from) * n) / 4)}</span>
            ))}
          </div>
        </div>
      ) : (
        <div className="pending">{live.is === 'known' ? 'No matching hourly history' : <State of={live} />}</div>
      )}
    </section>
  );
}
