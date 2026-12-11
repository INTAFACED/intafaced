import { z } from 'zod';

export const PREFERENCE_LEVELS = ['server', 'organisation', 'team', 'person'] as const;
export type PreferenceLevel = (typeof PREFERENCE_LEVELS)[number];
export const WRITABLE_PREFERENCE_LEVELS = ['organisation', 'person'] as const;
export type WritablePreferenceLevel = (typeof WRITABLE_PREFERENCE_LEVELS)[number];

export const PREFERENCE_KEYS = ['theme', 'homePage', 'timeZone', 'weekStart'] as const;
export type PreferenceKey = (typeof PREFERENCE_KEYS)[number];

export const CONSOLE_THEMES = ['dark'] as const;
export const WEEK_STARTS = ['monday', 'saturday', 'sunday'] as const;

export const PREFERENCE_INVALID = 'ops.preference_invalid' as const;
export const PREFERENCES_TEAM_UNASSIGNED = 'ops.preferences_team_unassigned' as const;
export const PREFERENCES_STORAGE_UNCONFIGURED = 'ops.preferences_storage_unconfigured' as const;
export const PREFERENCES_STALE = 'ops.preferences_stale' as const;

export const CONSOLE_HOME_PAGE = /^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/;

export function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const preferenceValuesSchema = z.object({
  theme: z.enum(CONSOLE_THEMES).nullable(),
  homePage: z.string().regex(CONSOLE_HOME_PAGE).max(200).nullable(),
  timeZone: z.string().refine(isTimeZone, 'not a time zone').nullable(),
  weekStart: z.enum(WEEK_STARTS).nullable(),
});
export type PreferenceValues = z.infer<typeof preferenceValuesSchema>;
export type ResolvedPreferences = { readonly [K in PreferenceKey]: NonNullable<PreferenceValues[K]> };

export const SERVER_PREFERENCES: ResolvedPreferences = { theme: 'dark', homePage: '/crm', timeZone: 'UTC', weekStart: 'monday' };

export const UNSET_PREFERENCES: PreferenceValues = { theme: null, homePage: null, timeZone: null, weekStart: null };

const iso = z.string().datetime({ offset: true });

const storedLevelSchema = z.object({
  values: preferenceValuesSchema,
  revision: z.number().int().nonnegative(),
  updatedAt: iso.nullable(),
  updatedBy: z.string().nullable(),
});

export const preferencesSchema = z.object({
  personId: z.string(),
  levels: z.object({
    server: z.object({ values: preferenceValuesSchema }),
    organisation: storedLevelSchema,
    team: z.object({ values: preferenceValuesSchema, blocker: z.literal(PREFERENCES_TEAM_UNASSIGNED) }),
    person: storedLevelSchema,
  }),
  effective: z.object({
    theme: z.object({ value: z.enum(CONSOLE_THEMES), from: z.enum(PREFERENCE_LEVELS) }),
    homePage: z.object({ value: z.string(), from: z.enum(PREFERENCE_LEVELS) }),
    timeZone: z.object({ value: z.string(), from: z.enum(PREFERENCE_LEVELS) }),
    weekStart: z.object({ value: z.enum(WEEK_STARTS), from: z.enum(PREFERENCE_LEVELS) }),
  }),
  asOf: iso,
});
export type Preferences = z.infer<typeof preferencesSchema>;
export type EffectivePreferences = Preferences['effective'];

export function resolvePreferences(levels: { readonly [L in PreferenceLevel]?: PreferenceValues | null }): EffectivePreferences {
  const order = [...PREFERENCE_LEVELS].reverse();
  const pick = <K extends PreferenceKey>(key: K) => {
    for (const level of order) {
      const value = level === 'server' ? SERVER_PREFERENCES[key] : levels[level]?.[key];
      if (value !== null && value !== undefined) return { value: value as ResolvedPreferences[K], from: level };
    }
    return { value: SERVER_PREFERENCES[key], from: 'server' as const };
  };
  return { theme: pick('theme'), homePage: pick('homePage'), timeZone: pick('timeZone'), weekStart: pick('weekStart') };
}

const loose = z.string().max(200).nullable();
export const preferencesSetInputSchema = z.object({
  level: z.enum(['organisation', 'team', 'person']),
  expectedRevision: z.number().int().nonnegative(),
  values: z.object({ theme: loose, homePage: loose, timeZone: loose, weekStart: loose }),
});
export type PreferencesSetInput = z.infer<typeof preferencesSetInputSchema>;

export function invalidPreferenceKeys(values: PreferencesSetInput['values']): PreferenceKey[] {
  const parsed = preferenceValuesSchema.safeParse(values);
  if (parsed.success) return [];
  return [
    ...new Set(parsed.error.issues.map((i) => i.path[0]).filter((k): k is PreferenceKey => PREFERENCE_KEYS.includes(k as PreferenceKey))),
  ];
}
