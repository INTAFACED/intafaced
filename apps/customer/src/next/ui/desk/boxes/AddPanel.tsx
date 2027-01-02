/**
 * One more panel on the desk. Every kind with a picture of what it looks like, and on the desk behind it the place where it would stand, with the others
 * making room. Nothing there changes until the press. The places are drawn over the boxes, which are neither moved nor measured for it.
 */
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { boxOf, roomOf } from '../../../base/size';
import { useShell } from '../core';
import { useGuest } from '../parts/TakeOver';
import { nameOf, partOf, useBench, useDesk } from './Boxes';
import type { Kinds } from './desks';
import type { Kind } from './kinds';
import { type Rect, type Side, stand } from './layout';
import { Picture } from './Picture';
import { place } from './place';
import { makesRoom, type Place, places } from './places';
import type { Now } from './store';
import { WHY } from './why';

const GROUPS: readonly (readonly [name: string, kinds: readonly Kind[]])[] = [
  ['Charts', ['chart', 'strip', 'relative', 'pulse', 'turnover', 'profile']],
  ['Order flow', ['book', 'trades', 'depth', 'flow', 'blocks']],
  ['Your trades', ['ticket', 'positions', 'orders', 'history', 'account', 'exposure', 'funding']],
  ['Find', ['watchlist', 'scanner', 'alerts']],
];
const ORDER = GROUPS.flatMap(([, kinds]) => kinds);
/** A hand on its way to a place on the desk crosses other pictures. Only the one it rests on is meant. */
const RESTS_MS = 90;
const BESIDE: Record<Side, (name: string) => string> = {
  right: (name) => `Right of ${name}`,
  left: (name) => `Left of ${name}`,
  above: (name) => `Above ${name}`,
  below: (name) => `Below ${name}`,
};
const ALONG: Record<Side, string> = {
  right: 'Right edge of the desk',
  left: 'Left edge of the desk',
  above: 'Top of the desk',
  below: 'Bottom of the desk',
};

const placesOf = ({ desk, away, area }: Pick<Now, 'desk' | 'away' | 'area'>, kind: string, kinds: Kinds, most: number) =>
  places(desk, kind, { x: 0, y: 0, ...area }, kinds, Object.keys(away), most);

