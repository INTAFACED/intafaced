import { deskLinksSchema, type DeskLinks } from '@intafaced/contracts/desk-layouts-preferences';

const WIDGET_IDS = ['markets', 'chart', 'book', 'trades'] as const;
export type WidgetId = (typeof WIDGET_IDS)[number];
export type SizedWidget = Exclude<WidgetId, 'chart'>;

const PRESET_IDS = ['classic', 'advanced'] as const;
export type PresetId = (typeof PRESET_IDS)[number];

export interface DeskLayout {
  readonly v: 1;
  readonly preset: PresetId;
  readonly order: readonly WidgetId[];
  readonly widths: Readonly<Partial<Record<SizedWidget, number>>>;
  readonly links?: DeskLinks;
}

const WIDTH_MIN = 10;
const WIDTH_MAX = 32;
const FIXED_TOTAL_MAX = 56;

const PRESETS: Record<PresetId, DeskLayout> = {
  classic: { v: 1, preset: 'classic', order: ['markets', 'chart', 'book'], widths: { markets: 13.5, book: 16.5 } },
  advanced: {
    v: 1,
    preset: 'advanced',
    order: ['markets', 'chart', 'book', 'trades'],
    widths: { markets: 13.5, book: 16.5, trades: 16.5 },
  },
};

export function presetLayout(id: PresetId): DeskLayout {
  const preset = PRESETS[id];
  return { ...preset, order: [...preset.order], widths: { ...preset.widths } };
}

export const DEFAULT_LAYOUT: DeskLayout = presetLayout('classic');

export function isUntouched(layout: DeskLayout): boolean {
  const preset = PRESETS[layout.preset];
  return (
    layout.order.length === preset.order.length &&
    layout.order.every((id, i) => id === preset.order[i]) &&
    layout.order.every((id) => id === 'chart' || layout.widths[id] === preset.widths[id])
  );
}

const isWidget = (value: unknown): value is WidgetId => typeof value === 'string' && (WIDGET_IDS as readonly string[]).includes(value);

export function isDeskLayout(value: unknown): value is DeskLayout {
  if (typeof value !== 'object' || value === null) return false;
  const layout = value as Partial<DeskLayout>;
  if (layout.v !== 1 || !(PRESET_IDS as readonly unknown[]).includes(layout.preset)) return false;
  const order = layout.order;
  if (!Array.isArray(order) || !order.every(isWidget) || new Set(order).size !== order.length) return false;
  const expected = PRESETS[layout.preset as PresetId].order;
  if (order.length !== expected.length || !expected.every((id) => order.includes(id))) return false;
  const widths = layout.widths;
  if (typeof widths !== 'object' || widths === null) return false;
  let total = 0;
  const each = order.every((id) => {
    if (id === 'chart') return true;
    const width = (widths as Record<string, unknown>)[id];
    if (typeof width !== 'number' || !Number.isFinite(width) || width < WIDTH_MIN || width > WIDTH_MAX) return false;
    total += width;
    return true;
  });
  if (!each || total > FIXED_TOTAL_MAX) return false;
  if (layout.links === undefined) return true;
  const links = deskLinksSchema.safeParse(layout.links);
  return links.success && WIDGET_IDS.every((panel) => links.data.members[panel] === undefined || order.includes(panel));
}

export function swapWidgets(layout: DeskLayout, moved: WidgetId, target: WidgetId): DeskLayout {
  const from = layout.order.indexOf(moved);
  const to = layout.order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return layout;
  const order = [...layout.order];
  order[from] = target;
  order[to] = moved;
  return { ...layout, order };
}

export function resizeWidget(layout: DeskLayout, id: SizedWidget, deltaRem: number): DeskLayout {
  const current = layout.widths[id];
  if (current === undefined || !Number.isFinite(deltaRem)) return layout;
  const others = layout.order.reduce((sum, other) => (other === id || other === 'chart' ? sum : sum + (layout.widths[other] ?? 0)), 0);
  const ceiling = Math.min(WIDTH_MAX, FIXED_TOTAL_MAX - others);
  const next = Math.round(Math.min(ceiling, Math.max(WIDTH_MIN, current + deltaRem)) * 4) / 4;
  if (next === current) return layout;
  return { ...layout, widths: { ...layout.widths, [id]: next } };
}
