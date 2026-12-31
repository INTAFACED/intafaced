/** What Search asks of the desk. It comes with Search: until then nobody can ask. */
import type { MarketId } from '../../../plug.ts';
import { type Desk, itsOwn, save } from './desks.ts';
import type { Store } from './store.ts';

/** A desk that was said: one place for it, so that trying ten of them leaves no ten behind. */
export function putSaid(store: Store, name: string, said: Desk): void {
  // Whoever says a market chose it.
  const boxes = Object.entries(said.boxes).map(([id, b]) => [id, b.link === 0 && b.market ? { ...b, hand: true as const } : b] as const),
    desk: Desk = { ...said, boxes: Object.fromEntries(boxes) };
  if (store.lent) for (const [id, b] of Object.entries(desk.boxes)) if (b.link === 0 && b.market) store.picks('said').set(id, b.market);
  const { desks, width } = store.read(),
    old = desks.all.filter((s) => s.id !== 'said');
  store.commit({ ...desks, on: 'said', all: [...old, { id: 'said', name, made: null, at: { [width]: desk } }] }, name, { say: true });
}
/** These markets on the charts beside the main one, from the first. Every other chart goes on showing what it shows. One step to undo. */
export function showBeside(store: Store, to: readonly MarketId[], why: string): void {
  const { desks, desk, width, setUp } = store.read(),
    next = new Map(store.beside().flatMap((id, i) => (to[i] ? [[id, to[i]] as const] : [])));
  if (!next.size) return;
  const charts = store.charted(),
    picks = store.lent ? store.picks(setUp.id) : null;
  const boxes = Object.fromEntries(
    Object.entries(desk.boxes).map(([id, b]) => {
      const market = next.get(id) ?? b.market;
      if (b.kind !== 'chart' || b.link !== 0 || !market) return [id, b];
      picks?.set(id, market);
      // Without a hand of its own the desk would give one that shows the same another market.
      return [id, { ...itsOwn(b), market, ...(to.includes(market) ? { hand: true as const } : {}) }];
    }),
  );
  // On somebody else's account the picks hold it all, and the person's own layout stays as it is.
  store.commit(picks ? desks : save(desks, width, { ...desk, boxes }), why, { say: true });
  charts.left = store.charted().left;
  store.past.at(-1)!.charts = charts;
  if (store.read().full) store.set({ full: null });
}
