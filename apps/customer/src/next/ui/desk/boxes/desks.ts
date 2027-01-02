/**
 * What a person has set up: their desks, each with its own arrangement for every width of screen, and which boxes change market
 * together. No React and no plug, so that a test can try all of it. What is saved is read as if a stranger wrote it.
 */
import type { MarketId, Step } from '../../../plug.ts';
import { KINDS } from './kinds.ts';
import {
  fits,
  fold,
  freeId,
  grid,
  type Group,
  groups,
  ids,
  type Id,
  isGroup,
  type Know,
  least,
  type Meta,
  type Node,
  plant,
  type Rect,
  settle,
  type Split,
  tidy,
  without,
} from './layout.ts';

export type Link = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export interface Box {
  kind: string;
  link: Link;
  /** A small chart that has none here shows what the desk finds for it (`filled`). */
  market: MarketId | null;
  chosen: unknown;
  /** A person chose this market. Without it, one that stands in a ready desk came from us, and may change with the market in front. */
  hand?: true;
  /** Only while it stands on the screen: the desk found `market` for it, and this is what the layout itself holds. */
  kept?: MarketId | null;
  /** What the desk found for it last, so that a reload shows the same charts in the same places. */
  found?: MarketId;
  /** Markets of small charts a hand took away beside it. The desk would offer them first again, and this chart keeps its own market instead. */
  passed?: readonly MarketId[];
}
export type Boxes = Readonly<Record<Id, Box>>;
export interface Desk {
  tree: Node;
  boxes: Boxes;
}
export type Width = 'half' | 'laptop' | 'wide' | 'ultra';
export interface SetUp {
  id: string;
  name: string;
  made: Ready | null;
  at: Partial<Record<Width, Desk>>;
  /** The desk from before the number of charts was changed, and how the boxes around the charts stood right after (`around`). */
  before?: Partial<Record<Width, Before>>;
  /** The independent charts that stood here before the last scan. Never written out. */
  research?: { from: string; width: Width; original: Boxes };
}
export interface Before {
  desk: Desk;
  around: string;
  /** Nobody had saved anything here then: not a size and not an open tab either. */
  came?: true;
}
export interface Desks {
  v: 2;
  on: string;
  all: readonly SetUp[];
  gone: readonly SetUp[];
  links: Readonly<Record<string, MarketId>>;
}

export const widthOf = (w: number): Width => (w < 1090 ? 'half' : w < 1850 ? 'laptop' : w < 3000 ? 'wide' : 'ultra');
const WIDTHS: readonly Width[] = ['half', 'laptop', 'wide', 'ultra'];

/** What the layout has to know beyond what a part says of itself. */
const MORE: Record<string, Partial<Meta>> = {
  strip: { fill: -1, tall: 47 },
  chart: { fill: 3, good: { w: 430, h: 230 } },
  // Narrower than they like, each of these still shows its most important thing (`narrow.css`).
  ticket: { fill: 0, least: { w: 220, h: 190 }, good: { w: 264, h: 420 } },
  book: { fill: 0, least: { w: 160, h: 135 }, good: { w: 195, h: 135 } },
  trades: { fill: 0, least: { w: 150, h: 90 }, good: { w: 185, h: 90 } },
  account: { fill: 0 },
  positions: { fill: 1, least: { w: 240, h: 98 }, good: { w: 560, h: 120 } },
  orders: { fill: 1, least: { w: 240, h: 98 }, good: { w: 420, h: 98 } },
};
export const metaOf = (part: { kind: string; least: Meta['least']; likes: Meta['likes'] }): Meta => ({
  least: part.least,
  likes: part.likes,
  fill: 1,
  ...MORE[part.kind],
});
export type Kinds = ReadonlyMap<string, Meta>;
export const kinds: Kinds = new Map(Object.entries(KINDS).map(([kind, of]) => [kind, metaOf({ kind, ...of })]));
export const small = (b: Box): boolean => b.kind === 'chart' && b.link === 0;
/** Where six or more charts stand around the main one, each may be this narrow: it still shows its candles and its price. */
const SMALL = 205;
export function knows(boxes: Boxes, kinds: Kinds): Know {
  const chart = kinds.get('chart'),
    many = Object.values(boxes).filter(small).length >= 6,
    little = chart && many && { ...chart, least: { ...chart.least, w: Math.min(SMALL, chart.least.w) } };
  return (id) => {
    const b = boxes[id];
    return (b && (little && small(b) ? little : kinds.get(b.kind))) ?? { least: { w: 200, h: 100 }, likes: { w: 400, h: 300 }, fill: 1 };
  };
}

// ---------------------------------------------------------------- ready-made, each for a job

// A new one goes to the end: Alt and a number keep opening the desk they opened before.
export const READY = ['trading', 'open', 'focus', 'scalp', 'frames', 'majors', 'manage', 'flow'] as const;
export const WORKSPACES = ['execution', 'scan', 'portfolio', 'pro'] as const;
export const PRESETS = [...READY, ...WORKSPACES] as const;
export type Ready = (typeof PRESETS)[number];
export const workspace = (id: string | null): boolean => WORKSPACES.some((one) => one === id);

/** Keep the buttons in the same places through the first paint and each switch. */
export function pinned(desks: Desks, film: string | null, ultra: boolean): SetUp[] {
  const work = ultra || workspace(film) || workspace(desksOn(desks).made);
  return desks.all.filter(
    (s) =>
      s.id === desks.on ||
      s.id === film ||
      (work && workspace(s.made)) ||
      ((ultra || !work) && (s.made === 'trading' || s.made === 'focus')),
  );
}
export const TOLD: Record<Ready, { name: string; words: string }> = {
  pro: { name: 'Pro desk', words: 'Linked charts, market breadth, depth and trade flow' },
  execution: { name: 'Execution', words: 'Three timeframes, order flow and risk' },
  scan: { name: 'Scan', words: 'Compare markets and pick a chart' },
  portfolio: { name: 'Portfolio', words: 'Exposure, positions, orders and funding' },
  trading: { name: 'Trading', words: 'Everything for one market' },
  open: { name: 'Open charts', words: 'Your positions as live charts beside the main one' },
  focus: { name: 'Chart focus', words: 'One large chart, the order and what is open' },
  scalp: { name: 'Scalping', words: 'Fast candles beside a deep book and the tape' },
  frames: { name: 'Timeframes', words: 'One market from the day down to minutes' },
  majors: { name: 'Four markets', words: 'Yours first, then the most traded' },
  manage: { name: 'Open risk', words: 'Positions and orders first' },
  flow: { name: 'Order flow', words: 'Book, tape and order between the charts' },
};
const clamp = (low: number, x: number, high: number): number => Math.round(Math.min(high, Math.max(low, x)));
const box = (kind: string, more: Partial<Box> = {}): Box => ({ kind, link: 1, market: null, chosen: undefined, ...more });
const tabs = (g: string, ...all: Id[]): Group => ({ g, tabs: all, on: all[0]! });
const row = (...parts: [Node, number][]): Node => ({ dir: 'row', parts: parts.map((p) => p[0]), sizes: parts.map((p) => p[1]) });
const col = (...parts: [Node, number][]): Node => ({ dir: 'col', parts: parts.map((p) => p[0]), sizes: parts.map((p) => p[1]) });

