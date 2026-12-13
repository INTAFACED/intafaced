import { DESK_PANEL_SETTINGS_MAX_CHARS, type DeskPanel, type DeskPanelSetting } from '@intafaced/contracts/desk-layouts-preferences';
import type { TableView } from '@intafaced/ui/lit/templates';
import { z } from 'zod';

const key = z.string().max(64);
const filter = z.union([
  z.object({ has: z.string().max(200) }).strict(),
  z.object({ in: z.array(z.string().max(200)).max(32) }).strict(),
  z.object({ min: z.string().max(64).optional(), max: z.string().max(64).optional() }).strict(),
]);
const keptView = z
  .object({
    order: z.array(key).max(64).optional(),
    hide: z.array(key).max(64).optional(),
    w: z.record(key, z.number().int().min(0).max(4096)).optional(),
    sort: z.array(key).max(3).optional(),
    filter: z.record(key, filter).optional(),
    n: z.number().int().min(0).optional(),
  })
  .strict();
type KeptView = z.infer<typeof keptView>;

export function readTableView(tables: DeskPanelSetting | undefined, table: string): TableView | null {
  if (!tables || typeof tables !== 'object' || Array.isArray(tables)) return null;
  const parsed = keptView.safeParse(tables[table]);
  if (!parsed.success) return null;
  const { n: _age, ...view } = parsed.data;
  return view;
}

function cleaned(view: TableView): KeptView {
  const out: KeptView = {};
  if (view.order?.length) out.order = [...view.order];
  if (view.hide?.length) out.hide = [...view.hide];
  if (view.w && Object.keys(view.w).length > 0) out.w = Object.fromEntries(Object.entries(view.w).map(([k, px]) => [k, Math.round(px)]));
  if (view.sort) out.sort = view.sort.slice(0, 3);
  if (view.filter && Object.keys(view.filter).length > 0)
    out.filter = Object.fromEntries(
      Object.entries(view.filter).map(([k, f]) => [
        k,
        'has' in f
          ? { has: f.has }
          : 'in' in f
            ? { in: [...f.in] }
            : { ...(f.min ? { min: f.min } : {}), ...(f.max ? { max: f.max } : {}) },
      ]),
    );
  return out;
}

export function withTableView(settings: DeskPanel['settings'], table: string, view: TableView): DeskPanelSetting {
  const held = settings.tables;
  const all: Record<string, KeptView> = {};
  if (held && typeof held === 'object' && !Array.isArray(held))
    for (const [name, value] of Object.entries(held)) {
      const parsed = keptView.safeParse(value);
      if (parsed.success) all[name] = parsed.data;
    }
  const newest = Math.max(0, ...Object.values(all).map((v) => v.n ?? 0)) + 1;
  all[table] = { ...cleaned(view), n: newest };
  const size = () => JSON.stringify({ ...settings, tables: all }).length;
  const oldest = Object.entries(all)
    .filter(([name]) => name !== table)
    .sort(([, a], [, b]) => (a.n ?? 0) - (b.n ?? 0))
    .map(([name]) => name);
  while (size() > DESK_PANEL_SETTINGS_MAX_CHARS && oldest.length > 0) delete all[oldest.shift()!];
  if (size() > DESK_PANEL_SETTINGS_MAX_CHARS) delete all[table]!.w;
  if (size() > DESK_PANEL_SETTINGS_MAX_CHARS) all[table] = { n: newest };
  return all as DeskPanelSetting;
}
