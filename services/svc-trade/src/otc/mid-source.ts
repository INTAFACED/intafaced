import { parseAmount, ZERO } from '@intafaced/ledger-client';

export interface OtcQuotedMid {
  readonly mid: string;
  readonly asOf: Date;
}

export type OtcMidSource = (pairKey: string) => OtcQuotedMid | null | Promise<OtcQuotedMid | null>;

export function normalizeOtcAsset(asset: string): string | null {
  const a = asset.trim().toUpperCase();
  if (!a || a.includes('/')) return null;
  return a;
}

export function otcPairKey(baseAsset: string, quoteAsset: string): string | null {
  const base = normalizeOtcAsset(baseAsset);
  const quote = normalizeOtcAsset(quoteAsset);
  if (base == null || quote == null) return null;
  return `${base}/${quote}`;
}

export const NO_OTC_MIDS: OtcMidSource = () => null;

export function parseOtcMids(raw: string | null | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of (raw ?? '').split(',')) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const [base, quote, extra] = part.slice(0, idx).split('/');
    if (extra !== undefined || base == null || quote == null) continue;
    const pair = otcPairKey(base, quote);
    const mid = part.slice(idx + 1).trim();
    if (pair == null || !isPositiveLedgerMid(mid)) continue;
    map.set(pair, mid);
  }
  return map;
}

function isPositiveLedgerMid(mid: string): boolean {
  try {
    return parseAmount(mid) > ZERO;
  } catch {
    return false;
  }
}

export function createConfigOtcMidSource(raw: string | null | undefined, bootAsOf: Date = new Date()): OtcMidSource {
  const mids = parseOtcMids(raw);
  return (pairKey) => {
    const mid = mids.get(pairKey);
    if (mid == null) return null;
    return { mid, asOf: bootAsOf };
  };
}

export function createObservedOtcMidSource(raw: string | null | undefined, asOf: () => Date): OtcMidSource {
  const mids = parseOtcMids(raw);
  return (pairKey) => {
    const mid = mids.get(pairKey);
    if (mid == null) return null;
    return { mid, asOf: asOf() };
  };
}
