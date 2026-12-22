import { z } from 'zod';
import {
  deskPerpLayoutSchema,
  deskWorkspaceSchema,
  readDeskWorkspace,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { drawable, freeName, LAYOUT_NAME_MAX, withCurrentPreset, type PerpLayout, type PerpLayouts } from './layouts';
import type { LayoutContent, WindowMarkets } from './layouts-book-merge';

const pendingSchema = z.record(z.string(), z.object({ op: z.enum(['seed', 'new', 'edit', 'gone']), at: z.string().datetime() }).strict());
export type Pending = z.infer<typeof pendingSchema>;

export interface DeviceCopy extends PerpLayouts {
  pending: Pending;
  bases: Record<string, LayoutContent>;
  order: { ids: string[]; at: string } | null;
  version: number;
}

export interface SetAside {
  layout: PerpLayout;
  why: 'deleted' | 'replaced';
  at: string;
  place: number;
}

export type BrowserStore = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;

const layoutId = deskPerpLayoutSchema.shape.id;
const orderSchema = z.object({ ids: z.array(layoutId), at: z.string().datetime() });
const versionSchema = z.number().int();

export const NOTHING_UNSENT: Omit<DeviceCopy, keyof PerpLayouts> = { pending: {}, bases: {}, order: null, version: 0 };

function objectIn(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : null;
  } catch {
    return null;
  }
}

function drawableDesk(stored: unknown): DeskWorkspaceV2 | null {
  const parsed = deskWorkspaceSchema.safeParse(stored);
  if (!parsed.success) return null;
  const desk = withCurrentPreset(readDeskWorkspace(parsed.data));
  return drawable(desk) ? desk : null;
}

function readLayout(stored: unknown): PerpLayout | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { id, name, desk: kept } = stored as Record<string, unknown>;
  const known = layoutId.safeParse(id);
  const words = typeof name === 'string' ? name.trim().slice(0, LAYOUT_NAME_MAX).trim() : '';
  const desk = drawableDesk(kept);
  return known.success && words && desk ? { id: known.data, name: words, desk } : null;
}

export function readDeviceLayouts(raw: string | null): { layouts: PerpLayouts | null; unread: unknown[] } {
  const value = objectIn(raw);
  if (!value || !Array.isArray(value.layouts)) return { layouts: null, unread: [] };
  const layouts: PerpLayout[] = [];
  const unread: unknown[] = [];
  for (const stored of value.layouts as unknown[]) {
    const one = readLayout(stored);
    if (!one || layouts.some((kept) => kept.id === one.id)) unread.push(stored);
    else layouts.push({ ...one, name: freeName(layouts, one.name) });
  }
  if (layouts.length === 0) return { layouts: null, unread };
  const active = layouts.find((one) => one.id === value.active) ?? layouts[0]!;
  return { layouts: { layouts, active: active.id }, unread };
}

export function readUnsent(raw: string | null): Omit<DeviceCopy, keyof PerpLayouts> {
  const value = objectIn(raw);
  const pending = pendingSchema.safeParse(value?.pending).data ?? {};
  const bases: Record<string, LayoutContent> = {};
  for (const [id, base] of Object.entries((value?.bases ?? {}) as Record<string, unknown>)) {
    const read = pending[id] ? readLayout({ ...(base as object), id }) : null;
    if (read) bases[id] = { name: read.name, desk: read.desk };
  }
  const order = orderSchema.safeParse(value?.order).data ?? null;
  return { pending, bases, order, version: versionSchema.safeParse(value?.version).data ?? 0 };
}

const ASIDE_MOST = 12;
const ASIDE_FOR_MS = 30 * 86_400_000;

export function readAside(raw: string | null, now: number): SetAside[] {
  const list = objectIn(raw)?.list;
  if (!Array.isArray(list)) return [];
  return (list as Record<string, unknown>[])
    .map((one) => ({ layout: readLayout(one?.layout), why: one?.why, at: one?.at, place: one?.place }))
    .filter(
      (one): one is SetAside =>
        one.layout !== null &&
        (one.why === 'deleted' || one.why === 'replaced') &&
        typeof one.at === 'string' &&
        now - Date.parse(one.at) < ASIDE_FOR_MS,
    )
    .map((one) => ({ ...one, place: Number.isInteger(one.place) ? one.place : 0 }))
    .slice(0, ASIDE_MOST);
}

export const asideText = (list: readonly SetAside[]) => JSON.stringify({ list: list.slice(0, ASIDE_MOST) });

export interface WindowMemory {
  active: string;
  markets: WindowMarkets;
}

export function readWindowMemory(raw: string | null): WindowMemory | null {
  const value = objectIn(raw);
  const markets = value?.markets as Partial<WindowMarkets> | undefined;
  if (typeof value?.active !== 'string' || !markets?.groups || !markets.symbols) return null;
  return { active: value.active, markets: { groups: markets.groups, symbols: markets.symbols } };
}

export interface BookWindow {
  memory(): BrowserStore | null;
  onOtherWindow(changed: (key: string) => void): () => void;
  onReturn(back: () => void): () => void;
  onLeave(leaving: () => void): () => void;
  busy(): boolean;
}

const nothing = () => () => undefined;
export const LONE_WINDOW: BookWindow = {
  memory: () => null,
  onOtherWindow: nothing,
  onReturn: nothing,
  onLeave: nothing,
  busy: () => false,
};

const HANDS_FULL = 'dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], [data-market-held="true"]';

const listenTo = (target: EventTarget, types: readonly string[], heard: (event: Event) => void) => {
  for (const type of types) target.addEventListener(type, heard);
  return () => {
    for (const type of types) target.removeEventListener(type, heard);
  };
};

export function browserWindow(): BookWindow {
  if (typeof window === 'undefined') return LONE_WINDOW;
  const seen = (hidden: boolean, act: () => void) =>
    listenTo(document, ['visibilitychange'], () => {
      if ((document.visibilityState === 'hidden') === hidden) act();
    });
  return {
    memory: () => sessionStorage,
    onOtherWindow: (changed) =>
      listenTo(window, ['storage'], (event) => {
        const { key, storageArea } = event as StorageEvent;
        if (key !== null && storageArea === localStorage) changed(key);
      }),
    onReturn: (back) => {
      const stops = [listenTo(window, ['focus', 'online', 'pageshow'], back), seen(false, back)];
      return () => stops.forEach((stop) => stop());
    },
    onLeave: (leaving) => {
      const stops = [listenTo(window, ['pagehide'], leaving), seen(true, leaving)];
      return () => stops.forEach((stop) => stop());
    },
    busy: () => document.querySelector(`${HANDS_FULL}, :active`) !== null,
  };
}
