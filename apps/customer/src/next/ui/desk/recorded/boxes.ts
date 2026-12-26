/**
 * The boxes of the recorded hour, each in the very place the desk has it at now, so that only the prices change. What was not recorded gives its
 * place to what was: the other market stands where the small charts are, and the prices of the position where the order book is.
 */
import type { MarketId } from '../../../plug.ts';
import { type Box, type Desk, type Kinds, ready, type Width, widthOf } from '../boxes/desks.ts';
import { ids, type Id, isGroup, type Node } from '../boxes/layout.ts';

const OTHERS = /^chart[2-9]$/;
/** Between two boxes. */
const GAP = 4;

function turned(n: Node, other: boolean): Node | null {
  if (ids(n).every((id) => OTHERS.test(id))) return other ? { g: 'near0', tabs: ['chart2'], on: 'chart2' } : null;
  if (isGroup(n)) {
    const tabs = n.tabs.filter((id) => id !== 'trades1');
    return tabs.length ? { ...n, tabs, on: tabs.includes(n.on) ? n.on : tabs[0]! } : null;
  }
  const parts: Node[] = [],
    sizes: number[] = [];
  n.parts.forEach((p, i) => {
    const now = turned(p, other),
      size = n.sizes[i] ?? 0;
    if (now) {
      parts.push(now);
      sizes.push(size);
      // Its place goes to its neighbour, and everything else stays where it is.
    } else if (sizes.length) sizes[sizes.length - 1]! += size + GAP;
  });
  return parts.length ? { ...n, parts, sizes } : null;
}
export function recordedDesk(w: number, h: number, kinds: Kinds, main: MarketId, other: MarketId | null): Desk {
  const now = ready('open', w, h, kinds, [main, ...(other ? [other] : [])]),
    tree = turned(now.tree, other !== null) ?? now.tree;
  const boxes: Record<Id, Box> = {};
  for (const id of ids(tree)) {
    const was = now.boxes[id]!;
    boxes[id] =
      id === 'chart1'
        ? { ...was, chosen: { step: '1m' } }
        : id === 'chart2'
          ? { ...was, link: 0, market: other, chosen: { step: '1m' } }
          : was;
  }
  return { tree, boxes };
}
/** For the window as it is, and for the others it can become. */
const USUAL: Record<Width, readonly [number, number]> = { half: [1000, 700], laptop: [1432, 838], wide: [2400, 1300], ultra: [4400, 1500] };
export function recordedDesks(w: number, h: number, kinds: Kinds, main: MarketId, other: MarketId | null): unknown {
  const at = Object.fromEntries(
    (Object.keys(USUAL) as Width[]).map((width) => {
      const [a, b] = widthOf(w) === width ? [w, h] : USUAL[width];
      return [width, recordedDesk(a, b, kinds, main, other)];
    }),
  );
  return { v: 2, on: 'recorded', all: [{ id: 'recorded', name: 'Recorded', made: null, at }], gone: [], links: {} };
}
