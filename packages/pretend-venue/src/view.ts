import type { Row, World } from './world.js';

/** The moment a server is at. Everything it says is the world as it was then, so what it says fits together; it can only be old. */
export interface View {
  /** The last change it knows of. */
  readonly change: number;
  /** What its clock says. */
  readonly time: number;
}
export const newest = (world: World): View => ({ change: world.change, time: world.now() });
export function asOf(world: World, time: number): View {
  return { change: world.changeAt(time), time };
}
/** The rows of a list that this server shows. Some lists show a row later than it happened. */
export const shown = <T>(rows: readonly Row<T>[], view: View): Row<T>[] =>
  rows.filter((r) => r.change <= view.change && r.shownAt <= view.time);
