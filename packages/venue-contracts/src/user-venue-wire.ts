import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';

const AMOUNT_FIELDS: ReadonlySet<string> = new Set([
  'amount',
  'price',
  'feeBps',
  'maxFeeBps',
  'free',
  'freeIsolated',
  'heldMore',
  'ordersHold',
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
  'settlementAdjustment',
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
  'platformFeeBps',
  'fee',
  'triggerPrice',
  'retracement',
  'watermark',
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
  'debt',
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
  // a play-money account from its fresh start on
  'start',
  'made',
  'added',
  'least',
  'most',
  // the trades of a public address
  'apartResult',
  'fundingApart',
  'heldPaid',
  // what one trade may need behind it
  'upTo',
  // a loan on coins somebody keeps
  'owed',
  'charged',
  'pledged',
  'soldBelow',
  'sellsAt',
  'yearly',
  'room',
  'fall',
  // what an account lends out at the venue
  'lentOut',
  'interest',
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
  'watermark',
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
  // a copied account was given nothing, and a price can be missing
  'start',
  'made',
  'fundingApart',
  'upTo',
  // a loan whose price or rate isn't known right now
  'yearly',
  'room',
  'fall',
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
  'until',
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
  'endedAt',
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
  'keptAt',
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

/** The same few prices, limits and times stand in answer after answer. Each keeps what was made of it, until so many are kept. */
const MOST_KEPT = 16_384;
/** The longest an amount can be written: a sign, 20 digits, the point and 18 more. Anything longer is read, but not kept. */
const LONGEST_AMOUNT = 40;
const amounts = new Map<string, bigint>();
const amountTexts = new Map<bigint, string>();
const timeTexts = new Map<number, string>();

function keep<K, V>(kept: Map<K, V>, key: K, made: V): V {
  if (kept.size >= MOST_KEPT) kept.clear();
  kept.set(key, made);
  return made;
}

function amountOf(text: string): bigint {
  const before = amounts.get(text);
  if (before !== undefined) return before;
  const amount = parseAmount(text);
  return text.length > LONGEST_AMOUNT ? amount : keep(amounts, text, amount);
}
const textOfAmount = (amount: bigint): string => amountTexts.get(amount) ?? keep(amountTexts, amount, formatAmount(amount));
const textOfTime = (time: Date): string => timeTexts.get(time.getTime()) ?? keep(timeTexts, time.getTime(), time.toISOString());

export function encodeVenueWire(value: unknown): unknown {
  if (typeof value === 'bigint') return textOfAmount(value);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return textOfTime(value);
  if (Array.isArray(value)) return value.map(encodeItem);
  // A copy is made at its full size at once. An object that grows key by key is laid out anew every few keys.
  const out: Record<string, unknown> = { ...value };
  let gaps = false;
  for (const key in out) {
    const inner = out[key];
    if (inner === undefined) gaps = true;
    else if (key === '__proto__') return encodeByKey(value);
    else if ((typeof inner === 'bigint' || (typeof inner === 'object' && inner !== null)) && !OPAQUE_FIELDS.has(key))
      out[key] = encodeVenueWire(inner);
  }
  return gaps ? withoutGaps(out) : out;
}

const encodeItem = (item: unknown): unknown => encodeVenueWire(item);

/** Assigning a key named `__proto__` sets no field, which a copy would. */
function encodeByKey(value: object): unknown {
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (inner !== undefined) out[key] = OPAQUE_FIELDS.has(key) ? inner : encodeVenueWire(inner);
  }
  return out;
}

function withoutGaps(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key in value) if (value[key] !== undefined) out[key] = value[key];
  return out;
}

export function decodeVenueWire<T>(value: unknown): T {
  return decode<T>(value, PLAIN, false);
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
  const text = textByRows(value);
  lasting.set(value, text);
  return text;
}

/** What the rows of a lasting value read as, where a row isn't marked as lasting itself. The next list often holds most of the same rows. */
const rowTexts = new WeakMap<object, string>();

const textOf = (value: unknown): string | undefined => JSON.stringify(encodeVenueWire(value));
const lasts = (row: unknown): row is object => typeof row === 'object' && row !== null && lasting.has(row);

