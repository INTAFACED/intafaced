import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { VenueUnavailableError, midFromSnapshot, type PriceLevel, type VenueBookSnapshot } from '@intafaced/venue-contracts';

export const DEFAULT_MIN_BEST_LEVEL_NOTIONAL = '100';

const SCALE = 10n ** 18n;

export interface PayoutGradePolicy {
  readonly minBestLevelNotional?: string;
}

export function levelNotional(price: Amount, quantity: Amount): Amount {
  if (price <= 0n || quantity <= 0n) return 0n;
  return (price * quantity) / SCALE;
}

export function minBestLevelNotional(policy: PayoutGradePolicy = {}): Amount {
  const raw = policy.minBestLevelNotional ?? DEFAULT_MIN_BEST_LEVEL_NOTIONAL;
  try {
    return parseAmount(raw);
  } catch {
    return parseAmount(DEFAULT_MIN_BEST_LEVEL_NOTIONAL);
  }
}

export function bestLevelMeetsPayoutFloor(level: PriceLevel | undefined, policy: PayoutGradePolicy = {}): boolean {
  if (!level) return false;
  const [price, quantity] = level;
  return levelNotional(price, quantity) >= minBestLevelNotional(policy);
}

export function isPayoutGradeBook(snapshot: VenueBookSnapshot, policy: PayoutGradePolicy = {}): boolean {
  if (midFromSnapshot(snapshot) === null) return false;
  return bestLevelMeetsPayoutFloor(snapshot.bids[0], policy) && bestLevelMeetsPayoutFloor(snapshot.asks[0], policy);
}

export function assertPayoutGradeBook(snapshot: VenueBookSnapshot, policy: PayoutGradePolicy = {}): VenueBookSnapshot {
  const bid = snapshot.bids[0];
  const ask = snapshot.asks[0];
  if (!bid || !ask) return snapshot;

  const floor = minBestLevelNotional(policy);
  const bidOk = bestLevelMeetsPayoutFloor(bid, policy);
  const askOk = bestLevelMeetsPayoutFloor(ask, policy);
  if (bidOk && askOk) return snapshot;

  const bidN = formatAmount(levelNotional(bid[0], bid[1]));
  const askN = formatAmount(levelNotional(ask[0], ask[1]));
  throw new VenueUnavailableError(
    snapshot.venueId,
    'no_depth',
    `${snapshot.venueId} ${snapshot.symbol}: book is not payout-grade — best bid notional ${bidN}, ` +
      `best ask notional ${askN}, floor ${formatAmount(floor)} quote. Refusing rather than serving a dust book ` +
      'that could mint a mid (D26-P1-T8 / DEFAULT_MIN_BEST_LEVEL_NOTIONAL).',
  );
}
