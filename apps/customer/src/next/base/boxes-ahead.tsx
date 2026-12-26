/**
 * How large the boxes of a room will be, for a room that is built before anybody sees it. A hidden one has no size, so its lists would hold three lines, and
 * all the others would come in the middle of the way there. Who builds it ahead measures a copy of it and says so here (`ui/glass/ahead.ts`).
 */
import { createContext, useContext, useSyncExternalStore, type JSX, type ReactNode } from 'react';

export interface Box {
  w: number;
  h: number;
}
type Boxes = Readonly<Record<string, Box>>;
let boxes: Boxes = {};
const all = new Set<() => void>();
const watch = (f: () => void): (() => void) => {
    all.add(f);
    return () => void all.delete(f);
  },
  read = (): Boxes => boxes;
const BoxesIs = createContext<Boxes>(boxes);

/** `data-ahead` names a box. */
export function measured(now: Boxes): void {
  boxes = now;
  for (const f of all) f();
}
export const useBoxAhead = (name: string | undefined): Box | undefined => {
  const now = useContext(BoxesIs);
  return name === undefined ? undefined : now[name];
};
/** Stands around the room and not in it: nothing in a hidden room hears of anything. */
export const BoxesAhead = ({ children }: { children: ReactNode }): JSX.Element => (
  <BoxesIs.Provider value={useSyncExternalStore(watch, read)}>{children}</BoxesIs.Provider>
);
