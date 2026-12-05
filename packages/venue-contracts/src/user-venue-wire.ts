import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';

/**
 * The JSON form of every `UserVenue` value, for a venue reached over HTTP (the
 * TEST simulator's loopback server, svc-trade's client).
 *
 * Every `Amount` travels as its decimal string and every `Date` as its ISO
 * time (AGENTS.md floor 2). Decoding knows which fields are which by name: the
 * names below are every `Amount` and `Date` field the `UserVenue` types carry.
 * A JSON number in an `Amount` field is refused, never read as money.
 *
 * `typedData` is passed through untouched on both sides: it is the exact payload
 * the wallet signs, and the venue rebuilds and checks it at submit. A market's
 * published words (`listedBy`, `oracleRule`, `markRule`, `tradingHours`,
 * `staleRule`, and a session's `offHoursMode`, `offHoursBand`, `offHoursRule`)
 * are passed through too: their `value` is text.
 */

const AMOUNT_FIELDS: ReadonlySet<string> = new Set([
  'amount',
  'price',
  'feeBps',
  'maxFeeBps',
  'free',
  'locked',
  'total',
  'filled',
  'remaining',
  'averagePrice',
  'venueFee',
  'builderFee',
  'realisedPnl',
  // UserVenueFill's position before it, the venue's own (#13682); once missing here it reached svc-trade as text (#13794)
  'positionBefore',
  'size',
  'entryPrice',
  'markPrice',
  'unrealisedPnl',
  'margin',
  'tickSize',
  'lotSize',
  'builderFeeCapBps',
  'initialMargin',
  'liquidationPrice',
  'makerFeeBps',
  'maintenanceMarginRate',
  'takerFeeBps',
  'fee',
  // MoveTriggerIntent's new trigger price (J-derivatives-32)
  'triggerPrice',
  'withdrawalFee',
  'networkFee',
  // VenueBestPrices: the side a market order meets, null when it is empty
  'bid',
  'ask',
  'maxOrderQty',
  'maxOrderNotional',
  // UserVenueMarket's smallest order value, price band and higher-risk zone order cap (J-cex-spot-04, J-cex-spot-14 #7, J-derivatives-02 #5 #8), null where the venue publishes none
  'minOrderNotional',
  'priceBandBps',
  'zoneOrderCap',
  'widthBps',
  'usualWidthBps',
  'bandReference',
  'bandLow',
  'bandHigh',
  // UserVenueOpenInterest (J-derivatives-27 #8): the deployer's cap, null where it sets none
  'capSize',
  // UserVenueMarketEvent (J-derivatives-27 #9 #10)
  'settlementPrice',
  // VenueBuilderTotal (OWNER 288 1e)
  'earned',
  'unclaimed',
  // VenueCandle (J-cex-spot-01 #5)
  'openPrice',
  'highPrice',
  'lowPrice',
  'closePrice',
  'baseVolume',
  // UserVenueFunding (J-derivatives-01 #4): the signed funding rate, a scaled fraction
  'rate',
  // UserVenueFundingInputs, UserVenueFundingPayment and VenueFundingRow.premium (J-derivatives-08)
  'premium',
  'interestRate',
  'rateCap',
  'indexPrice',
  'annualisedRate',
  // UserVenueMarginTier (J-derivatives-02 #2): the notional a tier starts at and its maintenance rate
  'fromNotional',
  'maintenanceRate',
  'maintenanceDeduction',
  // UserVenuePosition.maintenanceMargin and UserVenueLeverageChange (J-derivatives-05 #2 #4)
  'maintenanceMargin',
  'positionSize',
  'marginNow',
  'marginAfter',
  'difference',
  // UserVenueIsolatedMargin and UserVenueAccountSummary (J-derivatives-06 #1 #2 #3)
  'minimumMargin',
  'removable',
  'equity',
  'usedMargin',
  'marginRatio',
  // UserVenueAccountSummary.withdrawable (J-derivatives-25 #10 #11)
  'withdrawable',
  // UserVenueAccountSummary.buyingPower and UserVenueCollateralHolding (J-derivatives-25 #7); its `value` is below
  'buyingPower',
  'haircut',
  'creditValue',
  // UserVenueCrossMargin (J-derivatives-26 #1 #3)
  'liquidationEquity',
  // UserVenueInsuranceFund (J-derivatives-07 #4)
  'balance',
  // VenueFeeTier and VenueAccountFees (J-cex-spot-10 #2 #6)
  'fromVolume',
  'volume',
  // UserVenueLockSplit (J-portfolio-01 #4); `margin` is above
  'inOrders',
  'staked',
  // UserVenueVault, UserVenueVaultTransfer (J-derivatives-31): a vault's value, and what a vault transfer credited
  'vaultValue',
  'creditedAmount',
  'leaderShare',
  // UserVenueLockSplit, UserVenueValidator, UserVenueStakingTier and VenueStakingDiscount (J-cex-spot-21)
  'delegated',
  'unstaking',
  'totalStake',
  'fromStaked',
  'countedStake',
  // MaybeKnown<Amount>.value and AsOf<Amount>.value
  'value',
]);