/** The approved desk, for the space it gets. `w` and `h` are the desk without the bars above and below it. */
export function ready(which: Ready, w: number, h: number, kinds: Kinds): Desk {
  const vw = w + 8,
    vh = h + 62,
    wide = w >= 1850,
    rail = w >= 1250;
  const size = wide
    ? {
        rail: clamp(244, vw * 0.1145, 330),
        book: clamp(243, vw * 0.105, 295),
        ticket: clamp(286, vw * 0.1172, 344),
        tape: clamp(217, vw * 0.086, 252),
        bar: 47,
        foot: clamp(226, vh * 0.19, 320),
      }
    : {
        rail: clamp(214, vw * 0.157, 246),
        book: clamp(218, vw * 0.16, 260),
        ticket: clamp(264, vw * 0.193, 295),
        tape: 217,
        bar: 46,
        foot: clamp(192, vh * 0.261, 300),
      };
  const all: Record<Id, Box> = {},
    use = (id: Id, b: Partial<Box> = {}): Id => {
      all[id] = box(id.replace(/\d+$/, ''), b);
      return id;
    };
  for (const k of ['strip', 'chart', 'book', 'trades', 'ticket', 'watchlist', 'account', 'positions', 'orders', 'history', 'funding'])
    use(`${k}1`);
  const main = w - size.ticket - 4,
    BIG = 1000,
    lists = ['positions1', 'orders1', 'history1', 'funding1'];
  const under = (tree: Node, foot: Node, high = size.foot): Node =>
    row([col([tree, BIG], [foot, high]), main], [tabs('ticket', 'ticket1'), size.ticket]);
  const bar: [Node, number] = [tabs('strip', 'strip1'), size.bar];
  const chart = tabs('chart', 'chart1');
  const drop = (...gone: Id[]): void => {
    for (const id of gone) delete all[id];
  };
  let tree: Node;
  if (which === 'pro' || which === 'execution' || which === 'scan' || which === 'portfolio') {
    const ultra = w >= 3000,
      side = col([tabs('account', 'account1'), 183], [tabs('watch', 'watchlist1'), BIG]),
      scan = tabs('scan', use('scanner1')),
      risk = tabs('risk', use('exposure1')),
      ticket = tabs('ticket', 'ticket1'),
      book = tabs('book', 'book1'),
      tape = tabs('trades', 'trades1'),
      positions = tabs('foot', 'positions1'),
      orders = tabs('orders', 'orders1'),
      history = tabs('past', 'history1'),
      funding = tabs('funding', 'funding1'),
      foot = clamp(220, h * 0.208, 332);
    const candles = (i: number, step: Step, follows: boolean) => use('chart' + i, { link: follows ? 1 : 0, chosen: { step } });
    const others = (start: number, count: number, cols: number) =>
      grid(
        Array.from({ length: count }, (_, i) => candles(start + i, '15m', false)),
        cols,
        (i) => 'near' + (start + i),
      );
    if (w < 1500 && which !== 'execution' && which !== 'pro') {
      // A narrow window keeps the workspace's defining panel open. The other views are tabs.
      const scanning = which === 'scan';
      const summary = scanning ? tabs('scan', 'scanner1', 'watchlist1', 'account1') : tabs('risk', 'exposure1', 'watchlist1', 'account1');
      const extra = scanning ? 'exposure1' : 'scanner1';
      const details = tabs('foot', 'positions1', 'orders1', 'history1', 'funding1', extra);
      const right = tabs('ticket', 'ticket1', 'book1', 'trades1');
      const rest = w >= 980 ? row([chart, BIG], [right, size.ticket]) : tabs('chart', 'chart1', 'ticket1', 'book1', 'trades1');
      tree = col(bar, [row([summary, Math.round(w * 0.41)], [rest, BIG]), BIG], [details, foot]);
    } else if (which === 'execution' || which === 'pro') {
      candles(1, '1m', true);
      const lower = row([tabs('swing', candles(2, '15m', true)), 1], [tabs('trend', candles(3, '4h', true)), 1]),
        active = col([chart, 61], [lower, 39]);
      if (which === 'pro' && w >= 4200 && h >= 970) {
        // Read left to right from the market to the active symbol, execution, then the other liquid markets.
        // Keep a single set of splits for the two wings so the risk panel stays under the book and ticket.
        const centre = size.book + size.tape + size.ticket + 8,
          rail = Math.min(292, size.rail),
          left = Math.ceil((w - rail - centre - 12) / 2),
          right = w - rail - centre - left - 12,
          radar = Math.round(left * 0.345),
          focus = left - radar - 4,
          flowWidth = Math.round(right * 0.245),
          compares = right - flowWidth - 4,
          own = Math.round(focus * 0.56),
          historyWidth = Math.round(compares * 0.55),
          boxAt = (kind: string) => tabs(kind, use(kind + '1')),
          discovery = col([scan, 66], [boxAt('blocks'), 34]),
          detail = col([boxAt('depth'), 36], [boxAt('flow'), 32], [boxAt('profile'), 32]),
          panels = row(
            [discovery, radar],
            [active, focus],
            [book, size.book],
            [tape, size.tape],
            [ticket, size.ticket],
            [detail, flowWidth],
            [others(4, 9, 3), compares],
          ),
          bottom = row(
            [boxAt('relative'), radar],
            [positions, own],
            [orders, focus - own - 4],
            [risk, centre],
            [boxAt('turnover'), flowWidth],
            [history, historyWidth],
            [funding, compares - historyWidth - 4],
          );
        tree = col(bar, [row([side, rail], [col([panels, BIG], [bottom, clamp(225, h * 0.19, 310)]), BIG]), BIG]);
      } else if (ultra) {
        // The ticket, book and tape stay together. Align the risk panel with them below.
        const centre = size.book + size.tape + size.ticket + 8,
          wing = (w - size.rail - centre - 12) / 2,
          left = Math.ceil(wing),
          right = Math.floor(wing),
          holdings = Math.round(left * 0.64),
          movers = Math.round(right * 0.56),
          past = Math.round(right * 0.25),
          compare = h >= 1050 ? others(4, 6, 2) : others(4, 4, 2),
          market = row([active, left], [book, size.book], [tape, size.tape], [ticket, size.ticket], [compare, right]),
          activity: [Node, number][] =
            right >= 1350
              ? [
                  [history, past],
                  [funding, right - movers - past - 8],
                ]
              : [[tabs('past', 'history1', 'funding1'), right - movers - 4]],
          bottom = row([positions, holdings], [orders, left - holdings - 4], [risk, centre], [scan, movers], ...activity);
        tree = col(bar, [row([side, size.rail], [col([market, BIG], [bottom, foot]), BIG]), BIG]);
      } else {
        const market = row([active, BIG], [tabs('book', 'book1', 'trades1'), size.book], [ticket, size.ticket]);
        const bottom = row(
          [tabs('foot', 'positions1', 'orders1', 'history1', 'funding1'), 600],
          [tabs('risk', 'exposure1', 'scanner1'), 480],
        );
        tree = col(bar, [row([side, size.rail], [col([market, BIG], [bottom, foot]), BIG]), BIG]);
      }
    } else if (which === 'scan') {
      candles(1, '15m', true);
      const market = col([chart, 530], [others(2, ultra ? 4 : 2, 2), 470]),
        activity = tabs('foot', 'positions1', 'orders1', 'history1', 'funding1', 'exposure1'),
        column = col([scan, h - foot - size.bar - 8], [activity, foot]);
      tree = col(bar, [
        row(
          [side, size.rail],
          [column, ultra ? Math.round(w * 0.25) : w >= 1700 ? 564 : 470],
          [market, BIG],
          ...(ultra
            ? ([
                [book, size.book],
                [tape, size.tape],
                [ticket, size.ticket],
                [others(6, 4, 2), BIG],
              ] as [Node, number][])
            : ([[tabs('ticket', 'ticket1', 'book1', 'trades1'), size.ticket]] as [Node, number][])),
        ),
        BIG,
      ]);
    } else {
      candles(1, '1h', true);
      const balances = col([risk, 360], [positions, 420], [orders, 270]),
        activity = col([history, 60], [funding, 40]),
        detail = col([chart, BIG], [scan, Math.round(h * 0.42)]);
      tree = col(bar, [
        row(
          [side, size.rail],
          [balances, ultra ? Math.round(w * 0.33) : Math.round(w * 0.38)],
          [detail, BIG],
          ...(ultra
            ? ([
                [activity, Math.round(w * 0.19)],
                [tabs('ticket', 'ticket1', 'book1', 'trades1'), size.ticket],
              ] as [Node, number][])
            : ([[tabs('ticket', 'ticket1', 'history1', 'funding1', 'book1', 'trades1'), size.ticket]] as [Node, number][])),
        ),
        BIG,
      ]);
    }
  } else if (which === 'trading') {
    if (!rail) {
      // Half a screen: chart, order and positions stay in sight, everything else is one press away behind the positions.
      const book = w >= 1090;
      tree = under(
        col(bar, book ? [row([chart, BIG], [tabs('book', 'book1', 'trades1'), size.book]), BIG] : [chart, BIG]),
        tabs('foot', 'positions1', 'orders1', ...(book ? [] : ['book1', 'trades1']), 'watchlist1', 'history1', 'funding1', 'account1'),
      );
    } else {
      const market = col(bar, [
        wide
          ? row([chart, BIG], [tabs('book', 'book1'), size.book], [tabs('trades', 'trades1'), size.tape])
          : row([chart, BIG], [tabs('book', 'book1', 'trades1'), size.book]),
        BIG,
      ]);
      const side = col([tabs('account', 'account1'), 183], [tabs('watch', 'watchlist1'), BIG]);
      if (wide && w < 3000) use('history2');
      // On an ultrawide no row is longer than an eye can follow: positions, orders and history stand side by side.
      const foot =
        w >= 3000
          ? row([tabs('foot', 'positions1', 'funding1'), 150], [tabs('orders', 'orders1'), 110], [tabs('past', 'history1'), 110])
          : wide
            ? row([tabs('foot', 'positions1', 'history1', 'funding1'), 165], [tabs('orders', 'orders1', 'history2'), 100])
            : tabs('foot', ...lists);
      tree = under(row([side, size.rail], [market, BIG]), foot);
    }
  } else if (which === 'open' && rail) {
    // What is open stands beside the market in front, each with its entry, its stop and its candles.
    const many = w >= 3000 ? 6 : wide ? 3 : 2,
      near = [2, 3, 4, 5, 6, 7].slice(0, many).map((i) => `chart${i}`);
    near.forEach((id) => use(id, { link: 0, chosen: { step: '15m' } }));
    const beside: Node = { ...(grid(near, w >= 3000 ? 2 : 1, (i) => `near${i}`) as Split) };
    const share = w >= 3000 ? 980 : wide ? 470 : 380;
    const market = col(bar, [
      w >= 3000
        ? row([chart, BIG], [beside, share], [tabs('book', 'book1'), size.book], [tabs('trades', 'trades1'), size.tape])
        : row([chart, BIG], [beside, share], [tabs('book', 'book1', 'trades1'), size.book]),
      BIG,
    ]);
    const side = col([tabs('account', 'account1'), 183], [tabs('watch', 'watchlist1'), BIG]);
    const foot =
      w >= 3000
        ? row([tabs('foot', 'positions1', 'funding1'), 150], [tabs('orders', 'orders1'), 110], [tabs('past', 'history1'), 110])
        : wide
          ? row([tabs('foot', 'positions1', 'history1', 'funding1'), 165], [tabs('orders', 'orders1'), 100])
          : tabs('foot', ...lists);
    tree = under(row([side, size.rail], [market, BIG]), foot);
  } else if (which === 'flow') {
    // The columns stay narrow until the charts have their room.
    const ultra = w >= 3000,
      seen = w >= 1800,
      [bookW, tapeW, ticketW] = w >= 2100 ? [size.book, size.tape, size.ticket] : [195, seen ? 200 : 185, 264],
      railW = seen && w < 2100 ? 214 : size.rail;
    const beside = w - bookW - tapeW - ticketW - (seen ? railW : 0) - 16;
    // Beside the main one: two below it and four at the right, only two at the right, or none.
    const [below, right] = seen ? [2, 4] : beside >= 880 ? [0, 2] : [0, 0],
      share = right ? (ultra ? 0.5 : seen ? 0.53 : 0.47) : 0;
    const near = Array.from({ length: below + right }, (_, i) => `chart${i + 2}`);
    near.forEach((id) => use(id, { link: 0, chosen: { step: '15m' } }));
    const side = col([tabs('account', 'account1'), 183], [tabs('watch', 'watchlist1'), BIG]);
    const under = near.slice(0, below),
      left = under.length ? col([chart, 610], [grid(under, below, (i) => `near${i}`), 390]) : chart;
    const middle: [Node, number][] = [
      [tabs('book', 'book1'), bookW],
      [tabs('trades', 'trades1'), tapeW],
      [tabs('ticket', 'ticket1'), ticketW],
    ];
    const charts: [Node, number][] = right ? [[grid(near.slice(below), seen ? 2 : 1, (i) => `right${i}`), beside * share]] : [];
    const market = row([left, beside * (1 - share)], ...middle, ...charts);
    const foot = ultra
      ? row(
          [tabs('foot', 'positions1'), beside * 0.5],
          [tabs('past', 'history1'), bookW + tapeW + ticketW],
          [tabs('orders', 'orders1'), beside * 0.32],
          [tabs('funding', 'funding1'), beside * 0.18],
        )
      : seen
        ? // The edge between them stands under the edge of the charts.
          row(
            [tabs('foot', 'positions1', 'funding1'), w - railW - beside * share - 8],
            [tabs('orders', 'orders1', 'history1'), beside * share],
          )
        : tabs('foot', ...lists, 'watchlist1', 'account1');
    // Lower than this, the recorded trade loses its button (`TakeOver.tsx`).
    const desk: [Node, number][] = [
      [market, BIG],
      [foot, wide ? size.foot : 192],
    ];
    tree = seen ? col(bar, [row([side, railW], [col(...desk), BIG]), BIG]) : col(bar, ...desk);
  } else if (which === 'focus' || which === 'open') {
    drop('book1', 'trades1', 'watchlist1', 'account1');
    tree = under(col(bar, [chart, BIG]), tabs('foot', ...lists));
  } else if (which === 'scalp') {
    drop('watchlist1', 'account1');
    all['chart1']!.chosen = { step: '1m' };
    use('chart2', { chosen: { step: '5m' } });
    tree = under(
      col(bar, [
        row(
          [col([chart, 640], [tabs('slow', 'chart2'), 360]), BIG],
          [tabs('book', 'book1'), Math.round(size.book * 1.08)],
          [tabs('trades', 'trades1'), size.tape],
        ),
        BIG,
      ]),
      tabs('foot', ...lists),
      clamp(130, vh * 0.17, 240),
    );
  } else if (which === 'frames' || which === 'majors') {
    drop('watchlist1', 'account1', 'book1', 'trades1');
    const steps: Step[] = ['1d', '4h', '1h', '15m'],
      n = [1, 2, 3, 4];
    for (const i of n)
      use(`chart${i}`, which === 'frames' ? { chosen: { step: steps[i - 1] } } : { link: i === 1 ? 1 : 0, chosen: { step: '15m' } });
    tree = under(
      col(bar, [
        grid(
          n.map((i) => `chart${i}`),
          w >= 3000 ? 4 : 2,
          (i) => `chart${i}`,
        ),
        BIG,
      ]),
      tabs('foot', ...lists),
      clamp(130, vh * 0.19, 260),
    );
  } else {
    drop('book1', 'trades1', 'watchlist1');
    tree = row(
      [
        row(
          [col([tabs('foot', 'positions1'), 55], [tabs('orders', 'orders1', 'history1', 'funding1'), 45]), 60],
          [col([tabs('account', 'account1'), 183], bar, [chart, BIG]), 40],
        ),
        main,
      ],
      [tabs('ticket', 'ticket1'), size.ticket],
    );
  }
  if (which === 'pro') {
    // The charts answer different questions. Leave the active minute for timing, anchor the intraday view
    // to volume, and keep the long averages on the four-hour trend. Each study remains editable.
    const ema = (n: number, ink = 'sky') => ({ key: 'ema' + n, id: 'ema', p: [n], ink });
    for (const [id, b] of Object.entries(all)) {
      if (b.kind !== 'chart') continue;
      const studies =
        id === 'chart1'
          ? [ema(9), ema(21, 'sand'), { key: 'rsi14', id: 'rsi', p: [14] }]
          : id === 'chart2'
            ? [{ key: 'vwap1', id: 'vwap', p: [1] }, ema(21)]
            : id === 'chart3'
              ? [ema(50), ema(200, 'sand')]
              : [ema(21)];
      b.chosen = { ...(b.chosen as { step: Step }), studies };
    }
  }
  const know = knows(all, kinds);
  return { tree: settle(suit(tidy(tree, know), w, h, all, kinds), w, h, know), boxes: all };
}
/** The tree as it can stand here. One that fits is left alone, also when a hand made it tight on purpose. */
export function suit(tree: Node, w: number, h: number, boxes: Boxes, kinds: Kinds, comfort = false): Node {
  const know = knows(boxes, kinds);
  return fits(tree, w, h, know, comfort) ? tree : fold(tree, w, h, know, (id) => boxes[id]?.kind ?? '');
}

