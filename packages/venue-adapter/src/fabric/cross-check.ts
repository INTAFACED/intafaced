import { abs, div, formatAmount, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';

export interface VenueMid {
  readonly venueId: string;
  readonly mid: Amount;
  readonly observedAt: Date;
}

export interface VenueDeviation {
  readonly venueId: string;
  readonly mid: Amount;
  readonly deviationBps: number;
  readonly direction: 'above' | 'below' | 'at';
}

export interface CrossCheckOptions {
  readonly toleranceBps?: number;
  readonly minVenues?: number;
  readonly maxAgeMs?: number;
  readonly now?: Date;
}

export type CrossCheckVerdict =
  | 'consensus'
  | 'divergence-detected'
  | 'inconclusive';

export interface CrossCheckReport {
  readonly symbol: string;
  readonly verdict: CrossCheckVerdict;
  readonly consensusMid: Amount | null;
  readonly agreeing: readonly VenueDeviation[];
  readonly diverged: readonly VenueDeviation[];
  readonly excluded: readonly { readonly venueId: string; readonly reason: 'stale' | 'clock_skew' | 'no_mid' }[];
  readonly detail: string;
}

const DEFAULTS = { toleranceBps: 50, minVenues: 3, maxAgeMs: 5_000 } as const;

export function crossCheckMids(symbol: string, observations: readonly VenueMid[], options: CrossCheckOptions = {}): CrossCheckReport {
  const opts = { ...DEFAULTS, ...options };
  const now = opts.now ?? new Date();
  const minVenues = opts.minVenues > 0 ? opts.minVenues : DEFAULTS.minVenues;

  const excluded: { venueId: string; reason: 'stale' | 'clock_skew' | 'no_mid' }[] = [];
  const fresh: VenueMid[] = [];

  for (const observation of observations) {
    if (observation.mid <= ZERO) {
      excluded.push({ venueId: observation.venueId, reason: 'no_mid' });
      continue;
    }
    const age = now.getTime() - observation.observedAt.getTime();
    if (age < 0) {
      excluded.push({ venueId: observation.venueId, reason: 'clock_skew' });
      continue;
    }
    if (age > opts.maxAgeMs) {
      excluded.push({ venueId: observation.venueId, reason: 'stale' });
      continue;
    }
    fresh.push(observation);
  }

  if (fresh.length === 0 || fresh.length < minVenues) {
    return {
      symbol,
      verdict: 'inconclusive',
      consensusMid: null,
      agreeing: [],
      diverged: [],
      excluded,
      detail: `${fresh.length} fresh venue(s) for ${symbol}, ${minVenues} needed — ` + 'no consensus to check against; this is not a pass',
    };
  }

  const consensusMid = median(fresh.map((observation) => observation.mid));

  const agreeing: VenueDeviation[] = [];
  const diverged: VenueDeviation[] = [];

  for (const observation of fresh) {
    const deviationBps = deviationInBps(observation.mid, consensusMid);
    const entry: VenueDeviation = {
      venueId: observation.venueId,
      mid: observation.mid,
      deviationBps,
      direction: observation.mid > consensusMid ? 'above' : observation.mid < consensusMid ? 'below' : 'at',
    };
    (deviationBps > opts.toleranceBps ? diverged : agreeing).push(entry);
  }

  return {
    symbol,
    verdict: diverged.length > 0 ? 'divergence-detected' : 'consensus',
    consensusMid,
    agreeing,
    diverged,
    excluded,
    detail:
      diverged.length > 0
        ? `${symbol} consensus ${formatAmount(consensusMid)} across ${agreeing.length} venue(s); diverged: ` +
          diverged.map((d) => `${d.venueId} ${formatAmount(d.mid)} (${d.deviationBps}bps ${d.direction})`).join(', ')
        : `${symbol} consensus ${formatAmount(consensusMid)} across ${agreeing.length} venue(s), all within ` + `${opts.toleranceBps}bps`,
  };
}

export function median(values: readonly Amount[]): Amount {
  if (values.length === 0) {
    throw new Error('median of an empty list is not a price — refuse rather than return 0');
  }
  const sorted = [...values].sort((a, b) => (a === b ? 0 : a < b ? -1 : 1));
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] as Amount;
  return ((sorted[middle - 1] as Amount) + (sorted[middle] as Amount)) / 2n;
}

export function deviationInBps(value: Amount, reference: Amount): number {
  if (reference === ZERO) return 0;
  const gap = abs(sub(value, reference));
  const scaled = div(mul(gap, 10_000n * 10n ** 18n), abs(reference));
  return Number(scaled / 10n ** 18n);
}
