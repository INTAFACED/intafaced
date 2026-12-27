import { UI_ACTIVE_PROFILE_PATTERN, UI_DISPLAY_CURRENCIES } from '@intafaced/contracts/ui-view-preferences';
import { setDisplayLocale } from '@intafaced/i18n/display';
import { canonicalUiLocale, type UiLocale } from './locale';
import { NEW_YORK, setShownZone, validTimeZone } from './time';

// This runs before the first picture of every page, so it is plain code: building and warming up a zod form here held a slow phone up.

/** What is taken when nothing is kept, and how a kept value is read: `undefined` refuses it, and with it everything that is kept. */
type Field<T> = { usual: T; read: (kept: unknown) => T | undefined };
const field = <T>(usual: T, read: Field<T>['read']): Field<T> => ({ usual, read });
/** A broken value here falls back alone, and the others stay. */
const lenient = <T>({ usual, read }: Field<T>): Field<T> => ({ usual, read: (kept) => read(kept) ?? usual });
const yesNo = (usual: boolean): Field<boolean> => field(usual, (kept) => (typeof kept === 'boolean' ? kept : undefined));
const oneOf = <const T extends string>(usual: NoInfer<T>, all: readonly T[]): Field<T> =>
  field<T>(usual, (kept) => all.find((one) => one === kept));

const ZONE_NAME = /^[A-Za-z_+-]+(?:\/[A-Za-z0-9_+-]+)*$/;
const SIZE = /^\d+(\.\d{1,18})?$/;
const isSize = (kept: unknown): kept is string => typeof kept === 'string' && SIZE.test(kept);

const fields = {
  theme: oneOf('dark', ['dark', 'light', 'system']),
  language: field<UiLocale>('en', canonicalUiLocale),
  hideBalances: yesNo(false),
  accessibleColours: yesNo(false),
  soundLoading: yesNo(true),
  soundTrading: yesNo(false),
  alertSound: lenient(oneOf('chime', ['chime', 'bell', 'rise', 'low', 'off'])),
  deskKeys: yesNo(true),
  displayCurrency: oneOf('USD', UI_DISPLAY_CURRENCIES),
  phoneChart: oneOf('top', ['top', 'bottom', 'hidden']),
  upColor: oneOf('green', ['green', 'red']),
  timeZone: oneOf('device', ['UTC', 'UTC+8', 'device']),
  timeZoneChosen: yesNo(false),
  dailyStart: oneOf('nativeUTC', ['nativeUTC', 'utc8', 'zoned']),
  dailyZone: field<string>(NEW_YORK, (kept) =>
    typeof kept === 'string' && kept.length <= 100 && ZONE_NAME.test(kept.trim()) ? (validTimeZone(kept) ?? undefined) : undefined,
  ),
  showOrders: yesNo(true),
  showFills: yesNo(false),
  confirmSend: yesNo(true),
  confirmCancel: yesNo(true),
  resetSizeOnSubmit: yesNo(true),
  quickSizes: lenient(
    field<string[]>([], (kept) => (Array.isArray(kept) && kept.length <= 6 && kept.every(isSize) ? [...kept] : undefined)),
  ),
  favoritesView: oneOf('list', ['list', 'cards']),
  activeProfile: lenient(
    field<string>('personal', (kept) => (typeof kept === 'string' && UI_ACTIVE_PROFILE_PATTERN.test(kept) ? kept : undefined)),
  ),
};
export type Preferences = { [Name in keyof typeof fields]: (typeof fields)[Name]['usual'] };

/** Everything that is kept, with the usual value where something is missing. `undefined` when it can't be taken. */
function readPreferences(kept: unknown): Preferences | undefined {
  if (typeof kept !== 'object' || kept === null || Array.isArray(kept)) return undefined;
  const read: Record<string, unknown> = {};
  for (const [name, { usual, read: check }] of Object.entries<Field<unknown>>(fields)) {
    const value = (kept as Record<string, unknown>)[name];
    const taken = value === undefined ? usual : check(value);
    if (taken === undefined) return undefined;
    read[name] = taken;
  }
  const all = read as Preferences;
  return all.timeZoneChosen ? all : { ...all, timeZone: 'device' };
}

const key = 'intafaced.customer.view.v1';
const usual = Object.fromEntries(Object.entries(fields).map(([name, one]) => [name, one.usual])) as Preferences;
let snapshot: Preferences = usual;
try {
  const saved = localStorage.getItem(key);
  if (saved) snapshot = readPreferences(JSON.parse(saved)) ?? usual;
} catch {}
setDisplayLocale(snapshot.language);
setShownZone(snapshot.timeZone);
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== key && event.key !== null) return;
    let next: Preferences | undefined;
    try {
      if (event.storageArea !== localStorage) return;
      const saved = localStorage.getItem(key);
      next = saved === null ? usual : readPreferences(JSON.parse(saved));
    } catch {
      return;
    }
    if (next === undefined) return;
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
    snapshot = next;
    setDisplayLocale(snapshot.language);
    setShownZone(snapshot.timeZone);
  });
}
export type PreferencePersistence = 'device' | 'visit';
export function savePreferences(patch: Partial<Preferences>, _options?: { remote?: boolean }): PreferencePersistence {
  const next = readPreferences({ ...snapshot, ...patch, ...(patch.timeZone !== undefined ? { timeZoneChosen: true } : {}) });
  if (next === undefined) throw new TypeError('A setting has a value that is not allowed');
  snapshot = next;
  setDisplayLocale(snapshot.language);
  setShownZone(snapshot.timeZone);
  let persistence: PreferencePersistence = 'visit';
  try {
    const raw = JSON.stringify(snapshot);
    localStorage.setItem(key, raw);
    if (localStorage.getItem(key) === raw) persistence = 'device';
  } catch {}
  return persistence;
}
export function currentPreferences() {
  return snapshot;
}