/**
 * Amount fields whose name some type also uses for an object (`MaybeKnown<Amount>`, the order's `builderFee`, an
 * `AsOf` value): an object there is decoded field by field. Every other Amount field is a decimal string, never an
 * object, array or boolean.
 */
const AMOUNT_OR_OBJECT_FIELDS: ReadonlySet<string> = new Set([
  'builderFee',
  'venueFee',
  'fee',
  'withdrawalFee',
  'networkFee',
  'liquidationPrice',
  'initialMargin',
  'builderFeeCapBps',
  'makerFeeBps',
  'maintenanceMarginRate',
  'takerFeeBps',
  'maintenanceMargin',
  'marginRatio',
  // A market's collateral haircut is a MaybeKnown<Amount>; an account summary's collateral haircut is a decimal (J-derivatives-25 #7).
  'haircut',
  // An agent desk's balance is a known-or-not object on the wire (svc-trade agent-desk.ts), never decoded as money here.
  'balance',
  'volume',
  'value',
]);

/**
 * Amount fields that may be `null` (`UserVenueFill.realisedPnl`, `UserVenueOrder.averagePrice`, an empty book side, a venue
 * market's `maxOrderQty` / `maxOrderNotional` when the venue reports none, a funding payment's `markPrice` when the venue
 * names none with it).
 */
const NULLABLE_AMOUNT_FIELDS: ReadonlySet<string> = new Set([
  'realisedPnl',
  'averagePrice',
  'bid',
  'ask',
  'maxOrderQty',
  'maxOrderNotional',
  'minOrderNotional',
  'priceBandBps',
  'zoneOrderCap',
  'widthBps',
  'capSize',
  // VenueFundingRow.premium (J-derivatives-08 #6): null where the venue publishes none, and its annualised rate
  'premium',
  'annualisedRate',
  // UserVenueVault.vaultValue and UserVenueVaultTransfer.leaderShare (J-derivatives-31): null where not published or a deposit
  'vaultValue',
  'leaderShare',
  // UserVenueValidator.totalStake (J-cex-spot-21 #1): null where not published
  'totalStake',
  'markPrice',
]);

const DATE_FIELDS: ReadonlySet<string> = new Set([
  'asOf',
  'reportedAt',
  'preparedAt',
  'filledAt',
  'settledAt',
  'validUntil',
  'since',
  'openBefore',
  'lastOracleUpdateAt',
  'reopensAt',
  // UserVenueMarketEvent and UserVenueSettlement (J-derivatives-27 #9 #10)
  'eventAt',
  'reopenedAt',
  'settledAt',
  'nextFundingAt',
  // VenueFundingRow (J-charts-desk-04 #6)
  'fundingAt',
  // UserVenueDeposit (J-dex-protocol-05 #2)
  'seenAt',
  // UserVenueOrderTrigger (J-derivatives-03 #6 #7)
  'triggeredAt',
  // UserVenueArrival (J-portfolio-02 #6)
  'arrivedAt',
  // UserVenueBuilderClaim (J-derivatives-17)
  'claimedAt',
  // VenuePrint and VenueCandle (J-cex-spot-01 #5)
  'tradedAt',
  'openAt',
  // UserVenueOrderRecord (J-cex-spot-06 #1)
  'placedAt',
  // UserVenueScheduledCancel (J-cex-spot-07)
  'cancelsAt',
  'firedAt',
  // UserVenueWithdrawal (J-cex-spot-07 #5)
  'requestedAt',
  // VenueAccountFees (J-cex-spot-10 #6)
  'tierUpdatedAt',
  // UserVenueLiquidation, UserVenueDeleverage and VenueLiquidationAlert (J-derivatives-07)
  'liquidatedAt',
  'startedAt',
  'deleveragedAt',
  'alertedAt',
  // UserVenueFundingPayment and VenuePriceSample (J-derivatives-08)
  'periodAt',
  'sampledAt',
  // UserVenueVaultPosition and UserVenueVaultTransfer (J-derivatives-31)
  'lockUpEndsAt',
  'transferredAt',
  // UserVenueStakingAccount (J-cex-spot-21 #7 #8)
  'arrivesAt',
  'rewardedAt',
  // UserVenueMarket opening window end (J-cex-spot-14 #7)
  'openingWindowEndsAt',
]);

