import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';

const AMOUNT_FIELDS: ReadonlySet<string> = new Set([
  'amount',
  'price',
  'feeBps',
  'maxFeeBps',
  'free',
  'freeIsolated',
  'heldMore',
  'locked',
  'total',
  'settled',
  'sentAmount',
  'filled',
  'remaining',
  'averagePrice',
  'venueFee',
  'builderFee',
  'realisedPnl',
  'settledPnl',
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
  'triggerPrice',
  'withdrawalFee',
  'networkFee',
  'openingFee',
  'sendFee',
  'bid',
  'ask',
  'maxOrderQty',
  'maxOrderNotional',
  'minOrderNotional',
  'priceBandBps',
  'zoneOrderCap',
  'widthBps',
  'usualWidthBps',
  'bandReference',
  'bandLow',
  'bandHigh',
  'capSize',
  'settlementPrice',
  'earned',
  'unclaimed',
  'openPrice',
  'highPrice',
  'lowPrice',
  'closePrice',
  'baseVolume',
  'rate',
  'premium',
  'interestRate',
  'rateCap',
  'indexPrice',
  'annualisedRate',
  'fromNotional',
  'maintenanceRate',
  'maintenanceDeduction',
  'maintenanceMargin',
  'positionSize',
  'marginNow',
  'marginAfter',
  'difference',
  'minimumMargin',
  'removable',
  'equity',
  'usedMargin',
  'marginRatio',
  'withdrawable',
  'buyingPower',
  'haircut',
  'creditValue',
  'liquidationEquity',
  'balance',
  'fromVolume',
  'neededVolume',
  'tradedVolume',
  'volume',
  'inOrders',
  'staked',
  'vaultValue',
  'creditedAmount',
  'accountFee',
  'leaderShare',
  'delegated',
  'unstaking',
  'totalStake',
  'fromStaked',
  'countedStake',
  'feeTimes',
  'rebateTimes',
  'value',
  // the copy of a public account
  'there',
  'here',
  'openResult',
  'elsewhere',
  'worth',
  'dollars',
  'entry',
  'trigger',
  'result',
  'liquidation',
  // ten-minute twin-future replay
  'startEquity',
  'startCash',
  'marginUsed',
  'openProfit',
  'endEquity',
  'change',
  'cash',
  'share',
  'stopPrice',
  'targetPrice',
  'pricePnl',
  'pricePnlA',
  'pricePnlB',
  'traderChangeBeforeFunding',
  'liquidationPnl',
  'feesTotal',
  'fundingTotal',
  'cents',
  'differenceCents',
]);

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
  'haircut',
  'balance',
  'volume',
  'value',
  // an order's own trigger, and the entry that exits hang on, are objects
  'trigger',
  'entry',
]);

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
  'premium',
  'annualisedRate',
  'vaultValue',
  'leaderShare',
  'totalStake',
  'markPrice',
  'settled',
  'elsewhere',
  'worth',
  'liquidation',
  // replay nullable amounts
  'price',
  'size',
  'triggerPrice',
  'stopPrice',
  'targetPrice',
  'free',
  'freeIsolated',
  'heldMore',
]);

const DATE_FIELDS: ReadonlySet<string> = new Set([
  'asOf',
  'reportedAt',
  'preparedAt',
  'landBy',
  'filledAt',
  'settledAt',
  'validUntil',
  'since',
  'openBefore',
  'lastOracleUpdateAt',
  'pricesOf',
  'reopensAt',
  'closesAt',
  'lastCloseAt',
  'eventAt',
  'reopenedAt',
  'settledAt',
  'nextFundingAt',
  'fundingAt',
  'seenAt',
  'triggeredAt',
  'arrivedAt',
  'movedAt',
  'leftAt',
  'claimedAt',
  'tradedAt',
  'openAt',
  'placedAt',
  'cancelsAt',
  'firedAt',
  'requestedAt',
  'tierUpdatedAt',
  'liquidatedAt',
  'startedAt',
  'deleveragedAt',
  'alertedAt',
  'periodAt',
  'sampledAt',
  'lockUpEndsAt',
  'transferredAt',
  'arrivesAt',
  'rewardedAt',
  'openingWindowEndsAt',
  'copiedAt',
  'tradesFrom',
  'fundingFrom',
]);
/** `at` is a time only where the copy of an account says when it was read, and what it was worth before. */
const READ_AT_PARENTS: ReadonlySet<string> = new Set(['found', 'copy', 'history', 'chart']);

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
  'marginAccount',
  'rule',
  'mode',
  'required',
]);

