import { useMemo } from 'react';
import type { BoxProps } from '../parts';
import { base, clock, number, pct, State, tone, useFeed, usePlug } from '../core';
import { NO_DAYS } from '../chart';
import { usePart } from '../../../base/use-live';
import { Head } from '../look';
import { comparison, hoursOf, intervals, periods, readings } from './market-context';
import { HOUR } from './scanner';
import './context-panels.css';

const percent = (x: number | null) => (x === null ? '–' : pct(x));
function Column({ id, step }: { id: string; step: (typeof intervals)[number] }) {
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
  return (
    <div className="studyColumn">
      <b>{step}</b>
      {result ? (
        <>
          <small>{clock(result.at)}</small>
          <span className={tone(result.change, 'percent')}>{percent(result.change)}</span>
          <span>{result.strength === null ? '–' : number(result.strength, 1)}</span>
          <span>{result.range === null ? '–' : pct(result.range, 2, false)}</span>
          {result.distances.map((v, i) => (
            <span key={periods[i]} className={tone(v, 'percent')}>
              {percent(v)}
            </span>
          ))}
        </>
      ) : closed.is === 'known' ? (
        <small>No close</small>
      ) : (
        <State of={closed} />
      )}
    </div>
  );
}
export function Technicals({ market }: BoxProps) {
  return (
    <section className="panel contextPanel">
      <Head name="Technicals">
        <i className="grow" />
        <small>Closed candles</small>
      </Head>
      <div className="scroll studyGrid">
        <div className="studyColumn">
          <b>Interval</b>
          <small>Candle start</small>
          <span>Change</span>
          <span>RSI 14</span>
          <span title="Average true range as a share of the closing price">ATR 14 %</span>
          {periods.map((n) => (
            <span key={n} title="Closing price relative to the exponential average">
              vs EMA {n}
            </span>
          ))}
        </div>
        {intervals.map((step) => (
          <Column key={step} step={step} id={market} />
        ))}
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