// ---------------------------------------------------------------- what the small charts show

export interface Shows {
  /** What is open here, the largest first, and then the most traded. */
  top: readonly MarketId[];
  main: MarketId | null;
  /** Somebody else's account: what was chosen for the own one says nothing here, only what was picked since. */
  lent?: ReadonlyMap<Id, MarketId>;
  /** What its charts in windows of their own show. It counts as shown here. */
  out?: readonly MarketId[];
  /** On somebody else's account: what `Box.passed` says there. */
  passed?: Map<Id, readonly MarketId[]>;
  /** The same desk a moment ago. A chart that may go on showing its market keeps it, so that only one changes under somebody's eyes. */
  was?: Boxes;
}
/**
 * Every small chart nobody chose a market for shows one of the first of `top`: never the one in front, and never one that stands there
 * already. One that was kept before a person's choice was marked gives way too, but only while its market stands there a second time.
 * A chart that stayed when another one was taken away keeps its market, unless one that nobody took away comes before it.
 */
export function filled(d: Desk, { top, main, out = [], lent, passed, was }: Shows): Desk {
  const all = Object.entries(d.boxes).filter(([, b]) => small(b)),
    taken = new Set<MarketId | null>([main, ...out]),
    fixed = new Map<Id, MarketId>();
  for (const sure of [true, false])
    for (const [id, b] of all) {
      const own = lent ? lent.get(id) : b.market;
      if (!own || fixed.has(id) || !(lent || b.hand) !== !sure || (!sure && taken.has(own))) continue;
      fixed.set(id, own);
      taken.add(own);
    }
  const open = all.filter(([id]) => !fixed.has(id)),
    free = top.filter((m) => !taken.has(m)),
    shows = new Map<Id, MarketId>();
  // What stands under somebody's eyes goes before what only stood there once.
  for (const [id, b] of [...open.filter(([id]) => was?.[id]), ...open.filter(([id]) => !was?.[id])]) {
    const before = was?.[id] ? was[id].market : lent ? null : (b.found ?? null),
      over = (lent ? passed?.get(id) : b.passed) ?? [],
      ahead = before ? free.indexOf(before) : -1;
    if (!before || ahead < 0 || [...shows.values()].includes(before)) continue;
    if (free.slice(0, ahead).filter((m) => !over.includes(m)).length < open.length) shows.set(id, before);
  }
  const kept = [...shows.values()],
    next = free.filter((m) => !kept.includes(m));
  for (const [id] of open) if (!shows.has(id) && next.length) shows.set(id, next.shift()!);
  const now = open.flatMap(([id, b]) => {
    const market = shows.get(id) ?? (lent ? null : b.market);
    return market === b.market ? [] : [[id, { ...b, market, kept: b.market, ...(lent || !market ? {} : { found: market }) }] as const];
  });
  const picked = lent
    ? all.flatMap(([id, b]) =>
        fixed.has(id) && fixed.get(id) !== b.market ? [[id, { ...b, market: fixed.get(id)!, kept: b.market }] as const] : [],
      )
    : [];
  return now.length || picked.length ? { ...d, boxes: { ...d.boxes, ...Object.fromEntries([...now, ...picked]) } } : d;
}
/** The same box with the market it shows as its own from now on. */
export function itsOwn(b: Box): Box {
  const { kind, link, market, chosen, hand } = b;
  return { kind, link, market, chosen, ...(hand ? { hand } : {}) };
}
/** The desk as the layout holds it. */
export const asKept = (d: Desk): Desk => ({
  ...d,
  boxes: Object.fromEntries(
    Object.entries(d.boxes).map(([id, b]) => {
      if (!small(b)) return [id, itsOwn(b)];
      const market = b.kept === undefined ? b.market : b.kept;
      return [id, { ...itsOwn(b), market, ...(b.found && !market ? { found: b.found } : {}), ...(b.passed ? { passed: b.passed } : {}) }];
    }),
  ),
});
/**
 * `next`, where a hand has taken small charts away from `d`: each one that stays, and that the desk would now give another market, remembers which
 * ones come before its own. On somebody else's account `shows.passed` remembers it, and the person's own layout holds only their own.
 */
