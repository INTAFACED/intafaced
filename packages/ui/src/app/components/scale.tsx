import { memo, useCallback, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Key } from './key.js';
import { advance, difference, precision, scaleModel, type ScalePoint, type ScaleKind } from './scale-model.js';

type Model = NonNullable<ReturnType<typeof scaleModel>>;
type Words = {
  measure: string;
  reset: string;
  choose: string;
  done: string;
  next: string;
  previous: string;
  gap: string;
  average: string;
  missing: string;
  activity: string;
  description: string;
  activityCaption?: string;
  interval: string;
  start: string;
  end: string;
  reading: string;
  high: string;
  low: string;
  open: string;
  change: string;
  order: string;
};
export interface ScaleProps {
  presentation?: 'trace' | 'standard';
  points: readonly ScalePoint[];
  kind: ScaleKind;
  label: string;
  format: (value: string) => string;
  inspect: (value: string) => string;
  exact: (value: string) => string;
  interval?: number;
  baseline?: string | null | 'auto';
  candles?: boolean;
  rangeChange?: string;
  volume?: (value: string) => string;
  onScrub?: (point: ScalePoint | null) => void;
  words: Words;
  chart?: string;
  chartValue: (coordinate: string) => number;
  observeResize: (element: Element, read: () => void) => () => void;
}
const percent = (x: number) => x / 10 + '%';
const n1 = (n: number) => Math.round(n * 10) / 10;
const LABEL_PX = 20;
const Foil = memo(function Foil({
  model,
  chart,
  hasOpen,
  trace,
  candles,
  lit,
}: {
  trace: boolean;
  model: Model;
  chart?: string;
  hasOpen: boolean;
  candles: boolean;
  /** The whole line carries the light, whichever way the value went. */
  lit: boolean;
}) {
  const id = useId().replace(/[^a-z0-9_-]/gi, '');
  const paint = (name: string) => 'url(#' + id + name + ')';
  const { paths, signal, activity } = model;
  const averaged = !candles && model.average !== '';
  const seam = averaged
    ? ''
    : activity.map((p) => (n1(p.top) === n1(p.bottom) ? '' : 'M' + n1(p.x) + ' ' + n1(p.top) + 'V' + n1(p.bottom))).join('');
  const cuts =
    hasOpen && !candles && !averaged
      ? activity.map((p) => (n1(p.top) === n1(p.bottom) ? '' : 'M' + n1(p.x) + ' ' + n1(p.open) + 'h.1')).join('')
      : '';
  const face = candles ? '' : model.face;
  const line = candles ? '' : model.average || paths.map((p) => p.crest).join('');
  const held = candles ? '' : model.held;
  const whole = model.allAbove || averaged;
  const half = Math.max(0.6, 300 / Math.max(1, activity.length));
  const bodies = (up: boolean) =>
    activity
      .filter((p) => p.close <= p.open === up)
      .map(
        (p) =>
          `M${n1(p.x - half)} ${n1(Math.min(p.open, p.close))}h${n1(half * 2)}V${n1(Math.max(p.open, p.close) + 0.5)}h${n1(-half * 2)}Z`,
      )
      .join('');
  const gainLine = candles
    ? ''
    : whole
      ? line
      : paths
          .map((p) => p.gain)
          .filter(Boolean)
          .join('');
  const showWash = !trace && model.hasAbove && signal !== null && signal > 0;
  const exposeRuns = chart === 'value-over-time';
  const reuseLine = Boolean(line) && (!exposeRuns || (showWash && whole));
  const showRef = signal !== null && !model.flat && signal > 8 && signal < 92;
  return (
    <svg data-chart={chart} viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        {lit && face && (
          <linearGradient id={id + 'area'} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".3" />
            <stop offset=".55" stopColor="currentColor" stopOpacity=".09" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        )}
        {!trace && face && (
          <>
            <path id={id + 'face'} d={face} />
            <linearGradient id={id + 'metal'} x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
              <stop stopColor="var(--app-text-1)" stopOpacity=".44" />
              <stop offset=".24" stopColor="var(--app-text-2)" stopOpacity=".19" />
              <stop offset="1" stopColor="var(--app-text-3)" stopOpacity=".015" />
            </linearGradient>
            <linearGradient id={id + 'fade'} x1="0" y1="0" x2="0" y2="1">
              <stop stopOpacity=".66" stopColor="var(--app-foil)" />
              <stop offset="1" stopOpacity=".05" stopColor="var(--app-foil)" />
            </linearGradient>
            <pattern id={id + 'ribs'} width="12" height="100" patternUnits="userSpaceOnUse">
              <rect width="2.7" height="100" fill={paint('fade')} />
            </pattern>
          </>
        )}
        {reuseLine && <path id={id + 'line'} data-line="" d={line} vectorEffect="non-scaling-stroke" />}
        {gainLine && showWash && !whole && <path id={id + 'gain'} d={gainLine} vectorEffect="non-scaling-stroke" />}
        {showWash && (
          <>
            <linearGradient className="app-gain" id={id + 'wash'} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".38" />
              <stop offset=".9" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
            <clipPath id={id + 'above'}>
              <rect width="1000" height={Math.max(0, signal ?? 0)} />
            </clipPath>
          </>
        )}
      </defs>
      <path
        d={trace ? 'M0 8h1000M0 50h1000M0 92h1000' : 'M0 8h1000M0 29h1000M0 50h1000M0 71h1000M0 92h1000'}
        stroke="var(--app-line-2)"
        strokeDasharray={trace ? undefined : '1 5'}
        vectorEffect="non-scaling-stroke"
      />
      {showRef && (
        <path
          d={'M0 ' + n1(signal) + 'h1000'}
          stroke="var(--app-text-3)"
          opacity=".5"
          strokeDasharray="3 4"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {trace && face && <path d={face} fill={paint('area')} />}
      {!trace && face && <use href={'#' + id + 'face'} fill={paint('metal')} />}
      {!trace && lit && face && <use href={'#' + id + 'face'} fill={paint('area')} />}
      {face && showWash && <use href={'#' + id + 'face'} fill={paint('wash')} clipPath={paint('above')} />}
      {!trace && face && <use href={'#' + id + 'face'} fill={paint('ribs')} />}
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {!candles && model.band && <path d={model.band} fill="currentColor" stroke="none" opacity=".1" />}
        {held && <path d={held} opacity=".85" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        {lit && line && (
          <>
            <path d={line} strokeWidth="9" opacity=".08" vectorEffect="non-scaling-stroke" />
            <path d={line} strokeWidth="4.5" opacity=".17" vectorEffect="non-scaling-stroke" />
          </>
        )}
        {seam && <path d={seam} opacity=".52" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        {cuts && <path d={cuts} strokeWidth="1.5" opacity=".8" vectorEffect="non-scaling-stroke" />}
        {line &&
          (reuseLine ? (
            <use href={'#' + id + 'line'} strokeWidth="1.65" />
          ) : (
            <path d={line} data-line="" strokeWidth="1.65" vectorEffect="non-scaling-stroke" />
          ))}
        {gainLine && showWash && (
          <g clipPath={paint('above')} className="app-gain" stroke="currentColor">
            {held && <path d={held} strokeWidth="1.8" vectorEffect="non-scaling-stroke" />}
            <use href={'#' + id + (whole ? 'line' : 'gain')} strokeWidth="9" opacity=".08" />
            <use href={'#' + id + (whole ? 'line' : 'gain')} strokeWidth="4" opacity=".19" />
            <use href={'#' + id + (whole ? 'line' : 'gain')} strokeWidth="2.2" />
          </g>
        )}
        {exposeRuns ? (
          <g strokeWidth=".65" stroke={trace ? 'currentColor' : 'var(--app-text-1)'} opacity=".76">
            {paths.map(({ vertices, mark }, j) => {
              const first = vertices[0];
              return vertices.length === 1 && first ? (
                <line
                  key={j}
                  data-run={j}
                  x1={mark?.x1 ?? first.x}
                  x2={mark?.x2 ?? first.x + 3}
                  y1={first.y}
                  y2={first.y}
                  vectorEffect="non-scaling-stroke"
                />
              ) : (
                <polyline
                  key={j}
                  data-run={j}
                  points={vertices.map(({ x, y }) => x + ',' + y).join(' ')}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </g>
        ) : (
          reuseLine && <use href={'#' + id + 'line'} strokeWidth=".65" stroke="var(--app-text-1)" opacity=".76" />
        )}
      </g>
      {candles && (
        <>
          <path className="app-gain" fill="currentColor" d={bodies(true)} />
          <path className="app-down" fill="currentColor" d={bodies(false)} />
        </>
      )}
    </svg>
  );
});

const Table = memo(function Table({
  points,
  words,
  label,
  model,
  exact,
  volume,
}: Pick<ScaleProps, 'points' | 'words' | 'label' | 'exact' | 'volume'> & { model: Model }) {
  const candles = points.some((p) => p.open !== undefined);
  const show = (v?: string | null) => (v == null ? words.missing : exact(v));
  return (
    <div className="app-scale__tables">
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th>{candles ? words.interval : words.start}</th>
            <th>{words.reading}</th>
            {candles && (
              <>
                <th>{words.open}</th>
                <th>{words.high}</th>
                <th>{words.low}</th>
                <th>{words.activity}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="app-num">
          {points.map((p, i) => {
            const emptyCandle =
              candles && p.value === null && p.open === undefined && p.high === undefined && p.low === undefined && p.volume === undefined;
            return (
              <tr key={i}>
                <th scope="row">{p.at}</th>
                {emptyCandle ? (
                  <td colSpan={5}>{words.missing}</td>
                ) : (
                  <>
                    <td>{show(p.value)}</td>
                    {candles && (
                      <>
                        <td>{show(p.open)}</td>
                        <td>{show(p.high)}</td>
                        <td>{show(p.low)}</td>
                        <td>{p.volume !== undefined && volume ? volume(p.volume) : words.missing}</td>
                      </>
                    )}
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!candles && model.activity.some((p) => p.amount !== null) && (
        <table>
          <caption>{words.activityCaption ?? words.description}</caption>
          <tbody className="app-num">
            {model.activity.map((p) =>
              p.amount === null ? null : (
                <tr key={p.to}>
                  <th scope="row">
                    {points[p.from]?.at} – {points[p.to]?.at}
                  </th>
                  <td>{show(points[p.from]?.value)}</td>
                  <td>{show(points[p.to]?.value)}</td>
                  <td>{exact(p.amount)}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
    </div>
  );
});

type Drag = { id: number; left: number; span: number; x: number; y: number; origin: number; pos: number };
export function ScaleChart({
  presentation,
  points,
  kind,
  label,
  format,
  inspect,
  exact,
  words,
  interval,
  baseline,
  candles = false,
  rangeChange,
  volume,
  onScrub,
  chart,
  chartValue,
  observeResize,
}: ScaleProps) {
  const plot = useRef<HTMLDivElement | null>(null);
  const [armed, arm] = useState(false);
  const [width, resize] = useState(270);
  const [height, stretch] = useState(0);
  const size = useCallback(
    (element: HTMLDivElement | null) => {
      plot.current = element;
      if (!element) return;
      const read = () => {
        const span = element.clientWidth;
        if (span > 0) resize(span);
        stretch(element.clientHeight);
      };
      read();
      return observeResize(element, read);
    },
    [observeResize],
  );
  const model = useMemo(
    () => scaleModel(points, kind, { width, interval, chartValue, baseline }),
    [points, kind, width, interval, chartValue, baseline],
  );
  const [cursor, select] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [power, zoom] = useState(1);
  const drag = useRef<Drag | null>(null);
  const id = useId();
  const key = (p: ScalePoint) => String(p.time ?? p.at);
  const lookup = (k: string | null) => (k === null ? -1 : points.findIndex((p) => key(p) === k));
  const index = lookup(cursor),
    origin = lookup(anchor);
  if (cursor !== null && index < 0) {
    select(null);
    if (anchor !== null) setAnchor(null);
    if (pinned) setPinned(false);
    if (power !== 1) zoom(1);
    if (armed) arm(false);
  } else if (anchor !== null && origin < 0) {
    setAnchor(null);
  }
  const end = points.length - 1;
  let lastValid = end;
  while (lastValid > 0 && points[lastValid]?.value === null) lastValid--;
  const restIndex = points[lastValid]?.value !== null ? lastValid : end;
  const latest = points[restIndex];
  const [arrival, record] = useState({ time: latest?.time, value: latest?.value, pulse: 0 });
  if (arrival.time !== latest?.time || arrival.value !== latest?.value) {
    const changed =
      latest?.value != null &&
      arrival.value != null &&
      latest.time !== undefined &&
      arrival.time !== undefined &&
      latest.time >= arrival.time;
    record({ time: latest?.time, value: latest?.value, pulse: changed && index < 0 ? arrival.pulse + 1 : 0 });
  }

  const active = index >= 0;
  const i = active ? index : restIndex;
  const current = points[i],
    a = active && origin >= 0 ? points[origin] : undefined;
  if (!model || !current)
    return (
      <p className="app-label app-t2" role="status">
        {words.missing}
      </p>
    );
  const { x, y, high, low, signal } = model;
  const text = (p: ScalePoint) => (p.value === null ? words.missing : inspect(p.value));
  const describe = (p: ScalePoint) => text(p) + ' ' + (p.open === undefined ? '' : words.interval + ' ') + p.at;
  const value = describe(current);
  const top = current.value === null ? null : y(current.value);
  const show = (j: number) => {
    const p = points[Math.max(0, Math.min(end, j))];
    if (p) {
      select(key(p));
      onScrub?.(p);
    }
  };
  const clear = () => {
    arm(false);
    setPinned(false);
    drag.current = null;
    zoom(1);
    select(null);
    setAnchor(null);
    onScrub?.(null);
  };
  const pin = (j: number) => {
    setPinned(true);
    show(j);
  };
  const finish = () => {
    clear();
    plot.current?.focus({ preventScroll: true });
  };
  const measure = () => {
    if (a || (armed && !active)) {
      finish();
      return;
    }
    if (!active) {
      arm(true);
      plot.current?.focus({ preventScroll: true });
    } else if (current.value !== null) {
      arm(false);
      pin(i);
      setAnchor(key(current));
    }
  };
  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    const { left, width: span } = e.currentTarget.getBoundingClientRect();
    if (!span) return;
    const pos = Math.min(span, Math.max(0, e.clientX - left));
    const j = model.nearest((pos * 1000) / span),
      p = points[j];
    if ((e.shiftKey || armed) && p && p.value !== null) {
      setAnchor(key(p));
      arm(false);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, left, span, pos, x: e.clientX, y: 0, origin: e.clientY };
    pin(j);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) {
      if (!armed && !pinned && e.pointerType === 'mouse') {
        const rect = e.currentTarget.getBoundingClientRect();
        if (rect.width) show(model.nearest(((e.clientX - rect.left) * 1000) / rect.width));
      }
      return;
    }
    if (e.pointerId !== d.id) return;
    const dy = e.clientY - d.origin;
    d.pos = Math.min(d.span, Math.max(0, advance(d.pos, { dx: e.clientX - d.x, oldY: d.y, newY: dy }, points.length)));
    d.x = e.clientX;
    d.y = dy;
    zoom(Math.round(precision(dy, points.length) * 10) / 10);
    const next = model.nearest((d.pos * 1000) / d.span);
    if (next !== index) show(next);
  };
  const startIdx = a ? Math.min(origin, i) : -1;
  const endIdx = a ? Math.max(origin, i) : -1;
  const startPt = startIdx >= 0 ? points[startIdx] : undefined;
  const endPt = endIdx >= 0 ? points[endIdx] : undefined;
  const delta = startPt?.value != null && endPt?.value != null ? difference(startPt.value, endPt.value) : null;
  const broken = Boolean(a && (startPt?.value == null || endPt?.value == null || model.runFor[startIdx] !== model.runFor[endIdx]));
  const left = percent(x(i));
  const closing = kind === 'balance' && !active && i === end && top !== null ? rangeChange : undefined;
  const side = closing
    ? closing.startsWith('-')
      ? 'app-down'
      : 'app-gain'
    : kind === 'balance' || top === null || signal === null || top === signal
      ? ''
      : top < signal
        ? 'app-gain'
        : 'app-down';
  const activityPath = model.activity.map((r) => (r.amount === null ? '' : 'M' + n1(r.x) + ' 22v-' + n1(r.height))).join('');
  const bar = activityPath.length > 0;
  const marks = model.flat ? [high] : [high, low];
  const tight = !model.flat && format(high) === format(low);
  // The high and the low give way only where their label would run into the current one.
  const apart = height > 0 ? Math.min(16, (100 * LABEL_PX) / height) : 16;
  const railCh =
    Math.max(
      9,
      ...[high, low, ...(current.value === null ? [] : [current.value])].map((v) => format(v).length),
      bar ? words.activity.length : 0,
    ) + 1;
  const railStyle: CSSProperties & { '--scale-rail': string } = { '--scale-rail': railCh + 'ch' };
  const selection = a ? { left: percent(Math.min(x(i), x(origin))), width: percent(Math.abs(x(i) - x(origin))) } : undefined;
  const effectivePower = active ? power : 1;
  return (
    <div
      className="app-scale"
      data-kind={kind}
      style={railStyle}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish();
        }
      }}
    >
      <div
        className={'app-foil' + (model.flat ? ' app-chart--flat' : '')}
        data-chart={chart ? undefined : ''}
        data-scrubbing={active}
        tabIndex={0}
        ref={size}
        role="slider"
        aria-label={label}
        aria-describedby={id}
        aria-valuemin={0}
        aria-valuemax={end}
        aria-valuenow={i}
        aria-valuetext={closing ? value + ' · ' + words.change + ' ' + (closing.startsWith('-') ? '' : '+') + exact(closing) : value}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (!a && current.value !== null) {
              arm(false);
              setAnchor(key(current));
              pin(i);
            } else measure();
            return;
          }
          const targets: Record<string, number> = {
            Home: 0,
            End: end,
            ArrowLeft: i - 1,
            ArrowDown: i - 1,
            ArrowUp: i + 1,
            ArrowRight: i + 1,
          };
          const j = targets[e.key];
          if (typeof j === 'number') {
            e.preventDefault();
            pin(j);
          }
        }}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={(e) => {
          if (e.pointerId === drag.current?.id) {
            move(e);
            drag.current = null;
            zoom(1);
          }
        }}
        onPointerLeave={() => {
          if (!armed && !pinned) clear();
        }}
        onLostPointerCapture={() => {
          if (drag.current) clear();
        }}
        onPointerCancel={clear}
      >
        <Foil
          trace={presentation === 'trace'}
          model={model}
          chart={chart}
          hasOpen={points.some((p) => p.open !== undefined)}
          candles={candles}
          lit={presentation === 'trace' || kind !== 'pnl'}
        />
        {selection && <div className="app-scale__caliper" style={selection} />}
        {active && <span className="app-scale__reticle" style={{ left }} />}
        {top !== null && (
          <>
            <span
              className={closing ? 'app-scale__close ' + side : 'app-scale__level'}
              style={{ left: closing ? undefined : left, top: n1(top) + '%' }}
            />
            <span
              key={arrival.pulse}
              data-arrival={arrival.pulse > 0 || undefined}
              className={side ? 'app-scale__wedge ' + side : 'app-scale__wedge'}
              style={{ top: n1(top) + '%' }}
            />
          </>
        )}
        {effectivePower > 1 && (
          <div className="app-scale__zoom" aria-hidden="true">
            <b>{effectivePower}×</b>
            {[-2, -1, 0, 1, 2].map((d) => (
              <span key={d}>{points[i + d]?.tick ?? points[i + d]?.at}</span>
            ))}
          </div>
        )}
      </div>
      <div className="app-scale__values app-chart__side app-num" aria-hidden="true">
        {Array.from(
          tight
            ? marks
            : new Set([
                ...marks.filter((v) => top === null || Math.abs(y(v) - top) >= apart),
                ...(current.value === null ? [] : [current.value]),
              ]),
        )
          .sort((u, v) => y(u) - y(v))
          .map((v) => (
            <span key={v} className={v === current.value && side ? side : undefined} style={{ top: n1(y(v)) + '%' }}>
              {tight ? (v === high ? words.high : words.low) : format(v)}
            </span>
          ))}
      </div>
      {bar && (
        <>
          <svg className="app-scale__activity" viewBox="0 0 1000 24" preserveAspectRatio="none" aria-hidden="true">
            <path d={activityPath} stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </svg>
          <span className="app-scale__unit">{words.activity}</span>
        </>
      )}
      <div className="app-scale__times" aria-hidden="true">
        {model.ticks.map((j) => (
          <span key={j} style={{ left: percent(x(j)), transform: 'translateX(-' + percent(x(j)) + ')' }}>
            {points[j]?.tick ?? points[j]?.at}
          </span>
        ))}
      </div>
      {tight && (kind === 'market' || !chart) && (
        <div className="app-scale__bounds app-num">
          <span>
            {words.high} {exact(high)}
          </span>
          <span>
            {words.low} {exact(low)}
          </span>
        </div>
      )}
      {model.average && !candles && (
        <p className="app-scale__note" aria-hidden="true">
          {words.average}
        </p>
      )}
      <div className="app-scale__tools">
        <div id={id}>
          {!model.timed
            ? words.order
            : model.average && !candles
              ? words.average
              : [bar ? words.description : words.reading, model.hasGap ? words.gap : null].filter(Boolean).join(' · ')}
        </div>
        {active && (
          <Key variant="quiet" aria-label={words.previous} disabled={!i} onPress={() => pin(i - 1)}>
            −
          </Key>
        )}
        <Key variant="quiet" aria-pressed={!!a || armed} disabled={!a && active && current.value === null} onPress={measure}>
          {armed ? words.choose : a ? words.reset : words.measure}
        </Key>
        {active && (
          <>
            <Key variant="quiet" aria-label={words.next} disabled={i === end} onPress={() => pin(i + 1)}>
              +
            </Key>
            <Key variant="quiet" onPress={finish}>
              {words.done}
            </Key>
          </>
        )}
      </div>
      {active && (
        <div
          className="app-scale__readout"
          role="status"
          data-at={current.time === undefined || !Number.isFinite(current.time) ? undefined : new Date(current.time).toISOString()}
        >
          {startPt &&
            (i === startIdx ? (
              <strong>
                {words.start} · {describe(startPt)}
              </strong>
            ) : (
              <span>
                {words.start} · {describe(startPt)}
              </span>
            ))}
          {endPt ? (
            i === endIdx && i !== startIdx ? (
              <strong>
                {words.end} · {describe(endPt)}
              </strong>
            ) : (
              <span>
                {words.end} · {describe(endPt)}
              </span>
            )
          ) : (
            <strong>
              {words.reading} · {describe(current)}
            </strong>
          )}
          {!a && current.volume !== undefined && volume && (
            <span>
              {words.activity} · {volume(current.volume)}
            </span>
          )}
          {delta !== null && (
            <span className={kind === 'balance' ? '' : delta.startsWith('-') ? 'app-down' : delta === '0' ? '' : 'app-gain'}>
              {words.change} · {exact(delta)}
              {broken ? ' · ' + words.gap : ''}
            </span>
          )}
        </div>
      )}
      <Table points={points} model={model} label={label} words={words} exact={exact} volume={volume} />
    </div>
  );
}
