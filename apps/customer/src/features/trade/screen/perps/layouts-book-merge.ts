import type { DeskLinkColour, DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { DESK_LINK_COLOURS } from '@intafaced/contracts/desk-layouts-preferences';
import { drawable, type PerpLayout, type PerpLayouts } from './layouts';

const text = (value: unknown) =>
  JSON.stringify(value, (_key, one: unknown) =>
    one !== null && typeof one === 'object' && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );
export const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b) || text(a) === text(b);

export type LayoutContent = Pick<PerpLayout, 'name' | 'desk'>;
export const contentOf = ({ name, desk }: LayoutContent): LayoutContent => ({ name, desk });

const changedElseTheirs = <T>(base: T, ours: T, theirs: T): T => (same(base, ours) ? theirs : ours);

const placesOf = (desk: DeskWorkspaceV2) =>
  desk.panels.map((panel) => [panel.id, panel.type, panel.grid] as const).sort(([a], [b]) => (a < b ? -1 : 1));

function mergeSettings(base: DeskPanel | undefined, ours: DeskPanel, theirs: DeskPanel): DeskPanel['settings'] {
  const keys = new Set([...Object.keys(theirs.settings), ...Object.keys(ours.settings)]);
  return Object.fromEntries(
    [...keys]
      .map((key) => [key, changedElseTheirs(base?.settings[key], ours.settings[key], theirs.settings[key])] as const)
      .filter((entry): entry is [string, DeskPanel['settings'][string]] => entry[1] !== undefined),
  );
}

function mergeLinks(base: DeskWorkspaceV2, ours: DeskWorkspaceV2, theirs: DeskWorkspaceV2, panels: readonly DeskPanel[]) {
  if (!ours.links && !theirs.links) return undefined;
  const members: Record<string, DeskLinkColour> = {};
  const groups: NonNullable<DeskWorkspaceV2['links']>['groups'] = {};
  for (const { id } of panels) {
    const colour = changedElseTheirs(base.links?.members[id], ours.links?.members[id], theirs.links?.members[id]);
    const market =
      colour &&
      (changedElseTheirs(base.links?.groups[colour], ours.links?.groups[colour], theirs.links?.groups[colour]) ??
        ours.links?.groups[colour] ??
        theirs.links?.groups[colour]);
    if (!colour || !market) continue;
    members[id] = colour;
    groups[colour] = market;
  }
  return { members, groups };
}

function mergeDesk(base: DeskWorkspaceV2, ours: DeskWorkspaceV2, theirs: DeskWorkspaceV2): DeskWorkspaceV2 | null {
  if (same(base, ours) || same(ours, theirs)) return theirs;
  if (same(base, theirs)) return ours;
  const places = { base: placesOf(base), ours: placesOf(ours), theirs: placesOf(theirs) };
  const oursMoved = !same(places.base, places.ours);
  if (oursMoved && !same(places.base, places.theirs) && !same(places.ours, places.theirs)) return null;
  const [arranged, other] = oursMoved ? [ours, theirs] : [theirs, ours];
  const panels = arranged.panels.map((panel) => {
    const match = other.panels.find((one) => one.id === panel.id && one.type === panel.type);
    if (!match) return panel;
    const [mine, others] = oursMoved ? [panel, match] : [match, panel];
    return {
      ...panel,
      settings: mergeSettings(
        base.panels.find((one) => one.id === panel.id && one.type === panel.type),
        mine,
        others,
      ),
    };
  });
  const links = mergeLinks(base, ours, theirs, panels);
  const preset = changedElseTheirs(base.preset, ours.preset, theirs.preset);
  const merged: DeskWorkspaceV2 = { v: 2, columns: arranged.columns, ...(preset ? { preset } : {}), panels, ...(links ? { links } : {}) };
  return drawable(merged) ? merged : null;
}

export function mergeLayout(base: LayoutContent, winner: LayoutContent, other: LayoutContent): { content: LayoutContent; clash: boolean } {
  const desk = mergeDesk(base.desk, winner.desk, other.desk);
  return { content: { name: changedElseTheirs(base.name, winner.name, other.name), desk: desk ?? winner.desk }, clash: desk === null };
}

export function inOrder<T extends { id: string }>(layouts: readonly T[], ids: readonly string[]): T[] {
  const place = new Map(ids.map((id, at) => [id, at]));
  let after = -1;
  return layouts
    .map((one) => {
      after = Math.floor(place.get(one.id) ?? after);
      return { one, at: place.get(one.id) ?? after + 0.5 };
    })
    .sort((a, b) => a.at - b.at)
    .map(({ one }) => one);
}

export function moveLayout(state: PerpLayouts, id: string, to: number): PerpLayouts {
  const from = state.layouts.findIndex((one) => one.id === id);
  const at = Math.max(0, Math.min(state.layouts.length - 1, to));
  if (from < 0 || from === at) return state;
  const layouts = state.layouts.filter((one) => one.id !== id);
  layouts.splice(at, 0, state.layouts[from]!);
  return { ...state, layouts };
}

export interface WindowMarkets {
  groups: NonNullable<DeskWorkspaceV2['links']>['groups'];
  symbols: Record<string, string>;
}

export function marketsOf(desk: DeskWorkspaceV2): WindowMarkets {
  const pinned = desk.panels.filter((panel) => typeof panel.settings.symbol === 'string');
  return {
    groups: { ...desk.links?.groups },
    symbols: Object.fromEntries(pinned.map((panel) => [panel.id, panel.settings.symbol as string])),
  };
}

export function withMarkets(desk: DeskWorkspaceV2, { groups, symbols }: WindowMarkets): DeskWorkspaceV2 {
  const panels = desk.panels.map((panel) => {
    const symbol = symbols[panel.id];
    return typeof panel.settings.symbol === 'string' && symbol !== undefined && symbol !== panel.settings.symbol
      ? { ...panel, settings: { ...panel.settings, symbol } }
      : panel;
  });
  const own = desk.links && { ...desk.links.groups };
  for (const colour of DESK_LINK_COLOURS) if (own?.[colour] && groups[colour]) own[colour] = groups[colour];
  const next = { ...desk, panels, ...(desk.links && own ? { links: { ...desk.links, groups: own } } : {}) };
  return same(next, desk) || !drawable(next) ? desk : next;
}

export const LAYOUT_ICONS = [
  'layout',
  'grid',
  'market',
  'list',
  'scan',
  'zap',
  'clock',
  'target',
  'calendar',
  'layers',
  'star',
  'flag',
  'flame',
  'sun',
  'moon',
  'shield',
] as const;
export type LayoutIcon = (typeof LAYOUT_ICONS)[number];

const PRESET_ICON: Partial<Record<string, LayoutIcon>> = {
  trade: 'grid',
  'chart-focus': 'market',
  'two-charts': 'list',
  scanner: 'scan',
};

export const chosenIcon = (desk: DeskWorkspaceV2): LayoutIcon | null =>
  LAYOUT_ICONS.find((icon) => desk.panels.some((panel) => panel.settings.layoutIcon === icon)) ?? null;

export const iconOf = (desk: DeskWorkspaceV2): LayoutIcon => chosenIcon(desk) ?? PRESET_ICON[desk.preset ?? ''] ?? 'layout';

export function withIcon(desk: DeskWorkspaceV2, icon: LayoutIcon): DeskWorkspaceV2 {
  return { ...desk, panels: desk.panels.map((panel) => ({ ...panel, settings: { ...panel.settings, layoutIcon: icon } })) };
}
