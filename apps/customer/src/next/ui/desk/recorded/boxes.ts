/**
 * The boxes of the recorded hour, each in the very place the desk has it at now, so that only the prices change. What was not recorded gives its
 * place to what was: the prices of the position stand where the order book is. The hour itself is the picture, so where a window is no wider than a
 * laptop its chart takes the place of the small ones, with the curtain of the hidden minutes in the middle of the desk. A wide desk keeps both.
 */
import { cmp, mul } from '../../../base/dec.ts';
import type { MarketId } from '../../../plug.ts';
import type { ReplayScenarioPublic } from '../../../plug/replay.ts';
import { type Box, type Desk, type Kinds, knows, ready, type Width, widthOf } from '../boxes/desks.ts';
import { groupOf, ids, type Id, isGroup, type Node, stand } from '../boxes/layout.ts';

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
  // No order waits in these minutes, and the rows of the trades say more there than here. So the trades get a part of that box.
  const is = (g: string): number => parts.findIndex((p) => isGroup(p) && p.g === g),
    trades = is('foot'),
    orders = is('orders');
  if (trades >= 0 && orders >= 0) {
    const part = sizes[orders]! * 0.3;
    sizes[orders]! -= part;
    sizes[trades]! += part;
  }
  return parts.length ? { ...n, parts, sizes } : null;
}
/** So wide is a chart that keeps enough of the hour beside the question. A narrower one gets the place of the small charts too. */
const ENOUGH = 1150;
function chartWide(d: Desk, w: number, h: number, kinds: Kinds): number {
  const at = groupOf(d.tree, 'chart1');
  return (at && stand(d.tree, { x: 0, y: 0, w, h }, knows(d.boxes, kinds)).groups.get(at.g)?.w) ?? 0;
}
export function recordedDesk(w: number, h: number, kinds: Kinds, main: MarketId, second: MarketId | null): Desk {
  // Also for whoever sits at another desk, as after the film: beside its book and its tape the hour would have no room for its question.
  const now = ready('open', w, h, kinds),
    other = second !== null && chartWide(now, w, h, kinds) >= ENOUGH ? second : null,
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
export function recordedDesks(
  w: number,
  h: number,
  kinds: Kinds,
  { primaryMarket: main, markets, positions }: ReplayScenarioPublic,
): unknown {
  // Beside the trade in front stands the largest of the others, and where there is only one trade, the other market of the hour.
  const others = positions.filter((p) => p.symbol !== main).map((p) => ({ id: p.symbol, value: mul(p.size, p.markPrice, 'half-up') })),
    largest = others.reduce<(typeof others)[number] | null>((most, p) => (most && cmp(most.value, p.value) >= 0 ? most : p), null),
    second = largest?.id ?? markets.find((m) => m.symbol !== main)?.symbol ?? null,
    at = Object.fromEntries(
      (Object.keys(USUAL) as Width[]).map((width) => {
        const [a, b] = widthOf(w) === width ? [w, h] : USUAL[width];
        return [width, recordedDesk(a, b, kinds, main, second)];
      }),
    );
  return { v: 2, on: 'recorded', all: [{ id: 'recorded', name: 'Recorded', made: null, at }], gone: [], links: {} };
}