export function passing(d: Desk, next: Desk, shows: Shows): Desk {
  const { top, main, lent, passed } = shows,
    boxes = { ...next.boxes },
    was = Object.entries(d.boxes).filter(([, b]) => small(b)),
    stay = was.filter(([id]) => boxes[id] && small(boxes[id])),
    shown = [main, ...stay.map(([, b]) => b.market)];
  if (stay.length === was.length) return next;
  const then = filled(asKept(next), { ...shows, was: d.boxes }).boxes;
  for (const [id, { market }] of stay) {
    const b = boxes[id]!,
      at = top.indexOf(market!),
      ahead = top.slice(0, at).filter((m) => !shown.includes(m)),
      moves = at > 0 && then[id]!.market !== market;
    if (moves) passed?.set(id, ahead);
    // What the person's own desk would do can't be asked while somebody else's trades stand on it. What its charts showed is known.
    const own = lent ? was.flatMap(([one, x]) => (one === id ? x.passed : x.found) ?? []) : ahead;
    if ((lent || moves) && !b.hand && own.length) boxes[id] = { ...b, passed: own };
  }
  return { ...next, boxes };
}

// ---------------------------------------------------------------- how many charts

export const COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16] as const;
export const charts = (d: Desk): Id[] => ids(d.tree).filter((id) => d.boxes[id]?.kind === 'chart');
/**
 * How the boxes around the charts stand, whatever the charts do among themselves: how many there are, their sizes, and which tab is open
 * say nothing here. While this is the same, nobody moved anything a smaller number of charts would throw away.
 */