export function AddPanel({ close }: { close: () => void }) {
  const { store, hand } = useBench(),
    now = useDesk(),
    { market } = useShell(),
    guest = useGuest(),
    [kind, pick] = useState<string>(ORDER[0]!),
    [nth, turn] = useState(0),
    grid = useRef<HTMLDivElement>(null),
    rests = useRef<ReturnType<typeof setTimeout>>(undefined),
    /** A finger points at nothing before it presses, so its first touch only shows the place. */
    shows = useRef(false);
  const { desk, away, full, area } = now,
    { w, h } = area,
    { kinds } = store,
    most = now.width === 'ultra' ? 9 : 6;
  const all = useMemo(() => placesOf({ desk, away, area }, kind, kinds, most), [desk, away, area, kind, kinds, most]),
    at = Math.min(nth, all.length - 1),
    here = all[at];
  const have = useMemo(() => {
    const n = new Map<string, number>();
    for (const b of Object.values(desk.boxes)) n.set(b.kind, (n.get(b.kind) ?? 0) + 1);
    return n;
  }, [desk.boxes]);
  const name = partOf(kind)?.name ?? '',
    called = (id: string): string => nameOf(now, id, market, guest);
  const choose = (k: string): void => {
    clearTimeout(rests.current);
    if (k === kind) return;
    pick(k);
    turn(0);
  };
  const put = (k: string, i: number, byKey: boolean): void => {
    const id = store.add(k, {}, (k === kind ? all : placesOf(now, k, kinds, most))[i]?.spot);
    close();
    if (id) hand.go(id, byKey);
  };
  // It may come after its window has opened, and by then that one has measured it and looked for where the keyboard begins.
  useLayoutEffect(() => {
    const over = grid.current!.closest<HTMLElement>('[popover]');
    if (over)
      over.style.left = Math.max(4, Math.min(boxOf(over).left, roomOf(over.ownerDocument.defaultView!).w - over.offsetWidth - 4)) + 'px';
    grid.current!.querySelector('button')?.focus();
    return () => clearTimeout(rests.current);
  }, []);
  // The keys that the panels name on their buttons mean nothing until this is gone, so they aren't named either.
  useLayoutEffect(() => {
    const { root } = hand;
    root?.setAttribute('data-adds', '');
    return () => root?.removeAttribute('data-adds');
  }, [hand]);
  const where = (): string => {
    if (!here) return 'Close a panel to make room.';
    const { spot } = here,
      front = (g: string): string => {
        const id = stand1.get(g);
        return id ? called(id) : '';
      };
    if ('onto' in spot) return `Tab beside ${front(spot.onto)}`;
    if ('by' in spot) return BESIDE[spot.side](front(spot.by));
    if ('desk' in spot) return ALONG[spot.desk];
    const two = between(here.rect);
    return two ? `Between ${called(two[0])} and ${called(two[1])}` : '';
  };
  const room = here ? makesRoom(desk, here, kind, { x: 0, y: 0, w, h }, kinds, Object.keys(away), !!full) : [],
    stand1 = useMemo(() => {
      const on = new Map<string, string>();
      const go = (n: typeof desk.tree): void => void ('tabs' in n ? on.set(n.g, n.on) : n.parts.forEach(go));
      go(desk.tree);
      return on;
    }, [desk.tree]);
  /** The two that a panel between them touches, by where they stand then. */
  function between(r: Rect): [string, string] | null {
    const a =
        room.find(({ rect: x }) => x.x + x.w < r.x && x.y < r.y + r.h && r.y < x.y + x.h) ?? room.find(({ rect: x }) => x.y + x.h < r.y),
      b = room.find(({ rect: x }) => x.x > r.x + r.w && x.y < r.y + r.h && r.y < x.y + x.h) ?? room.find(({ rect: x }) => x.y > r.y + r.h);
    return a && b ? [a.id, b.id] : null;
  }
  const keyed = (e: KeyboardEvent): void => {
    // It belongs to the picture that has the keyboard, and never to the order behind.
    if (e.key === 'Enter') e.stopPropagation();
    const n = Number(e.key);
    if (!Number.isInteger(n) || n < 1 || n > all.length || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    turn(n - 1);
  };
  const words = where();
  return (
    <div
      className="addGrid"
      ref={grid}
      onKeyDown={keyed}
      onMouseDown={(e) => {
        // A press between the pictures takes the keyboard from none of them.
        if (!(e.target as Element).closest('button')) e.preventDefault();
      }}
      onPointerLeave={() => clearTimeout(rests.current)}
    >
      {GROUPS.map(([title, them]) => (
        <div role="group" aria-label={title} key={title} style={{ '--many': Math.ceil(them.length / 2) } as CSSProperties}>
          <small className="popName">{title}</small>
          {them.map((k) => {
            const p = partOf(k)!,
              n = have.get(k) ?? 0;
            return (
              <button
                key={k}
                data-start={k === ORDER[0] ? '' : undefined}
                data-on={k === kind ? '' : undefined}
                onFocus={() => choose(k)}
                onPointerEnter={(e: PointerEvent<HTMLElement>) => {
                  clearTimeout(rests.current);
                  const el = e.currentTarget;
                  // Enter always means the one whose place is shown, so the keyboard goes along.
                  if (e.pointerType === 'mouse') rests.current = setTimeout(() => el.focus({ preventScroll: true }), RESTS_MS);
                }}
                onPointerDown={(e) => {
                  shows.current = e.pointerType === 'touch' && k !== kind;
                  choose(k);
                  hand.drag(e.nativeEvent, { kind: k, name: p.name }, close);
                }}
                onClick={(e) => {
                  const only = shows.current;
                  shows.current = false;
                  if (!only) put(k, k === kind ? at : 0, e.detail === 0);
                }}
              >
                <Picture kind={k} />
                <b>{p.name}</b>
                <small className="screenOnly">{WHY[k]}</small>
                {n > 0 && (
                  <i title="On the desk">
                    {n > 1 ? (
                      n
                    ) : (
                      <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden>
                        <path d="M1 4.2L3.2 6.4L7 1.8" fill="none" stroke="currentColor" strokeWidth="1.2" />
                      </svg>
                    )}
                    <span className="screenOnly">On the desk</span>
                  </i>
                )}
              </button>
            );
          })}
        </div>
      ))}
      <div className="addWhere">
        <b>{name}</b>
        <small>{WHY[kind]}</small>
        {here && (
          <svg viewBox={`0 0 ${w} ${h}`} aria-hidden>
            {here.rects.map((r, i) => (
              <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} data-new={r === here.rect ? '' : undefined} />
            ))}
          </svg>
        )}
        <span role="status">{words}</span>
        {here && (
          <small>
            <kbd>Enter</kbd> Add
            {all.length > 1 && (
              <>
                {' '}
                <kbd>1–{all.length}</kbd> Place
              </>
            )}{' '}
            or drag
          </small>
        )}
      </div>
      {here &&
        hand.root &&
        createPortal(
          <div className="addPlaces" aria-hidden>
            {room.map(({ id, was, rect }) => (
              <div
                className="gives"
                key={id}
                ref={(el) => void (el && place(el, rect))}
                style={{ '--x': was.x + 'px', '--y': was.y + 'px', '--w': was.w + 'px', '--h': was.h + 'px' } as CSSProperties}
              >
                {called(id)}
              </div>
            ))}
            <div
              className="landing"
              data-onto={'onto' in here.spot}
              ref={(el) => {
                if (!el) return;
                place(el, here.rect);
                el.style.paddingTop = under(here.rect, 60) + 'px';
              }}
              onClick={() => put(kind, at, false)}
            >
              <div>
                <Picture kind={kind} />
                <b>{name}</b>
                <span>{'onto' in here.spot ? 'Tab' : `${here.rect.w} × ${here.rect.h}`}</span>
              </div>
            </div>
            {all.length > 1 &&
              all.map((p, i) => (
                <i
                  key={i}
                  data-on={i === at ? '' : undefined}
                  onPointerEnter={() => turn(i)}
                  onClick={() => put(kind, i, false)}
                  ref={(el) => {
                    if (!el) return;
                    const at0 = numbers()[i]!;
                    el.style.left = at0.x + 'px';
                    el.style.top = at0.y + 'px';
                  }}
                >
                  {i + 1}
                </i>
              ))}
          </div>,
          hand.root,
        )}
    </div>
  );
  /** Where each number stands, the one that is shown in its own corner. Two that this window sends to the same seam stand under each other. */
  function numbers(): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    for (const [i, p] of all.entries()) {
      let { x, y } = i === at ? { x: p.rect.x + 16, y: p.rect.y + under(p.rect, 30) + 16 } : inSight(p);
      while (out.some((o) => Math.abs(o.x - x) < 26 && Math.abs(o.y - y) < 26)) y += 28;
      out.push({ x, y });
    }
    return out;
  }
  /** Its number. Where this window would cover it, it stands further down on the seam beside its place. */
  function inSight({ mark, beside, rect }: Place): { x: number; y: number } {
    const down = rect.y + under(rect, 30);
    return down > rect.y && mark.y < down + 14 ? { x: beside, y: (down + rect.y + rect.h) / 2 } : mark;
  }
  /** How much of a place lies behind this window, from its top. Nothing when less than `least` would be left of it. */
  function under(r: Rect, least: number): number {
    const over = grid.current?.closest('[popover]');
    if (!over || !hand.root) return 0;
    const a = boxOf(over),
      b = boxOf(hand.root),
      x = a.x - b.x,
      down = a.bottom - b.y - r.y;
    return r.x + r.w / 2 > x && r.x + r.w / 2 < x + a.width && down > 0 && r.h - down >= least ? down : 0;
  }
}
