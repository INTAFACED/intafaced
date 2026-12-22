import { createContext, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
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
import { CONFLICT, type RecordIo } from '../../../watchlists';
import { useRunning } from '../../../../shared/running';
import { DESK_LAYOUTS_RECORD } from '../desk/saved-layouts';
import { layoutOf } from './places';
import { drawable, freeId, freeName, leftOn, withCurrentPreset, withSettings, type PerpLayout, type PerpLayouts } from './layouts';
import { chosenIcon, contentOf, inOrder, marketsOf, mergeLayout, same, withMarkets, type LayoutContent } from './layouts-book-merge';
import {
  asideText,
  browserWindow,
  LONE_WINDOW,
  NOTHING_UNSENT,
  readAside,
  readDeviceLayouts,
  readUnsent,
  readWindowMemory,
  type BookWindow,
  type BrowserStore,
  type DeviceCopy,
  type Pending,
  type SetAside,
  type WindowMemory,
} from './layouts-book-device';

export type { SetAside } from './layouts-book-device';

export const LAYOUTS_KEY = 'intafaced.trade.perps.layouts';
export const SPOT_LAYOUTS_KEY = 'intafaced.trade.spot.layouts';

const LAYOUT_LISTS = {
  perps: { field: 'perps', key: LAYOUTS_KEY, presets: DESK_PERP_PRESET_IDS },
  spot: { field: 'spot', key: SPOT_LAYOUTS_KEY, presets: DESK_SPOT_PRESET_IDS },
} as const satisfies Record<string, { field: keyof DeskLayoutsValue; key: string; presets: readonly DeskPerpPresetId[] }>;
export type LayoutsList = keyof typeof LAYOUT_LISTS;
const SETTLE_MS = 500;
export const OPEN_WAIT_MS = 3_000;
export const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000] as const;
const REREAD_AFTER_MS = 5_000;
const OTHER_WINDOW_SAVES_MS = 10_000;
const CROSSED_WRITES_MS = 500;
const SAVE_ROUNDS = 3;
const STEPS_MOST = 100;

const UNTIMED = new Date(0).toISOString();

const OVER_CAP: ReadonlySet<string> = new Set(['identity.desk_layout_cap_exceeded', 'identity.desk_layout_cap_unset']);
const NOT_WORTH_RETRYING: ReadonlySet<string> = new Set([
  ...OVER_CAP,
  'identity.preferences_value_invalid',
  'identity.preferences_value_too_large',
  'auth.required',
]);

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
  return { layouts: copy.order ? inOrder(kept, copy.order.ids) : kept, active };
}

function untouched({ name, desk }: PerpLayout, names: Record<DeskPerpPresetId, string>, presets: readonly DeskPerpPresetId[]): boolean {
  const preset = shippedPresetOf(desk, presets);
  return preset !== null && name === names[preset] && chosenIcon(desk) === null;
}

export type LayoutsNotice = { kind: 'deleted' | 'deleted-elsewhere' | 'replaced'; id: string; name: string } | { kind: 'full' };

interface LayoutsView {
  layouts: PerpLayouts | null;
  opening: string | null;
  waiting: boolean;
  unkept: boolean;
  problem: null | { kind: 'unread' } | { kind: 'unsaved'; code: string };
  hidden: number;
  drawnAs: Readonly<Record<string, string>>;
  notice: LayoutsNotice | null;
  aside: readonly SetAside[];
}

export const retriesByItself = (problem: NonNullable<LayoutsView['problem']>) =>
  problem.kind === 'unread' || !NOT_WORTH_RETRYING.has(problem.code);

export interface LayoutsBook {
  start(): void;
  stop(): void;
  subscribe(listener: () => void): () => void;
  view(): LayoutsView;
  firstOf(layouts: PerpLayouts, at?: number): PerpLayouts;
  change(update: (held: PerpLayouts) => PerpLayouts, first: PerpLayouts): void;
  bringBack(id: string, at?: string): void;
  dismiss(): void;
  retry(): void;
}

interface AccountCopy {
  version: number;
  value: DeskLayoutsValue;
}

