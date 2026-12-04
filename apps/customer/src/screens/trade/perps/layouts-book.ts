/**
 * Where a new desk's layouts are kept: the perp desk's (`perps`, the default) or the venue Spot desk's (`spot`), each its
 * own list (`LAYOUT_LISTS`), so a save on one desk never reads or changes the other's. Signed out: on this device, under
 * the list's key. Signed in: with the account, in the list's own part of the record our own book's desk keeps its layouts
 * in (`../desk/saved-layouts.ts`), so they open on every device, and in that account's own copy on this device, which the
 * desk works from when the account can't be read or saved.
 *
 * - Each change is kept as what happened to one layout (`Pending`) and put into the account's list as it stands, by the
 *   layout's id, so a device that read an older list never takes back what another device did to another layout. One
 *   layout changed on two devices keeps the newer change.
 * - What the device holds from before anybody signed in joins the first account that signs in, once, as new layouts: the
 *   account's own are never replaced, and one with a taken name gets a free one.
 *
 * No React here but the hook at the end.
 */
import { createContext, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import { z } from 'zod';
import {
  DESK_PERP_PRESETS,
  DESK_PERP_PRESET_IDS,
  DESK_SPOT_PRESET_IDS,
  EMPTY_DESK_LAYOUTS,
  type DeskLayoutsValue,
  type DeskPerpPresetId,
  type DeskPerpsValue,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { accountRecordIo, REPLY_UNKNOWN } from '../../../features/preferences/account-record';
import { useSession } from '../../../features/session/session';
import { rebaseAndWrite, type RecordIo } from '../../../features/watchlists';
import { useRunning } from '../../../shared/running';
import { DESK_LAYOUTS_RECORD } from '../desk/saved-layouts';
import { drawable, freeName, leftOn, readLayouts, withCurrentPreset, withSettings, type PerpLayout, type PerpLayouts } from './layouts';

/** Where this device keeps the perp desk's layouts of nobody signed in; an account's copy is under this and its id. */
export const LAYOUTS_KEY = 'intafaced.trade.perps.layouts';
/** The same for the venue Spot desk's layouts. */
export const SPOT_LAYOUTS_KEY = 'intafaced.trade.spot.layouts';

/**
 * Each new desk's list: its part of the account's record, its key on this device, and its presets, the layouts a person
 * with none starts with. A desk names only its own list.
 */
const LAYOUT_LISTS = {
  perps: { field: 'perps', key: LAYOUTS_KEY, presets: DESK_PERP_PRESET_IDS },
  spot: { field: 'spot', key: SPOT_LAYOUTS_KEY, presets: DESK_SPOT_PRESET_IDS },
} as const satisfies Record<string, { field: keyof DeskLayoutsValue; key: string; presets: readonly DeskPerpPresetId[] }>;
export type LayoutsList = keyof typeof LAYOUT_LISTS;
/** A drag or a run of key presses is written to the account once it settles, not on every step. */
const SETTLE_MS = 500;
/** The desk waits this long for the account's layouts, so it opens on their market; then it opens on this device's copy. */
export const OPEN_WAIT_MS = 3_000;

/**
 * What happened to one layout that the account has not kept yet. `seed` is a preset nobody has arranged: it only fills an
 * account that has no layouts. `edit` is to a layout the account had: deleted on another device since, it stays deleted.
 */
const pendingSchema = z.record(z.string(), z.object({ op: z.enum(['seed', 'new', 'edit', 'gone']), at: z.string().datetime() }).strict());
type Pending = z.infer<typeof pendingSchema>;
interface DeviceCopy extends PerpLayouts {
  pending: Pending;
}

/** JSON with its keys in order, so a record the account's database wrote in another order reads as the same. */
const text = (value: unknown) =>
  JSON.stringify(value, (_key, one: unknown) =>
    one !== null && typeof one === 'object' && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );
const same = (a: unknown, b: unknown) => text(a) === text(b);

/** The time of a change nobody timed: the device's copy of a layout the account no longer has at all. */
const UNTIMED = new Date(0).toISOString();

/** Identity's refusals of a list holding more layouts than the account may keep. */
const OVER_CAP: ReadonlySet<string> = new Set(['identity.desk_layout_cap_exceeded', 'identity.desk_layout_cap_unset']);

/** The account's list with this device's changes in it. Run again on a newer list, it gives the same change there. */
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

/**
 * A preset as it ships: its name, its panels where they were and its tables as they ship. The markets and
 * intervals it shows are no arrangement.
 */
function untouched({ name, desk }: PerpLayout, names: Record<DeskPerpPresetId, string>, presets: readonly DeskPerpPresetId[]): boolean {
  const preset = presets.find((one) => one === desk.preset);
  if (!preset || name !== names[preset]) return false;
  const arranged = (one: DeskWorkspaceV2) => [
    one.panels.map((panel) => [panel.id, panel.type, panel.grid, panel.settings.tables ?? null]),
    one.links?.members,
  ];
  return same(arranged(desk), arranged(DESK_PERP_PRESETS[preset]));
}

export interface LayoutsView {
  /** Null: nothing is kept anywhere, so the desk shows its first layouts. */
  layouts: PerpLayouts | null;
  /** The market the shown layout was left on when the desk opened; a symbol in the address wins over it. */
  opening: string | null;
  /** The account's layouts are being read: the desk is not drawn yet. */
  waiting: boolean;
  /** This browser refused to keep the layouts. */
  unkept: boolean;
  /** The account's copy could not be read, or refused the last change with this code. */
  problem: null | { kind: 'unread' } | { kind: 'unsaved'; code: string };
  /** Layouts the account keeps that this desk can't draw (a newer desk's), left out of the tabs and kept. */
  hidden: number;
  /**
   * The layout the account's copy put in the place of the one on screen, by its id, and the id its panels were drawn under:
   * drawn under it still, they keep what the person has open in them (a tab, a half-typed order change).
   */
  drawnAs: Readonly<Record<string, string>>;
}

export interface LayoutsBook {
  start(): void;
  stop(): void;
  subscribe(listener: () => void): () => void;
  view(): LayoutsView;
  /** The layouts a person with none starts with, under ids no other device of theirs gives its own. */
  firstOf(layouts: PerpLayouts, at?: number): PerpLayouts;
  /** A change to the layouts; `first` are the ones shown while nothing is kept. */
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
  now = Date.now,
}: {
  userId: string | null;
  /** The account's record; null signed out. */
  io: RecordIo<DeskLayoutsValue> | null;
  storage: () => Pick<Storage, 'getItem' | 'setItem'>;
  names: Record<DeskPerpPresetId, string>;
  /** The interval and range this device shows the chart panel with this id at, for a layout that names none. */
  chartSettings: (panelId: string) => DeskWorkspaceV2['panels'][number]['settings'];
  /** Which desk's list: the perp desk's unless named. */
  list?: LayoutsList;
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

  const readOwn = (): DeviceCopy | null => {
    const raw = get(key);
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
      storage().setItem(key, JSON.stringify(userId ? { layouts, active, pending } : { layouts, active }));
      return true;
    } catch {
      view = { ...view, unkept: true };
      return false;
    }
  };
  const open = () => {
    clearTimeout(opening);
    if (view.waiting) show({ waiting: false, opening: market() });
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
      if (!io) return;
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
      if (!userId) copy = { layouts: next.layouts.map(withCharts), active: next.active, pending: {} };
      else {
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
      keep();
      show({});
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

/** `presets`: the desk's own presets, the ones its frame offers. */
export type LayoutsDesk = LayoutsView & { book: LayoutsBook; presets: readonly DeskPerpPresetId[] };

/**
 * The layouts of whoever is signed in (or of this device), kept running while the desk is on screen. What one person's
 * layouts still had to save is never sent once another is signed in.
 */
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
      names: session.current.names,
      chartSettings,
      list,
    });
  }, [userId, chartSettings, list]);
  useRunning(book);
  const view = useSyncExternalStore(book.subscribe, book.view, book.view);
  return { ...view, waiting: view.waiting || (restoring && !restoreFailed), book, presets: LAYOUT_LISTS[list].presets };
}

/** The layouts, read once by the desk's screen (which opens the desk on their market) and drawn by its frame. */
const LayoutsContext = createContext<LayoutsDesk | null>(null);
export const PerpLayoutsProvider = LayoutsContext.Provider;
export function useLayoutsDesk(): LayoutsDesk {
  const desk = useContext(LayoutsContext);
  if (!desk) throw new Error('useLayoutsDesk outside PerpLayoutsProvider');
  return desk;
}
