import { useMemo, useRef, useState } from 'react';
import { observeResize } from '../../../../shared/outside';

export type RowTier = 'one' | 'two' | 'mid' | 'small' | 'narrow' | 'stack';

export type RowStep = { readonly tier: RowTier; readonly from: number; readonly out: readonly string[]; readonly brief?: true };

const TWO = ['last', 'margin', 'leverage'];
const MID = [...TWO, 'value', 'unrealised-pct', 'entry'];
const SMALL = [...MID, 'mark'];

export const ROW_STEPS: readonly RowStep[] = [
  { tier: 'one', from: 1480, out: [] },
  { tier: 'one', from: 1480, out: [], brief: true },
  { tier: 'two', from: 1056, out: TWO },
  { tier: 'two', from: 1056, out: TWO, brief: true },
  { tier: 'mid', from: 800, out: [...TWO, 'value'], brief: true },
  { tier: 'mid', from: 800, out: [...TWO, 'value', 'unrealised-pct'], brief: true },
  { tier: 'mid', from: 800, out: MID, brief: true },
  { tier: 'small', from: 560, out: SMALL, brief: true },
  { tier: 'narrow', from: 360, out: SMALL, brief: true },
  { tier: 'stack', from: 0, out: SMALL, brief: true },
];

export function stepFor(width: number, needs: readonly (number | undefined)[]): number {
  const fits = ROW_STEPS.findIndex((step, i) => width >= step.from && width >= (needs[i] ?? 0));
  return fits < 0 ? ROW_STEPS.length - 1 : fits;
}

export const foldsKeys = (tier: RowTier) => tier === 'small' || tier === 'narrow' || tier === 'stack';

const OPENING = ROW_STEPS.findIndex((step) => step.tier === 'two');

export function useRowRoom(on: boolean, shape: string) {
  const [at, setAt] = useState(OPENING);
  const shown = useRef(at);
  shown.current = at;
  const place = useRef<HTMLElement | null>(null);
  const needs = useRef<{ shape: string; widths: (number | undefined)[] }>({ shape, widths: [] });
  if (needs.current.shape !== shape) needs.current = { shape, widths: [] };
  const ref = useMemo(
    () => (box: HTMLElement | null) => {
      place.current = box;
      const scroller = box?.querySelector<HTMLElement>('.lt-table-scroll');
      const table = scroller?.querySelector<HTMLElement>('.lt-table');
      if (!on || !scroller || !table) return;
      const settle = () => {
        const width = scroller.clientWidth;
        if (width === 0) return;
        const step = ROW_STEPS[shown.current]!;
        const own = table.dataset.sized !== undefined && step.tier !== 'one';
        if (!own && scroller.scrollWidth > width + 1) needs.current.widths[shown.current] = scroller.scrollWidth;
        setAt(stepFor(width, needs.current.widths));
      };
      settle();
      return observeResize([scroller, table], settle);
    },
    [on],
  );
  return { ref, at: place, step: ROW_STEPS[at]! };
}

export function useWideEnough(least: number) {
  const [wide, setWide] = useState(false);
  const ref = useMemo(
    () => (box: HTMLElement | null) => {
      if (!box) return;
      const read = () => setWide(box.clientWidth >= least);
      read();
      return observeResize(box, read);
    },
    [least],
  );
  return { ref, wide };
}
