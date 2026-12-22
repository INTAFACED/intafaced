import { createContext, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import { z } from 'zod';
import {
  DESK_LAYOUTS_HARD_MAX,
  DESK_PERP_PRESET_IDS,
  DESK_SPOT_PRESET_IDS,
  EMPTY_DESK_LAYOUTS,
  type DeskLayoutsValue,
  type DeskPerpPresetId,
  type DeskPerpsValue,
  type DeskWorkspaceV2,
  shippedPresetOf,
} from '@intafaced/contracts/desk-layouts-preferences';
import { accountRecordIo, REPLY_UNKNOWN } from '../../../preferences';
import { useSession } from '../../../session';
import { rebaseAndWrite, type RecordIo } from '../../../watchlists';
import { useRunning } from '../../../../shared/running';
import { DESK_LAYOUTS_RECORD } from '../desk/saved-layouts';
import { layoutOf } from './places';
import {
  drawable,
  freeId,
  freeName,
  leftOn,
  readLayouts,
  withCurrentPreset,
  withSettings,
  type PerpLayout,
  type PerpLayouts,
} from './layouts';

export const LAYOUTS_KEY = 'intafaced.trade.perps.layouts';
export const SPOT_LAYOUTS_KEY = 'intafaced.trade.spot.layouts';

const LAYOUT_LISTS = {
  perps: { field: 'perps', key: LAYOUTS_KEY, presets: DESK_PERP_PRESET_IDS },
  spot: { field: 'spot', key: SPOT_LAYOUTS_KEY, presets: DESK_SPOT_PRESET_IDS },
} as const satisfies Record<string, { field: keyof DeskLayoutsValue; key: string; presets: readonly DeskPerpPresetId[] }>;
export type LayoutsList = keyof typeof LAYOUT_LISTS;
const SETTLE_MS = 500;
export const OPEN_WAIT_MS = 3_000;

const pendingSchema = z.record(z.string(), z.object({ op: z.enum(['seed', 'new', 'edit', 'gone']), at: z.string().datetime() }).strict());
type Pending = z.infer<typeof pendingSchema>;
interface DeviceCopy extends PerpLayouts {
  pending: Pending;
}

const text = (value: unknown) =>
  JSON.stringify(value, (_key, one: unknown) =>
    one !== null && typeof one === 'object' && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );
const same = (a: unknown, b: unknown) => text(a) === text(b);

function mergeGuest(base: PerpLayouts, next: PerpLayouts, stored: PerpLayouts): PerpLayouts | null {
  const layouts = [...stored.layouts];
  let active = next.active;
  for (const before of base.layouts) {
    const local = next.layouts.find((one) => one.id === before.id);
    const at = layouts.findIndex((one) => one.id === before.id);
    if (same(local, before) && before.id !== active) continue;
    if (same(local, layouts[at])) continue;
    if (!same(before, layouts[at])) return null;
    if (local) layouts[at] = local;
    else layouts.splice(at, 1);
  }
  for (const one of next.layouts) {
    if (base.layouts.some((old) => old.id === one.id)) continue;
    if (layouts.length >= DESK_LAYOUTS_HARD_MAX) return null;
    const id = layouts.some((old) => old.id === one.id) ? freeId({ layouts, active }) : one.id;
    if (one.id === next.active) active = id;
    layouts.push({ ...one, id, name: freeName(layouts, one.name) });
  }
  if (new Set(layouts.map((one) => one.name.trim().toLowerCase())).size !== layouts.length) return null;
  return { layouts, active };
}

const UNTIMED = new Date(0).toISOString();

const OVER_CAP: ReadonlySet<string> = new Set(['identity.desk_layout_cap_exceeded', 'identity.desk_layout_cap_unset']);

function mergeLayouts(stored: DeskPerpsValue | undefined, copy: DeviceCopy): DeskPerpsValue {
  const before = stored?.layouts ?? [];
  const deletes = (one: DeskPerpsValue['layouts'][number]) => {
    const change = copy.pending[one.id];
    return change?.op === 'gone' && Date.parse(one.savedAt) <= Date.parse(change.at);
  };
  const layouts = before.filter((one) => !deletes(one));
  for (const { id, name, desk } of copy.layouts) {
    const change = copy.pending[id] ?? (before.length === 0 ? { op: 'new', at: UNTIMED } : null);
    if (!change || change.op === 'gone') continue;
    const at = layouts.findIndex((one) => one.id === id);
    if (at >= 0 && Date.parse(layouts[at]!.savedAt) > Date.parse(change.at)) continue;
    if (at < 0 && before.length > 0 && (change.op === 'seed' || change.op === 'edit')) continue;
    const others = layouts.filter((one) => one.id !== id);
    layouts.splice(at < 0 ? layouts.length : at, 1, { id, name: freeName(others, name), desk, savedAt: change.at });
  }
  const kept = layouts.length > 0 ? layouts : before.slice(0, 1);
  const active = [copy.active, stored?.active].find((id) => kept.some((one) => one.id === id)) ?? null;
  return { layouts: kept, active };
}

function untouched({ name, desk }: PerpLayout, names: Record<DeskPerpPresetId, string>, presets: readonly DeskPerpPresetId[]): boolean {
  const preset = shippedPresetOf(desk, presets);
  return preset !== null && name === names[preset];
}

interface LayoutsView {
  layouts: PerpLayouts | null;
  opening: string | null;
  waiting: boolean;
  unkept: boolean;
  problem: null | { kind: 'unread' } | { kind: 'unsaved'; code: string };
  hidden: number;
  drawnAs: Readonly<Record<string, string>>;
}

export interface LayoutsBook {
  start(): void;
  stop(): void;
  subscribe(listener: () => void): () => void;
  view(): LayoutsView;
  firstOf(layouts: PerpLayouts, at?: number): PerpLayouts;
  change(update: (held: PerpLayouts) => PerpLayouts, first: PerpLayouts): void;
  retry(): void;
}

export function createLayoutsBook({
  userId,
  io,
  storage,
  names,
  chartSettings,
  list = 'perps',
  requestedLayout = null,
  now = Date.now,
}: {
  userId: string | null;
  io: RecordIo<DeskLayoutsValue> | null;
  storage: () => Pick<Storage, 'getItem' | 'setItem'>;
  names: Record<DeskPerpPresetId, string>;
  chartSettings: (panelId: string) => DeskWorkspaceV2['panels'][number]['settings'];
  list?: LayoutsList;
  requestedLayout?: string | null;
  now?: () => number;
}): LayoutsBook {
  const { field, key: deviceKey, presets } = LAYOUT_LISTS[list];
  const listOf = (value: DeskLayoutsValue): DeskPerpsValue | undefined => value[field];
  const isUntouched = (one: PerpLayout) => untouched(one, names, presets);
  const joinedKey = `${deviceKey}.joined`;
  const key = userId ? `${deviceKey}:${userId}` : deviceKey;
  const get = (from: string) => {
    try {
      return storage().getItem(from);
    } catch {
      return null;
    }
  };
  const withCharts = (layout: PerpLayout): PerpLayout => ({
    ...layout,
    desk: layout.desk.panels
      .filter((panel) => panel.type === 'chart' && panel.settings.interval === undefined)
      .reduce((desk, panel) => withSettings(desk, panel.id, chartSettings(panel.id)), layout.desk),
  });
  const own = (id: string, at: number) => `${id.slice(0, 48)}-${at.toString(36)}`;

  let guestSnapshot: string | null = null;
  const readOwn = (): DeviceCopy | null => {
    const raw = get(key);
    if (!userId) guestSnapshot = raw;
    const layouts = readLayouts(raw && userId ? layoutsOf(raw) : raw, () => null);
    return layouts && { ...layouts, pending: raw && userId ? pendingOf(raw) : {} };
  };
  let joining = false;
  const read = (): DeviceCopy | null => {
    const held = readOwn();
    if (!userId || get(joinedKey) !== null) return held;
    const device = readLayouts(get(deviceKey), () => null);
    if (!device || (device.layouts.length === presets.length && device.layouts.every(isUntouched))) return held;
    joining = true;
    const joined = now();
    const at = new Date(joined).toISOString();
    const copy: DeviceCopy = {
      layouts: [...(held?.layouts ?? [])],
      active: held?.active ?? own(device.active, joined),
      pending: { ...held?.pending },
    };
    for (const one of device.layouts) {
      const op = isUntouched(one) ? 'seed' : 'new';
      if (op === 'seed' && held) continue;
      const id = own(one.id, joined);
      copy.layouts.push(withCharts({ ...one, id, name: freeName(copy.layouts, one.name) }));
      copy.pending[id] = { op, at };
    }
    return copy;
  };

  let copy = read();
  const previousActive = copy?.active;
  if (!userId && copy && requestedLayout && copy.layouts.some((one) => one.id === requestedLayout)) copy.active = requestedLayout;
  let record: { version: number; value: DeskLayoutsValue } | null = null;
  let running = false;
  let writing = false;
  let saving: ReturnType<typeof setTimeout> | undefined;
  let opening: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const market = () => copy && leftOn(copy);
  let view: LayoutsView = {
    layouts: copy,
    opening: io ? null : market(),
    waiting: io !== null,
    unkept: false,
    problem: null,
    hidden: 0,
    drawnAs: {},
  };
  let shownBeforeAnyKept: string | null = null;
  const show = (next: Partial<LayoutsView>) => {
    view = { ...view, layouts: copy, ...next };
    for (const listener of listeners) listener();
  };
  const keep = (): boolean => {
    if (!copy) return true;
    const { layouts, active, pending } = copy;
    try {
      const raw = JSON.stringify(userId ? { layouts, active, pending } : { layouts, active });
      storage().setItem(key, raw);
      if (!userId) guestSnapshot = raw;
      return true;
    } catch {
      view = { ...view, unkept: true };
      return false;
    }
  };
  const open = () => {
    clearTimeout(opening);
    if (!view.waiting) return;
    if (copy && requestedLayout && requestedLayout !== copy.active && copy.layouts.some((one) => one.id === requestedLayout)) {
      copy = { ...copy, active: requestedLayout };
      keep();
      if (record) later();
    }
    show({ waiting: false, opening: market() });
  };

  const adopt = (sent: Pending) => {
    const stored = record ? listOf(record.value) : undefined;
    if (!copy && !stored) return;
    const held: DeviceCopy = copy ?? { layouts: [], active: stored?.active ?? '', pending: {} };
    const pending = Object.fromEntries(Object.entries(held.pending).filter(([id, change]) => change !== sent[id]));
    const merged = mergeLayouts(stored, { ...held, pending });
    const layouts = merged.layouts
      .map((one) => ({ ...one, desk: withCurrentPreset(one.desk) }))
      .filter((one) => drawable(one.desk))
      .map(({ id, name, desk }) => ({ id, name, desk }));
    view = { ...view, hidden: merged.layouts.length - layouts.length };
    if (layouts.length === 0) return;
    const before = copy?.active ?? shownBeforeAnyKept;
    copy = { layouts, active: layouts.some((one) => one.id === merged.active) ? merged.active! : layouts[0]!.id, pending };
    if (before !== null && !layouts.some((one) => one.id === before))
      view = { ...view, drawnAs: { [copy.active]: view.drawnAs[before] ?? before } };
    keep();
  };

  const latest = async () => {
    const found = await io!.read();
    record = found && { version: found.version, value: found.value ?? EMPTY_DESK_LAYOUTS };
    return record;
  };

  const problemWriting = async (base: NonNullable<typeof record>, sent: DeviceCopy): Promise<LayoutsView['problem']> => {
    if (same(mergeLayouts(listOf(base.value), sent), listOf(base.value))) return null;
    const put = (value: DeskLayoutsValue): DeskLayoutsValue => ({ ...value, [field]: mergeLayouts(listOf(value), sent) });
    const written = await rebaseAndWrite(base, io!, put, EMPTY_DESK_LAYOUTS);
    if (written.record) record = written.record;
    if (written.outcome.ok) return null;
    if (written.outcome.code === REPLY_UNKNOWN) {
      const found = await latest();
      if (found && same(mergeLayouts(listOf(found.value), sent), listOf(found.value))) return null;
    }
    return { kind: 'unsaved', code: written.outcome.code };
  };

  const save = async () => {
    clearTimeout(saving);
    if (!io || writing || !copy) return;
    writing = true;
    const sent = copy;
    let saved: Pending | null = null;
    const base = record ?? (await latest());
    let problem: LayoutsView['problem'] = base ? await problemWriting(base, sent) : { kind: 'unread' };
    if (!problem) saved = sent.pending;
    else if (base && problem.kind === 'unsaved' && OVER_CAP.has(problem.code)) {
      const editsAndDeletions = Object.fromEntries(Object.entries(sent.pending).filter(([, change]) => change.op !== 'new'));
      const withoutNewLayouts = await problemWriting(record ?? base, { ...sent, pending: editsAndDeletions });
      if (!withoutNewLayouts) saved = editsAndDeletions;
      else if (withoutNewLayouts.kind !== 'unsaved' || !OVER_CAP.has(withoutNewLayouts.code)) problem = withoutNewLayouts;
    }
    writing = false;
    if (saved) adopt(saved);
    show({ problem });
    if (Object.entries(copy.pending).some(([id, change]) => change !== sent.pending[id])) later();
  };
  const later = () => {
    clearTimeout(saving);
    if (io) saving = setTimeout(() => void save(), running ? SETTLE_MS : 0);
  };

  const load = async () => {
    const found = await latest();
    if (found) adopt({});
    show({ problem: found ? null : { kind: 'unread' } });
    open();
    if (found && copy && Object.keys(copy.pending).length > 0) await save();
  };

  const moment = (id: string) => {
    const known = (record && listOf(record.value))?.layouts.find((one) => one.id === id)?.savedAt;
    return new Date(Math.max(now(), known ? Date.parse(known) + 1 : 0)).toISOString();
  };

  return {
    start() {
      if (running) return;
      running = true;
      if (!io) {
        if (!userId && copy && copy.active !== previousActive && get(key) === guestSnapshot && !keep()) show({ unkept: true });
        return;
      }
      if (joining && keep()) {
        try {
          storage().setItem(joinedKey, '1');
        } catch {
          view = { ...view, unkept: true };
        }
      }
      joining = false;
      if (!record) {
        opening = setTimeout(open, OPEN_WAIT_MS);
        void load();
      }
    },
    stop() {
      running = false;
      clearTimeout(opening);
      if (copy && Object.keys(copy.pending).length > 0) later();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    view: () => view,
    firstOf: (first, at = now()) =>
      userId ? { layouts: first.layouts.map((one) => ({ ...one, id: own(one.id, at) })), active: own(first.active, at) } : first,
    change(update, first) {
      shownBeforeAnyKept = first.active;
      const held: DeviceCopy = copy ?? { ...first, pending: {} };
      if (!copy && userId) for (const { id } of first.layouts) held.pending[id] = { op: 'seed', at: moment(id) };
      const next = update(held);
      if (next === held) return;
      if (!userId) {
        const raw = get(key);
        const local = { layouts: next.layouts.map(withCharts), active: next.active };
        copy = { ...local, pending: {} };
        if (raw !== guestSnapshot) {
          const latest = readLayouts(raw, () => null);
          const merged = !view.unkept && latest && mergeGuest({ ...held, layouts: held.layouts.map(withCharts) }, local, latest);
          if (!merged) return show({ unkept: true });
          copy = { ...merged, pending: {} };
        }
      } else {
        const pending = { ...held.pending };
        let { active } = next;
        const layouts = next.layouts.map((one) => {
          const before = held.layouts.find((other) => other.id === one.id);
          if (before && (before === one || same(before, one))) return before;
          const id = before ? one.id : own(one.id, now());
          if (!before && active === one.id) active = id;
          const op = pending[id]?.op;
          pending[id] = {
            op: !before ? 'new' : op === 'seed' && isUntouched(one) ? 'seed' : op === 'seed' || op === 'new' ? 'new' : 'edit',
            at: moment(id),
          };
          return withCharts({ ...one, id });
        });
        for (const { id } of held.layouts) if (!next.layouts.some((one) => one.id === id)) pending[id] = { op: 'gone', at: moment(id) };
        copy = { layouts, active, pending };
      }
      const kept = keep();
      show(kept && !userId ? { unkept: false } : {});
      later();
    },
    retry: () => void (record ? save() : load()),
  };
}

function parsed(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null ? { ...value } : {};
  } catch {
    return {};
  }
}
const layoutsOf = (raw: string) => JSON.stringify({ layouts: parsed(raw).layouts, active: parsed(raw).active });
const pendingOf = (raw: string): Pending => pendingSchema.safeParse(parsed(raw).pending).data ?? {};

export type LayoutsDesk = LayoutsView & { book: LayoutsBook; presets: readonly DeskPerpPresetId[] };

export function usePerpLayouts(
  names: Record<DeskPerpPresetId, string>,
  chartSettings: (panelId: string) => DeskWorkspaceV2['panels'][number]['settings'],
  list: LayoutsList = 'perps',
): LayoutsDesk {
  const { api, userId, restoring, restoreFailed } = useSession();
  const session = useRef({ api, userId, names });
  session.current = { api, userId, names };
  const book = useMemo(() => {
    const io = userId ? accountRecordIo(DESK_LAYOUTS_RECORD, userId, () => session.current.api) : null;
    const here = () => session.current.userId === userId;
    return createLayoutsBook({
      userId,
      io: io && {
        read: async () => (here() ? io.read() : null),
        write: async (value, ifVersion) => (here() ? io.write(value, ifVersion) : { ok: false, code: 'auth.required' }),
      },
      storage: () => localStorage,
      requestedLayout: typeof location === 'undefined' ? null : layoutOf(location.search),
      names: session.current.names,
      chartSettings,
      list,
    });
  }, [userId, chartSettings, list]);
  useRunning(book);
  const view = useSyncExternalStore(book.subscribe, book.view, book.view);
  return { ...view, waiting: view.waiting || (restoring && !restoreFailed), book, presets: LAYOUT_LISTS[list].presets };
}

const LayoutsContext = createContext<LayoutsDesk | null>(null);
export const PerpLayoutsProvider = LayoutsContext.Provider;
export function useLayoutsDesk(): LayoutsDesk {
  const desk = useContext(LayoutsContext);
  if (!desk) throw new Error('useLayoutsDesk outside PerpLayoutsProvider');
  return desk;
}
