// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UI_ACTIVE_PROFILE_PATTERN, UI_DISPLAY_CURRENCIES } from '@intafaced/contracts/ui-view-preferences';
import { z } from 'zod';
import { canonicalUiLocale } from './locale';

const asked = vi.hoisted(() => vi.fn());
vi.mock('@intafaced/i18n/display', async (original) => {
  const real = await original<typeof import('@intafaced/i18n/display')>();
  asked.mockImplementation(real.dateTimeFormatter);
  return { ...real, dateTimeFormatter: asked };
});

const KEY = 'intafaced.customer.view.v1';

/** The browser itself, never our own way of asking it. */
const validTimeZone = (name: string): string | null => {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name.trim() }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
};

/** How the settings were read until December 2026. What people kept with it has to come out the same. */
const ALERT_SOUND_NAMES = ['chime', 'bell', 'rise', 'low', 'off'] as const;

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

const wayBefore = (kept: string | null): unknown => {
  try {
    const read = kept ? schema.safeParse(JSON.parse(kept)) : undefined;
    if (read?.success) return read.data;
  } catch {}
  return schema.parse({});
};

const starts = async (kept: string | null) => {
  localStorage.clear();
  if (kept !== null) localStorage.setItem(KEY, kept);
  vi.resetModules();
  return import('./preferences');
};

const ALL = {
  theme: 'light',
  language: 'de',
  hideBalances: true,
  accessibleColours: true,
  soundLoading: false,
  soundTrading: true,
  alertSound: 'low',
  deskKeys: false,
  displayCurrency: 'EUR',
  phoneChart: 'hidden',
  upColor: 'red',
  timeZone: 'UTC+8',
  timeZoneChosen: true,
  dailyStart: 'zoned',
  dailyZone: 'Asia/Tokyo',
  showOrders: false,
  showFills: true,
  confirmSend: false,
  confirmCancel: false,
  resetSizeOnSubmit: false,
  quickSizes: ['1', '0.25', '100.123456789012345678'],
  favoritesView: 'cards',
  activeProfile: 'business:ab_1-c',
};
const NAMES = Object.keys(ALL) as (keyof typeof ALL)[];

const KEPT: [what: string, kept: string | null][] = [
  ['nothing', null],
  ['an empty text', ''],
  ['text that is not JSON', '{"theme":"light"'],
  ['no form at all', '[]'],
  ['only null', 'null'],
  ['everything', JSON.stringify(ALL)],
  ['an older version, with less and with a field that left', '{"theme":"light","hideBalances":true,"oldField":1}'],
  ['a zone nobody chose', JSON.stringify({ ...ALL, timeZoneChosen: false })],
  // Each field by itself with every kind of value, so that a broken one refuses, or falls back, as it always did.
  ...NAMES.flatMap((name) =>
    [null, true, 0, '', 'nonsense', {}, [], ['1', 'x'], ['0', '1', '2', '3', '4', '5', '6'], ['1.1234567890123456789']].map(
      (value): [string, string] => [`${name}: ${JSON.stringify(value)}`, JSON.stringify({ ...ALL, [name]: value })],
    ),
  ),
  ...['pt-BR', 'PT-br', 'zh', 'xx', ' en '].map((one): [string, string] => [`the language "${one}"`, JSON.stringify({ language: one })]),
  ...[
    'America/New_York',
    ' America/New_York ',
    'america/new_york',
    'Mars/Olympus',
    '+08:00',
    'US/Eastern',
    'Asia/Calcutta',
    'UTC',
    `${' '.repeat(90)}America/New_York`,
  ].map((one): [string, string] => [`the day's zone "${one}"`, JSON.stringify({ ...ALL, dailyZone: one })]),
  ...['personal', 'business:', 'business:a b', `business:${'a'.repeat(65)}`].map((one): [string, string] => [
    `the profile "${one}"`,
    JSON.stringify({ activeProfile: one }),
  ]),
];

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

// Catches: a kept setting that reads differently than when it was kept, such as hidden amounts that show again (#19715); types can't see what lies in a
// browser, and no other test reads a broken or an older one.
it('reads whatever is kept as it always did', async () => {
  for (const [what, kept] of KEPT) {
    const { currentPreferences } = await starts(kept);
    // As text, so that the order in which it is written back counts too.
    expect(JSON.stringify(currentPreferences()), what).toBe(JSON.stringify(wayBefore(kept)));
  }
});

it('takes what another page of the app kept, and leaves out what is broken', async () => {
  const { currentPreferences } = await starts(null);
  const told = (kept: string | null) => {
    if (kept === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, kept);
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, storageArea: localStorage }));
    return currentPreferences();
  };
  expect(told(JSON.stringify(ALL))).toEqual(ALL);
  expect(told('{"theme":"pink"}')).toEqual(ALL);
  expect(told('not JSON')).toEqual(ALL);
  expect(told(null)).toEqual(schema.parse({}));
});

it('keeps what is set, and refuses a value that is not allowed', async () => {
  const { currentPreferences, savePreferences } = await starts(null);
  expect(savePreferences({ hideBalances: true, timeZone: 'UTC' })).toBe('device');
  const kept = { ...schema.parse({}), hideBalances: true, timeZone: 'UTC', timeZoneChosen: true };
  expect(currentPreferences()).toEqual(kept);
  expect(() => savePreferences({ dailyZone: 'Mars/Olympus' })).toThrow();
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(kept);
});

// Catches: the start of every page asking the browser about time zones again, 40 ms on a slow phone (#19715); nothing else counts what a start makes.
it('starts without a date formatter, unless a person chose a zone of their own', async () => {
  // Ours are kept once they are made, so asking for one counts as well as making one.
  const made = vi.spyOn(Intl, 'DateTimeFormat');
  asked.mockClear();
  await starts(null);
  await starts(JSON.stringify({ ...ALL, dailyZone: 'America/New_York' }));
  expect([asked.mock.calls, made.mock.calls]).toEqual([[], []]);
  await starts(JSON.stringify(ALL));
  expect(asked).toHaveBeenCalledWith({ timeZone: 'Asia/Tokyo' }, 'en');
});