export class VenueWireError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VenueWireError';
  }
}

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

export function decodeVenueWire<T>(value: unknown): T {
  return decode(value, null, null) as T;
}

/** The values nobody can change any more, each with its text once there is one. A value takes its text along when it goes. */
const lasting = new WeakMap<object, string | null>();

/**
 * A value that stays as it is from here on. `text` is what it reads as on the wire, for whoever just read it from there and checked
 * it. Without one, `venueWireText` writes it the first time somebody asks.
 */
export function lastingWire<T extends object>(value: T, text: string | null = null): T {
  if (text !== null || !lasting.has(value)) lasting.set(value, text);
  return Object.freeze(value);
}
export const isLastingWire = (value: object): boolean => lasting.has(value);

function lastingText(value: object): string {
  const before = lasting.get(value) ?? null;
  if (before !== null) return before;
  const text = JSON.stringify(encodeVenueWire(value));
  lasting.set(value, text);
  return text;
}

/** The same text as `JSON.stringify(encodeVenueWire(answer))`. What stands under `value` and lasts is not written again for each reader. */
export function venueWireText(answer: unknown): string {
  const written = () => JSON.stringify(encodeVenueWire(answer));
  if (answer === null || typeof answer !== 'object' || !('value' in answer)) return written();
  const { value } = answer;
  if (value === null || typeof value !== 'object' || !lasting.has(value)) return written();
  const fields = Object.entries(answer).flatMap(([key, inner]) => {
    const text = key === 'value' ? lastingText(value) : JSON.stringify(encodeVenueWire({ [key]: inner })).slice(1, -1);
    return text === '' ? [] : [key === 'value' ? `"value":${text}` : text];
  });
  return `{${fields.join(',')}}`;
}

const ANSWER_FIELDS: ReadonlySet<string> = new Set(['venueId,value,asOf,reportedAt', 'venueId,account,value,asOf,reportedAt']);
const ANSWER_BEGINS = /^\{"venueId":"[^"\\]*",(?:"account":"[^"\\]*",)?"value":/;
const ANSWER_ENDS = /^,"asOf":"[^"\\]*","reportedAt":(?:null|"[^"\\]*")\}$/;

/** Reads an answer that came as `text`. What it says under `value` keeps the very words it came in, for whoever passes it on. */
export function readVenueAnswer<T>(text: string, parsed: unknown = JSON.parse(text)): T {
  const answer = decodeVenueWire<T>(parsed);
  if (answer === null || typeof answer !== 'object' || !ANSWER_FIELDS.has(Object.keys(answer).join()) || !('value' in answer))
    return answer;
  const { value } = answer;
  const begins = ANSWER_BEGINS.exec(text)?.[0].length ?? 0;
  const ends = text.lastIndexOf(',"asOf":');
  if (value !== null && typeof value === 'object' && begins > 0 && ANSWER_ENDS.test(text.slice(ends)))
    lastingWire(value, text.slice(begins, ends));
  return answer;
}

const MONEY_VALUE_PARENTS: ReadonlySet<string> = new Set([
  'crossAvailable',
  'whole',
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

const STARTS_AS_AMOUNT = /^\s*-?\d/;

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
      const words = key === 'value' && (parent === null || !MONEY_VALUE_PARENTS.has(parent)) && !STARTS_AS_AMOUNT.test(value);
      // Known to be words before it is tried: a list of markets holds hundreds, and an error for each is slow.
      if (words) return value;
      try {
        return parseAmount(value);
      } catch (err) {
        if (key === 'value' && (parent === null || !MONEY_VALUE_PARENTS.has(parent))) return value;
        throw new VenueWireError(`${key}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return value;
  }
  const isDate = DATE_FIELDS.has(key) || (key === 'at' && parent !== null && READ_AT_PARENTS.has(parent));
  if (isDate && typeof value === 'string') {
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) throw new VenueWireError(`${key} "${value}" is not a time`);
    return at;
  }
  return value;
}
