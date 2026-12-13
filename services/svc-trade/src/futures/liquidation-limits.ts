import type { MarkQuality, PublishedLiquidationLimits } from './mark-policy.js';

const TRADE_FUTURES_LIQUIDATION_LIMITS_ENV = 'TRADE_FUTURES_LIQUIDATION_LIMITS';

const LIQUIDATION_QUALITIES: readonly MarkQuality[] = ['index', 'mid'];

function wholeAbove0(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${TRADE_FUTURES_LIQUIDATION_LIMITS_ENV}: ${name} must be a whole number above 0`);
  }
  return value;
}

export function publishedLiquidationLimitsFrom(raw: string | undefined): PublishedLiquidationLimits | null {
  const text = (raw ?? '').trim();
  if (text === '') return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new Error(`${TRADE_FUTURES_LIQUIDATION_LIMITS_ENV}: not JSON`, { cause });
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${TRADE_FUTURES_LIQUIDATION_LIMITS_ENV}: must be an object`);
  }
  const v = value as Record<string, unknown>;
  const known = new Set(['maxAgeSeconds', 'liquidationMaxAgeSeconds', 'maxDeviationBps', 'liquidationQualities']);
  const unknown = Object.keys(v).filter((k) => !known.has(k));
  if (unknown.length > 0) throw new Error(`${TRADE_FUTURES_LIQUIDATION_LIMITS_ENV}: unknown field ${unknown.join(', ')}`);
  const maxAgeSeconds = wholeAbove0(v.maxAgeSeconds, 'maxAgeSeconds');
  const liquidationMaxAgeSeconds = wholeAbove0(v.liquidationMaxAgeSeconds, 'liquidationMaxAgeSeconds');
  const maxDeviationBps = wholeAbove0(v.maxDeviationBps, 'maxDeviationBps');
  if (liquidationMaxAgeSeconds > maxAgeSeconds) {
    throw new Error(`${TRADE_FUTURES_LIQUIDATION_LIMITS_ENV}: liquidationMaxAgeSeconds cannot be above maxAgeSeconds`);
  }
  if (maxDeviationBps > 10_000) throw new Error(`${TRADE_FUTURES_LIQUIDATION_LIMITS_ENV}: maxDeviationBps cannot be above 10000`);
  if (v.liquidationQualities === undefined) return { maxAgeSeconds, liquidationMaxAgeSeconds, maxDeviationBps };
  const qualities = v.liquidationQualities;
  if (
    !Array.isArray(qualities) ||
    qualities.length === 0 ||
    !qualities.every((q) => (LIQUIDATION_QUALITIES as readonly unknown[]).includes(q)) ||
    new Set(qualities).size !== qualities.length
  ) {
    throw new Error(
      `${TRADE_FUTURES_LIQUIDATION_LIMITS_ENV}: liquidationQualities must be distinct, from ${LIQUIDATION_QUALITIES.join(', ')}`,
    );
  }
  return { maxAgeSeconds, liquidationMaxAgeSeconds, maxDeviationBps, liquidationQualities: qualities as MarkQuality[] };
}
