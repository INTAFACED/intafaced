import { type Amount } from '@intafaced/ledger-client';

const NOT_CONNECTED_FEED_MARKET = 'feed.market' as const;

const INDEX_PARAMS_UNSET = 'trade.index_params_unset';
const INDEX_STALE = 'trade.index_stale';
const INDEX_BELOW_FLOOR = 'trade.index_below_floor';

export type IndexRefusalCode = typeof INDEX_PARAMS_UNSET | typeof INDEX_STALE | typeof INDEX_BELOW_FLOOR;

export interface IndexSourceConfig {
  readonly sourceId: string;
  readonly weight: number;
  readonly enabled: boolean;
}

export interface IndexParams {
  readonly minSources: number | null;
  readonly outlierBandBps: number | null;
  readonly maxAgeSeconds: number | null;
}

export interface IndexQuote {
  readonly sourceId: string;
  readonly price: Amount;
  readonly observedAt: Date;
}

export type IndexFeedResult =
  | { readonly connected: true; readonly quotes: readonly IndexQuote[] }
  | { readonly connected: false; readonly notConnected: typeof NOT_CONNECTED_FEED_MARKET; readonly message: string };

export interface IndexFeed {
  read(input: { marketId: string; sourceIds: readonly string[]; at: Date }): Promise<IndexFeedResult>;
}

export function notConnectedIndexFeed(): IndexFeed {
  return {
    async read() {
      return {
        connected: false,
        notConnected: NOT_CONNECTED_FEED_MARKET,
        message: 'feed.market: no outside index venue feed is configured, so no index can be built',
      };
    },
  };
}

export interface IndexRejection {
  readonly sourceId: string;
  readonly reason: 'unknown_source' | 'disabled' | 'stale' | 'non_positive' | 'duplicate' | 'outlier';
}

export type IndexResult =
  | {
      readonly ok: true;
      readonly price: Amount;
      readonly median: Amount;
      readonly used: readonly { sourceId: string; price: Amount; weight: number }[];
      readonly rejected: readonly IndexRejection[];
    }
  | {
      readonly ok: false;
      readonly code: IndexRefusalCode;
      readonly message: string;
      readonly missing?: readonly string[];
      readonly rejected: readonly IndexRejection[];
    };

export function missingIndexParams(params: IndexParams): string[] {
  const out: string[] = [];
  if (params.minSources == null) out.push('minSources');
  if (params.outlierBandBps == null) out.push('outlierBandBps');
  if (params.maxAgeSeconds == null) out.push('maxAgeSeconds');
  return out;
}

function sortedMedian(sorted: readonly Amount[]): Amount {
  const n = sorted.length;
  const mid = n >> 1;
  if (n % 2 === 1) return sorted[mid]!;
  const sum = sorted[mid - 1]! + sorted[mid]!;
  return (sum + 1n) / 2n;
}

export function buildIndex(input: {
  readonly quotes: readonly IndexQuote[];
  readonly sources: readonly IndexSourceConfig[];
  readonly params: IndexParams;
  readonly at: Date;
}): IndexResult {
  const missing = missingIndexParams(input.params);
  if (missing.length > 0) {
    return {
      ok: false,
      code: INDEX_PARAMS_UNSET,
      message: `${INDEX_PARAMS_UNSET}: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} blank, so no index is built`,
      missing,
      rejected: [],
    };
  }
  const minSources = input.params.minSources!;
  const bandBps = BigInt(input.params.outlierBandBps!);
  const maxAgeMs = input.params.maxAgeSeconds! * 1000;

  const config = new Map(input.sources.map((s) => [s.sourceId, s]));
  const rejected: IndexRejection[] = [];
  const seen = new Set<string>();
  const fresh: { sourceId: string; price: Amount; weight: number }[] = [];
  let ageRejected = 0;
  for (const quote of input.quotes) {
    const source = config.get(quote.sourceId);
    if (!source) {
      rejected.push({ sourceId: quote.sourceId, reason: 'unknown_source' });
      continue;
    }
    if (!source.enabled) {
      rejected.push({ sourceId: quote.sourceId, reason: 'disabled' });
      continue;
    }
    if (seen.has(quote.sourceId)) {
      rejected.push({ sourceId: quote.sourceId, reason: 'duplicate' });
      continue;
    }
    seen.add(quote.sourceId);
    if (quote.price <= 0n) {
      rejected.push({ sourceId: quote.sourceId, reason: 'non_positive' });
      continue;
    }
    const ageMs = input.at.getTime() - quote.observedAt.getTime();
    if (!Number.isFinite(ageMs) || ageMs > maxAgeMs || ageMs < -30_000) {
      rejected.push({ sourceId: quote.sourceId, reason: 'stale' });
      ageRejected += 1;
      continue;
    }
    fresh.push({ sourceId: quote.sourceId, price: quote.price, weight: source.weight });
  }

  if (fresh.length < minSources) {
    const byAge = ageRejected > 0 || fresh.length === 0;
    return {
      ok: false,
      code: byAge ? INDEX_STALE : INDEX_BELOW_FLOOR,
      message: byAge
        ? `${INDEX_STALE}: ${fresh.length} fresh source(s), floor ${minSources}`
        : `${INDEX_BELOW_FLOOR}: ${fresh.length} source(s), floor ${minSources}`,
      rejected,
    };
  }

  const median = sortedMedian(fresh.map((q) => q.price).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  const used: { sourceId: string; price: Amount; weight: number }[] = [];
  for (const q of fresh) {
    const delta = q.price > median ? q.price - median : median - q.price;
    if (delta * 10_000n > bandBps * median) rejected.push({ sourceId: q.sourceId, reason: 'outlier' });
    else used.push(q);
  }
  if (used.length < minSources) {
    return {
      ok: false,
      code: INDEX_BELOW_FLOOR,
      message: `${INDEX_BELOW_FLOOR}: ${used.length} in-band source(s) after outlier rejection, floor ${minSources}`,
      rejected,
    };
  }

  let weighted = 0n;
  let totalWeight = 0n;
  for (const q of used) {
    weighted += q.price * BigInt(q.weight);
    totalWeight += BigInt(q.weight);
  }
  const price = (weighted * 2n + totalWeight) / (totalWeight * 2n);
  return { ok: true, price, median, used, rejected };
}