/** A row that lasts, written once. */
function lastingRowText(row: object): string {
  const text = lasting.get(row) ?? textOf(row) ?? 'null';
  lasting.set(row, text);
  return text;
}

/** A row of a value that lasts, which therefore lasts too. */
function rowText(row: unknown): string | undefined {
  if (row === null || typeof row !== 'object' || row instanceof Date) return textOf(row);
  if (lasting.has(row)) return lastingRowText(row);
  const text = rowTexts.get(row) ?? textOf(row);
  if (text !== undefined) rowTexts.set(row, text);
  return text;
}

/** A list put together from what its rows read as: only a row that wasn't written yet costs anything. */
function rowsText(rows: readonly unknown[], textOfRow: (row: unknown) => string | undefined): string {
  // Put one behind the other and never joined, as in `venueWireText`. A loop, because `map` leaves a hole where JSON says null.
  let texts = '';
  for (const row of rows) {
    const text = textOfRow(row) ?? 'null';
    texts += texts === '' ? text : `,${text}`;
  }
  return `[${texts}]`;
}

/** A lasting value put together from its rows: those of a list, of a list in a field, or the fields themselves. */
function textByRows(value: object): string {
  if (Array.isArray(value)) return rowsText(value, rowText);
  let texts = '';
  for (const [key, inner] of Object.entries(value)) {
    // `encodeByKey` leaves this one out too.
    if (key === '__proto__') continue;
    const text = OPAQUE_FIELDS.has(key) ? JSON.stringify(inner) : Array.isArray(inner) ? rowsText(inner, rowText) : rowText(inner);
    if (text !== undefined) texts += `${texts === '' ? '' : ','}${JSON.stringify(key)}:${text}`;
  }
  return `{${texts}}`;
}

/** The text of a value of which something lasts, or null. The first row speaks for its list: no other list is searched for nothing. */
function keptText(value: unknown): string | null {
  if (lasts(value)) return lastingText(value);
  return Array.isArray(value) && lasts(value[0]) ? rowsText(value, (row) => (lasts(row) ? lastingRowText(row) : textOf(row))) : null;
}

/**
 * The same text as `JSON.stringify(encodeVenueWire(answer))`. What stands under `value` and lasts, or a row of it that does, is not
 * written again for each reader.
 */
export function venueWireText(answer: unknown): string {
  const kept = answer !== null && typeof answer === 'object' && 'value' in answer ? keptText(answer.value) : null;
  if (answer === null || typeof answer !== 'object' || kept === null) return JSON.stringify(encodeVenueWire(answer));
  // Put one behind the other and never joined: a join would copy the whole kept text for each reader.
  let fields = '';
  for (const [key, inner] of Object.entries(answer)) {
    const text = key === 'value' ? `"value":${kept}` : JSON.stringify(encodeVenueWire({ [key]: inner })).slice(1, -1);
    if (text !== '') fields += fields === '' ? text : `,${text}`;
  }
  return `{${fields}}`;
}

const ANSWER_FIELDS: ReadonlySet<string> = new Set(['venueId,value,asOf,reportedAt', 'venueId,account,value,asOf,reportedAt']);
const ANSWER_BEGINS = /^\{"venueId":"[^"\\]*",(?:"account":"[^"\\]*",)?"value":/;
const ANSWER_ENDS = /^,"asOf":"[^"\\]*","reportedAt":(?:null|"[^"\\]*")\}$/;