export function around(d: Desk): string {
  const go = (n: Node): string => {
    if (isGroup(n)) return n.tabs.every((t) => d.boxes[t]?.kind === 'chart') ? '*' : `(${[...n.tabs].sort().join()})`;
    const parts = n.parts.map(go).filter((x, i, all) => x !== '*' || all[i - 1] !== '*');
    return parts.length === 1 ? parts[0]! : `${n.dir}[${parts.join(' ')}]`;
  };
  return go(d.tree);
}
/** `n` charts where the first one stands. Those that are there stay, new ones show the next markets, or what `fresh` says. */
export function withCharts(d: Desk, n: number, w: number, h: number, kinds: Kinds, fresh: (i: number, id: Id) => Box): Desk {
  const now = charts(d),
    boxes: Record<Id, Box> = { ...d.boxes },
    know = knows(boxes, kinds);
  const keep = now.slice(0, n),
    extra: Id[] = [];
  while (keep.length + extra.length < n) {
    const id = freeId(Object.keys(boxes), 'chart');
    boxes[id] = fresh(keep.length + extra.length, id);
    extra.push(id);
  }
  const all = [...keep, ...extra];
  let base = settle(d.tree, w, h, know),
    home: string;
  const first = now[0] && groups(base).find((g) => g.tabs.includes(now[0]!));
  if (first) {
    // What shared tabs with a chart keeps its place as a group of its own, behind the first list.
    const others = first.tabs.filter((t) => boxes[t]?.kind !== 'chart');
    base = without(
      base,
      now.slice(1).filter((id) => id !== now[0]),
      know,
    )!;
    home = first.g;
    if (others.length) {
      const lists = groups(base).filter((g) => g.g !== home),
        to = lists.find((g) => g.tabs.some((t) => boxes[t]?.kind === 'positions')) ?? lists[0];
      if (to) base = plant(plant(base, to.g, { ...to, tabs: [...to.tabs, ...others] }, know), home, tabs(home, now[0]!), know);
    }
  } else {
    home = freeId(
      groups(base).map((g) => g.g),
      'g',
    );
    base = tidy({ dir: 'row', parts: [tabs(home, all[0]!), base], sizes: [w * 0.6, w * 0.4] }, know);
  }
  for (const id of now) if (!all.includes(id)) delete boxes[id];
  const taken = groups(base)
      .map((g) => g.g)
      .filter((g) => g !== home),
    names: string[] = [];
  for (let i = 0; i < n; i++) names.push(freeId([...taken, ...names], 'c'));
  // Asked for n, n stand in sight. What is in their way goes behind a tab: first what stands around them, then the lists behind the order.
  const lists =
    groups(base).find((g) => g.tabs.some((t) => boxes[t]?.kind === 'positions')) ??
    groups(base).find((g) => g.g !== home && g.tabs.some((t) => ['orders', 'history', 'funding'].includes(boxes[t]?.kind ?? '')));
  const order = groups(base).find((g) => g.tabs.some((t) => boxes[t]?.kind === 'ticket')),
    bar = (g: Group): boolean => g.tabs.some((t) => know(t).tall !== undefined);
  const stow = (tree: Node, into: Group | undefined, stay: readonly string[]): Node | null => {
    const go = into && groups(tree).filter((g) => g.g !== home && g.g !== into.g && !stay.includes(g.g) && !bar(g));
    if (!into || !go?.length) return null;
    const less = without(
        tree,
        go.flatMap((g) => g.tabs),
        know,
      ),
      now = less && groups(less).find((g) => g.g === into.g);
    return less && now ? plant(less, into.g, { ...now, tabs: [...now.tabs, ...go.flatMap((g) => g.tabs)] }, know) : null;
  };
  const around = stow(base, lists ?? order, order ? [order.g] : []),
    behind = lists && order ? stow(around ?? base, order, []) : null;
  if (n > 1)
    for (const [low, high] of [
      [300, 190],
      [0, 0],
    ] as const)
      for (const from of [base, around, behind]) {
        let good: { tree: Node; small: number } | null = null;
        for (let cols = 1; from && cols <= n; cols++) {
          const tree = plant(
            from,
            home,
            grid(all, cols, (i) => names[i]!),
            know,
          );
          if (!fits(tree, w, h, know)) continue;
          const now2 = settle(tree, w, h, know),
            rects = seen(now2, w, h, know),
            mine = names.map((g) => rects.get(g)!);
          if (mine.some((r) => r.w < low || r.h < high)) continue;
          const small = Math.min(...mine.map((r) => r.w * r.h * Math.min(1, r.w / r.h / 1.15, 2.6 / (r.w / r.h))));
          if (!good || small > good.small) good = { tree: now2, small };
        }
        if (good) return { tree: good.tree, boxes };
      }
  let best: { tree: Node; score: number } | null = null;
  for (let cols = 1; cols <= n; cols++) {
    const tree = suit(
        plant(
          base,
          home,
          grid(all, cols, (i) => names[i]!),
          know,
        ),
        w,
        h,
        boxes,
        kinds,
      ),
      now2 = settle(tree, w, h, know);
    const rects = seen(now2, w, h, know),
      mine = all.flatMap((id) => {
        const g = groups(now2).find((x) => x.on === id);
        return g ? [rects.get(g.g)!] : [];
      });
    // Every chart in sight first, then the smallest as large as it can be, at about the shape a chart likes.
    const small = Math.min(...mine.map((r) => r.w * r.h * Math.min(1, r.w / r.h / 1.15, 2.6 / (r.w / r.h))));
    const score = mine.length * 1e9 + groups(now2).length * 1e7 * 0.2 + small;
    if (!best || score > best.score) best = { tree: now2, score };
  }
  return { tree: best!.tree, boxes };
}
function seen(tree: Node, w: number, h: number, know: Know): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const go = (n: Node, r: Rect): void => {
    if (isGroup(n)) {
      out.set(n.g, r);
      return;
    }
    const s = (settle(n, r.w, r.h, know) as Exclude<Node, Group>).sizes;
    let from = n.dir === 'row' ? r.x : r.y;
    n.parts.forEach((p, i) => {
      go(p, n.dir === 'row' ? { ...r, x: from, w: s[i]! } : { ...r, y: from, h: s[i]! });
      from += s[i]! + 4;
    });
  };
  go(tree, { x: 0, y: 0, w, h });
  return out;
}