/**
 * Passed through untouched: the wallet's payload, and the venue's published words (a market's listing and rules, each a
 * `MaybeKnown` of text), whose `value` is text, never money, even when it happens to read like a number.
 */
const OPAQUE_FIELDS: ReadonlySet<string> = new Set([
  'typedData',
  'listedBy',
  'oracleRule',
  'markRule',
  'tradingHours',
  'staleRule',
  'offHoursMode',
  'offHoursBand',
  'offHoursRule',
  // A market's deployer margin account rule (J-derivatives-27 #7): its name, collateral asset and margin mode are text.
  'marginAccount',
  // A funding rate's published rule (J-derivatives-08 #1): text.
  'rule',
  // A builder address's account mode and the mode the venue requires (J-ops-console-28): the venue's own words.
  'mode',
  'required',
]);

export class VenueWireError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VenueWireError';
  }
}

/** A `UserVenue` value as plain JSON: bigint → decimal string, Date → ISO string. */
export function encodeVenueWire(value: unknown): unknown {
  if (typeof value === 'bigint') return formatAmount(value);
  if (value instanceof Date) return value.toISOString();
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(encodeVenueWire);
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (inner === undefined) continue;
    out[key] = OPAQUE_FIELDS.has(key) ? inner : encodeVenueWire(inner);
  }
  return out;
}

/** The inverse of `encodeVenueWire`. Throws `VenueWireError` on a money field that is not a decimal string. */
export function decodeVenueWire<T>(value: unknown): T {
  return decode(value, null, null) as T;
}

/**
 * Fields typed `MaybeKnown<Amount>` in `user-venue.ts`: under these, `value` is money and a non-decimal string is refused,
 * not passed through as the venue's own word.
 */
const MONEY_VALUE_PARENTS: ReadonlySet<string> = new Set([
  'crossAvailable',
  'liquidationPrice',
  'maintenanceMargin',
  'marginRatio',
  'fee',
  'networkFee',
  'haircut',
  'makerFeeBps',
  'takerFeeBps',
  'builderFeeCapBps',
  'contractSize',
  'mark',
  'index',
  'maintenanceMarginRate',
  'volume',
  'initialMargin',
]);

function decode(value: unknown, key: string | null, parent: string | null): unknown {
  if (key !== null && AMOUNT_FIELDS.has(key) && !AMOUNT_OR_OBJECT_FIELDS.has(key) && typeof value !== 'string') {
    if (value === null && NULLABLE_AMOUNT_FIELDS.has(key)) return null;
    if (typeof value === 'number') throw new VenueWireError(`${key} is a JSON number; money travels as a decimal string`);
    throw new VenueWireError(
      `${key} must be a decimal string, got ${value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value}`,
    );
  }
  if (Array.isArray(value)) return value.map((item) => decode(item, key, parent));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, inner] of Object.entries(value)) out[k] = OPAQUE_FIELDS.has(k) ? inner : decode(inner, k, key);
    return out;
  }
  if (key === null) return value;
  if (AMOUNT_FIELDS.has(key)) {
    if (typeof value === 'number') throw new VenueWireError(`${key} is a JSON number; money travels as a decimal string`);
    if (typeof value === 'string') {
      try {
        return parseAmount(value);
      } catch (err) {
        // `value` is also the field of a few non-money unions; only a decimal-looking string is read as money there.
        if (key === 'value' && (parent === null || !MONEY_VALUE_PARENTS.has(parent))) return value;
        throw new VenueWireError(`${key}: ${(err as Error).message}`);
      }
    }
    return value;
  }
  if (DATE_FIELDS.has(key) && typeof value === 'string') {
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) throw new VenueWireError(`${key} "${value}" is not a time`);
    return at;
  }
  return value;
}
