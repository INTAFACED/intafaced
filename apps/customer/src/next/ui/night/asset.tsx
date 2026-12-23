/** The chosen market: how far each of the last nights went against it, beside the prices at which something happens. */
import { coinFullName } from '../../../shared/coin-names';
import { chartValue } from '../../../shared/chart-value';
import type { NightRow, Nights } from '../../night/answer';
import { shortName, type Dec } from '../../night/sums';
import { useId } from 'react';
import { Coin, Icon } from './art';
import { Digits } from './digits';
import { cash, change, dayOf, price, quantity, stopWord, tone, way } from './say';

const TOP = 10;
const ROOM = 116;
const FULL = 144;
const WIDE = 126;
/** What lies farther away stands in the row, and would press everything here into one line. */
const NEAR = 0.25;
const LABEL = 20;

interface Level {
  name: string;
  at: Dec;
  drawn: number;
  tone: string;
  /** Where its words stand. They make room for each other. */
  y: number;
}
function levelsOf(r: NightRow): Level[] {
  const mark = chartValue(r.mark);
  const level = (name: string, at: Dec, color: string): Level => ({
    name,
    at,
    drawn: chartValue(at),
    tone: color,
    y: 0,
  });
  const all = [level('Now', r.mark, 'now')];
  if (r.ring !== null) all.push(level(r.ring.set ? 'I ring' : 'I’d ring', r.ring.price, 'amber'));
  if (r.stop !== null) all.push(level('Stop', r.stop, 'up'));
  if (r.forced !== null) all.push(level('Forced close', r.forced, 'dn'));
  return all.filter(({ name, drawn }) => name === 'Now' || Math.abs(drawn / mark - 1) <= NEAR).sort((a, b) => b.drawn - a.drawn);
}
function spread(levels: Level[], y: (price: number) => number): void {
  let last = -LABEL;
  for (const level of levels) {
    level.y = Math.max(y(level.drawn), last + LABEL);
    last = level.y;
  }
  const lowest = FULL - 12;
  if (last > lowest) for (const [i, level] of [...levels].reverse().entries()) level.y = Math.min(level.y, lowest - LABEL * i);
}

interface Props {
  row: NightRow;
  nights: Nights | null;
  pick(day: number): void;
  repair?: Dec | null;
}
export function Asset({ row: r, nights, pick, repair }: Props) {
  const name = shortName(r.market);
  return (
    <section className="asset">
      <div className="quote">
        <Coin name={name} size={31} />
        <div>
          <b>{coinFullName(name) ?? name}</b>
          <small>
            {name} · {r.side === 'long' ? 'Long' : 'Short'} {r.leverage}×
          </small>
        </div>
        <div className="push">
          <b>
            <Digits text={cash(r.value)} />
          </b>
          <small className={tone(r.change24h)}>
            {r.change24h !== null && (
              <>
                {change(r.change24h)} <span className="dim">24 h</span>
              </>
            )}
          </small>
        </div>
      </div>
      <Ladder row={r} nights={nights} pick={pick} />
      <div className="kv">
        <span>Size</span>
        <b>
          {quantity(r.size)} {name}
        </b>
      </div>
      <div className="kv">
        <span>Entry</span>
        <b>{price(r.entry)}</b>
      </div>
      <div className="kv">
        <span>Open P&amp;L</span>
        <b className={tone(r.gain)}>{cash(r.gain, true)}</b>
      </div>
      {r.missing && (
        <div className="kv">
          <span>Stop</span>
          <b className="amber">
            {r.missing === 'small stop' ? way(r.covers) + ' covered' : r.missing === 'no stop' ? 'Missing' : stopWord(r.missing)}
          </b>
        </div>
      )}
      {repair != null && (
        <div className="kv">
          <span>Stop in repair</span>
          <b>{price(repair)}</b>
        </div>
      )}
      {r.stop !== null && (
        <div className="kv">
          <span>Stop · {way(r.toStop)} away</span>
          <b>{price(r.stop)}</b>
        </div>
      )}
      {r.ring !== null && !levelsOf(r).some((l) => l.tone === 'amber') && (
        <div className="kv">
          <span>
            {r.ring.set ? 'Ring set' : 'Possible ring'} · {cash(r.ring.cost, true)}
          </span>
          <b>{price(r.ring.price)}</b>
        </div>
      )}
      {r.forced !== null && (
        <div className="kv">
          <span>Forced close{r.room !== null && ' · ' + way(r.room) + ' away'}</span>
          <b>{price(r.forced)}</b>
        </div>
      )}
    </section>
  );
}

