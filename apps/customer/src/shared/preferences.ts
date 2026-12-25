import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import { UI_ACTIVE_PROFILE_PATTERN, UI_DISPLAY_CURRENCIES } from '@intafaced/contracts/ui-view-preferences';
import { setDisplayLocale } from '@intafaced/i18n/display';
import { canonicalUiLocale } from './locale';
import { setShownZone, validTimeZone } from './time';

export const ALERT_SOUND_NAMES = ['chime', 'bell', 'rise', 'low', 'off'] as const;

const fields = z.object({
  theme: z.enum(['dark', 'light', 'system']).default('dark'),
  language: z
    .string()
    .default('en')
    .transform((value, context) => {
      const canonical = canonicalUiLocale(value);
      if (canonical) return canonical;
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Unsupported interface language' });
      return z.NEVER;
    }),
  hideBalances: z.boolean().default(false),
  accessibleColours: z.boolean().default(false),
  soundLoading: z.boolean().default(true),
  soundTrading: z.boolean().default(false),
  alertSound: z.enum(ALERT_SOUND_NAMES).catch('chime').default('chime'),
  deskKeys: z.boolean().default(true),
  displayCurrency: z.enum(UI_DISPLAY_CURRENCIES).default('USD'),
  phoneChart: z.enum(['top', 'bottom', 'hidden']).default('top'),
  upColor: z.enum(['green', 'red']).default('green'),
  timeZone: z.enum(['UTC', 'UTC+8', 'device']).default('device'),
  timeZoneChosen: z.boolean().default(false),
  dailyStart: z.enum(['nativeUTC', 'utc8', 'zoned']).default('nativeUTC'),
  dailyZone: z
    .string()
    .max(100)
    .default('America/New_York')
    .transform((value, context) => {
      const zone = /^[A-Za-z_+-]+(?:\/[A-Za-z0-9_+-]+)*$/.test(value.trim()) ? validTimeZone(value) : null;
      if (zone !== null) return zone;
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Unsupported time zone' });
      return z.NEVER;
    }),
  showOrders: z.boolean().default(true),
  showFills: z.boolean().default(false),
  confirmSend: z.boolean().default(true),
  confirmCancel: z.boolean().default(true),
  resetSizeOnSubmit: z.boolean().default(true),
  quickSizes: z
    .array(z.string().regex(/^\d+(\.\d{1,18})?$/))
    .max(6)
    .default([])
    .catch([]),
  favoritesView: z.enum(['list', 'cards']).default('list'),
  activeProfile: z.string().regex(UI_ACTIVE_PROFILE_PATTERN).catch('personal').default('personal'),
});
const schema = fields.transform((value) => (value.timeZoneChosen ? value : { ...value, timeZone: 'device' as const }));
export type Preferences = z.infer<typeof schema>;
const key = 'intafaced.customer.view.v1';
let snapshot: Preferences = schema.parse({});
try {
  const saved = localStorage.getItem(key);
  if (saved) {
    const parsed = schema.safeParse(JSON.parse(saved));
    if (parsed.success) snapshot = parsed.data;
  }
} catch {}
setDisplayLocale(snapshot.language);
setShownZone(snapshot.timeZone);
const listeners = new Set<() => void>();
let editSeq = 0;
const edited = new Map<keyof Preferences, number>();

let preferenceObservation = 0;

function notifyChanges() {
  for (const notify of [...listeners]) notify();
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== key && event.key !== null) return;
    let next: Preferences;
    try {
      if (event.storageArea !== localStorage) return;
      const saved = localStorage.getItem(key);
      const parsed = schema.safeParse(saved === null ? {} : JSON.parse(saved));
      if (!parsed.success) return;
      next = parsed.data;
    } catch {
      return;
    }
    preferenceObservation++;
    if (JSON.stringify(next) === JSON.stringify(snapshot)) {
      notifyChanges();
      return;
    }
    snapshot = next;
    setDisplayLocale(snapshot.language);
    setShownZone(snapshot.timeZone);
    notifyChanges();
  });
}
const PREFERENCE_FIELDS: readonly (keyof Preferences)[] = [
  'theme',
  'language',
  'hideBalances',
  'accessibleColours',
  'soundLoading',
  'soundTrading',
  'alertSound',
  'deskKeys',
  'displayCurrency',
  'phoneChart',
  'upColor',
  'timeZone',
  'timeZoneChosen',
  'dailyStart',
  'dailyZone',
  'showOrders',
  'showFills',
  'confirmSend',
  'confirmCancel',
  'resetSizeOnSubmit',
  'quickSizes',
  'favoritesView',
  'activeProfile',
];
export type PreferencePersistence = 'device' | 'visit';
export function savePreferences(patch: Partial<Preferences>, options?: { remote?: boolean }): PreferencePersistence {
  const before = snapshot;
  snapshot = schema.parse({ ...snapshot, ...patch, ...(patch.timeZone !== undefined ? { timeZoneChosen: true } : {}) });
  if (!options?.remote) {
    for (const field of PREFERENCE_FIELDS) {
      if (patch[field] !== undefined && snapshot[field] !== before[field]) {
        editSeq += 1;
        edited.set(field, editSeq);
      }
    }
  }
  setDisplayLocale(snapshot.language);
  setShownZone(snapshot.timeZone);
  let persistence: PreferencePersistence = 'visit';
  try {
    const raw = JSON.stringify(snapshot);
    localStorage.setItem(key, raw);
    if (localStorage.getItem(key) === raw) persistence = 'device';
  } catch {}
  notifyChanges();
  return persistence;
}
export function usePreferences() {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    () => snapshot,
    () => snapshot,
  );
}
export function currentPreferences() {
  return snapshot;
}
