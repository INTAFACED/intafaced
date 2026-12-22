import {
  DESK_GRID_COLUMNS,
  DESK_GRID_STEP,
  DESK_PERP_ROWS,
  type DeskPanel,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { fitDesk, placeBeside, treeOf } from './layouts';
import { groupsOf, isBelow, type Axis, type Grid, type Rules, type Side } from './layouts-tree';

export type Room = { width: number; height: number };
export const ROOM_GAP = 4;
const NOMINAL_ROOM: Room = { width: 1440, height: 800 };

const LEAST: Partial<Record<string, readonly [number, number]>> = {
  'order-entry': [255, 330],
  chart: [228, 146],
  depth: [172, 146],
  tape: [172, 146],
};
const LEAST_OTHER = [182, 146] as const;
const LEAST_ONLY_CHART = 448;

export const measureRoom = (canvas: HTMLElement | null | undefined): Room =>
  typeof window === 'undefined'
    ? NOMINAL_ROOM
    : { width: canvas?.clientWidth || window.innerWidth, height: canvas?.clientHeight || window.innerHeight };

const cellPx = (room: Room, axis: Axis) =>
  axis === 'cols' ? (room.width + ROOM_GAP) / DESK_GRID_COLUMNS : (room.height + ROOM_GAP) / DESK_PERP_ROWS;
export const cellsOf = (px: number, room: Room, axis: Axis) => (px + ROOM_GAP) / cellPx(room, axis);

function rulesIn(room: Room, onlyChart: boolean): Rules {
  return {
    step: DESK_GRID_STEP,
    least: (panel, axis) => {
      const [w, h] = LEAST[panel.type] ?? LEAST_OTHER;
      const px = axis === 'rows' ? h : panel.type === 'chart' && onlyChart ? LEAST_ONLY_CHART : w;
      return Math.max(1, cellsOf(px, room, axis));
    },
  };
}

export const usableRules = (room: Room): Rules => rulesIn(room, false);
export const roomyRules = (desk: DeskWorkspaceV2, room: Room): Rules =>
  rulesIn(room, desk.panels.filter((p) => p.type === 'chart').length === 1);

export const inRoom = (desk: DeskWorkspaceV2, room: Room, arrange: (rules: Rules) => DeskWorkspaceV2 | null): DeskWorkspaceV2 | null =>
  arrange(roomyRules(desk, room)) ?? arrange(usableRules(room));

export const shownIn = (desk: DeskWorkspaceV2, room: Room): DeskWorkspaceV2 | null => fitDesk(desk, usableRules(room));

const RECORDS = ['positions', 'orders', 'closed-trades', 'pnl'] as const;
const LISTS = ['watchlist', 'account', 'asset', 'scanner', 'social'] as const;
type Start = { w: number; h: number; near: readonly string[]; side?: Side };
const START: Partial<Record<string, Start>> = {
  chart: { w: 2400, h: 1200, near: ['chart'] },
  'order-entry': { w: 320, h: 720, near: [], side: 'end' },
  positions: { w: 900, h: 240, near: ['orders', 'chart'], side: 'bottom' },
  orders: { w: 480, h: 240, near: RECORDS, side: 'end' },
  'closed-trades': { w: 480, h: 240, near: RECORDS, side: 'end' },
  pnl: { w: 480, h: 240, near: RECORDS, side: 'end' },
  depth: { w: 280, h: 480, near: ['depth', 'chart'], side: 'end' },
  tape: { w: 260, h: 360, near: ['depth', 'chart'], side: 'end' },
  watchlist: { w: 320, h: 360, near: [...LISTS, 'chart'] },
  account: { w: 300, h: 360, near: [...LISTS, 'chart'] },
  scanner: { w: 460, h: 420, near: ['chart'], side: 'start' },
  asset: { w: 320, h: 420, near: ['chart'], side: 'start' },
  social: { w: 340, h: 420, near: ['chart'], side: 'start' },
  'option-chain': { w: 900, h: 360, near: ['chart'], side: 'bottom' },
  'option-payoff': { w: 480, h: 300, near: ['option-chain', ...RECORDS], side: 'end' },
};
const START_OTHER: Start = { w: 360, h: 360, near: [] };
const SIDES = ['end', 'bottom', 'start', 'top'] as const satisfies readonly Side[];

export function startingGrid(type: string, room: Room): Grid {
  const { w, h } = START[type] ?? START_OTHER;
  const size = (px: number, axis: Axis, most: number) => Math.min(most, Math.max(1, Math.round(cellsOf(px, room, axis))));
  return { x: 0, y: 0, w: size(w, 'cols', DESK_GRID_COLUMNS), h: size(h, 'rows', DESK_PERP_ROWS) };
}

function shared(a: Grid, b: Grid): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

const HOME_AT_LEAST = 0.2;

function backHome(desk: DeskWorkspaceV2, panel: DeskPanel, room: Room): DeskWorkspaceV2 | null {
  const tree = treeOf(desk);
  if (!tree) return null;
  let best: { desk: DeskWorkspaceV2; score: number } | null = null;
  for (const { ids } of groupsOf(tree))
    for (const side of SIDES) {
      const next = inRoom(desk, room, (rules) => placeBeside(desk, panel, { beside: ids, side, atMost: 'all' }, rules));
      const score = next ? shared(next.panels.find((p) => p.id === panel.id)!.grid, panel.grid) : 0;
      if (next && score > (best?.score ?? HOME_AT_LEAST)) best = { desk: next, score };
    }
  return best?.desk ?? null;
}

const pxOf = ({ grid }: DeskPanel, room: Room) => ({ w: grid.w * cellPx(room, 'cols'), h: grid.h * cellPx(room, 'rows') });
const longSide = (host: DeskPanel, room: Room): Side => (pxOf(host, room).w >= pxOf(host, room).h * 1.2 ? 'end' : 'bottom');

export function placeByPanel(desk: DeskWorkspaceV2, panel: DeskPanel, host: DeskPanel, room: Room, first?: Side): DeskWorkspaceV2 | null {
  const long = longSide(host, room);
  for (const side of new Set([first ?? long, long, ...SIDES])) {
    const next = inRoom(desk, room, (rules) => placeBeside(desk, panel, { beside: [host.id], side }, rules));
    if (next) return next;
  }
  return null;
}

export function placeSomewhere(desk: DeskWorkspaceV2, panel: DeskPanel, room: Room, home: boolean): DeskWorkspaceV2 | null {
  const tree = treeOf(desk);
  if (!tree) return null;
  const back = home ? backHome(desk, panel, room) : null;
  if (back) return back;
  const { near, side } = START[panel.type] ?? START_OTHER;
  if (near.length === 0 && side) {
    const beside = groupsOf(tree)[0]!.ids;
    const edge = inRoom(desk, room, (rules) => placeBeside(desk, panel, { beside, side }, rules));
    if (edge) return edge;
  }
  const area = (p: DeskPanel) => pxOf(p, room).w * pxOf(p, room).h;
  const liked = (p: DeskPanel) => (near.includes(p.type) ? near.indexOf(p.type) : near.length + (p.type === 'order-entry' ? 1 : 0));
  const hosts = desk.panels.filter((p) => !isBelow(p)).sort((a, b) => liked(a) - liked(b) || area(b) - area(a));
  for (const host of hosts) {
    const next = placeByPanel(desk, panel, host, room, near.includes(host.type) ? side : undefined);
    if (next) return next;
  }
  return null;
}
