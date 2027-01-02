import { changed } from '../chart/names.ts';
import { FIRST } from '../chart/first.ts';
import { nth, type Steps, type Way } from '../doing.ts';
import type { MarketId } from '../../../plug.ts';
import type { Box, Desk } from './desks.ts';
import type { Id } from './layout.ts';
import { boxOf, type Store } from './store.ts';

/** What one step chose on one chart. */
export interface Chose {
  id: Id;
  was: unknown;
  is: unknown;
}
type Own = { n: number; market: boolean; was: unknown; is: unknown };
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** What was chosen on which charts, if that is all this change does. Anything more is a step of the desk. */
export function choices(was: Desk, is: Desk): readonly Chose[] | undefined {
  const all = Object.keys(was.boxes);
  if (was.tree !== is.tree || all.length !== Object.keys(is.boxes).length) return undefined;
  const made: Chose[] = [];
  for (const id of all) {
    const a = was.boxes[id]!,
      b = is.boxes[id];
    if (a === b) continue;
    if (!b || a.kind !== 'chart' || !same({ ...a, chosen: 0 }, { ...b, chosen: 0 })) return undefined;
    if (!same(a.chosen, b.chosen)) made.push({ id, was: a.chosen, is: b.chosen });
  }
  return made.length ? made : undefined;
}
/** `now` with what one step changed put the other way, and nothing that was changed since. Undefined: nothing of it stands any more. */
export function turned(now: unknown, from: unknown, to: unknown): object | undefined {
  const full = (x: unknown): Record<string, unknown> => ({ ...FIRST, ...(x as object | undefined) }),
    [n, a, b] = [full(now), full(from), full(to)],
    keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]) && same(n[k], a[k]));
  return keys.length ? { ...n, ...Object.fromEntries(keys.map((k) => [k, b[k]])) } : undefined;
}
/**
 * What was done on each chart, for its own Undo. What was chosen on a desk stands in the desk's steps (`Store.past`), so that both ways back know of it.
 * Here stands only what is no step of the desk: another market, and what was chosen on a chart in a window of its own.
 */
export class ChartSteps {
  private readonly own = new Map<string, { back: Own[]; ahead: Own[]; fresh: number }>();
  private readonly store: Store;
  constructor(store: Store) {
    this.store = store;
  }
  private at(id: Id): { back: Own[]; ahead: Own[]; fresh: number } {
    const key = id[0] === '@' ? id : this.store.read().setUp.id + ':' + id,
      one = this.own.get(key) ?? { back: [], ahead: [], fresh: 0 };
    this.own.set(key, one);
    return one;
  }
  /** Somebody else's desks from here on. */
  clear(): void {
    this.own.clear();
  }
  /** Something new was done on this chart. */
  new(id: Id): void {
    const one = this.at(id);
    one.fresh = nth();
    one.ahead = [];
  }
  private did(id: Id, market: boolean, was: unknown, is: unknown): void {
    if (same(was, is)) return;
    this.new(id);
    const { back, fresh } = this.at(id);
    back.push({ n: fresh, market, was, is });
    if (back.length > 100) back.shift();
  }
  market(id: Id, was: MarketId, is: MarketId): void {
    if (boxOf(this.store.read(), id)?.kind === 'chart') this.did(id, true, was, is);
  }
  chosen(id: Id, was: Box, is: unknown): void {
    if (was.kind === 'chart') this.did(id, false, was.chosen, is);
  }
  /** `market`: what this chart shows now. `show`: another one, by the rules of its box. */
  of(id: Id, market: MarketId, show: (to: MarketId) => void): Steps {
    const { store } = this,
      stands = (way: Way): Own | undefined => {
        // Its market was changed from elsewhere since: that step leads nowhere. Only looked at, because a menu asks while it is drawn.
        return this.at(id)[way].findLast((one) => !one.market || one[way === 'back' ? 'is' : 'was'] === market);
      };
    return {
      next: (way) => Math.max(stands(way)?.n ?? 0, store.chose(id, way)?.n ?? 0),
      fresh: () => this.at(id).fresh,
      tell: (words) => store.tell(words),
      go: (way) => {
        const one = stands(way),
          before = boxOf(store.read(), id)?.chosen,
          after = (): string | null => changed(before, boxOf(store.read(), id)?.chosen) || null;
        if ((store.chose(id, way)?.n ?? 0) > (one?.n ?? 0)) {
          store.rechoose(id, way);
          return after();
        }
        if (!one) return null;
        const mine = this.at(id),
          [from, to] = way === 'back' ? [one.is, one.was] : [one.was, one.is];
        mine[way].length = mine[way].indexOf(one);
        mine[way === 'back' ? 'ahead' : 'back'].push({ ...one, n: nth() });
        if (one.market) {
          show(to as MarketId);
          return `${base(from as MarketId)} → ${base(to as MarketId)}`;
        }
        const next = turned(before, from, to);
        if (next) store.setAway(id, { chosen: next });
        return next ? after() : null;
      },
    };
  }
}
const base = (m: MarketId): string => m.split(':').pop()!.split('-')[0]!;
