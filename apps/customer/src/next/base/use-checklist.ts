import { useEffect, useMemo, useState } from 'react';
import type { Draft, Plug, Preview } from '../plug.ts';
import { addsRisk, checklistOf, readChecklist, ticksStand, type Checklist } from './checklist.ts';
import { NOT_YET } from './known.ts';
import { useLive } from './use-live.ts';

/** A tick is about the market as it is now: after this long it is asked again. */
const FORGETS_MS = 10 * 60_000;
const NONE: ReadonlySet<string> = new Set();

export interface Checks extends Checklist {
  readonly done: ReadonlySet<string>;
  tick(line: string): void;
  /** How many are ticked. */
  readonly count: number;
  /** The order waits for the rest. */
  readonly waits: boolean;
}
/** The list beside one order. Null: there is none, or this order adds no risk. No tick is carried over: the next review asks again. */
export function useChecklist(p: Plug, d: Draft, v: Pick<Preview, 'effect'> | null, spot: boolean): Checks | null {
  const kept = useLive(useMemo(() => checklistOf(p), [p]) ?? NOT_YET),
    raw = 'value' in kept ? kept.value : null,
    list = useMemo(() => readChecklist(raw), [raw]),
    of = 'market' in d ? `${d.market} ${'side' in d ? d.side : ''}` : '',
    [ticked, set] = useState({ of, done: NONE }),
    done = ticked.of === of ? ticked.done : NONE;
  useEffect(() => {
    if (!ticked.done.size) return;
    const timer = setTimeout(() => set({ of: '', done: NONE }), FORGETS_MS);
    return () => clearTimeout(timer);
  }, [ticked]);
  const market = ('market' in d && d.market) || null,
    asks = list.lines.length > 0 && p.replayAt === undefined && addsRisk(d, v, spot);
  useEffect(() => {
    if (!asks || market === null) return;
    return ticksStand(p, {
      market,
      ticked: list.lines.filter((line) => done.has(line)),
      open: list.lines.filter((line) => !done.has(line)),
    });
  }, [asks, market, p, list, done]);
  if (!asks) return null;
  const count = list.lines.filter((line) => done.has(line)).length;
  return {
    ...list,
    done,
    count,
    waits: list.holds && count < list.lines.length,
    tick: (line) =>
      set((was) => {
        const next = new Set(was.of === of ? was.done : NONE);
        if (!next.delete(line)) next.add(line);
        return { of, done: next };
      }),
  };
}
