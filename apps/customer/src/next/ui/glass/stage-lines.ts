/** What a form lays over the large chart beside it: its own lines, which the hand can move there, and the way from the price of now to them. */
import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { Dec, MarketId } from '../../plug.ts';
import type { Mark } from '../columns/chart.tsx';

export interface Line {
  id: string;
  price: Dec;
  word: string;
  kind: Mark['kind'] | 'was';
  /** The one that is being set now: drawn whole and bright. */
  bright?: boolean;
  drag?: ((p: Dec) => void) | undefined;
  /** The hand let go of it there. */
  drop?: ((p: Dec) => void) | undefined;
  /** A press on it leads to what it belongs to. */
  open?: (() => void) | undefined;
}
/** From the price of now to there: what is won, or what is lost, on the way. */
export interface Band {
  to: Dec;
  good: boolean;
  /** Where he would get in, when that isn't the price of now. */ from?: Dec | undefined;
}
export interface Shown {
  lines: readonly Line[];
  bands?: readonly Band[];
  /** A press on the chart, where no line lies, means this price. */
  press?: ((p: Dec) => void) | undefined;
  /** The market it is really bought in, when that is another one than its chart usually shows. */
  market?: MarketId | undefined;
}
export const LinesAt = createContext<((s: Shown | null) => void) | null>(null);

/** What stands on the chart already, except what is moved now. */
export const others = (marks: readonly Mark[], but?: Mark['kind']): Line[] =>
  marks.flatMap((x, i) => (x.kind === but ? [] : [{ id: `${x.kind}:${i}`, price: x.price, word: x.word, kind: x.kind }]));

export function useShown(s: Shown): void {
  const at = useContext(LinesAt),
    now = useRef(s),
    key = JSON.stringify([s.lines.map((l) => [l.id, l.price, l.word, l.kind, l.bright, !!l.drag]), s.bands, !!s.press, s.market]);
  now.current = s;
  // Before anything is painted: a line that came a moment after its form said what the stop loses at the price before.
  useLayoutEffect(() => {
    at?.({
      ...(now.current.bands ? { bands: now.current.bands } : {}),
      ...(now.current.press ? { press: (p: Dec) => now.current.press?.(p) } : {}),
      ...(now.current.market ? { market: now.current.market } : {}),
      lines: now.current.lines.map((l) =>
        l.drag ? { ...l, drag: (p: Dec) => now.current.lines.find((x) => x.id === l.id)?.drag?.(p) } : l,
      ),
    });
  }, [key, at]);
  useLayoutEffect(() => () => at?.(null), [at]);
}
