import { MINING_DIFFICULTY } from '@intafaced/contracts/mining-procedures';

/**
 * Owner-published pool text and the reachability probe.
 *
 * Blank, whitespace, or an unusable value is unpublished. Nothing here fills in a
 * host, a port, a sentence, or the reference port. Fee and window size stay in
 * `pool-terms.ts`. This module is not loaded at boot, so a blank setting refuses
 * the read that needs it and does not stop the process.
 */

const TEXT_MAX = 4_000;
const LINE_MAX = 500;
const VERSION_MAX = 64;
const HOST_MAX = 253;
const PATTERN_MAX = 80;
const LIMIT_MAX = 10_000;
const WINDOW_MAX_MS = 86_400_000;
const TIMEOUT_MAX_MS = 30_000;
/** Bounds of the pool's reference proof-of-work parameters (`pow.ts`). */
/** The asset a miner-door window is filed under. */
export const STRATUM_ASSET_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
export const POW_DIMENSION_MIN = 2;
export const POW_DIMENSION_MAX = 64;
export const POW_TARGET_BITS_MAX = 32;
/** A whole difficulty of 1 to 38 digits, the numeric(38, 0) column's range: the rig-setting record's own pattern. */
const DIFFICULTY = MINING_DIFFICULTY;

/** A whole share difficulty as published: digits, no leading zero, below 10^38. Blank is null; anything else is invalid. */
export function publishedDifficulty(raw: string | undefined): Published {
  const line = publishedText(raw, 38, false);
  if (line === null || line === 'invalid') return line;
  return DIFFICULTY.test(line) ? line : 'invalid';
}

export type Published = string | null | 'invalid';

function controls(value: string, multiline: boolean): boolean {
  const stripped = multiline ? value.replace(/[\n\t]/g, '') : value;
  return /[\u0000-\u001F\u007F]/.test(stripped);
}

/** Trimmed owner text. Blank is null. Too long or containing control characters is invalid, never truncated. */
export function publishedText(raw: string | undefined, max: number, multiline: boolean): Published {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (trimmed.length > max || controls(trimmed, multiline)) return 'invalid';
  if (!multiline && /[\n\r]/.test(trimmed)) return 'invalid';
  return trimmed;
}

const HOST =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}|[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)$/;

/** A hostname or IPv4 the owner published. No scheme, no port, no caller-supplied address. */
export function publishedHost(raw: string | undefined): Published {
  const line = publishedText(raw, HOST_MAX, false);
  if (line === null || line === 'invalid') return line;
  if (!HOST.test(line)) return 'invalid';
  return line;
}

/** Port digits as published. No leading zero, no default. */
export function publishedPort(raw: string | undefined): Published {
  const line = publishedText(raw, 5, false);
  if (line === null || line === 'invalid') return line;
  if (!/^[1-9]\d{0,4}$/.test(line)) return 'invalid';
  const n = Number(line);
  if (n < 1 || n > 65_535) return 'invalid';
  return line;
}

/** Whole number inside the bound. Blank is null. Anything else is invalid, never clamped. */
export function publishedInt(raw: string | undefined, min: number, max: number): number | null | 'invalid' {
  const line = publishedText(raw, 12, false);
  if (line === null || line === 'invalid') return line;
  if (!/^(0|[1-9]\d{0,8})$/.test(line)) return 'invalid';
  const n = Number(line);
  if (!Number.isSafeInteger(n) || n < min || n > max) return 'invalid';
  return n;
}

export const OVERVIEW_TEXT_MAX = TEXT_MAX;
export const OVERVIEW_VERSION_MAX = VERSION_MAX;
export const CONNECTION_URL_MAX = LINE_MAX;
export const WORKER_PATTERN_MAX = PATTERN_MAX;
export const PROBE_LIMIT_MAX = LIMIT_MAX;
export const PROBE_WINDOW_MAX_MS = WINDOW_MAX_MS;
export const PROBE_TIMEOUT_MAX_MS = TIMEOUT_MAX_MS;
