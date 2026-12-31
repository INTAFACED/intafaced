/**
 * The card itself: a plate of metal with an animal cut into it. A light goes with the hand over it, lies across the brush of the metal and catches the
 * cuts one after the other. Nothing moves on its own: it gleams once when a purchase comes in, and a frozen card gives no light back.
 */
import { useEffect, useRef, useState, type CSSProperties, type JSX, type PointerEvent, type RefObject } from 'react';
import type { CardPart, Metal, PocketCard } from '../../../plug/rooms/card.ts';
import { Mark } from '../../columns/mark.tsx';
import './metal.css';

export const METALS: readonly (readonly [Metal, string, string])[] = [
  ['dragon', 'Dragon', 'Black steel'],
  ['tiger', 'Tiger', 'Titanium'],
  ['wolf', 'Wolf', 'Brushed steel'],
];
export const metalOf = (id: string | null): Metal => (id === 'tiger' || id === 'wolf' ? id : 'dragon');

/** The engravings come only to who is signed in, once for each metal while the room is open. */
const brought = new WeakMap<CardPart, Map<Metal, Promise<string | null>>>();
function useEngraving(engine: CardPart, metal: Metal): string | null {
  const [is, set] = useState<{ metal: Metal; url: string | null } | null>(null);
  useEffect(() => {
    let gone = false;
    const all = brought.get(engine) ?? new Map<Metal, Promise<string | null>>();
    brought.set(engine, all);
    const one = all.get(metal) ?? engine.finish(metal).catch(() => null);
    all.set(metal, one);
    void one.then((url) => {
      if (!url) all.delete(metal);
      if (!gone) set({ metal, url });
    });
    return () => {
      gone = true;
    };
  }, [engine, metal]);
  return is?.metal === metal ? is.url : null;
}

/** Where the light lies, followed softly: written straight into the plate, so no picture of React is drawn for it. */
function useLight(el: RefObject<HTMLElement | null>, off: boolean) {
  const at = useRef({ x: 0.3, y: 0.2, on: 0, tx: 0.3, ty: 0.2, to: 0, frame: 0 });
  useEffect(() => {
    const l = at.current;
    return () => cancelAnimationFrame(l.frame);
  }, []);
  const go = (): void => {
    const l = at.current;
    if (l.frame) return;
    let last = performance.now();
    const step = (now: number): void => {
      const by = 1 - Math.exp(-(now - last) / 85),
        box = el.current;
      last = now;
      l.x += (l.tx - l.x) * by;
      l.y += (l.ty - l.y) * by;
      l.on += (l.to - l.on) * by * 0.8;
      const rests = Math.abs(l.tx - l.x) + Math.abs(l.ty - l.y) + Math.abs(l.to - l.on) < 0.002;
      if (rests) [l.x, l.y, l.on] = [l.tx, l.ty, l.to];
      box?.style.setProperty('--x', l.x.toFixed(4));
      box?.style.setProperty('--y', l.y.toFixed(4));
      box?.style.setProperty('--lit', l.on.toFixed(4));
      l.frame = rests ? 0 : requestAnimationFrame(step);
    };
    l.frame = requestAnimationFrame(step);
  };
  const move = (e: PointerEvent): void => {
      const box = el.current;
      if (off || !box) return;
      const r = box.getBoundingClientRect(),
        l = at.current;
      l.tx = Math.min(1, Math.max(0, (e.clientX - r.x) / r.width));
      l.ty = Math.min(1, Math.max(0, (e.clientY - r.y) / r.height));
      // It comes up where the hand is, and doesn't fly there from where it was left.
      if (l.on < 0.02) [l.x, l.y] = [l.tx, l.ty];
      l.to = 1;
      go();
    },
    leave = (): void => {
      at.current.to = 0;
      go();
    };
  return {
    onPointerMove: move,
    onPointerDown: move,
    onPointerLeave: leave,
    onPointerUp: (e: PointerEvent) => e.pointerType !== 'mouse' && leave(),
    onPointerCancel: leave,
  };
}

export function Plate({
  engine,
  metal,
  card,
  name,
  glints = 0,
}: {
  engine: CardPart;
  metal: Metal;
  card?: Pick<PocketCard, 'panTail' | 'status'> | undefined;
  name?: string | undefined;
  /** Each new number lets it gleam once. */ glints?: number;
}): JSX.Element {
  const el = useRef<HTMLDivElement>(null),
    cut = useEngraving(engine, metal),
    [broken, breaks] = useState<string | null>(null),
    url = cut && cut !== broken ? cut : null,
    cold = card ? card.status !== 'active' : false,
    light = useLight(el, cold),
    [, animal, steel] = METALS.find(([k]) => k === metal)!,
    state = card?.status === 'frozen' ? 'Frozen' : card?.status === 'closed' ? 'Closed' : card?.status === 'inactive' ? 'Not active' : null;
  return (
    <div
      ref={el}
      className={`cm ${metal}${url ? ' cut' : ''}${cold ? ' cold' : ''}`}
      role="img"
      aria-label={[name, `${animal}, ${steel}`, card ? `ends in ${card.panTail}` : null, state].filter(Boolean).join('. ')}
      style={url ? ({ '--cut': `url("${url}")` } as CSSProperties) : undefined}
      {...light}
    >
      <div className="cm-plate">
        {url ? <img src={url} alt="" draggable={false} onError={() => breaks(url)} /> : null}
        {url ? null : (
          <span className="cm-mark">
            <Mark />
            <b>INTAFACED</b>
          </span>
        )}
        <i className="cm-band" />
        <i className="cm-lines" />
        {glints ? <i key={glints} className="cm-glint" /> : null}
        <span className="cm-name">
          {name ? <b>{name}</b> : null}
          {card ? <span>•••• {card.panTail}</span> : null}
        </span>
        <i className="cm-ice" />
        <span className="cm-state" aria-hidden>
          {state ?? 'Frozen'}
        </span>
        <i className="cm-edge" />
      </div>
    </div>
  );
}
/** The same card, small, to choose one of them. */
export function Small({ engine, metal, cold }: { engine: CardPart; metal: Metal; cold?: boolean }): JSX.Element {
  const url = useEngraving(engine, metal);
  return (
    <i className={`cm-small ${metal}${cold ? ' cold' : ''}`} aria-hidden>
      {url ? <img src={url} alt="" draggable={false} /> : <Mark />}
    </i>
  );
}