interface Reach {
  day: number;
  /** The worst price of that night for this position. Never better than now. */
  worst: number;
  exact: Dec;
  rang: boolean;
}
function reachesOf(r: NightRow, nights: Nights | null): Reach[] {
  const far = nights?.far[r.market] ?? [];
  const mark = chartValue(r.mark);
  if (nights === null || far.length === 0) return [];
  const worse = r.side === 'long' ? Math.min : Math.max;
  return nights.nights
    .map(({ day, events }, i) => ({
      day,
      worst: worse(mark, chartValue(far[i] ?? r.mark)),
      exact: far[i] ?? r.mark,
      rang: events.some((e) => e.market === r.market && e.what === 'ring'),
    }))
    .reverse();
}

function Ladder({ row: r, nights, pick }: Props) {
  const slope = useId();
  const long = r.side === 'long';
  const mark = chartValue(r.mark);
  const reaches = reachesOf(r, nights);
  const levels = levelsOf(r);

  const drawn = [...reaches.map(({ worst }) => worst), ...levels.map((level) => level.drawn)];
  const top = Math.max(...drawn);
  const span = top - Math.min(...drawn) || 1;
  const y = (at: number): number => TOP + (ROOM * (top - at)) / span;
  spread(levels, y);
  const farthest = reaches.length === 0 ? null : reaches.reduce((a, b) => ((long ? a.worst < b.worst : a.worst > b.worst) ? a : b));
  const ring = levels.find((l) => l.tone === 'amber');
  return (
    <>
      {farthest !== null && (
        <div className="section-head range-title">
          <span>
            {reaches.length} {nights!.noun}s · {long ? 'lowest' : 'highest'} prices
          </span>
          <button type="button" className="link" onClick={() => pick(farthest.day)}>
            {dayOf(farthest.day)} <Icon of="right" size={13} />
          </button>
        </div>
      )}
      <div className="ladder">
        <svg viewBox={`0 0 280 ${FULL}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={slope} x1="0" x2="0" y1={long ? 0 : 1} y2={long ? 1 : 0}>
              <stop stopColor="#efc27c" stopOpacity="0" />
              <stop offset="1" stopColor="#efc27c" stopOpacity=".17" />
            </linearGradient>
          </defs>
          {ring !== undefined && (
            <rect
              x="0"
              width={WIDE}
              y={Math.min(y(mark), y(ring.drawn))}
              height={Math.abs(y(mark) - y(ring.drawn))}
              fill={`url(#${slope})`}
            />
          )}
          {reaches.map(({ day, worst, rang }, i) => {
            const x = ((i + 0.5) * (WIDE - 2)) / reaches.length;
            return (
              <g key={day} stroke={rang ? '#f6bf73' : '#e5eae9'} vectorEffect="non-scaling-stroke">
                <line x1={x} x2={x} y1={y(mark)} y2={y(worst)} opacity={rang ? 0.85 : 0.45} strokeWidth="1.7" />
                <circle cx={x} cy={y(worst)} r={rang ? 2.5 : 1.3} fill={rang ? '#f6bf73' : '#e5eae9'} stroke="none" />
              </g>
            );
          })}
          {levels.map((level) => (
            <g key={level.name} className={level.tone} stroke="currentColor" fill="none">
              <line x1={0} x2={WIDE} y1={y(level.drawn)} y2={y(level.drawn)} strokeDasharray="2 4" opacity=".32" />
              <line x1={WIDE} x2={151} y1={y(level.drawn)} y2={level.y} opacity=".7" />
            </g>
          ))}
        </svg>
        <i className="nowPoint" style={{ '--y': y(mark) / FULL } as React.CSSProperties} />
        {farthest !== null && Math.abs(y(farthest.worst) - y(mark)) > 8 && (
          <div
            className={`extreme ${farthest.rang ? 'amber' : ''} ${long ? '' : 'top'}`}
            style={
              {
                '--y': y(farthest.worst) / FULL,
                left: `${Math.max(14, Math.min(34, ((reaches.indexOf(farthest) + 0.5) * 44.3) / reaches.length))}%`,
              } as React.CSSProperties
            }
          >
            {price(farthest.exact)}
          </div>
        )}
        {levels.map((level) => (
          <div key={level.name} className={`level ${level.tone}`} style={{ '--y': level.y / FULL } as React.CSSProperties}>
            <span>{level.name}</span>
            <b>
              <Digits text={price(level.at)} />
            </b>
          </div>
        ))}
      </div>
    </>
  );
}