// ---------------------------------------------------------------- reading what was saved

export const first = (): Desks => ({
  v: 2,
  on: 'trading',
  all: PRESETS.map((made) => ({ id: made, name: TOLD[made].name, made, at: {} })),
  gone: [],
  links: {},
});
export const desksOn = (d: Desks): SetUp => d.all.find((s) => s.id === d.on) ?? d.all[0]!;

function nearest(to: Width, has: (w: Width) => Desk | undefined): Desk | undefined {
  const far = (w: Width): number => Math.abs(WIDTHS.indexOf(w) - WIDTHS.indexOf(to));
  return [...WIDTHS]
    .sort((a, b) => far(a) - far(b))
    .map(has)
    .find(Boolean);
}
const carried = new WeakMap<SetUp, Partial<Record<Width, Desk>>>();
/** The desk of a set-up as it stands in this space. */
export function deskAt(s: SetUp, w: number, h: number, kinds: Kinds): Desk {
  const width = widthOf(w),
    own = s.at[width];
  if (own) return { ...own, tree: suit(own.tree, w, h, own.boxes, kinds) };
  if (s.made) {
    // On another screen only the number of charts was changed: here it is the same number, and everything else stands as it comes.
    const as = ready(s.made, w, h, kinds),
      other = nearest(width, (x) => s.before?.[x] && s.at[x]),
      // Whoever closed the last chart there chose no number: here the ready desk stands.
      n = (other && charts(other).length) || charts(as).length,
      chosen = as.boxes[charts(as)[0] ?? '']?.chosen;
    if (workspace(s.made) || n === charts(as).length) return as;
    // Found once for this width. While the window is pulled it only follows, like a desk that was kept.
    const all = carried.get(s) ?? {},
      desk = (all[width] ??= withCharts(as, n, w, h, kinds, () => box('chart', { link: 0, chosen })));
    carried.set(s, all);
    return { ...desk, tree: suit(desk.tree, w, h, desk.boxes, kinds) };
  }
  // Made on another screen: the nearest one, brought to this width.
  const from = nearest(width, (x) => s.at[x]);
  return from ? { ...from, tree: suit(from.tree, w, h, from.boxes, kinds, true) } : ready('trading', w, h, kinds);
}

