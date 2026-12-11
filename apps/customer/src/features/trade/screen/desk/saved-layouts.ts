import { z } from 'zod';
import {
  deskLayoutsPreferenceSchema,
  deskLayoutsRequestId,
  DESK_LAYOUTS_NAMESPACE,
  EMPTY_DESK_LAYOUTS,
  type DeskLayoutsValue,
  type SavedDeskLayout,
} from '@intafaced/contracts/desk-layouts-preferences';
import { useAccountRecord, type AccountRecordKind, type RecordWrite } from '../../../preferences';
import type { DeskLayout } from './workspace';

export type { SavedDeskLayout, DeskLayoutsValue };

export type LayoutWrite = RecordWrite;

function layoutId(name: string, now: Date): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${slug || 'layout'}-${now.getTime().toString(36)}`.replace(/^-/, '');
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function findByName(value: DeskLayoutsValue, name: string): SavedDeskLayout | undefined {
  return value.layouts.find((layout) => sameName(layout.name, name));
}

export function saveAs(
  value: DeskLayoutsValue,
  input: { name: string; symbol: string; interval: SavedDeskLayout['interval']; desk: DeskLayout },
  now: Date,
): DeskLayoutsValue {
  const name = input.name.trim();
  const existing = findByName(value, name);
  const layout: SavedDeskLayout = {
    id: existing?.id ?? layoutId(name, now),
    name,
    symbol: input.symbol,
    interval: input.interval,
    desk: deskOf(input.desk),
    savedAt: now.toISOString(),
  };
  const layouts = existing ? value.layouts.map((one) => (one.id === existing.id ? layout : one)) : [...value.layouts, layout];
  return { ...value, layouts, active: layout.id };
}

function deskOf(desk: DeskLayout): SavedDeskLayout['desk'] {
  const kept = { v: 1 as const, preset: desk.preset, order: [...desk.order], widths: { ...desk.widths } };
  return desk.links ? { ...kept, links: desk.links } : kept;
}

export function autosave(value: DeskLayoutsValue, desk: DeskLayout, now: Date): DeskLayoutsValue {
  if (value.active === null) return value;
  return {
    ...value,
    layouts: value.layouts.map((layout) =>
      layout.id === value.active ? { ...layout, desk: deskOf(desk), savedAt: now.toISOString() } : layout,
    ),
  };
}

function freeName(value: DeskLayoutsValue, base: string): string {
  if (!findByName(value, base)) return base;
  for (let n = 2; ; n += 1) if (!findByName(value, `${base} (${n})`)) return `${base} (${n})`;
}

export function copyLayout(value: DeskLayoutsValue, id: string, now: Date): DeskLayoutsValue {
  const source = value.layouts.find((layout) => layout.id === id);
  if (!source) return value;
  const name = freeName(value, `${source.name} (copy)`).slice(0, 40);
  return { ...value, layouts: [...value.layouts, { ...source, id: layoutId(name, now), name, savedAt: now.toISOString() }] };
}

export function deleteLayout(value: DeskLayoutsValue, id: string, now: Date): DeskLayoutsValue {
  const layout = value.layouts.find((one) => one.id === id);
  if (!layout) return value;
  return {
    ...value,
    layouts: value.layouts.filter((one) => one.id !== id),
    active: value.active === id ? null : value.active,
    deleted: [...value.deleted.filter((one) => one.id !== id), { ...layout, deletedAt: now.toISOString() }],
  };
}

export function restoreLayout(value: DeskLayoutsValue, id: string): DeskLayoutsValue {
  const deleted = value.deleted.find((one) => one.id === id);
  if (!deleted) return value;
  const { deletedAt: _deletedAt, ...layout } = deleted;
  const name = freeName(value, layout.name).slice(0, 40);
  return { ...value, layouts: [...value.layouts, { ...layout, name }], deleted: value.deleted.filter((one) => one.id !== id) };
}

export function markInUse(value: DeskLayoutsValue, id: string): DeskLayoutsValue {
  return value.layouts.some((layout) => layout.id === id) ? { ...value, active: id } : value;
}

export function exportFile(layout: SavedDeskLayout): { name: string; text: string } {
  const safe = layout.name.replace(/[^A-Za-z0-9 ()_-]+/g, '').trim() || 'layout';
  return {
    name: `${safe} desk layout.json`,
    text: `${JSON.stringify({ kind: 'intafaced.desk-layout', v: 1, layout }, null, 2)}\n`,
  };
}

const storedSchema = deskLayoutsPreferenceSchema.extend({ outcome: z.literal('stored') });

export const DESK_LAYOUTS_RECORD: AccountRecordKind<DeskLayoutsValue> = {
  namespace: DESK_LAYOUTS_NAMESPACE,
  schema: deskLayoutsPreferenceSchema,
  stored: storedSchema,
  empty: EMPTY_DESK_LAYOUTS,
  requestId: deskLayoutsRequestId,
};

export function useSavedLayouts() {
  const { record, change } = useAccountRecord(DESK_LAYOUTS_RECORD);
  return { layouts: record, change };
}
