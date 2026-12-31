/**
 * What a person arranged for themselves (desks, charts, keys, scans, own words), kept with their account so that it stands on every machine they sign in on.
 *
 * One record is many small parts, each with the time of its last change: one desk at one width of screen, one key, one scan. Two machines that change
 * different parts both keep what they did; of the same part the newest change stands. A part that was taken away says so (`gone`), or an older machine would
 * bring it back.
 */
import { z } from 'zod';
import { jsonValueSchema } from './procedure-strict-schema.js';

/** Three records, so that a change of a key never sends every chart along and one that is full leaves the others alone. */
export const SETUP_DESKS_NAMESPACE = 'trade.desk.layouts' as const;
export const SETUP_CHARTS_NAMESPACE = 'charts.templates' as const;
export const SETUP_SETTINGS_NAMESPACE = 'trade.desk.settings' as const;
export const SETUP_NAMESPACES = [SETUP_DESKS_NAMESPACE, SETUP_CHARTS_NAMESPACE, SETUP_SETTINGS_NAMESPACE] as const;
export type SetupNamespace = (typeof SETUP_NAMESPACES)[number];

/** The name of a part. */
export const SETUP_PART_NAME_MAX = 240;
/** Parts in one record, those that say `gone` too. */
export const SETUP_PARTS_MAX = 3_000;
/** One whole record, in characters of JSON. */
export const SETUP_RECORD_MAX = 400_000;

const at = z.number().int().min(0).max(8_640_000_000_000_000);
export const setupPartSchema = z.union([z.object({ at, is: jsonValueSchema }).strict(), z.object({ at, gone: z.literal(true) }).strict()]);
export type SetupPart = z.infer<typeof setupPartSchema>;
export const setupValueSchema = z.record(z.string().min(1).max(SETUP_PART_NAME_MAX), setupPartSchema);
export type SetupValue = z.infer<typeof setupValueSchema>;

const preferenceOf = <N extends SetupNamespace>(namespace: N) =>
  z.object({ namespace: z.literal(namespace), version: z.number().int(), value: setupValueSchema.nullable() }).strict();
export const setupDesksPreferenceSchema = preferenceOf(SETUP_DESKS_NAMESPACE);
export const setupChartsPreferenceSchema = preferenceOf(SETUP_CHARTS_NAMESPACE);
export const setupSettingsPreferenceSchema = preferenceOf(SETUP_SETTINGS_NAMESPACE);
export const setupPreferenceSchema = z.union([setupDesksPreferenceSchema, setupChartsPreferenceSchema, setupSettingsPreferenceSchema]);
export type SetupPreference = z.infer<typeof setupPreferenceSchema>;

/** Both, one part at a time: the newest change of each stands. At the same moment the one that is kept already stays. */
export function mergeSetup(kept: SetupValue, mine: SetupValue): SetupValue {
  const both = new Map(Object.entries(kept));
  for (const [name, part] of Object.entries(mine)) {
    const there = both.get(name);
    if (!there || part.at > there.at) both.set(name, part);
  }
  return Object.fromEntries(both);
}

/** Why a record can't be kept, or null. */
export function setupTooLarge(value: SetupValue): 'parts' | 'size' | null {
  if (Object.keys(value).length > SETUP_PARTS_MAX) return 'parts';
  return JSON.stringify(value).length > SETUP_RECORD_MAX ? 'size' : null;
}

export interface SetupWrite {
  readonly userId: string;
  readonly namespace: SetupNamespace;
  readonly ifVersion: number;
  readonly value: SetupValue;
}
/** The same write asked twice is one: the key comes from the person, the version it stands on and what is written. */
export function setupRequestId({ userId, namespace, ifVersion, value }: SetupWrite): string {
  const text = JSON.stringify(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  // A record can be large and is written while somebody works: two quick sums of 32 bits, not one of 64.
  let [one, two] = [0x811c9dc5, 0x9dc5811c];
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    one = Math.imul(one ^ code, 0x01000193);
    two = Math.imul(two ^ code, 0x5bd1e995) ^ (two >>> 13);
  }
  const hash = [one, two].map((sum) => (sum >>> 0).toString(16).padStart(8, '0')).join('');
  return `${namespace}:${userId.toLowerCase()}:${ifVersion}:${text.length.toString(36)}-${hash}`;
}