const is = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const text = (x: unknown, most = 64): x is string => typeof x === 'string' && x.length > 0 && x.length <= most;
function readNode(x: unknown, boxes: Boxes, used: Set<Id>, names: Set<string>, deep: number): Node | null {
  if (!is(x) || deep > 12) return null;
  if (Array.isArray(x['tabs'])) {
    const all = x['tabs'].filter((t): t is Id => text(t) && t in boxes && !used.has(t));
    if (!all.length) return null;
    for (const t of all) used.add(t);
    let g = text(x['g']) && !names.has(x['g']) ? x['g'] : freeId([...names], 'g');
    names.add(g);
    return { g, tabs: all, on: all.includes(x['on'] as Id) ? (x['on'] as Id) : all[0]! };
  }
  if ((x['dir'] !== 'row' && x['dir'] !== 'col') || !Array.isArray(x['parts'])) return null;
  const sizes = Array.isArray(x['sizes']) ? x['sizes'] : [],
    parts: Node[] = [],
    out: number[] = [];
  x['parts'].slice(0, 40).forEach((p, i) => {
    const n = readNode(p, boxes, used, names, deep + 1);
    if (n) {
      parts.push(n);
      const s = sizes[i];
      out.push(typeof s === 'number' && Number.isFinite(s) && s > 0 && s < 1e5 ? s : 200);
    }
  });
  return parts.length ? { dir: x['dir'], parts, sizes: out } : null;
}
export function readDesk(x: unknown, kinds: Kinds): Desk | null {
  if (!is(x) || !is(x['boxes'])) return null;
  const boxes: Record<Id, Box> = {};
  for (const [id, b] of Object.entries(x['boxes']).slice(0, 80)) {
    if (!text(id) || id === '\0' || id === '__proto__' || !is(b) || !text(b['kind']) || !kinds.has(b['kind'])) continue;
    const link = b['link'];
    boxes[id] = {
      kind: b['kind'],
      link: (typeof link === 'number' && [0, 1, 2, 3, 4, 5, 6].includes(link) ? link : 1) as Link,
      market: text(b['market']) ? b['market'] : null,
      chosen: b['chosen'] ?? undefined,
      ...(b['hand'] === true ? { hand: true } : {}),
    };
    // Written for a version that shows only what stands there (`written`). Here it is found again.
    if (b['ours'] === true && small(boxes[id])) boxes[id] = searched(boxes[id]);
    if (Array.isArray(b['passed']) && small(boxes[id]))
      boxes[id] = { ...boxes[id], passed: b['passed'].slice(0, 64).filter((m) => text(m)) };
  }
  const used = new Set<Id>(),
    tree = readNode(x['tree'], boxes, used, new Set(), 0);
  if (!tree) return null;
  for (const id of Object.keys(boxes)) if (!used.has(id)) delete boxes[id];
  const know = knows(boxes, kinds),
    clean = tidy(tree, know);
  // A bar never shares its place with others.
  const bars = groups(clean).filter((g) => g.tabs.length > 1 && g.tabs.some((t) => know(t).tall !== undefined));
  let fixed: Node | null = clean;
  for (const g of bars) {
    const out = g.tabs.filter((t) => know(t).tall !== undefined);
    fixed = fixed && without(fixed, out, know);
    for (const t of out) delete boxes[t];
  }
  return fixed ? { tree: fixed, boxes } : null;
}
const searched = (b: Box): Box => ({ ...b, market: null, ...(b.market ? { found: b.market } : {}) });
/** In a ready desk a market nobody chose was ours, from the day the desk was kept. It is found anew. */
const ours = (d: Desk): Desk => ({
  ...d,
  boxes: Object.fromEntries(Object.entries(d.boxes).map(([id, b]) => [id, small(b) && !b.hand && b.market ? searched(b) : b])),
});
/**
 * What is saved for all versions of the app. One from before 26 December 2026 doesn't look for markets itself and would show the coin of
 * the big chart in every small one, so what we found is written where it reads, marked `ours`.
 */
export function written(d: Desks): unknown {
  const plain = (x: Desk): unknown => ({
    ...x,
    boxes: Object.fromEntries(
      Object.entries(x.boxes).map(([id, { found, ...b }]) => [id, found && !b.market ? { ...b, market: found, ours: true } : b]),
    ),
  });
  const one = (s: SetUp): unknown => ({
    ...s,
    at: Object.fromEntries(Object.entries(s.at).map(([w, x]) => [w, plain(x)])),
    ...(s.before ? { before: Object.fromEntries(Object.entries(s.before).map(([w, x]) => [w, { ...x, desk: plain(x.desk) }])) } : {}),
  });
  const on = desksOn(d).research?.from ?? d.on;
  return { ...d, on, all: d.all.filter((s) => !s.research).map(one), gone: d.gone.filter((s) => !s.research).map(one) };
}
/** Reads whatever is there. `hurt` says in words what could not be read; then the approved desk stands there instead. */
export function read(x: unknown, kinds: Kinds, older: { layouts?: unknown } = {}): { desks: Desks; hurt: string | null } {
  const base = first();
  let hurt: string | null = null;
  const setUps = (list: unknown): SetUp[] => {
    const out: SetUp[] = [];
    for (const s of Array.isArray(list) ? list.slice(0, 60) : []) {
      if (!is(s) || !text(s['id']) || out.some((o) => o.id === s['id'])) {
        hurt ??= 'Saved layout unavailable.';
        continue;
      }
      const made = PRESETS.includes(s['made'] as Ready) ? (s['made'] as Ready) : null,
        name = text(s['name'], 40) ? s['name'] : made ? TOLD[made].name : 'My desk',
        at: SetUp['at'] = {};
      for (const w of WIDTHS) {
        const raw = is(s['at']) ? s['at'][w] : undefined;
        if (raw === undefined) continue;
        const d = readDesk(raw, kinds);
        if (d) at[w] = made ? ours(d) : d;
        else hurt ??= made ? `${name} was damaged. It stands as it came.` : `${name} was damaged.`;
      }
      const before: SetUp['before'] = {};
      for (const w of WIDTHS) {
        const raw = is(s['before']) ? s['before'][w] : undefined,
          stood = is(raw) && text(raw['around'], 6000) ? raw['around'] : null,
          d = is(raw) && stood && at[w] ? readDesk(raw['desk'], kinds) : null;
        if (d && stood) before[w] = { desk: made ? ours(d) : d, around: stood, ...(is(raw) && raw['came'] === true ? { came: true } : {}) };
      }
      if (made || Object.keys(at).length) out.push({ id: s['id'], name, made, at, ...(Object.keys(before).length ? { before } : {}) });
    }
    return out;
  };
  if (x === null || x === undefined) {
    // The desks of the version before: a name, and charts with a market and a letter.
    const old = Array.isArray(older.layouts)
      ? older.layouts.flatMap((b, i): SetUp[] =>
          is(b) && Array.isArray(b['charts']) && b['charts'].length ? [fromBoard(b, i, kinds)] : [],
        )
      : [];
    return { desks: old.length ? { ...base, all: [...base.all, ...old] } : base, hurt };
  }
  if (!is(x) || !Array.isArray(x['all'])) return { desks: base, hurt: 'Saved layouts unavailable. Showing the default layout.' };
  const all = setUps(x['all']);
  for (const s of base.all)
    if (!all.some((o) => o.made === s.made))
      all.push(
        all.some((o) => o.id === s.id)
          ? {
              ...s,
              id: freeId(
                all.map((o) => o.id),
                `${s.id}-`,
              ),
            }
          : s,
      );
  const links: Record<string, MarketId> = {};
  if (is(x['links'])) for (const [k, v] of Object.entries(x['links'])) if (/^[2-6]$/.test(k) && text(v)) links[k] = v;
  return {
    desks: {
      v: 2,
      on: all.some((s) => s.id === x['on']) ? (x['on'] as string) : all[0]!.id,
      all,
      gone: setUps(x['gone']).slice(-8),
      links,
    },
    hurt,
  };
}
/** The desk in front for whoever kept none, in a space so wide. */
export const beginsOn = (w: number): Ready => (widthOf(w) === 'ultra' ? 'pro' : 'open');
/**
 * The desk the way around lays down for an ultrawide (`base/around-desk.ts`), in one number. That file belongs to the app's start, which the picture
 * before the desk can't wait for. `around-desk.test.ts` holds both together.
 */
