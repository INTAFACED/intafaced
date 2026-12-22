import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { measurePanels, settlePanels } from '../desk-settle';
import { placeBeside, swapPanels, treeOf } from '../layouts';
import { inRoom, measureRoom, ROOM_GAP, shownIn } from '../layouts-room';
import { sameGrid, WHOLE_CELLS, type Rules, type Side } from '../layouts-tree';
import { boxInSplits, boxOfGrid, dropMap, everyTarget, hop, targetAt, type Box, type Target } from './drag-target';

export type DragView = {
  panel: string;
  name: string;
  by: 'pointer' | 'keys';
  preview: DeskWorkspaceV2 | null;
  outline: Box | null;
  over: { id: string; to: Side | 'swap' } | null;
  place: 'none' | 'back' | 'refused' | { side: 'left' | 'right' | 'above' | 'below' | 'swap'; names: string[]; whole: boolean };
};
type DragState = { drag: DragView | null; ended: { name: string; moved: boolean } | null };

export type Lift = {
  room: HTMLElement;
  desk: DeskWorkspaceV2;
  panel: DeskPanel;
  name: string;
  drop: (next: DeskWorkspaceV2) => void;
};

const IDLE: DragState = { drag: null, ended: null };
let state = IDLE;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useDeskDrag = (): DragState =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => IDLE,
  );

function publish(next: DragState) {
  state = next;
  for (const listener of listeners) listener();
}

function glide(room: HTMLElement, change: () => void) {
  const before = measurePanels(room);
  flushSync(change);
  settlePanels(room, before);
}

let held: HTMLElement | null = null;
let pointer = { x: 0, y: 0 };
const CHIP_OFFSET = 14;
function followPointer() {
  if (held) held.style.translate = `${pointer.x + CHIP_OFFSET}px ${pointer.y + CHIP_OFFSET}px`;
}
export function holdChip(el: HTMLElement | null) {
  held = el;
  followPointer();
}

const boxOfRect = ({ x, y, width, height }: DOMRect): Box => ({ x, y, w: width, h: height });
const around = (boxes: readonly Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};
const sameDesk = (a: DeskWorkspaceV2, b: DeskWorkspaceV2) =>
  a.panels.length === b.panels.length && a.panels.every((p) => b.panels.some((q) => q.id === p.id && sameGrid(p.grid, q.grid)));

const overOf = (target: Target): DragView['over'] => {
  if ('swap' in target) return { id: target.swap, to: 'swap' };
  return target.beside.length === 1 ? { id: target.beside[0]!, to: target.side } : null;
};

const SPLIT_BORDER = 1;
type Landing = { desk: DeskWorkspaceV2; box: Box; moves: boolean };

function begin(lift: Lift, by: DragView['by']) {
  const { room, panel, name } = lift;
  const canvas = room.querySelector<HTMLElement>('.sm-canvas');
  const space = measureRoom(canvas);
  const base = canvas ? (shownIn(lift.desk, space) ?? lift.desk) : lift.desk;
  const isNew = !base.panels.some((p) => p.id === panel.id);
  const slots = [...room.querySelectorAll<HTMLElement>('.pd-slot[data-panel]')];
  const boxes = new Map(slots.map((slot) => [slot.dataset.panel!, boxOfRect(slot.getBoundingClientRect())]));
  const names = new Map(
    slots.map((slot) => [slot.dataset.panel!, slot.querySelector('section[aria-label]')?.getAttribute('aria-label') ?? '']),
  );
  const rtl = getComputedStyle(room).direction === 'rtl';
  const map = dropMap(base, boxes, isNew ? null : panel.id, rtl);
  const docked = map.groups.find((group) => group.ids.length > 0)?.ids ?? [];
  const area = canvas ? boxOfRect(canvas.getBoundingClientRect()) : around(docked.flatMap((id) => boxes.get(id) ?? []));
  const arrange = (act: (rules: Rules) => DeskWorkspaceV2 | null) => (canvas ? inRoom(base, space, act) : act(WHOLE_CELLS));
  const splits = canvas ? null : room.querySelector('.pd-frame.lt-split');
  const line = SPLIT_BORDER + 2 * (splits ? parseFloat(getComputedStyle(splits).columnGap) || 0 : 0);
  const landings = new Map<string, Landing | null>();

  function land(target: Target): Landing | null {
    const key = JSON.stringify(target);
    const known = landings.get(key);
    if (known !== undefined) return known;
    const next = arrange((rules) =>
      'swap' in target ? swapPanels(base, panel.id, target.swap, rules) : placeBeside(base, panel, target, rules),
    );
    const own = next?.panels.find((p) => p.id === panel.id);
    const under = 'swap' in target && !docked.includes(target.swap) ? boxes.get(target.swap) : undefined;
    const split = next && !canvas ? treeOf(next) : null;
    const box = under ?? (split ? boxInSplits(split, panel.id, area, line, rtl) : own && boxOfGrid(own.grid, area, ROOM_GAP, rtl));
    const made = next && box ? { desk: next, box, moves: !sameDesk(next, base) } : null;
    landings.set(key, made);
    return made;
  }

  function placeOf(target: Target, landing: Landing | null): DragView['place'] {
    if (!landing) return 'refused';
    if (!landing.moves) return 'back';
    const ids = 'swap' in target ? [target.swap] : target.beside;
    const others = docked.filter((id) => id !== panel.id);
    const [left, right] = rtl ? (['right', 'left'] as const) : (['left', 'right'] as const);
    const side = 'swap' in target ? 'swap' : ({ start: left, end: right, top: 'above', bottom: 'below' } as const)[target.side];
    return { side, names: ids.map((id) => names.get(id) ?? ''), whole: ids.length > 1 && ids.length === others.length };
  }

  let shown: string | null = null;
  let landed: Landing | null = null;
  function show(target: Target | null) {
    const key = target ? JSON.stringify(target) : '';
    if (key === shown) return;
    shown = key;
    const landing = target ? land(target) : null;
    landed = landing?.moves ? landing : null;
    const place = target ? placeOf(target, landing) : isNew ? 'none' : 'back';
    const outline = landing?.box ?? (isNew || place === 'refused' ? null : (boxes.get(panel.id) ?? null));
    const drag: DragView = {
      panel: panel.id,
      name,
      by,
      preview: landed?.desk ?? null,
      outline,
      over: target && landed ? overOf(target) : null,
      place,
    };
    glide(room, () => publish({ drag, ended: null }));
  }

  document.documentElement.dataset.deskDrag = by;
  show(null);

  return {
    point: (x: number, y: number) => show(targetAt(map, x, y)),
    show,
    places: () => {
      const seen = new Set<string>();
      return everyTarget(map).flatMap((target) => {
        const landing = land(target);
        if (!landing) return [];
        const key = JSON.stringify(landing.desk.panels.map((p) => p.grid));
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ target, box: landing.box }];
      });
    },
    from: boxes.get(panel.id) ?? area,
    end: (drop: boolean) => {
      delete document.documentElement.dataset.deskDrag;
      const next = drop ? landed : null;
      glide(room, () => {
        publish({ drag: null, ended: { name, moved: next !== null } });
        if (next) lift.drop(next.desk);
      });
      return next !== null;
    },
  };
}

