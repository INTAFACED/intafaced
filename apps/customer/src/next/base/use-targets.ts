import { useState } from 'react';
import type { Aim, Dec, Side } from '../plug.ts';
import { aimOf, fieldsOf, leftOver, MOST_TARGETS, nearestAt, single, withOneMore, withoutOne, type TargetField } from './targets.ts';

interface Of {
  /** The exchange takes several, and this kind of order can bring them. */
  readonly offered: boolean;
  readonly side: Side;
  /** Where the trade starts: one more begins past the furthest, by as much as the nearest is away. */
  readonly from: Dec | null | undefined;
  readonly step: (price: Dec) => Dec;
  /** Those that stand on the trade, or were typed here before. */
  readonly first?: readonly TargetField[] | undefined;
  /** Only one is left, for all of it: the screen's own field takes over again. */
  readonly one: (at: string) => void;
}
const NO_FIELDS: readonly TargetField[] = [];
/** The fields of several targets, for every place that sets them. Empty: there is one target or none, and the screen's own field has it. */
export function useTargets({ offered, side, from, step, first, one }: Of) {
  const [typed, put] = useState<readonly TargetField[]>(first ?? []);
  const fields = offered ? typed : NO_FIELDS;
  const to = (next: readonly TargetField[]) => {
    const at = single(next);
    put(at === null ? next : []);
    if (at !== null) one(at);
  };
  return {
    fields,
    offered,
    /** `at`: what stands in the one field until then. */
    more: (at: string) => put(withOneMore(typed.length > 0 ? typed : [{ at, percent: '100' }], side, from, step)),
    full: fields.length >= MOST_TARGETS,
    set: (i: number, change: Partial<Pick<TargetField, 'at' | 'percent'>>) =>
      put(
        typed.map((was, n) =>
          n !== i ? was : { ...was, ...change, share: (change.percent ?? was.percent) === was.percent ? was.share : undefined },
        ),
      ),
    drop: (i: number) => to(withoutOne(typed, i)),
    clear: () => put([]),
    /** The price the market meets first moves: a chart has one line to pull. */
    pull: (at: Dec) => {
      const near = nearestAt(side, typed),
        i = typed.findIndex((field) => field.at === near);
      put(typed.map((field, n) => (n === (i < 0 ? 0 : i) ? { ...field, at } : field)));
    },
    left: leftOver(fields),
    /** What goes into the draft beside its stop. Null: the screen's own field speaks. */
    draft:
      fields.length === 0 ? null : { target: nearestAt(side, fields) ?? ('none' as const), targets: fields.map(aimOf) as readonly Aim[] },
  };
}
export type Targets = ReturnType<typeof useTargets>;
/** The fields of those that stand. */
export const standingFields = (aims: readonly Aim[] | undefined) => aims && fieldsOf(aims);
