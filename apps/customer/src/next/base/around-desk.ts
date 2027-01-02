/**
 * The desk that a new person's way around ends at: the one they have just watched being built, with today's prices in it. Bitcoin beside gold, the order book,
 * the order, and what is open under them. It is kept like any desk somebody made (`ui/desk/boxes/desks.ts` reads it), so it is theirs to change from the first
 * press, and the ready ones stand beside it. On an ultrawide it only stands in that list: the Pro desk is in front there (`comesTo` in `desks.ts`).
 */
const KEY = 'intafaced.next.visitor.desk:boxes';
const GOLD = 'xyz:GOLD-PERP';

type Node = { g: string; tabs: string[]; on: string } | { dir: 'row' | 'col'; parts: Node[]; sizes: number[] };
const tabs = (g: string, ...all: string[]): Node => ({ g, tabs: all, on: all[0]! }),
  laid =
    (dir: 'row' | 'col') =>
    (...parts: [Node, number][]): Node => ({ dir, parts: parts.map((p) => p[0]), sizes: parts.map((p) => p[1]) }),
  row = laid('row'),
  col = laid('col');

/** Sizes are the desk's own pixels. It fits them to the window by itself. */
function desk(w: number, h: number, book: number, order: number, foot: number, more: readonly string[]): object {
  const charts: Record<string, object> = {
    chart1: { kind: 'chart', link: 1, market: null, chosen: { step: '1h' } },
    chart2: { kind: 'chart', link: 0, market: GOLD, hand: true, chosen: { step: '1h' } },
  };
  more.forEach((market, i) => (charts[`chart${i + 3}`] = { kind: 'chart', link: 0, market, hand: true, chosen: { step: '1h' } }));
  const rest = ['strip', 'book', 'trades', 'ticket', 'positions', 'orders', 'history', 'funding'],
    boxes = { ...charts, ...Object.fromEntries(rest.map((kind) => [`${kind}1`, { kind, link: 1, market: null }])) },
    main = w - order - 4,
    wide = more.length > 0,
    room = main - book - 8,
    beside: [Node, number][] = wide
      ? [[col(...more.map((_, i): [Node, number] => [tabs(`chart${i + 3}`, `chart${i + 3}`), 500])), room * 0.26]]
      : [];
  const market = row(
      [tabs('chart', 'chart1'), room * (wide ? 0.42 : 0.51)],
      [tabs('chart2', 'chart2'), room * (wide ? 0.32 : 0.49)],
      ...beside,
      [tabs('book', 'book1', 'trades1'), book],
    ),
    under = tabs('foot', 'positions1', 'orders1', 'history1', 'funding1');
  return {
    tree: row([col([tabs('strip', 'strip1'), 47], [market, h - 47 - foot - 8], [under, foot]), main], [tabs('ticket', 'ticket1'), order]),
    boxes,
  };
}
/** The ready desks in their own order (`READY`). Theirs comes after them, so it is the ninth, and its number key brings it back as they have just seen it. */
const BEFORE = ['trading', 'open', 'focus', 'scalp', 'frames', 'majors', 'manage', 'flow'].map((made) => ({ id: made, made, at: {} }));
export const FIRST_DESK = {
  v: 2,
  on: 'first',
  all: [
    ...BEFORE,
    {
      id: 'first',
      name: 'Morning',
      made: null,
      at: {
        laptop: desk(1516, 795, 236, 284, 206, []),
        wide: desk(1887, 1122, 246, 292, 232, []),
        ultra: desk(6087, 1652, 300, 344, 320, ['xyz:NVDA-PERP', 'ETH-PERP']),
      },
    },
  ],
  gone: [],
  links: {},
};
/** Only where no desk is kept yet. */
export function layDesk(): void {
  try {
    if (localStorage.getItem(KEY) === null) localStorage.setItem(KEY, JSON.stringify(FIRST_DESK));
  } catch {
    // Then it is the desk that everybody begins on.
  }
}