const LIFT_AT = 4;

function swallowClick() {
  const stop = (e: MouseEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }));
}

let cancelNow: (() => void) | null = null;

const arrangeable = (lift: Lift | null) => (lift?.room.querySelector('.sm-canvas.reflow') ? null : lift);

export function liftByPointer(e: React.PointerEvent<HTMLElement>, make: () => Lift | null, onLift?: () => void) {
  if (e.pointerType === 'touch' || e.button !== 0) return;
  const from = { x: e.clientX, y: e.clientY };
  let drag: ReturnType<typeof begin> | null = null;
  const abort = new AbortController();
  const stop = (drop: boolean) => {
    abort.abort();
    cancelNow = null;
    drag?.end(drop);
  };
  cancelNow?.();
  cancelNow = () => stop(false);
  const move = (ev: PointerEvent) => {
    pointer = { x: ev.clientX, y: ev.clientY };
    if (!drag) {
      if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < LIFT_AT) return;
      const lift = arrangeable(make());
      if (!lift) return stop(false);
      document.getSelection()?.removeAllRanges();
      drag = begin(lift, 'pointer');
      if (onLift) flushSync(onLift);
    }
    followPointer();
    drag.point(ev.clientX, ev.clientY);
  };
  const on = { capture: true, signal: abort.signal };
  window.addEventListener('pointermove', move, on);
  window.addEventListener(
    'pointerup',
    () => {
      if (drag) swallowClick();
      stop(true);
    },
    on,
  );
  window.addEventListener('pointercancel', () => stop(false), on);
  window.addEventListener('blur', () => stop(false), { signal: abort.signal });
  window.addEventListener(
    'keydown',
    (ev) => {
      if (!drag) return;
      ev.stopImmediatePropagation();
      ev.preventDefault();
      if (ev.key !== 'Escape') return;
      window.addEventListener('pointerup', swallowClick, { capture: true, once: true });
      stop(false);
    },
    on,
  );
}

export function liftByKeys(lift: Lift) {
  cancelNow?.();
  if (!arrangeable(lift)) return;
  const drag = begin(lift, 'keys');
  const places = drag.places();
  let here = drag.from;
  const abort = new AbortController();
  const on = { capture: true, signal: abort.signal };
  const stop = (drop: boolean) => {
    abort.abort();
    cancelNow = null;
    drag.end(drop);
  };
  cancelNow = () => stop(false);
  window.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Tab') return stop(false);
      ev.stopImmediatePropagation();
      ev.preventDefault();
      if (ev.key === 'Escape') return stop(false);
      if ((ev.key === 'Enter' || ev.key === ' ') && !ev.repeat) return stop(true);
      if (!ev.key.startsWith('Arrow')) return;
      const next = hop(places, here, ev.key);
      if (!next) return;
      here = next.box;
      drag.show(next.target);
    },
    on,
  );
  window.addEventListener('pointerdown', () => stop(false), on);
  window.addEventListener('blur', () => stop(false), { signal: abort.signal });
}
