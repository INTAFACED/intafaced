/**
 * A layout that goes from one person to others. What leaves is what its leader chose: which panels stand where, the markets they picked by hand and how the
 * charts look. Never a market the desk found by itself, because it finds what somebody has open, and no setting of an order form, a list or a trade.
 * Whoever takes it gets one more layout at the end of their list, and nothing of their own is written anew.
 */
import { studyOf } from '@intafaced/conditions/studies';
import { GROUP_DESK_WIDTHS, groupDeskSchema, type GroupDesk } from '@intafaced/contracts/trade-group-page';
import {
  deskAt,
  first,
  freeName,
  knows,
  ownId,
  read,
  readDesk,
  signOf,
  small,
  written,
  type Box,
  type Desk,
  type Desks,
  type Kinds,
  type SetUp,
  type Width,
} from './desks.ts';
import { KINDS, type Kind } from './kinds.ts';
import { groups, ids, stand } from './layout.ts';

/** As wide and high as a desk of each width mostly is. A ready-made one is laid out for each, so that it stands at the reader's as it does here. */
const AREAS: Readonly<Record<Width, { w: number; h: number }>> = {
  half: { w: 1000, h: 840 },
  laptop: { w: 1702, h: 918 },
  wide: { w: 2552, h: 1250 },
  ultra: { w: 5112, h: 1250 },
};
const CHART = ['step', 'style', 'scale', 'vs', 'profile'],
  SCANNER = ['span', 'sort', 'up', 'which', 'floor', 'when', 'chartLimit'];