/** Reads an answer that came as `text`. What it says under `value` keeps the very words it came in, for whoever passes it on. */
export function readVenueAnswer<T>(text: string, parsed?: unknown): T {
  // What is parsed here belongs to nobody else, so it is read in place.
  const answer = parsed === undefined ? decode<T>(JSON.parse(text), PLAIN, true) : decode<T>(parsed, PLAIN, false);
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

/** What a field's name says about it, all in one number, so that each key is looked up once. */
const [AMOUNT, OR_OBJECT, NULLABLE, DATE, READ_AT_PARENT, OPAQUE, MONEY_PARENT, WORDS, PROTO] = [1, 2, 4, 8, 16, 32, 64, 128, 256] as const;
interface Field {
  readonly key: string;
  readonly use: number;
}
/** A field whose name says nothing, and the answer itself. */
const PLAIN: Field = { key: '', use: 0 };
const FIELDS: ReadonlyMap<string, Field> = /* @__PURE__ */ (() => {
  const uses = new Map<string, number>([['__proto__', PROTO]]);
  const named: readonly (readonly [ReadonlySet<string>, number])[] = [
    [AMOUNT_FIELDS, AMOUNT],
    [AMOUNT_OR_OBJECT_FIELDS, OR_OBJECT],
    [NULLABLE_AMOUNT_FIELDS, NULLABLE],
    [DATE_FIELDS, DATE],
    [READ_AT_PARENTS, READ_AT_PARENT],
    [OPAQUE_FIELDS, OPAQUE],
    [MONEY_VALUE_PARENTS, MONEY_PARENT],
  ];
  for (const [names, use] of named) for (const name of names) uses.set(name, (uses.get(name) ?? 0) | use);
  return new Map([...uses].map(([key, use]) => [key, { key, use }]));
})();
const fieldOf = (key: string): Field => FIELDS.get(key) ?? PLAIN;

/** Two names mean what the field around them says: `value` may also be words, and `at` is only sometimes a time. */
const VALUE_OR_WORDS: Field = { key: 'value', use: AMOUNT | OR_OBJECT | WORDS };
const READ_AT: Field = { key: 'at', use: DATE };
function fieldIn(parent: Field, key: string): Field {
  if (key === 'value' && (parent.use & MONEY_PARENT) === 0) return VALUE_OR_WORDS;
  if (key === 'at' && (parent.use & READ_AT_PARENT) !== 0) return READ_AT;
  return fieldOf(key);
}

/** `own`: nobody else holds `value`, so it may be changed where it stands. */
function decode<T>(value: unknown, field: Field, own: boolean): T;
function decode(value: unknown, field: Field, own: boolean): unknown {
  const { key, use } = field;
  if (typeof value === 'string') return decodeText(value, field);
  if ((use & (AMOUNT | OR_OBJECT)) === AMOUNT) {
    if (value === null && (use & NULLABLE) !== 0) return null;
    if (typeof value === 'number') throw new VenueWireError(`${key} is a JSON number; money travels as a decimal string`);
    throw new VenueWireError(
      `${key} must be a decimal string, got ${value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value}`,
    );
  }
  if (Array.isArray(value)) {
    const items: unknown[] = own ? value : value.slice();
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item === undefined) continue;
      const read: unknown = decode(item, field, own);
      if (read !== item) items[i] = read;
    }
    return items;
  }
  if (value === null || typeof value !== 'object') {
    if ((use & AMOUNT) !== 0 && typeof value === 'number')
      throw new VenueWireError(`${key} is a JSON number; money travels as a decimal string`);
    return value;
  }
  // A copy is made at its full size at once. An object that grows key by key is laid out anew every few keys.
  const out = own ? (value as Record<string, unknown>) : { ...value };
  for (const k in out) {
    const inner = out[k];
    const innerField = fieldIn(field, k);
    if ((innerField.use & OPAQUE) !== 0 || (innerField === PLAIN && (inner === null || typeof inner !== 'object'))) continue;
    const read: unknown = decode(inner, innerField, own);
    // Assigning a key named `__proto__` sets no field, and here one stands already.
    if (innerField.use === PROTO) delete out[k];
    if (read !== inner || innerField.use === PROTO) out[k] = read;
  }
  return out;
}

function decodeText(value: string, { key, use }: Field): unknown {
  if ((use & AMOUNT) !== 0) {
    // Known to be words before it is tried: a list of markets holds hundreds, and an error for each is slow.
    if ((use & WORDS) !== 0 && !STARTS_AS_AMOUNT.test(value)) return value;
    try {
      return amountOf(value);
    } catch (err) {
      if ((use & WORDS) !== 0) return value;
      throw new VenueWireError(`${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if ((use & DATE) !== 0) {
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) throw new VenueWireError(`${key} "${value}" is not a time`);
    return at;
  }
  return value;
}