interface Step {
  id: string;
  before: PerpLayout | null;
  after: PerpLayout | null;
  change: Pending[string] | null;
  until: number;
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
  here = LONE_WINDOW,
}: {
  userId: string | null;
  io: RecordIo<DeskLayoutsValue> | null;
  storage: () => BrowserStore;
  names: Record<DeskPerpPresetId, string>;
  chartSettings: (panelId: string) => DeskWorkspaceV2['panels'][number]['settings'];
  list?: LayoutsList;
  requestedLayout?: string | null;
  now?: () => number;
  here?: BookWindow;
}): LayoutsBook {
  const { field, key: deviceKey, presets } = LAYOUT_LISTS[list];
  const listOf = (value: DeskLayoutsValue): DeskPerpsValue | undefined => value[field];
  const isUntouched = (one: PerpLayout) => untouched(one, names, presets);
  const joinedKey = `${deviceKey}.joined`;
  const key = userId ? `${deviceKey}:${userId}` : deviceKey;
  const asideKey = `${key}.aside`;
  const windowKey = `${key}.window`;
  const get = (from: string) => {
    try {
      return storage().getItem(from);
    } catch {
      return null;
    }
  };
  const put = (to: string, value: string): boolean => {
    try {
      storage().setItem(to, value);
      return true;
    } catch {
      return false;
    }
  };
  const withCharts = (layout: PerpLayout): PerpLayout => ({
    ...layout,
    desk: layout.desk.panels
      .filter((panel) => panel.type === 'chart' && panel.settings.interval === undefined)
      .reduce((desk, panel) => withSettings(desk, panel.id, chartSettings(panel.id)), layout.desk),
  });
  const own = (id: string, at: number) => `${id.slice(0, 48)}-${at.toString(36)}`;

  let lastRead: string | null = null;
  let unread: unknown[] = [];
  const copyIn = (raw: string | null): DeviceCopy | null => {
    const read = readDeviceLayouts(raw);
    if (read.layouts || lastRead === null) unread = read.unread;
    if (!read.layouts) return null;
    return { ...read.layouts, ...(userId ? readUnsent(raw) : NOTHING_UNSENT) };
  };
  let joining = false;
  const read = (): DeviceCopy | null => {
    const raw = get(key);
    const held = copyIn(raw);
    lastRead = raw;
    if (!userId || get(joinedKey) !== null) return held;
    const device = readDeviceLayouts(get(deviceKey)).layouts;
    if (!device || (device.layouts.length === presets.length && device.layouts.every(isUntouched))) return held;
    joining = true;
    const joined = now();
    const at = new Date(joined).toISOString();
    const joint: DeviceCopy = {
      layouts: [...(held?.layouts ?? [])],
      active: held?.active ?? own(device.active, joined),
      pending: { ...held?.pending },
      bases: { ...held?.bases },
      order: held?.order ?? null,
      version: held?.version ?? 0,
    };
    for (const one of device.layouts) {
      const op = isUntouched(one) ? 'seed' : 'new';
      if (op === 'seed' && held) continue;
      const id = own(one.id, joined);
      joint.layouts.push(withCharts({ ...one, id, name: freeName(joint.layouts, one.name) }));
      joint.pending[id] = { op, at };
    }
    return joint;
  };

  let copy = read();
  const holds = (id: string | null | undefined) => copy !== null && copy.layouts.some((one) => one.id === id);
  const remembered = (() => {
    try {
      return readWindowMemory(here.memory()?.getItem(windowKey) ?? null);
    } catch {
      return null;
    }
  })();
  let written: WindowMemory | null = null;
  let mine: WindowMemory | null = remembered && (requestedLayout ?? remembered.active) === remembered.active ? remembered : null;
  let movedActive = false;
  const requestedNow = (): string | null => {
    if (!copy || !requestedLayout) return null;
    if (holds(requestedLayout)) return requestedLayout;
    const sinceSignIn = (id: string) => id.slice(0, id.lastIndexOf('-')) === requestedLayout;
    return (userId && copy.layouts.find((one) => sinceSignIn(one.id))?.id) || null;
  };
  const showRequested = (): Readonly<Record<string, string>> => {
    const requested = requestedNow();
    if (!copy || !requested || !requestedLayout) return {};
    if (mine?.active !== requested) mine = null;
    if (copy.active !== requested) {
      copy = { ...copy, active: requested };
      movedActive = true;
    }
    return requested === requestedLayout ? {} : { [requested]: requestedLayout };
  };
  const openedAs = showRequested();

  let record: AccountCopy | null = null;
  let readAt = 0;
  let reading: Promise<AccountCopy | null> | null = null;
  let running = false;
  let writing = false;
  let askedAgain = false;
  let failures = 0;
  let saving: ReturnType<typeof setTimeout> | undefined;
  let opening: ReturnType<typeof setTimeout> | undefined;
  let quieter: ReturnType<typeof setTimeout> | undefined;
  let steps: Step[] = [];
  const deletedHere = new Set<string>();
  const listeners = new Set<() => void>();
  let stops: (() => void)[] = [];

  let drawn: PerpLayouts | null = null;
  const draw = (): PerpLayouts | null => {
    if (!copy) return null;
    const active = [mine?.active, copy.active].find(holds) ?? copy.layouts[0]!.id;
    const before = new Map(drawn?.layouts.map((one) => [one.id, one]));
    const layouts = copy.layouts.map((one) => {
      const next = one.id === active && mine?.active === active ? { ...one, desk: withMarkets(one.desk, mine.markets) } : one;
      const last = before.get(one.id);
      return last && same(last, next) ? last : next;
    });
    if (drawn && drawn.active === active && drawn.layouts.length === layouts.length && layouts.every((one, i) => one === drawn!.layouts[i]))
      return drawn;
    drawn = { layouts, active };
    return drawn;
  };
  const market = () => {
    const state = draw();
    return state && leftOn(state);
  };
  const settled = () => copy !== null && !joining && !Object.values(copy.pending).some((change) => change.op === 'seed');
  const opensNow = !io || (settled() && (requestedLayout === null || requestedNow() !== null));
  let view: LayoutsView = {
    layouts: draw(),
    opening: opensNow ? market() : null,
    waiting: !opensNow,
    unkept: false,
    problem: null,
    hidden: userId ? 0 : unread.length,
    drawnAs: openedAs,
    notice: null,
    aside: readAside(get(asideKey), now()),
  };
  let shownBeforeAnyKept: string | null = null;

  const remember = () => {
    if (!drawn) return;
    const shown = drawn.layouts.find((one) => one.id === drawn!.active);
    if (!shown) return;
    const next = { active: shown.id, markets: marketsOf(shown.desk) };
    mine = next;
    if (same(written, next)) return;
    written = next;
    try {
      here.memory()?.setItem(windowKey, JSON.stringify(mine));
    } catch {
      return;
    }
  };
  const show = (next: Partial<LayoutsView>) => {
    view = { ...view, layouts: draw(), ...next };
    if (running) remember();
    for (const listener of listeners) listener();
  };

  const keep = (): boolean => {
    if (!copy) return true;
    const { active, pending, bases, order, version } = copy;
    const layouts = [...copy.layouts, ...unread];
    const raw = JSON.stringify(userId ? { layouts, active, pending, bases, version, ...(order ? { order } : {}) } : { layouts, active });
    const kept = raw === lastRead || put(key, raw) || (put(asideKey, asideText([])) && put(key, raw));
    if (kept) lastRead = raw;
    const onlyHere = !kept && (!userId || Object.keys(pending).length > 0);
    if (view.unkept !== onlyHere) view = { ...view, unkept: onlyHere };
    return kept;
  };

  const setAside = (layout: PerpLayout, why: SetAside['why'], place: number) => {
    const at = new Date(now()).toISOString();
    const list = readAside(get(asideKey), now());
    const aside = [{ layout, why, at, place }, ...list.filter((one) => one.layout.id !== layout.id || !same(one.layout, layout))];
    put(asideKey, asideText(aside));
    view = { ...view, aside };
  };

  const replay = (fresh: DeviceCopy): DeviceCopy => {
    steps = steps.filter((step) => view.unkept || now() < step.until).slice(-STEPS_MOST);
    return steps.reduce((held, { id, before, after, change }) => {
      const at = held.layouts.findIndex((one) => one.id === id);
      const known = held.pending[id];
      if (known && change && Date.parse(known.at) >= Date.parse(change.at)) return held;
      const pending = change ? { ...held.pending, [id]: change } : held.pending;
      if (!after)
        return at < 0 || held.layouts.length === 1 ? held : { ...held, layouts: held.layouts.filter((one) => one.id !== id), pending };
      if (at < 0)
        return before ? held : { ...held, layouts: [...held.layouts, { ...after, name: freeName(held.layouts, after.name) }], pending };
      const theirs = held.layouts[at]!;
      const { content, clash } = mergeLayout(before ?? after, after, theirs);
      if (clash || same(content, contentOf(theirs))) return held;
      return { ...held, layouts: held.layouts.map((one) => (one.id === id ? { id, ...content } : one)), pending };
    }, fresh);
  };

  const pull = (): boolean => {
    const raw = get(key);
    if (raw === lastRead || raw === null) return false;
    const fresh = copyIn(raw);
    if (!fresh) return false;
    lastRead = raw;
    const next = replay(fresh);
    copy = next;
    if (next === fresh || keep()) steps = [];
    return true;
  };

  const lostFromView = () => {
    const last = drawn;
    if (!last || !copy || holds(last.active)) return;
    const place = last.layouts.findIndex((one) => one.id === last.active);
    const gone = last.layouts[place]!;
    mine = null;
    if (deletedHere.has(gone.id)) return;
    copy = { ...copy, active: copy.layouts[Math.min(place, copy.layouts.length - 1)]!.id };
    setAside(gone, 'deleted', place);
    view = { ...view, notice: { kind: 'deleted-elsewhere', id: gone.id, name: gone.name } };
  };

  const otherWindowChanged = () => {
    clearTimeout(quieter);
    if (here.busy()) {
      quieter = setTimeout(otherWindowChanged, SETTLE_MS);
      return;
    }
    const { notice } = view;
    if (!pull()) return;
    lostFromView();
    if (draw() !== view.layouts || view.notice !== notice) show({});
    if (copy && Object.keys(copy.pending).length > 0 && saving === undefined) later(OTHER_WINDOW_SAVES_MS);
  };

  const open = () => {
    clearTimeout(opening);
    if (!view.waiting) return;
    view = { ...view, drawnAs: { ...view.drawnAs, ...showRequested() } };
    if (movedActive) keep();
    if (movedActive && record) later();
    view = { ...view, waiting: false };
    show({ opening: market() });
  };

  const followStored = () => {
    const stored = record ? listOf(record.value) : undefined;
    if (!copy || !stored) return;
    for (const [id, change] of Object.entries(copy.pending)) {
      const base: LayoutContent | undefined = copy.bases[id];
      const theirs: (typeof stored.layouts)[number] | undefined = stored.layouts.find((one) => one.id === id);
      const place: number = copy.layouts.findIndex((one) => one.id === id);
      const ours: PerpLayout | undefined = copy.layouts[place];
      if (change.op !== 'edit' || !base || !theirs || !ours || same(contentOf(theirs), base)) continue;
      const theirsIsNewer = Date.parse(theirs.savedAt) > Date.parse(change.at);
      const { content, clash }: ReturnType<typeof mergeLayout> = theirsIsNewer
        ? mergeLayout(base, theirs, ours)
        : mergeLayout(base, ours, theirs);
      if (clash) {
        const older: LayoutContent = theirsIsNewer ? ours : theirs;
        setAside({ id, ...contentOf(older) }, 'replaced', place);
        view = { ...view, notice: { kind: 'replaced', id, name: older.name } };
      }
      const pending: Pending = { ...copy.pending };
      const bases: DeviceCopy['bases'] = { ...copy.bases };
      if (same(content, contentOf(theirs))) {
        delete pending[id];
        delete bases[id];
      } else {
        pending[id] = { op: 'edit', at: new Date(Math.max(Date.parse(change.at), Date.parse(theirs.savedAt) + 1)).toISOString() };
        bases[id] = contentOf(theirs);
      }
      copy = { ...copy, layouts: copy.layouts.map((one): PerpLayout => (one.id === id ? { id, ...content } : one)), pending, bases };
    }
  };

  const adopt = (sent: Pick<DeviceCopy, 'pending' | 'order'>) => {
    pull();
    const stored = record ? listOf(record.value) : undefined;
    if (!copy && !stored) return;
    const held: DeviceCopy = copy ?? { layouts: [], active: stored?.active ?? '', ...NOTHING_UNSENT };
    const isIn = (id: string) => stored?.layouts.some((one) => one.id === id) ?? false;
    const pending: Pending = {};
    const bases: DeviceCopy['bases'] = {};
    for (const [id, change] of Object.entries(held.pending)) {
      const was = sent.pending[id];
      if (was && was.at === change.at && was.op === change.op) continue;
      const kept = was && isIn(id) ? stored!.layouts.find((one) => one.id === id) : undefined;
      pending[id] = kept && change.op !== 'gone' ? { op: 'edit', at: change.at } : change;
      const base = kept ? contentOf(kept) : held.bases[id];
      if (base) bases[id] = base;
    }
    const order = held.order && held.order.at !== sent.order?.at ? held.order : null;
    const version = record?.version ?? 0;
    if (held.version > version) {
      copy = { ...held, pending, bases, order };
      keep();
      return;
    }
    const merged = mergeLayouts(stored, { ...held, pending, order });
    const layouts = merged.layouts
      .map((one) => ({ ...one, desk: withCurrentPreset(one.desk) }))
      .filter((one) => drawable(one.desk))
      .map(({ id, name, desk }) => ({ id, name, desk }));
    view = { ...view, hidden: merged.layouts.length - layouts.length };
    if (layouts.length === 0) return;
    const has = (id: string | null | undefined) => layouts.some((one) => one.id === id);
    const before = copy ? (drawn?.active ?? copy.active) : shownBeforeAnyKept;
    for (const one of held.layouts) {
      if (held.pending[one.id]?.op !== 'edit' || has(one.id) || isIn(one.id)) continue;
      setAside(one, 'deleted', held.layouts.indexOf(one));
      view = { ...view, notice: { kind: 'deleted-elsewhere', id: one.id, name: one.name } };
      deletedHere.add(one.id);
    }
    if (before !== null && copy && !has(before) && ['seed', 'new'].includes(held.pending[before]?.op ?? '')) deletedHere.add(before);
    copy = { layouts, active: has(merged.active) ? merged.active! : layouts[0]!.id, pending, bases, order, version };
    unread = unread.filter((one) => !isIn(String((one as { id?: unknown } | null)?.id)));
    lostFromView();
    const shown = [mine?.active, copy.active].find(has)!;
    if (before !== null && !has(before)) view = { ...view, drawnAs: { [shown]: view.drawnAs[before] ?? before } };
    keep();
  };

  const readAccount = async (): Promise<AccountCopy | null> => {
    const found = await io!.read().catch(() => null);
    readAt = now();
    reading = null;
    if (!found) return null;
    if (!record || found.version >= record.version) record = { version: found.version, value: found.value ?? EMPTY_DESK_LAYOUTS };
    return record;
  };
  const latest = () => (reading ??= readAccount());
  const behindDevice = () => record === null || (copy !== null && record.version < copy.version);
  const caughtUp = async (): Promise<AccountCopy | null> => {
    const found = await latest();
    if (!found || !behindDevice()) return found;
    record = null;
    const again = await latest();
    if (again && copy && again.version < copy.version) copy = { ...copy, version: again.version };
    return again;
  };

  type Sent = Pick<DeviceCopy, 'pending' | 'order'>;
  const send = async (goes: (change: Pending[string]) => boolean): Promise<{ problem: LayoutsView['problem']; sent: Sent }> => {
    let sent: Sent = { pending: {}, order: null };
    let code: string = CONFLICT;
    for (let round = 0; round < SAVE_ROUNDS; round += 1) {
      followStored();
      const { version, value } = record!;
      sent = { pending: Object.fromEntries(Object.entries(copy!.pending).filter(([, change]) => goes(change))), order: copy!.order };
      const next = mergeLayouts(listOf(value), { ...copy!, ...sent });
      if (same(next, listOf(value))) return { problem: null, sent };
      const reply = await io!.write({ ...value, [field]: next }, version);
      if (reply.ok) {
        record = { version: reply.version, value: reply.value ?? EMPTY_DESK_LAYOUTS };
        return { problem: null, sent };
      }
      code = reply.code;
      if ((code !== CONFLICT && code !== REPLY_UNKNOWN) || !(await latest())) break;
    }
    return { problem: { kind: 'unsaved', code }, sent };
  };

  const tryAgainLater = (problem: LayoutsView['problem']) => {
    if (!problem) {
      failures = 0;
      return;
    }
    if (!running || !retriesByItself(problem)) return;
    later(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
    failures += 1;
  };

  const save = async () => {
    clearTimeout(saving);
    saving = undefined;
    if (!io || !copy) return;
    if (writing) {
      askedAgain = true;
      return;
    }
    writing = true;
    askedAgain = false;
    pull();
    let saved: Sent | null = null;
    let problem: LayoutsView['problem'];
    try {
      if (behindDevice() && !(await caughtUp())) problem = { kind: 'unread' };
      else {
        const whole = await send(() => true);
        problem = whole.problem;
        if (!problem) saved = whole.sent;
        else if (problem.kind === 'unsaved' && OVER_CAP.has(problem.code)) {
          const withoutNew = await send((change) => change.op !== 'new');
          if (!withoutNew.problem) saved = withoutNew.sent;
          else if (withoutNew.problem.kind !== 'unsaved' || !OVER_CAP.has(withoutNew.problem.code)) problem = withoutNew.problem;
        }
      }
    } catch {
      problem = { kind: 'unsaved', code: REPLY_UNKNOWN };
    }
    writing = false;
    if (saved) adopt(saved);
    if (view.unkept && Object.keys(copy.pending).length === 0) view = { ...view, unkept: false };
    if (!problem) movedActive = false;
    show({ problem });
    tryAgainLater(problem);
    if (askedAgain) later();
  };
  function later(ms = running ? SETTLE_MS : 0) {
    clearTimeout(saving);
    if (!io) return;
    saving = setTimeout(() => {
      saving = undefined;
      void (record && copy ? save() : load());
    }, ms);
  }

  const unsent = () => copy !== null && (Object.keys(copy.pending).length > 0 || copy.order !== null);
  const load = async () => {
    const found = await caughtUp();
    if (found) {
      followStored();
      adopt({ pending: {}, order: null });
    }
    show({ problem: found ? null : { kind: 'unread' } });
    open();
    tryAgainLater(found ? null : { kind: 'unread' });
    if (found && (unsent() || movedActive)) await save();
  };

  const cameBack = async () => {
    if (!io || !running || writing) return;
    if (view.problem && retriesByItself(view.problem)) return void (record ? save() : load());
    if (here.busy() || now() - readAt < REREAD_AFTER_MS) return;
    readAt = now();
    const found = await caughtUp();
    pull();
    if (!found || writing || here.busy() || (copy && found.version <= copy.version)) return;
    followStored();
    adopt({ pending: {}, order: null });
    show({});
    if (unsent()) later();
  };

  const moment = (id: string) => {
    const known = (record && listOf(record.value))?.layouts.find((one) => one.id === id)?.savedAt;
    const queued = copy?.pending[id]?.at;
    const after = Math.max(...[known, queued].map((at) => (at ? Date.parse(at) + 1 : 0)));
    return new Date(Math.max(now(), after)).toISOString();
  };

  const begin = (first: PerpLayouts): DeviceCopy => ({
    layouts: userId ? first.layouts : first.layouts.map(withCharts),
    active: first.active,
    pending: userId ? Object.fromEntries(first.layouts.map(({ id }) => [id, { op: 'seed' as const, at: moment(id) }])) : {},
    bases: {},
    order: null,
    version: 0,
  });

  const mark = (target: DeviceCopy, id: string, op: Pending[string]['op'], before: PerpLayout | null, after: PerpLayout | null) => {
    const change = userId ? { op, at: moment(id) } : null;
    if (change) target.pending[id] = change;
    steps.push({ id, before, after, change, until: now() + CROSSED_WRITES_MS });
  };

  const freshId = (target: DeviceCopy, one: PerpLayout) => {
    const taken = (id: string) => target.layouts.some((other) => other.id === id);
    if (!userId) return taken(one.id) ? freeId(target) : one.id;
    let at = now();
    while (taken(own(one.id, at))) at += 1;
    return own(one.id, at);
  };

  return {
    start() {
      if (running) return;
      running = true;
      stops = [
        here.onOtherWindow((changed) => {
          if (changed === key) otherWindowChanged();
          else if (changed === asideKey) show({ aside: readAside(get(asideKey), now()) });
        }),
        here.onReturn(() => void cameBack()),
        here.onLeave(() => {
          if (saving !== undefined && !writing) void save();
        }),
      ];
      if (!view.waiting) remember();
      if (!io) {
        if (movedActive && get(key) === lastRead && !keep()) show({});
        return;
      }
      if (joining && keep() && !put(joinedKey, '1')) view = { ...view, unkept: true };
      joining = false;
      if (!record) {
        opening = setTimeout(open, OPEN_WAIT_MS);
        void load();
      }
    },
    stop() {
      running = false;
      stops.forEach((stop) => stop());
      stops = [];
      clearTimeout(opening);
      clearTimeout(quieter);
      if (unsent()) later();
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
      const held = view.layouts ?? first;
      const next = update(held);
      if (next === held) return;
      pull();
      const started = copy ?? begin(first);
      const target: DeviceCopy = { ...started, pending: { ...started.pending }, bases: { ...started.bases } };
      const ids = new Map<string, string>();
      const idOf = (one: PerpLayout) => {
        const known =
          target.layouts.find((other) => other.id === one.id) ??
          (view.layouts ? undefined : target.layouts.find((other) => other.name === one.name && other.desk.preset === one.desk.preset));
        return known?.id ?? null;
      };
      let notice: LayoutsNotice | null = null;
      for (const one of next.layouts) {
        const before = held.layouts.find((other) => other.id === one.id);
        if (!before) continue;
        const id = idOf(before);
        if (id) ids.set(one.id, id);
        if (before === one || same(before, one)) continue;
        const place = target.layouts.findIndex((other) => other.id === id);
        const theirs = target.layouts[place];
        if (!id || !theirs) {
          setAside(one, 'deleted', held.layouts.indexOf(before));
          notice = { kind: 'deleted-elsewhere', id: one.id, name: one.name };
          continue;
        }
        const { content, clash } = mergeLayout(before, one, theirs);
        if (clash) {
          setAside(theirs, 'replaced', place);
          notice = { kind: 'replaced', id, name: theirs.name };
        }
        const others = target.layouts.filter((other) => other.id !== id);
        const changed = withCharts({ id, name: freeName(others, content.name), desk: content.desk });
        if (same(changed, theirs)) continue;
        const op = target.pending[id]?.op;
        if (userId && op === undefined) target.bases[id] = contentOf(theirs);
        target.layouts = target.layouts.map((other) => (other.id === id ? changed : other));
        mark(target, id, op === 'seed' && isUntouched(changed) ? 'seed' : op === 'seed' || op === 'new' ? 'new' : 'edit', theirs, changed);
      }
      for (const before of held.layouts) {
        if (next.layouts.some((one) => one.id === before.id)) continue;
        const id = idOf(before);
        const place = target.layouts.findIndex((one) => one.id === id);
        const gone = target.layouts[place];
        if (!id || !gone || target.layouts.length === 1) continue;
        target.layouts = target.layouts.filter((one) => one.id !== id);
        delete target.bases[id];
        mark(target, id, 'gone', gone, null);
        deletedHere.add(id);
        setAside(gone, 'deleted', place);
        notice = { kind: 'deleted', id, name: gone.name };
      }
      next.layouts.forEach((one, at) => {
        if (held.layouts.some((other) => other.id === one.id)) return;
        if (target.layouts.length >= DESK_LAYOUTS_HARD_MAX) {
          notice = { kind: 'full' };
          return;
        }
        const id = freshId(target, one);
        ids.set(one.id, id);
        const added = withCharts({ id, name: freeName(target.layouts, one.name), desk: one.desk });
        const previous = at === next.layouts.length - 1 ? undefined : ids.get(next.layouts[at - 1]?.id ?? '');
        const place =
          at === next.layouts.length - 1 ? target.layouts.length : target.layouts.findIndex((other) => other.id === previous) + 1;
        target.layouts = target.layouts.toSpliced(place, 0, added);
        mark(target, id, 'new', null, added);
      });
      const wanted = next.layouts.flatMap((one) => ids.get(one.id) ?? []);
      const placed = target.layouts.filter((one) => wanted.includes(one.id)).map((one) => one.id);
      const appended = next.layouts.at(-1);
      const inserted = next.layouts.some((one) => one !== appended && !held.layouts.some((other) => other.id === one.id));
      if (inserted || !same(wanted, placed)) {
        target.layouts = inOrder(target.layouts, wanted);
        if (userId)
          target.order = {
            ids: target.layouts.map((one) => one.id),
            at: new Date(Math.max(now(), started.order ? Date.parse(started.order.at) + 1 : 0)).toISOString(),
          };
      }
      const active = [ids.get(next.active), ids.get(held.active), started.active].find((id) => target.layouts.some((one) => one.id === id));
      target.active = active ?? target.layouts[0]!.id;
      copy = target;
      const shown = next.layouts.find((one) => ids.get(one.id) === target.active);
      mine = shown ? { active: target.active, markets: marketsOf(shown.desk) } : null;
      if (!view.layouts && !target.layouts.some((one) => one.id === first.active) && ids.get(first.active))
        view = { ...view, drawnAs: { ...view.drawnAs, [ids.get(first.active)!]: first.active } };
      keep();
      show(notice ? { notice } : {});
      later();
    },
    bringBack(id, at) {
      const from = readAside(get(asideKey), now());
      const found = [...from, ...view.aside].find((one) => one.layout.id === id && (at === undefined || one.at === at));
      if (!found || !view.layouts) return;
      pull();
      if (!copy) return;
      if (copy.layouts.length >= DESK_LAYOUTS_HARD_MAX) return show({ notice: { kind: 'full' } });
      const target: DeviceCopy = { ...copy, pending: { ...copy.pending }, bases: { ...copy.bases } };
      const back = {
        ...found.layout,
        id: holds(id) ? freshId(target, found.layout) : id,
        name: freeName(target.layouts, found.layout.name),
      };
      target.layouts = target.layouts.toSpliced(found.why === 'replaced' ? found.place + 1 : found.place, 0, back);
      target.active = back.id;
      delete target.bases[back.id];
      mark(target, back.id, 'new', null, back);
      if (userId) target.order = { ids: target.layouts.map((one) => one.id), at: moment(back.id) };
      deletedHere.delete(id);
      copy = target;
      mine = { active: back.id, markets: marketsOf(back.desk) };
      const aside = from.filter((one) => one.layout.id !== id || one.at !== found.at);
      put(asideKey, asideText(aside));
      keep();
      show({ aside, notice: null });
      later();
    },
    dismiss: () => show({ notice: null }),
    retry() {
      failures = 0;
      void (record ? save() : load());
    },
  };
}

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
    const current = () => session.current.userId === userId;
    return createLayoutsBook({
      userId,
      io: io && {
        read: async () => (current() ? io.read() : null),
        write: async (value, ifVersion) => (current() ? io.write(value, ifVersion) : { ok: false, code: 'auth.required' }),
      },
      storage: () => localStorage,
      requestedLayout: typeof location === 'undefined' ? null : layoutOf(location.search),
      names: session.current.names,
      chartSettings,
      list,
      here: browserWindow(),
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
