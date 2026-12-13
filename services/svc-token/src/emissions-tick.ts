import { TokenError } from './token-service.js';

function readEmissionsTickMs(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (!/^[0-9]+$/.test(trimmed)) return undefined;
  const ms = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(ms) || ms < 1_000) return undefined;
  return ms;
}

const MAX_DEFAULT_TICK_MS = 60_000;
export function defaultEmissionsTickMs(epochMs: number): number {
  return Math.min(epochMs, MAX_DEFAULT_TICK_MS);
}

export function requireEmissionsTickMsForAutoTick(autoTick: true, raw: string | undefined, fallbackMs?: number): number;
export function requireEmissionsTickMsForAutoTick(autoTick: false, raw: string | undefined, fallbackMs?: number): number | undefined;
export function requireEmissionsTickMsForAutoTick(autoTick: boolean, raw: string | undefined, fallbackMs?: number): number | undefined;
export function requireEmissionsTickMsForAutoTick(autoTick: boolean, raw: string | undefined, fallbackMs?: number): number | undefined {
  const tickMs = readEmissionsTickMs(raw);
  if (!autoTick) return tickMs;
  if (tickMs === undefined) {
    const blank = raw === undefined || raw.trim().length === 0;
    if (blank && fallbackMs !== undefined) return fallbackMs;
    throw new TokenError(
      'EMISSIONS_TICK_MS is unset or invalid — set an integer of at least 1000 ms (the epoch length itself is EMISSIONS_EPOCH_MS)',
      'token.emissions_tick_unset',
    );
  }
  return tickMs;
}