const some = (x: unknown): Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : {};
const only = (of: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(keys.filter((key) => of[key] !== undefined).map((key) => [key, of[key]]));

function chosenOf({ kind, chosen }: Box): { chosen?: Record<string, unknown> } {
  const all = some(chosen);
  if (!Object.keys(all).length) return {};
  if (kind === 'scanner') return { chosen: only(all, SCANNER) };
  if (kind !== 'chart') return {};
  const studies = Array.isArray(all['studies']) ? all['studies'].filter((one) => studyOf(String(some(one)['id'])) !== undefined) : null;
  return { chosen: { ...only(all, CHART), ...(studies ? { studies } : {}) } };
}
/** The links the boxes of this desk go by. 1 is the order's own market, which everybody has for themselves. */
const linksOf = (all: readonly { link: number }[]): (2 | 3 | 4 | 5 | 6)[] =>
  ([2, 3, 4, 5, 6] as const).filter((link) => all.some((box) => box.link === link));

/** What of this layout its leader shares. Null: it is larger than one that can be shared. */
export function sharedOf(desks: Pick<Desks, 'links'>, one: SetUp, kinds: Kinds): GroupDesk | null {
  const at = Object.fromEntries(
      GROUP_DESK_WIDTHS.flatMap((width) => {
        const desk = one.at[width] ?? (one.made ? deskAt(one, AREAS[width].w, AREAS[width].h, kinds) : null);
        if (!desk) return [];
        const boxes = ids(desk.tree).map((id) => {
          const box = desk.boxes[id]!,
            { kind, link } = box,
            market = small(box) && !box.hand ? null : box.market;
          return [id, { kind, link, market, ...chosenOf(box) }] as const;
        });
        return [[width, { tree: desk.tree, boxes: Object.fromEntries(boxes) }] as const];
      }),
    ),
    links = Object.fromEntries(
      linksOf(Object.values(at).flatMap(({ boxes }) => Object.values(boxes))).flatMap((link) => {
        const market = desks.links[link];
        return market ? [[link, market] as const] : [];
      }),
    ),
    shared = groupDeskSchema.safeParse(JSON.parse(JSON.stringify({ name: one.name, at, links })));
  return shared.success ? shared.data : null;
}
/** The markets that stand in it, for whoever shares it to see before they do. */
export const marketsIn = (shared: GroupDesk): string[] => [
  ...new Set([
    ...Object.values(shared.at).flatMap((desk) =>
      Object.values(desk?.boxes ?? {}).flatMap(({ market, chosen }) => [
        ...(market ? [market] : []),
        ...(Array.isArray(chosen?.['vs']) ? chosen['vs'].filter((one) => typeof one === 'string') : []),
      ]),
    ),
    ...Object.values(shared.links),
  ]),
];

/** A shared layout as one of somebody's own. Null: this version of the app knows none of its panels. */
function setUpOf(shared: GroupDesk, id: string, kinds: Kinds): SetUp | null {
  const at: SetUp['at'] = {};
  for (const width of GROUP_DESK_WIDTHS) {
    const desk = shared.at[width] && readDesk(shared.at[width], kinds);
    if (desk)
      at[width] = {
        ...desk,
        // Its leader picked these: the reader's desk doesn't look for others in their place.
        boxes: Object.fromEntries(
          Object.entries(desk.boxes).map(([name, box]) => [name, small(box) && box.market ? { ...box, hand: true } : box]),
        ),
      };
  }
  return Object.keys(at).length ? { id, name: shared.name, made: null, at } : null;
}
const looks = ({ at }: Pick<SetUp, 'at'>): string => GROUP_DESK_WIDTHS.map((width) => (at[width] ? signOf(at[width]) : '')).join();

/** So many a list may hold. What reads it drops every one after that. */
const MOST = 60;
export type Taken =
  /** `next`: the whole list to keep. Null: they have this very layout already. */
  { readonly id: string; readonly name: string; readonly next: unknown } | { readonly no: string };
/** One more layout in what is kept (`raw`). Everything that stands there stays as it was written, also what this version can't read. */
export function taken(raw: unknown, shared: GroupDesk, kinds: Kinds, older?: unknown): Taken {
  const one = setUpOf(shared, ownId(), kinds);
  if (!one) return { no: 'This version of the app can’t open this desk.' };
  const { desks } = read(raw, kinds, { layouts: older }),
    has = desks.all.find((x) => !x.made && looks(x) === looks(one));
  if (has) return { id: has.id, name: has.name, next: null };
  if (desks.all.length >= MOST) return { no: 'You have as many desks as fit. Delete one first.' };
  const own = { ...one, name: freeName(desks, shared.name) },
    // Their own group of a colour keeps its market. Only one they never used takes the leader's.
    links = { ...shared.links, ...desks.links },
    was = some(raw);
  if (!Array.isArray(was['all'])) {
    const begun = older === undefined || older === null ? first() : desks;
    return { id: own.id, name: own.name, next: written({ ...begun, on: own.id, all: [...begun.all, own], links }) };
  }
  const { all } = written({ ...desks, on: own.id, all: [own], gone: [], links }) as { all: unknown[] };
  return { id: own.id, name: own.name, next: { ...was, all: [...was['all'], ...all], links } };
}

export interface Panel {
  readonly key: string;
  /** In hundredths of the whole. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly name: string;
  /** What lies behind it as tabs. */
  readonly more: number;
}
/** How it stands on a desk of this size: the look somebody gets before they take it. */
export function pictureOf(shared: GroupDesk, { w, h }: { w: number; h: number }, kinds: Kinds): Panel[] {
  const one = setUpOf(shared, 'look', kinds);
  if (!one) return [];
  const { tree, boxes }: Desk = deskAt(one, w, h, kinds),
    { groups: rects } = stand(tree, { x: 0, y: 0, w, h }, knows(boxes, kinds));
  return groups(tree).flatMap(({ g, tabs, on }) => {
    const r = rects.get(g),
      box = boxes[on];
    if (!r || !box) return [];
    const market = box.market ?? shared.links[box.link as 2],
      step = box.kind === 'chart' ? some(box.chosen)['step'] : undefined,
      coin = market ? market.replace(/^[a-z0-9]+:/, '').split(/[-/]/)[0]! : '';
    return [
      {
        key: g,
        x: (r.x / w) * 100,
        y: (r.y / h) * 100,
        w: (r.w / w) * 100,
        h: (r.h / h) * 100,
        name: [coin, KINDS[box.kind as Kind]?.name ?? box.kind, typeof step === 'string' ? step : ''].filter(Boolean).join(' '),
        more: tabs.length - 1,
      },
    ];
  });
}
/** The desk this window has room for. On a phone: the one a laptop has. */
export function roomHere(): { w: number; h: number } {
  const w = window.innerWidth - 8,
    h = window.innerHeight - 70;
  return w < 900 ? AREAS.laptop : { w, h: Math.max(500, h) };
}
