import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { chartValue } from '../../../shared/chart-value';
import type { NightEvent, Nights, OneNight } from '../../night/answer';
import { HOUR, shortName } from '../../night/sums';
import { cash, dayOf, hh, hourOf, longDayOf, price, tone } from './say';
import { clamp, frameOf, nearest, threadsOf, type XY } from './thread-lines';
import { drawThreads } from './thread-paint';
import { Icon } from './art';
import { Sheet } from './dialog';

const WHAT: Record<NightEvent['what'], string> = { ring: 'rings at', stop: 'stop at', target: 'target at', forced: 'forced close at' };
const PRIORITY = ['forced', 'ring', 'stop', 'target'] as const;
const hit = (n: OneNight) => PRIORITY.find((what) => n.events.some((e) => e.what === what));
const eventWords = (e: NightEvent) => `${shortName(e.market)} ${WHAT[e.what]} ${price(e.price)}`;
const when = (n: OneNight, e: NightEvent) => hourOf(n.day + e.hour * HOUR);
function telling(all: readonly OneNight[]) {
  for (const what of PRIORITY) {
    const n = all.find((night) => hit(night) === what);
    if (n) return n;
  }
  return all[0]!;
}
interface Props {
  nights: Nights;
  day: number | null;
  pick(day: number | null): void;
  later: boolean;
}
export const Threads = memo(function Threads({ nights, day, pick, later }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [over, point] = useState<number | null>(null);
  const [more, expand] = useState(false);
  const [size, resize] = useState<XY>([0, 0]);
  const all = nights.nights;
  const selected = all.find((n) => n.day === day) ?? telling(all);
  const chosen = all.find((n) => n.day === over) ?? selected;
  const frame = useMemo(() => frameOf(nights, size), [nights, size]);
  const threads = useMemo(() => threadsOf(nights, frame), [nights, frame]);
  const exploring = day !== null || over !== null;
  const step = (by: number) => {
    point(null);
    pick(all[(all.indexOf(selected) + by + all.length) % all.length]!.day);
  };
  useLayoutEffect(() => {
    const el = canvas.current!;
    const measure = () =>
      resize((old) => (el.clientWidth === old[0] && el.clientHeight === old[1] ? old : [el.clientWidth, el.clientHeight]));
    const eye = new ResizeObserver(measure);
    eye.observe(el);
    measure();
    return () => eye.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = canvas.current!;
    if (frame.W < 100 || frame.H < 70) return;
    const scale = clamp(devicePixelRatio || 1, 2, 3);
    el.width = frame.W * scale;
    el.height = frame.H * scale;
    const g = el.getContext('2d');
    if (!g) return;
    const draw = () => {
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.clearRect(0, 0, frame.W, frame.H);
      drawThreads(g, { frame, nights, threads, chosen: threads[all.indexOf(chosen)]!, exploring, later });
    };
    draw();
    if (document.fonts.status === 'loaded') return;
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) draw();
    });
    return () => {
      active = false;
    };
  }, [frame, nights, threads, all, chosen, exploring, later]);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof Element && e.target.closest('input,dialog')))
        return;
      if (e.key === 'Escape') {
        point(null);
        pick(null);
        return;
      }
      const vertical =
        e.target instanceof Element && e.target.getAttribute('role') === 'slider' && ['ArrowDown', 'ArrowUp'].includes(e.key);
      if (!vertical && !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      point(null);
      pick(all[(all.indexOf(selected) + (e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]!.day);
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [all, selected, pick]);
  function find(e: MouseEvent, width: number) {
    const box = canvas.current!.getBoundingClientRect();
    return nearest(threads, [e.clientX - box.left, e.clientY - box.top], width)?.day ?? null;
  }
  const event = chosen.events.find((e) => e.what === hit(chosen));
  const title = event ? eventWords(event) : 'No stops or rings';
  const period = event ? when(chosen, event) : '';
  const end = hh(chosen.day + nights.hours * HOUR);
  const value = cash(chosen.end, true);
  const description = [longDayOf(chosen.day), period, title, end, value].join(' ');
  const slider = {
    role: 'slider',
    tabIndex: 0,
    'aria-valuemin': 1,
    'aria-valuemax': all.length,
    'aria-valuenow': all.length - all.indexOf(chosen),
    'aria-valuetext': description,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        point(null);
        pick((e.key === 'Home' ? all.at(-1) : all[0])!.day);
      }
    },
  };
  const scale = Math.max(0.00001, ...all.map((n) => Math.abs(chartValue(n.end))));
  const indexAt = (e: MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return all[clamp(Math.floor(((rect.right - e.clientX) * all.length) / rect.width), 0, all.length - 1)]!.day;
  };
  return (
    <>
      <div className="stretch">
        <canvas
          id="threads"
          ref={canvas}
          {...slider}
          aria-label={`Replay by ${nights.noun}`}
          onPointerMove={(e) => {
            if (e.pointerType === 'mouse') point(find(e, 16));
          }}
          onPointerLeave={() => point(null)}
          onClick={(e) => {
            pick(find(e, 36));
            point(null);
          }}
        />
      </div>
      <div className="track">
        <button type="button" aria-label={`Previous ${nights.noun}`} onClick={() => step(1)}>
          <Icon of="left" />
        </button>
        <div id="sample">
          <b>{dayOf(chosen.day)}</b>
          <span className="period">{period}</span>
          <button type="button" className={'event ' + (hit(chosen) ?? '')} aria-haspopup="dialog" onClick={() => expand(true)}>
            {title}
            {chosen.events.length > 1 && ' +' + (chosen.events.length - 1)}
          </button>
          <span>
            {end} <strong className={tone(chosen.end)}>{value}</strong>
          </span>
        </div>
        <button type="button" aria-label={`Next ${nights.noun}`} onClick={() => step(-1)}>
          <Icon of="right" />
        </button>
      </div>
      <div
        id="calendar"
        {...slider}
        aria-label={`One ${nights.noun} by date`}
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse') point(indexAt(e));
        }}
        onPointerLeave={() => point(null)}
        onClick={(e) => {
          pick(indexAt(e));
          point(null);
        }}
      >
        {[...all].reverse().map((n, i) => {
          const first = i === 0 || new Date(n.day).getDate() === 1;
          const labelled = i === 0 || i === all.length - 1 || ([8, 15, 22].includes(i) && all.length - 1 - i >= 5);
          return (
            <div key={n.day} className={n === chosen ? 'selected' : ''} aria-hidden="true">
              <i className={tone(n.end)} style={{ '--bar': Math.abs(chartValue(n.end)) / scale } as CSSProperties} />
              {hit(n) && <em className={hit(n)} />}
              <span className={first ? 'month' : ''}>{first ? dayOf(n.day) : new Date(n.day).getDate()}</span>
              {labelled && <small>{dayOf(n.day)}</small>}
            </div>
          );
        })}
      </div>
      <span className="sr" role="status">
        {over === null ? description : ''}
      </span>
      {more && (
        <Sheet title={longDayOf(selected.day)} close={() => expand(false)}>
          {selected.events.map((e, i) => (
            <p key={i}>
              {when(selected, e)} · {eventWords(e)}
            </p>
          ))}
          {!selected.events.length && <p>No rings, stops, targets or forced closes.</p>}
          <p className="notice">
            At {hh(selected.day + nights.hours * HOUR)} · {cash(selected.end, true)}
          </p>
        </Sheet>
      )}
    </>
  );
});
