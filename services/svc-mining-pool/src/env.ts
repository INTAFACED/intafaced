import { MINING_DIFFICULTY } from '@intafaced/contracts/mining-procedures';

const TEXT_MAX = 4_000;
const LINE_MAX = 500;
const VERSION_MAX = 64;
const HOST_MAX = 253;
const PATTERN_MAX = 80;
const LIMIT_MAX = 10_000;
const WINDOW_MAX_MS = 86_400_000;
const TIMEOUT_MAX_MS = 30_000;
export const STRATUM_ASSET_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
export const POW_DIMENSION_MIN = 2;
export const POW_DIMENSION_MAX = 64;
export const POW_TARGET_BITS_MAX = 32;
const DIFFICULTY = MINING_DIFFICULTY;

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

export function publishedHost(raw: string | undefined): Published {
  const line = publishedText(raw, HOST_MAX, false);
  if (line === null || line === 'invalid') return line;
  if (!HOST.test(line)) return 'invalid';
  return line;
}

export function publishedPort(raw: string | undefined): Published {
  const line = publishedText(raw, 5, false);
  if (line === null || line === 'invalid') return line;
  if (!/^[1-9]\d{0,4}$/.test(line)) return 'invalid';
  const n = Number(line);
  if (n < 1 || n > 65_535) return 'invalid';
  return line;
}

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
