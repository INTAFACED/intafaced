/** Names on a small drawing: a name that lies on another one is read as neither. */
export interface Spot {
  /** Its left and its right end. */ from: number;
  to: number;
  top: number;
}
const LINE = 14;
/** The first of the places where a name touches no other one. Null: it touches one everywhere, and then it isn't drawn. */
export const freeSpot = (places: readonly Spot[], others: readonly Spot[]): Spot | null =>
  places.find((p) => others.every((o) => p.from >= o.to || p.to <= o.from || Math.abs(p.top - o.top) >= LINE)) ?? null;

/** Which of the hours under a chart are said: each keeps `room` to the one before it and to the ones that are always said. */
export function spaced<T extends { x: number }>(hours: readonly T[], always: readonly number[], room: number): T[] {
  const said: T[] = [];
  for (const one of hours)
    if (always.every((x) => Math.abs(x - one.x) >= room) && (!said.length || one.x - said.at(-1)!.x >= room)) said.push(one);
  return said;
}