const LAID = { id: 'first', ultra: -716120704 };
/** One number for a desk. The service gives the fields of an object back in an order of its own, so they count in order of their names. */
export function signOf(d: Desk): number {
  const said = JSON.stringify(d, (_, x: unknown) =>
    is(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x,
  );
  let n = 0;
  for (let i = 0; i < said.length; i++) n = (n * 31 + said.charCodeAt(i)) | 0;
  return n;
}
/**
 * Where somebody comes back to. `raw`: what is kept, `desks`: the same as read. The way around lays its desk down for every screen at once, and on an
 * ultrawide nobody chose that one: it stays in the list, and the Pro desk stands in front. Whoever has used a desk in this browser (`by`), or arranged
 * that one for a screen so wide, comes back to exactly what they left.
 */
export function comesTo(raw: unknown, desks: Desks, w: number): Desks {
  if (widthOf(w) !== 'ultra' || desks.on !== LAID.id || (is(raw) && raw['by'])) return desks;
  const ultra = desks.all.find((s) => s.id === LAID.id)?.at.ultra,
    pro = ultra && signOf(ultra) === LAID.ultra && desks.all.find((s) => s.made === beginsOn(w));
  return pro ? { ...desks, on: pro.id } : desks;
}
function fromBoard(b: Record<string, unknown>, i: number, kinds: Kinds): SetUp {
  const list = (b['charts'] as unknown[]).slice(0, 16),
    letters: Record<string, Link> = { Ticket: 1, A: 2, B: 3, C: 4 },
    base = ready('focus', 1432, 838, kinds);
  const desk = withCharts(base, list.length, 1432, 838, kinds, (k) => box('chart', chartOf(list[k])));
  function chartOf(c: unknown): Partial<Box> {
    return is(c) ? { link: letters[String(c['group'])] ?? 0, market: text(c['id']) ? c['id'] : null } : {};
  }
  return {
    id: `old-${i + 1}`,
    name: text(b['name'], 40) ? b['name'] : `${list.length} charts`,
    made: null,
    at: { laptop: { ...desk, boxes: { ...desk.boxes, chart1: box('chart', chartOf(list[0])) } } },
  };
}

// ---------------------------------------------------------------- changing it

export const save = (d: Desks, width: Width, desk: Desk): Desks => ({
  ...d,
  all: d.all.map((s) => (s.id === desksOn(d).id ? { ...s, at: { ...s.at, [width]: asKept(desk) } } : s)),
});
/** Remembers for this width what stood before the number of charts changed, or forgets it. */
export const remember = (d: Desks, width: Width, before: Before | null): Desks => ({
  ...d,
  all: d.all.map((s) => {
    if (s.id !== desksOn(d).id) return s;
    const all = { ...s.before };
    delete all[width];
    return { ...s, before: before ? { ...all, [width]: { ...before, desk: asKept(before.desk) } } : all };
  }),
});
export const touched = (s: SetUp, width: Width): boolean => s.made !== null && s.at[width] !== undefined;
/** Back to how it came, for this width. */
export const asItCame = (d: Desks, id: string, width: Width): Desks => ({
  ...d,
  all: d.all.map((s) => {
    if (s.id !== id) return s;
    const at = { ...s.at },
      before = { ...s.before };
    delete at[width];
    delete before[width];
    return { ...s, at, before };
  }),
});
export function freeName(d: Desks, name: string): string {
  const base = name.trim().slice(0, 32) || 'My desk',
    has = (n: string): boolean => d.all.some((s) => s.name.toLowerCase() === n.toLowerCase());
  if (!has(base)) return base;
  for (let n = 2; ; n++) if (!has(`${base} ${n}`)) return `${base} ${n}`;
}
/** Never a number that counts on: another tab counts the same, and then two desks have one name in the browser. */
export const ownId = (): string => `own-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
export function keepAs(d: Desks, name: string, width: Width, desk: Desk): Desks {
  const id = ownId();
  return { ...d, on: id, all: [...d.all, { id, name: freeName(d, name), made: null, at: { [width]: asKept(desk) } }] };
}
/** A name of its own makes a said desk one of theirs: the next one said doesn't take its place. */
export function rename(d: Desks, id: string, name: string): Desks {
  const own = id === 'said' ? ownId() : id,
    next = named(d, id, name);
  return own === id
    ? next
    : { ...next, on: next.on === id ? own : next.on, all: next.all.map((s) => (s.id === id ? { ...s, id: own } : s)) };
}
const named = (d: Desks, id: string, name: string): Desks => ({
  ...d,
  all: d.all.map((s) =>
    s.id === id && !s.made && name.trim()
      ? { ...s, name: s.name === name.trim() ? s.name : freeName({ ...d, all: d.all.filter((x) => x.id !== id) }, name) }
      : s,
  ),
});
export function drop(d: Desks, id: string): Desks {
  const s = d.all.find((x) => x.id === id);
  return !s || s.made
    ? d
    : { ...d, on: d.on === id ? 'trading' : d.on, all: d.all.filter((x) => x.id !== id), gone: [...d.gone, s].slice(-8) };
}
export function bringBack(d: Desks, id: string): Desks {
  const s = d.gone.find((x) => x.id === id);
  return s ? { ...d, on: id, all: [...d.all, { ...s, name: freeName(d, s.name) }], gone: d.gone.filter((x) => x.id !== id) } : d;
}
export { least };
