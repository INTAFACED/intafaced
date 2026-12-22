import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { observeResize } from '../../../../shared/outside';
import { useRunning } from '../../../../shared/running';
import { heldInPlace } from './markets-logic';

export function calmly<Item>(apply: (item: Item) => void, kindOf: (item: Item) => string, everyMs: number) {
  const waiting = new Map<string, Item>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = waiting.size === 0 ? undefined : setTimeout(flush, everyMs);
    for (const item of waiting.values()) apply(item);
    waiting.clear();
  };
  return {
    hear(item: Item) {
      if (timer === undefined) {
        apply(item);
        timer = setTimeout(flush, everyMs);
        return;
      }
      waiting.delete(kindOf(item));
      waiting.set(kindOf(item), item);
    },
    stop() {
      clearTimeout(timer);
      timer = undefined;
      waiting.clear();
    },
  };
}

const HELD_FOR_MS = 3_000;

export function useHeldOrder<Row extends { id: string }>(rows: readonly Row[], key: string, sorted: boolean) {
  const [held, setHeld] = useState<{ key: string; ids: readonly string[] } | null>(null);
  const holding = sorted && held !== null && held.key === key;
  const shown = heldInPlace(rows, holding ? held.ids : null);
  const now = useRef({ shown, key, sorted, holding });
  now.current = { shown, key, sorted, holding };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useRunning(useMemo(() => ({ start: () => undefined, stop: () => clearTimeout(timer.current) }), []));
  const touched = useCallback(() => {
    if (!now.current.sorted) return;
    if (!now.current.holding) setHeld({ key: now.current.key, ids: now.current.shown.map((row) => row.id) });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHeld(null), HELD_FOR_MS);
  }, []);
  return { rows: shown, touched };
}

const SHORT_PANEL_PX = 256;
const NAME_IN_HEAD_PX = 232;

type ShortPanel = 'name in head' | 'name in list' | null;

const shortOf = (panel: Element | null): ShortPanel => {
  const box = panel?.getBoundingClientRect();
  if (!box || box.height === 0 || box.height >= SHORT_PANEL_PX) return null;
  return box.width >= NAME_IN_HEAD_PX ? 'name in head' : 'name in list';
};

export function useShortPanel(inside: HTMLElement | null): ShortPanel {
  const size = useMemo(() => {
    const panel = inside?.closest('.pd-panel') ?? null;
    let seen = shortOf(panel);
    return {
      read: () => seen,
      watch: (changed: () => void) => {
        const look = () => {
          seen = shortOf(panel);
          changed();
        };
        look();
        return panel ? observeResize(panel, look) : () => undefined;
      },
    };
  }, [inside]);
  return useSyncExternalStore(size.watch, size.read, () => null);
}

const DRAG_FROM_PX = 5;
const EDGE_PX = 24;
const EDGE_STEP_PX = 8;
const NOT_A_HANDLE = '.pdm-row-keys, thead, .lt-table-tools, [role="menu"], input';

export interface RowMove {
  symbol: string;
  target: string | null;
  after: boolean;
}

export function dropPlace(
  rows: readonly { symbol: string; middle: number }[],
  symbol: string,
  y: number,
): Pick<RowMove, 'target' | 'after'> {
  const at = rows.findIndex((row) => y < row.middle);
  const from = rows.findIndex((row) => row.symbol === symbol);
  const to = at < 0 ? rows.length : at;
  if (to === from || to === from + 1) return { target: null, after: false };
  return at < 0 ? { target: rows.at(-1)?.symbol ?? null, after: true } : { target: rows[at]!.symbol, after: false };
}

export function useRowDrag({
  on,
  blocked,
  drop,
}: {
  on: boolean;
  blocked: (() => void) | null;
  drop: (symbol: string, target: string, after: boolean) => void;
}) {
  const [moving, setMoving] = useState<RowMove | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!on || e.button !== 0 || e.pointerType === 'touch' || !(e.target instanceof Element) || e.target.closest(NOT_A_HANDLE)) return;
    const symbol = e.target.closest<HTMLElement>('tr[data-symbol]')?.dataset.symbol;
    if (symbol === undefined) return;
    const box = e.currentTarget;
    const from = { x: e.clientX, y: e.clientY };
    let now: RowMove | null = null;
    const show = (next: RowMove) => {
      if (now && now.target === next.target && now.after === next.after) return;
      now = next;
      setMoving(next);
    };
    const end = (keep: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', escape, true);
      if (!now) return;
      setMoving(null);
      const swallow = (click: MouseEvent) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      if (keep && now.target !== null) drop(symbol, now.target, now.after);
    };
    const move = (ev: PointerEvent) => {
      if (!now && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < DRAG_FROM_PX) return;
      if (blocked) {
        end(false);
        return blocked();
      }
      const edge = box.getBoundingClientRect();
      if (ev.clientY < edge.top + EDGE_PX) box.scrollTop -= EDGE_STEP_PX;
      else if (ev.clientY > edge.bottom - EDGE_PX) box.scrollTop += EDGE_STEP_PX;
      const rows = [...box.querySelectorAll<HTMLElement>('tr[data-symbol]')].map((row) => {
        const at = row.getBoundingClientRect();
        return { symbol: row.dataset.symbol ?? '', middle: at.top + at.height / 2 };
      });
      show({ symbol, ...dropPlace(rows, symbol, ev.clientY) });
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const escape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !now) return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', escape, true);
  };
  return { moving, onPointerDown };
}
