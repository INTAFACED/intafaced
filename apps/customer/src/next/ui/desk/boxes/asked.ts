/** What Search asks of the desk. It comes with Search: until then nobody can ask. */
import type { MarketId } from '../../../plug.ts';
import { type Box, type Desk, itsOwn, save, type SetUp } from './desks.ts';
import type { Id } from './layout.ts';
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
/** One temporary copy, with the same ticket, tabs and groups. Only a deliberate Save as keeps it. */
export function research(store: Store, name: string, targets: readonly { panel: Id; id: MarketId; chart: object }[]): void {
  const { desks, desk, setUp, width } = store.read(),
    boxes = { ...desk.boxes },
    from = setUp.research?.from ?? setUp.id,
    original: Record<Id, Box> = {};
  if (setUp.research?.width === width) {
    for (const [panel, previous] of Object.entries(setUp.research.original)) {
      if (boxes[panel]?.kind === 'chart' && boxes[panel].link === 0) boxes[panel] = previous;
    }
  }
  for (const { panel, id, chart } of targets) {
    const box = boxes[panel]!;
    original[panel] = box;
    boxes[panel] = { kind: 'chart', link: 0, market: id, hand: true, chosen: { ...(box.chosen as object), ...chart } };
  }
  // The temporary desk normally replaces automatically chosen duplicates. Keep an existing
  // chart on its market even when the scan also puts that market on another chart.
  const matches = new Set(targets.map(({ id }) => id));
  for (const [panel, box] of Object.entries(boxes)) {
    if (box.kind === 'chart' && box.link === 0 && !box.hand && box.market && matches.has(box.market))
      boxes[panel] = { ...itsOwn(box), hand: true };
  }
  const copy: SetUp = {
    id: 'scan-view',
    name,
    made: null,
    at: { [width]: { tree: desk.tree, boxes } },
    research: { from, width, original },
  };
  store.commit({ ...desks, on: copy.id, all: [...desks.all.filter((s) => !s.research), copy] }, name, { say: true, research: true });
}
