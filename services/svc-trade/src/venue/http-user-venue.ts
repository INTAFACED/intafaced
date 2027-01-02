import {
  VENUE_LANE_HEADER,
  VenueRefusalError,
  decodeVenueWire,
  encodeVenueWire,
  isLastingWire,
  lastingWire,
  readFillPages,
  readVenueAnswer,
  userVenueReads,
  venueBusyWords,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueFillsPage,
  type UserVenue,
  type UserVenueCircleRoute,
  type UserVenueDepositRoute,
  type UserVenueDescriptor,
  type UserVenueReads,
  type AsOf,
  type VenueBook,
  type VenueBookListener,
  type VenuePrint,
  type VenueMarksListener,
  type VenueMarksUpdate,
  type VenueRefusal,
  type VenueTradesListener,
  type VenueIntentKind,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { readServerEvents } from '@intafaced/contracts/push-stream';
import { askOverOpenLine, type ReadAnswer } from './read-line.js';
import { requestLane, type RequestLane } from './venue-lane.js';

export interface HttpUserVenueOptions {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly submitTimeoutMs?: number;
  readonly fetch?: typeof fetch;
  readonly onRead?: (path: string) => void;
}

export interface HttpVenueInfo {
  readonly venue: UserVenueDescriptor;
  readonly chainId: number;
  readonly depositRoute: UserVenueDepositRoute | null;
  readonly walletReads: VenueWalletReads | null;
  /** The way in over Circle with its price now. Undefined: this venue has none. Null: it has one, and nobody can say the price now. */
  readonly circleDeposit: UserVenueCircleRoute | null | undefined;
}

export interface VenueWalletReads {
  readonly baseUrl: string;
  readonly perpDexs: readonly string[];
}

export function readWalletReads(raw: unknown): VenueWalletReads | null {
  if (raw === null || raw === undefined || typeof raw !== 'object' || !('baseUrl' in raw) || !('perpDexs' in raw)) return null;
  const { baseUrl, perpDexs } = raw;
  if (typeof baseUrl !== 'string' || !/^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(baseUrl)) return null;
  if (!Array.isArray(perpDexs)) return null;
  const dexs: string[] = [];
  for (const d of perpDexs) {
    if (typeof d !== 'string' || !/^[a-z0-9]{1,15}$/.test(d)) return null;
    dexs.push(d);
  }
  return { baseUrl, perpDexs: dexs };
}

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

/** `practice`: nobody else's route may ask a wallet to put anything into its payment. */
export function readDepositRoute(raw: unknown, practice = false): UserVenueDepositRoute | null {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const token = typeof r.token === 'string' ? r.token.toLowerCase() : '';
  const address = typeof r.address === 'string' ? r.address.toLowerCase() : '';
  if (
    typeof r.chainId !== 'number' ||
    !Number.isSafeInteger(r.chainId) ||
    r.chainId <= 0 ||
    !ADDRESS_RE.test(token) ||
    !ADDRESS_RE.test(address) ||
    typeof r.tokenDecimals !== 'number' ||
    !Number.isInteger(r.tokenDecimals) ||
    r.tokenDecimals < 0 ||
    r.tokenDecimals > 18 ||
    typeof r.asset !== 'string' ||
    r.asset.trim() === ''
  )
    return null;
  const minimum = typeof r.minimum === 'string' && /^(0|[1-9]\d*)(\.\d+)?$/.test(r.minimum) ? r.minimum : null;
  const confirmations =
    typeof r.confirmations === 'number' && Number.isSafeInteger(r.confirmations) && r.confirmations > 0 ? r.confirmations : null;
  const network = typeof r.network === 'string' && r.network.trim() !== '' ? r.network : null;
  const warning = typeof r.warning === 'string' && r.warning.trim() !== '' ? r.warning : null;
  const arrivalSeconds =
    typeof r.arrivalSeconds === 'number' && Number.isSafeInteger(r.arrivalSeconds) && r.arrivalSeconds > 0 ? r.arrivalSeconds : null;
  return {
    chainId: r.chainId,
    token,
    tokenDecimals: r.tokenDecimals,
    address,
    asset: r.asset,
    minimum,
    confirmations,
    network,
    warning,
    ...(r.credits === 'sender' || r.credits === 'account' ? { credits: r.credits } : {}),
    arrivalSeconds,
    ...(practice && r.namesAccount === true ? { namesAccount: true as const } : {}),
  };
}

/** All of it or nothing: half a route over Circle is money that never arrives. */
export function readCircleRoute(raw: unknown): UserVenueCircleRoute | null {
  const route = readDepositRoute(raw);
  const circle: unknown = route === null ? null : Reflect.get(Object(raw), 'circle');
  if (route === null || route.minimum === null || circle === null || typeof circle !== 'object') return null;
  const { fee, domain, forwarder, tokenName, tokenVersion }: Record<string, unknown> = { ...circle };
  if (
    typeof fee !== 'string' ||
    !/^(0|[1-9]\d*)(\.\d+)?$/.test(fee) ||
    typeof domain !== 'number' ||
    !Number.isSafeInteger(domain) ||
    domain < 0 ||
    typeof forwarder !== 'string' ||
    !ADDRESS_RE.test(forwarder.toLowerCase()) ||
    typeof tokenName !== 'string' ||
    tokenName === '' ||
    typeof tokenVersion !== 'string' ||
    tokenVersion === ''
  )
    return null;
  return { ...route, circle: { fee, domain, forwarder: forwarder.toLowerCase(), tokenName, tokenVersion } };
}

/** Circle's price is asked for again after this long. An older one could be too little, and then the money waits at Circle. */
const CIRCLE_PRICE_MS = 60_000;

type Failure = {
  readonly kind: 'not_sent' | 'timeout' | 'connection_lost' | 'error_after_send';
  readonly detail: string;
  /** It was asked too much this minute, and says when it answers again. */
  readonly busySeconds?: number;
};

/** People read these on their screens, so they name no address of ours. The address and the reason are the error's cause, for the log. */
const NO_READ: Readonly<Record<Failure['kind'], string>> = {
  not_sent: 'could not be reached',
  timeout: 'did not answer in time',
  connection_lost: 'could not be reached',
  error_after_send: 'gave no usable answer',
};

/** How long an exchange that was asked too much says to wait. Null: it was something else, or it doesn't say. */
function busySecondsOf({ status, headers }: Pick<ReadAnswer, 'status' | 'headers'>): number | null {
  const said = status === 429 ? (headers.get('retry-after') ?? '') : '';
  return /^[1-9]\d{0,3}$/.test(said) ? Number(said) : null;
}

const NOT_SENT_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

function causeCode(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 4 && e && typeof e === 'object'; i += 1) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

function classifyFetchFailure(err: unknown): Failure {
  const name = (err as { name?: unknown } | null)?.name;
  if (name === 'TimeoutError' || name === 'AbortError') return { kind: 'timeout', detail: 'no answer within the timeout' };
  const code = causeCode(err);
  if (code && NOT_SENT_CODES.has(code)) return { kind: 'not_sent', detail: `the connection was refused (${code})` };
  return { kind: 'connection_lost', detail: `the connection was lost (${code ?? (err as Error)?.message ?? 'unknown'})` };
}

export type ConnectedHttpUserVenue = HttpUserVenue & UserVenueReads;

const isValidDate = (d: Date): boolean => !Number.isNaN(d.getTime());
const fastAmounts = new Map<string, bigint>();
const fastParseAmount = (text: string): bigint => {
  const hit = fastAmounts.get(text);
  if (hit !== undefined) return hit;
  const amt = parseAmount(text);
  if (text.length <= 40) {
    if (fastAmounts.size >= 4_096) fastAmounts.clear();
    fastAmounts.set(text, amt);
  }
  return amt;
};

/** Fast decoder for the common field-level delta patches (`mark`, `index`, `feed`, `markPrice`, `indexPrice`, `pricesOf`). Returns null to fall back to full `decodeVenueWire`. */
function fastDecodeFieldPatch(raw: object): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const k in raw) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return null;
    const v: unknown = Reflect.get(raw, k);
    if (k === 'markPrice' || k === 'indexPrice' || k === 'openPrice' || k === 'baseVolume' || k === 'volume') {
      if (typeof v !== 'string') return null;
      out[k] = fastParseAmount(v);
    } else if (k === 'pricesOf') {
      if (typeof v !== 'string') return null;
      const d = new Date(v);
      if (!isValidDate(d)) return null;
      out[k] = d;
    } else if (k === 'mark' || k === 'index') {
      if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
      const known: unknown = Reflect.get(v, 'known');
      const val: unknown = Reflect.get(v, 'value');
      if (known === true && typeof val === 'string') {
        let n = 0;
        for (const _ in v) n += 1;
        if (n !== 2) return null;
        out[k] = { known: true, value: fastParseAmount(val) };
      } else if (known === false) {
        let n = 0;
        for (const _ in v) n += 1;
        if (n !== 1) return null;
        out[k] = { known: false };
      } else return null;
    } else if (k === 'feed') {
      if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
      const known: unknown = Reflect.get(v, 'known');
      const fv: unknown = Reflect.get(v, 'value');
      if (known === false) {
        let n = 0;
        for (const _ in v) n += 1;
        if (n !== 1) return null;
        out[k] = { known: false };
      } else if (known === true && fv !== null && typeof fv === 'object' && !Array.isArray(fv)) {
        const state: unknown = Reflect.get(fv, 'state');
        const lastOracleUpdateAt: unknown = Reflect.get(fv, 'lastOracleUpdateAt');
        const sr: unknown = Reflect.get(fv, 'staleRule');
        if (typeof state !== 'string' || typeof lastOracleUpdateAt !== 'string' || sr === null || typeof sr !== 'object') return null;
        const d = new Date(lastOracleUpdateAt);
        if (!isValidDate(d)) return null;
        let fCount = 0;
        for (const _ in fv) fCount += 1;
        let rCount = 0;
        for (const _ in v) rCount += 1;
        if (fCount !== 3 || rCount !== 2) return null;
        const srKnown: unknown = Reflect.get(sr, 'known');
        const srVal: unknown = Reflect.get(sr, 'value');
        if (srKnown !== true || typeof srVal !== 'string') return null;
        out[k] = { known: true, value: { state, lastOracleUpdateAt: d, staleRule: { known: true, value: srVal } } };
      } else return null;
    } else {
      return null;
    }
  }
  return out;
}

const BOOK_STREAM_RETRY_MS = 1_000;
const BOOK_STREAM_SILENT_MS = 40_000;

/** Market-wide lists read constantly: kept for `sameList` reuse regardless of byte length. */
const MARKET_LISTS_KEPT: ReadonlySet<string> = new Set(['/markets', '/perpetual-prices', '/spot-now', '/spot-days']);
/** The lists that come back the very same for a long time: market lists, and what a busy account has done. A chart moves with every price. */
const LISTS_KEPT: ReadonlySet<string> = new Set([...MARKET_LISTS_KEPT, '/fills', '/funding-payments', '/order-history']);
const LONG_LIST = 50_000;
/**
 * As much text as may be kept of them together. A list weighs up to five times its text once it is read out: 0.8 MB of fills hold
 * 3.7 MB, 0.5 MB of markets 1.5 MB. The process has a few hundred MB for everything it does.
 */
const LONG_LISTS_KEPT = 24_000_000;
/** A market list moves with every price, so one that has moved on never comes back. Accounts on other fee tiers read another one at the same time. */
const MARKET_LIST_VERSIONS_KEPT = 4;
const endOfLongList = (path: string, text: string): number =>
  MARKET_LISTS_KEPT.has(path) || (LISTS_KEPT.has(path) && text.length >= LONG_LIST) ? endOfList(text) : 0;

/** Pure read-only venue endpoints that may coalesce identical concurrent in-flight requests within the same lane. Never includes `/prepare`, `/submit`, or any mutation. */
const SINGLEFLIGHT_READS: ReadonlySet<string> = new Set([
  '/markets',
  '/book',
  '/wide-book',
  '/best-prices',
  '/perpetual-prices',
  '/spot-days',
  '/spot-now',
  '/funding-history',
  '/price-history',
  '/trades',
  '/candles',
  '/past-prices',
  '/open-interest-changes',
  '/balances',
  '/balance-glance',
  '/open-orders',
  '/trailing-stop-placed',
  '/order-by-client-id',
  '/order-history',
  '/orders-over-time',
  '/fills',
  '/positions',
  '/withdrawal',
  '/withdrawal-terms',
  '/deposit-routes',
  '/deposits',
  '/arrivals',
  '/departures',
  '/own-moves',
  '/loan',
  '/lending',
  '/builder-fee-approval',
  '/fee-status',
  '/referral',
  '/builder-totals',
  '/builder-claims',
  '/builder-account-mode',
  '/agents',
  '/leverage',
  '/isolated-margin',
  '/account-summary',
  '/account-history',
  '/account-mode',
  '/position-mode',
  '/vaults',
  '/vault-holdings',
  '/staking',
  '/staking-account',
  '/liquidation-status',
  '/liquidations',
  '/insurance-fund',
  '/adl-rules',
  '/deleverages',
  '/liquidation-alerts',
  '/market-margin',
  '/settlements',
  '/funding-payments',
  '/sub-accounts',
  '/sub-account-opening',
  '/account-copy',
  '/borrowed-books',
]);

/** Account-mutating endpoints dispatched through `userVenueReads`: bump the account's singleflight epoch on start and settle. */
const ACCOUNT_MUTATING_PATHS: ReadonlySet<string> = new Set([
  '/copy-account',
  '/undo-copy',
  '/forget-copied',
  '/read-for-copy',
  '/start-run',
  '/add-to-run',
  '/bring-run-back',
]);

/**
 * Who may act for an account, and the most of our fee it agreed to. No order changes either, and every order asked for them some twenty times over,
 * which used up what the exchange answers in a minute (intafaced#23141). An answer serves a person's requests for these few seconds, until a permission
 * given or taken from here, or a question with `now`. Our own jobs, which no screen asks again a moment later, always ask the exchange.
 */
const PERMISSION_READS: ReadonlySet<string> = new Set(['/agents', '/builder-fee-approval']);
const PERMISSION_KEPT_MS = 10_000;
const MAX_PERMISSIONS = 4_096;
/** What a submit can be without touching a permission. Anything else drops the kept ones. */
const ORDER_INTENTS: ReadonlySet<VenueIntentKind> = new Set<VenueIntentKind>([
  'place_order',
  'place_orders',
  'amend_order',
  'replace_order',
  'move_trigger',
  'cancel_order',
  'cancel_orders',
  'update_leverage',
]);

const MAX_ACCOUNT_EPOCHS = 16_384;
const MAX_ETAG_READS = 2_048;
/** As much text as the answers kept by their question may have together. They weigh what the long lists do. */
const ETAG_TEXT_KEPT = 24_000_000;
const ETAG_ANSWER_KEYS: ReadonlySet<string> = new Set(['venueId', 'account', 'value', 'asOf', 'reportedAt']);

interface CachedEtagRead {
  readonly etag: string;
  readonly accountKey: string | null;
  readonly venueId: string | undefined;
  readonly account: string | undefined;
  readonly value: object;
  /** How long the answer was as text. */
  readonly size: number;
}

function etagEntryOf(next: {
  readonly etag: string;
  readonly accountKey: string | null;
  readonly decoded: unknown;
  readonly size: number;
}): CachedEtagRead | null {
  const { etag, accountKey, decoded, size } = next;
  if (decoded === null || typeof decoded !== 'object' || Array.isArray(decoded) || !('value' in decoded)) return null;
  for (const [key, inner] of Object.entries(decoded)) {
    if (inner === undefined) continue;
    if (!ETAG_ANSWER_KEYS.has(key)) return null;
  }
  const value: unknown = Reflect.get(decoded, 'value');
  const asOf: unknown = Reflect.get(decoded, 'asOf');
  const venueId: unknown = Reflect.get(decoded, 'venueId');
  const account: unknown = Reflect.get(decoded, 'account');
  if (value === null || typeof value !== 'object') return null;
  if (!(asOf instanceof Date) || Number.isNaN(asOf.getTime())) return null;
  if (venueId !== undefined && typeof venueId !== 'string') return null;
  if (account !== undefined && typeof account !== 'string') return null;
  lastingWire(value);
  return { etag, accountKey, venueId, account, value, size };
}

function parse304Times(
  headers: ReadAnswer['headers'],
):
  | { readonly ok: true; readonly asOf: Date; readonly reportedAt: Date | null | undefined }
  | { readonly ok: false; readonly detail: string } {
  const rawAsOf = headers.get('x-venue-as-of');
  if (!rawAsOf) return { ok: false, detail: 'HTTP 304 missing x-venue-as-of' };
  const asOf = new Date(rawAsOf);
  if (Number.isNaN(asOf.getTime())) return { ok: false, detail: 'HTTP 304 invalid x-venue-as-of' };
  const rawReportedAt = headers.get('x-venue-reported-at');
  if (rawReportedAt === null) return { ok: true, asOf, reportedAt: undefined };
  if (rawReportedAt === 'null') return { ok: true, asOf, reportedAt: null };
  if (rawReportedAt === '') return { ok: false, detail: 'HTTP 304 invalid x-venue-reported-at' };
  const reportedAt = new Date(rawReportedAt);
  if (Number.isNaN(reportedAt.getTime())) return { ok: false, detail: 'HTTP 304 invalid x-venue-reported-at' };
  return { ok: true, asOf, reportedAt };
}

function accountKeyOf(account: unknown): string | null {
  if (typeof account !== 'object' || account === null) return null;
  if (!('venueId' in account) || !('owner' in account)) return null;
  const { venueId, owner } = account;
  if (typeof venueId !== 'string' || typeof owner !== 'string') return null;
  return `${venueId}\u0000${owner.toLowerCase()}`;
}

function bodyAccountKey(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('account' in body)) return null;
  return accountKeyOf(body.account);
}

/** What follows a list: when it was read. Every answer carries its own time, also while nothing in the list has moved. */
const LIST_END = '],"asOf":';
const READ_AT = /^,"asOf":"[^"\\]*","reportedAt":(?:null|"[^"\\]*")\}$/;
const FILL_LIST = /^\{"venueId":"[^"\\]+","account":"[^"\\]+","value":\[\{/;

/** Start only from a plain practice answer with one value array and no extra or repeated envelope keys. */
function plainFillList(text: string, parsed: unknown): boolean {
  return (
    FILL_LIST.test(text) &&
    typeof parsed === 'object' &&
    parsed !== null &&
    Object.keys(parsed).join() === 'venueId,account,value,asOf,reportedAt' &&
    JSON.stringify(parsed) === text
  );
}

/** Where the list ends and only its times follow, or 0 for an answer laid out another way. */
function endOfList(text: string): number {
  const end = text.lastIndexOf(LIST_END) + 1;
  return READ_AT.test(text.slice(end)) ? end : 0;
}

/** The calls name what a reader wants of an answer `options` or `opts` (`USER_VENUE_READS`). */
const asksFresh = ({ options, opts }: Record<string, unknown>): boolean =>
  [options, opts].some((wants) => typeof wants === 'object' && wants !== null && 'fresh' in wants && wants.fresh === true);

/** Where the JSON value that starts here ends, or -1. What stands inside is judged by JSON.parse; this only finds the end of it. */
function endOfValue(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 34) {
      for (i += 1; text.charCodeAt(i) !== 34; i += 1) {
        if (i >= text.length) return -1;
        if (text.charCodeAt(i) === 92) i += 1;
      }
      if (depth === 0) return i + 1;
    } else if (c === 123 || c === 91) depth += 1;
    else if (c === 125 || c === 93) {
      if (depth === 0) return i > start ? i : -1;
      depth -= 1;
      if (depth === 0) return i + 1;
    } else if (c === 44 && depth === 0) return i > start ? i : -1;
  }
  return -1;
}

/** A row shorter than this is read out whole when it moved: looking for the part that did costs more. */
const LONG_ROW = 512;
/** Where each field of a row stands, counted from the row's start: its name, its value, and the sign after it, three numbers a field. */
type RowFields = Int32Array;
/** Every place asked for is there; the 0 is only for the type. */
const placeOf = (places: Int32Array, i: number): number => places[i] ?? 0;
/** Where each row of a kept list starts in its text, and one place more: what follows the sign after the last row. */
interface ListRows {
  readonly starts: Int32Array;
  /** Read only once a row has moved. Null: a row that is always read out whole. */
  readonly fields: (RowFields | null | undefined)[];
}

interface KeptList {
  /** The text up to the end of the list, by which it is found. */
  readonly list: string;
  readonly read: object;
  rows?: ListRows | null;
}

const LIST_BEGINS = /^\{"venueId":"[^"\\]*",(?:"account":"[^"\\]*",)?"value":\[(?=\{)/;

/** Null for a list laid out another way: that one is always read out whole. */
function rowsOf(list: string): ListRows | null {
  let at = LIST_BEGINS.exec(list)?.[0].length ?? 0;
  if (at === 0) return null;
  const starts = [at];
  while (at < list.length) {
    const end = endOfValue(list, at);
    if (end < 0) return null;
    at = end + 1;
    starts.push(at);
    const after = list[end];
    if (after === ']') return at === list.length ? { starts: Int32Array.from(starts), fields: [] } : null;
    if (after !== ',') return null;
  }
  return null;
}

/** Null unless the text names exactly the fields that were read out of it, in their order: none twice, none written another way. */
function fieldsOf(row: string, read: object): RowFields | null {
  if (row.length < LONG_ROW || row[0] !== '{') return null;
  const places: number[] = [];
  let at = 1;
  for (const key of Object.keys(read)) {
    const name = `"${key}":`;
    if (!row.startsWith(name, at)) return null;
    const value = at + name.length;
    const end = endOfValue(row, value);
    if (end < 0) return null;
    places.push(at, value, end);
    at = end + 1;
    if (row[end] === '}') return at === row.length && places.length === Object.keys(read).length * 3 ? Int32Array.from(places) : null;
    if (row[end] !== ',') return null;
  }
  return null;
}

interface MovedRow {
  readonly moved: string[];
  readonly fields: RowFields;
  readonly end: number;
}

/**
 * What moved in one row: the text of its fields that did, and where all of them stand now. Null when the row holds other fields
 * than before. Every other sign of the row was compared, so what isn't named here is the same.
 */
function movedFields(
  before: { readonly list: string; readonly start: number; readonly fields: RowFields },
  text: string,
  start: number,
): MovedRow | null {
  const { list, fields } = before;
  if (text[start] !== '{') return null;
  const count = fields.length / 3;
  const moved: string[] = [];
  let now = fields;
  /** How much further back the text stands than it did, for what has moved so far. */
  let shift = 0;
  const same = (from: number, to: number) => {
    const [a, b] = [placeOf(fields, from * 3), placeOf(fields, to * 3 - 1) + 1];
    return text.slice(start + a + shift, start + b + shift) === list.slice(before.start + a, before.start + b);
  };
  for (let f = 0; f < count; f += 1) {
    // Few fields of a row move, so the next one that did is found by halving, and what lies before it is compared in one piece.
    const first = f;
    let last = same(f, count) ? count : count - 1;
    while (f < last) {
      const half = (f + last + 1) >> 1;
      if (same(f, half)) f = half;
      else last = half - 1;
    }
    if (shift !== 0) for (let i = first * 3; i < f * 3; i += 1) now[i] = placeOf(fields, i) + shift;
    if (f === count) break;
    const [name, value, end] = [placeOf(fields, f * 3), placeOf(fields, f * 3 + 1), placeOf(fields, f * 3 + 2)];
    const at = start + name + shift;
    const valueAt = at + value - name;
    if (text.slice(at, valueAt) !== list.slice(before.start + name, before.start + value)) return null;
    const endAt = endOfValue(text, valueAt);
    if (endAt < 0 || text[endAt] !== list[before.start + end]) return null;
    moved.push(text.slice(at, endAt));
    if (now === fields && endAt !== start + end) now = fields.slice();
    if (now !== fields) now.set([name + shift, value + shift, endAt - start], f * 3);
    shift = endAt - (start + end);
  }
  return { moved, fields: now, end: start + placeOf(now, now.length - 1) + 1 };
}

export class HttpUserVenue implements Pick<UserVenue, 'venue' | 'submit' | 'watchBook' | 'watchTrades' | 'watchMarks'> {
  /** The long lists read out last, by their own text up to the end of the list. They are asked for all the time, so the very same list is not read out twice. */
  private readonly longLists = new Map<string, KeptList>();
  /** Only lists still in longLists, each with the exact request that read it. */
  private readonly fillRequests = new Map<string, string>();
  private longListsSize = 0;
  /** Of longLists, the versions of each market list, the one used last at the end. */
  private readonly marketVersions = new Map<string, Set<string>>();
  private readonly etagReads = new Map<string, CachedEtagRead>();
  private etagReadsSize = 0;
  private readonly inFlightReads = new Map<string, Promise<unknown>>();
  private readonly inFlightFills = new Map<string, Promise<UserVenueFillsPage>>();
  private mutationSeq = 0;
  private readonly permissions = new Map<string, { readonly answer: unknown; readonly askedAt: number }>();
  /** Goes up whenever the kept permissions are dropped, so that an answer asked for before that is not kept after it. */
  private permissionsSeq = 0;
  private readonly accountEpochs = new Map<string, number>();
  private readonly pathUrls = new Map<string, URL>();

  private urlFor(path: string): URL {
    let url = this.pathUrls.get(path);
    if (url === undefined) {
      url = new URL(path, this.opts.baseUrl);
      if (this.pathUrls.size < 256) this.pathUrls.set(path, url);
    }
    return url;
  }

  private constructor(
    readonly venue: UserVenueDescriptor,
    readonly chainId: number,
    private readonly opts: HttpUserVenueOptions,
    readonly depositRoute: UserVenueDepositRoute | null = null,
    readonly walletReads: VenueWalletReads | null = null,
    circleDeposit: UserVenueCircleRoute | null | undefined = undefined,
  ) {
    this.circle = circleDeposit === undefined ? null : { at: Date.now(), route: Promise.resolve(circleDeposit) };
  }

  private circle: { readonly at: number; readonly route: Promise<UserVenueCircleRoute | null> } | null;

  /** The way in over Circle with a price of the last minute, or null: this venue has none, or nobody can say what it costs now. */
  async circleDeposit(): Promise<UserVenueCircleRoute | null> {
    if (this.circle === null) return null;
    if (Date.now() - this.circle.at >= CIRCLE_PRICE_MS)
      this.circle = {
        at: Date.now(),
        route: HttpUserVenue.info(this.opts).then(
          (info) => (info.venue.id === this.venue.id ? (info.circleDeposit ?? null) : null),
          () => null,
        ),
      };
    return await this.circle.route;
  }

  static async connect(opts: HttpUserVenueOptions): Promise<ConnectedHttpUserVenue> {
    const info = await HttpUserVenue.info(opts);
    const client = new HttpUserVenue(info.venue, info.chainId, opts, info.depositRoute, info.walletReads, info.circleDeposit);
    const reads = userVenueReads((path, body) => client.read(path, body));
    return Object.assign(client, reads, {
      fills: (account: UserVenueAccount, since: Date, ...[past = false, opts]: [past?: boolean, opts?: { readonly fresh?: boolean }]) =>
        readFillPages(
          info.venue.id,
          (from) => client.readFillsPage({ account, since: from, past, ...(opts?.fresh === true ? { opts: { fresh: true } } : {}) }),
          since,
        ),
    });
  }

  static async info(opts: HttpUserVenueOptions): Promise<HttpVenueInfo> {
    const f = opts.fetch ?? fetch;
    const unknownVenue = { venueId: 'user-venue', code: 'venue_down' as const };
    let res: Response;
    try {
      res = await f(new URL('/venue', opts.baseUrl), { method: 'GET', signal: AbortSignal.timeout(opts.timeoutMs) });
    } catch (err) {
      throw new VenueRefusalError({ ...unknownVenue, detail: `the venue did not answer: ${classifyFetchFailure(err).detail}` });
    }
    let body: { venue?: UserVenueDescriptor; chainId?: unknown; deposit?: unknown; walletReads?: unknown; circleDeposit?: unknown };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new VenueRefusalError({ ...unknownVenue, detail: `the venue's descriptor did not parse (HTTP ${res.status})` });
    }
    const v = body.venue;
    if (
      !res.ok ||
      !v ||
      typeof v.id !== 'string' ||
      typeof v.displayName !== 'string' ||
      !['simulator', 'partner-sandbox', 'live'].includes(v.proofLevel) ||
      typeof body.chainId !== 'number' ||
      !Number.isSafeInteger(body.chainId)
    ) {
      throw new VenueRefusalError({ ...unknownVenue, detail: `the venue's descriptor is not usable (HTTP ${res.status})` });
    }
    return {
      venue: v,
      chainId: body.chainId,
      depositRoute: readDepositRoute(body.deposit, v.practice === true),
      walletReads: readWalletReads(body.walletReads),
      circleDeposit: body.circleDeposit === undefined ? undefined : readCircleRoute(body.circleDeposit),
    };
  }

  private down(detail: string): VenueRefusalError {
    return new VenueRefusalError({ venueId: this.venue.id, code: 'venue_down', detail });
  }

  private async post<T>(req: {
    readonly path: string;
    readonly bodyJson: string;
    readonly lane: RequestLane | null;
    readonly accountKey?: string | null;
    readonly timeoutMs?: number | undefined;
    readonly noDelta?: boolean;
  }): Promise<{ ok: true; value: T } | { ok: false; failure: Failure }> {
    const { path, bodyJson, lane, accountKey = null, timeoutMs = this.opts.timeoutMs, noDelta = false } = req;
    const reads = SINGLEFLIGHT_READS.has(path);
    const f = this.opts.fetch ?? (reads ? askOverOpenLine : fetch);
    const etagKey = reads ? `${path}\u0000${bodyJson}` : null;
    const startEpoch = accountKey === null ? 0 : (this.accountEpochs.get(accountKey) ?? 0);
    const cached = etagKey === null || noDelta ? undefined : this.etagReads.get(etagKey);
    // Whole-row patches for candles let the server fall back to a full page when the window rolls.
    const canDelta = (MARKET_LISTS_KEPT.has(path) || path === '/candles') && !noDelta;
    const wantDelta = canDelta && cached !== undefined && Array.isArray(cached.value);
    let res: ReadAnswer;
    try {
      res = await f(this.urlFor(path), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(lane === null ? {} : { [VENUE_LANE_HEADER]: lane }),
          ...(cached ? { 'if-none-match': cached.etag } : {}),
          ...(wantDelta ? { 'x-venue-rows-delta': path === '/candles' ? '1' : '2' } : {}),
        },
        body: bodyJson,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return { ok: false, failure: classifyFetchFailure(err) };
    }
    let reused: object | null = null;
    if (res.status === 304) {
      if (res.body) await res.body.cancel().catch(() => {});
      if (!cached) return { ok: false, failure: { kind: 'error_after_send', detail: 'HTTP 304 without a cached ETag' } };
      const responseEtag = res.headers.get('etag');
      if (responseEtag !== null && responseEtag !== cached.etag)
        return { ok: false, failure: { kind: 'error_after_send', detail: 'HTTP 304 ETag mismatch' } };
      const times = parse304Times(res.headers);
      if (!times.ok) return { ok: false, failure: { kind: 'error_after_send', detail: times.detail } };
      if (etagKey !== null && this.etagReads.get(etagKey) === cached) {
        this.etagReads.delete(etagKey);
        this.etagReads.set(etagKey, cached);
      }
      reused = {
        ...(cached.venueId !== undefined ? { venueId: cached.venueId } : {}),
        ...(cached.account !== undefined ? { account: cached.account } : {}),
        value: cached.value,
        asOf: times.asOf,
        ...(times.reportedAt !== undefined ? { reportedAt: times.reportedAt } : {}),
      };
    }
    let text = '';
    let parsed: unknown;
    const rowsBase = res.status === 200 ? res.headers.get('x-venue-rows-base') : null;
    if (reused === null && rowsBase !== null) {
      if (!wantDelta || !cached || !Array.isArray(cached.value)) {
        if (res.body) await res.body.cancel().catch(() => {});
        return { ok: false, failure: { kind: 'error_after_send', detail: 'unexpected HTTP 200 row delta response' } };
      }
      const recoverFull = (detail: string) => {
        if (etagKey !== null) this.dropEtagRead(etagKey);
        if (canDelta) return this.post<T>({ ...req, noDelta: true });
        return Promise.resolve({ ok: false as const, failure: { kind: 'error_after_send' as const, detail } });
      };
      if (rowsBase !== cached.etag) {
        return recoverFull('HTTP 200 row delta base mismatch');
      }
      try {
        text = await res.text();
        const rawDelta: unknown = JSON.parse(text);
        if (rawDelta === null || typeof rawDelta !== 'object' || Array.isArray(rawDelta)) {
          return recoverFull('HTTP 200 row delta missing patch array');
        }
        const rawPatch: unknown = Reflect.get(rawDelta, 'patch');
        const rawAsOf: unknown = Reflect.get(rawDelta, 'asOf');
        if (!Array.isArray(rawPatch) || typeof rawAsOf !== 'string') {
          return recoverFull('HTTP 200 row delta missing patch array');
        }
        const asOf = new Date(rawAsOf);
        if (Number.isNaN(asOf.getTime())) {
          return recoverFull('HTTP 200 row delta invalid asOf');
        }
        let reportedAt: Date | null | undefined;
        const hasReportedAt = Object.hasOwn(rawDelta, 'reportedAt');
        if (hasReportedAt) {
          const rawReportedAt: unknown = Reflect.get(rawDelta, 'reportedAt');
          if (rawReportedAt === null) reportedAt = null;
          else if (typeof rawReportedAt === 'string') {
            reportedAt = new Date(rawReportedAt);
            if (Number.isNaN(reportedAt.getTime())) {
              return recoverFull('HTTP 200 row delta invalid reportedAt');
            }
          } else {
            return recoverFull('HTTP 200 row delta invalid reportedAt');
          }
        }
        const nextValue = cached.value.slice();
        for (const entry of rawPatch) {
          if (!Array.isArray(entry) || entry.length !== 3) {
            return recoverFull('HTTP 200 row delta malformed entry');
          }
          const idx: unknown = entry[0];
          const kind: unknown = entry[1];
          const rawEntry: unknown = entry[2];
          if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= nextValue.length) {
            return recoverFull('HTTP 200 row delta index out of range');
          }
          if (kind === 1 && rawEntry !== null && typeof rawEntry === 'object' && !Array.isArray(rawEntry)) {
            const prev = nextValue[idx];
            if (prev === null || typeof prev !== 'object' || Array.isArray(prev)) {
              return recoverFull('HTTP 200 field patch target not object');
            }
            const patchObj = fastDecodeFieldPatch(rawEntry) ?? decodeVenueWire<Record<string, unknown>>(rawEntry);
            nextValue[idx] = { ...prev, ...patchObj };
          } else if (kind === 0) {
            nextValue[idx] = decodeVenueWire<unknown>(rawEntry);
          } else {
            return recoverFull('HTTP 200 row delta unknown patch kind');
          }
        }
        const frozenValue = lastingWire(nextValue);
        const rawVenueId: unknown = Reflect.get(rawDelta, 'venueId');
        const rawAccount: unknown = Reflect.get(rawDelta, 'account');
        if (Object.hasOwn(rawDelta, 'venueId') && typeof rawVenueId !== 'string') {
          return recoverFull('HTTP 200 row delta invalid venueId');
        }
        if (Object.hasOwn(rawDelta, 'account') && typeof rawAccount !== 'string') {
          return recoverFull('HTTP 200 row delta invalid account');
        }
        reused = {
          ...(typeof rawVenueId === 'string' ? { venueId: rawVenueId } : {}),
          ...(typeof rawAccount === 'string' ? { account: rawAccount } : {}),
          value: frozenValue,
          asOf,
          ...(hasReportedAt ? { reportedAt } : {}),
        };
        if (etagKey !== null) {
          this.keepEtagRead({ key: etagKey, accountKey, startEpoch, etag: res.headers.get('etag'), decoded: reused, size: cached.size });
        }
      } catch (err) {
        return recoverFull(
          err instanceof SyntaxError
            ? 'the row delta is not JSON'
            : `the row delta did not parse: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (reused === null) {
      try {
        text = await res.text();
        reused = res.ok ? this.sameList(path, text) : null;
        if (res.ok && !reused && MARKET_LISTS_KEPT.has(path)) reused = this.movedList(path, text);
        if (res.ok && !reused && path === '/fills' && this.venue.practice && text.length >= LONG_LIST)
          reused = this.appendedFills(bodyJson, text);
        if (reused !== null) {
          if (etagKey !== null)
            this.keepEtagRead({ key: etagKey, accountKey, startEpoch, etag: res.headers.get('etag'), decoded: reused, size: text.length });
        } else {
          parsed = JSON.parse(text);
        }
      } catch (err) {
        if (err instanceof SyntaxError) return { ok: false, failure: { kind: 'error_after_send', detail: 'the answer is not JSON' } };
        const failure = classifyFetchFailure(err);
        return { ok: false, failure: failure.kind === 'not_sent' ? { kind: 'connection_lost', detail: failure.detail } : failure };
      }
    }
    if (reused !== null) return { ok: true, value: reused as T };
    if (res.status === 422) {
      const refusal = (parsed as { refusal?: VenueRefusal }).refusal;
      if (refusal && typeof refusal.code === 'string')
        throw new VenueRefusalError({ ...refusal, venueId: refusal.venueId ?? this.venue.id });
    }
    if (!res.ok) {
      const busySeconds = busySecondsOf(res);
      const failure: Failure = { kind: 'error_after_send', detail: `HTTP ${res.status}`, ...(busySeconds === null ? {} : { busySeconds }) };
      return { ok: false, failure };
    }
    try {
      const value = readVenueAnswer<T>(text, parsed);
      const fillRequest =
        path === '/fills' && this.venue.practice && text.length >= LONG_LIST && plainFillList(text, parsed) ? bodyJson : undefined;
      this.keepList({ path, text, read: value, fillRequest });
      if (etagKey !== null)
        this.keepEtagRead({ key: etagKey, accountKey, startEpoch, etag: res.headers.get('etag'), decoded: value, size: text.length });
      return { ok: true, value };
    } catch (err) {
      return {
        ok: false,
        failure: { kind: 'error_after_send', detail: `the answer did not parse: ${err instanceof Error ? err.message : String(err)}` },
      };
    }
  }

  private keepEtagRead(next: {
    readonly key: string;
    readonly accountKey: string | null;
    readonly startEpoch: number;
    readonly etag: string | null;
    readonly decoded: unknown;
    readonly size: number;
  }): void {
    const { key, accountKey, startEpoch, etag, decoded, size } = next;
    if (accountKey !== null && (this.accountEpochs.get(accountKey) ?? 0) !== startEpoch) return;
    this.dropEtagRead(key);
    const entry = etag ? etagEntryOf({ etag, accountKey, decoded, size }) : null;
    if (!entry) return;
    this.etagReads.set(key, entry);
    this.etagReadsSize += size;
    for (const oldest of this.etagReads.keys()) {
      if (this.etagReads.size <= MAX_ETAG_READS && this.etagReadsSize <= ETAG_TEXT_KEPT) break;
      this.dropEtagRead(oldest);
    }
  }

  private dropEtagRead(key: string): void {
    this.etagReadsSize -= this.etagReads.get(key)?.size ?? 0;
    this.etagReads.delete(key);
  }

  /** What was read out of the very same list, with this answer's own time. */
  private sameList(path: string, text: string): object | null {
    const end = endOfLongList(path, text);
    const kept = end === 0 ? undefined : this.longLists.get(text.slice(0, end));
    if (!kept) return null;
    // From here on by its own text, not by the one that came: the very same string is found without comparing every letter.
    this.longLists.delete(kept.list);
    this.longLists.set(kept.list, kept);
    this.usedLast(path, kept.list);
    return { ...kept.read, ...decodeVenueWire<object>(JSON.parse(`{${text.slice(end + 1)}`)) };
  }

  /**
   * A market list in which only some rows moved: those are read out, and every other row stays the object it was. The whole text is
   * compared with the last one's, so a sign that isn't the same is either read out here or leaves the list to the ordinary reader.
   */
  private movedList(path: string, text: string): object | null {
    const end = endOfLongList(path, text);
    const last = end === 0 ? undefined : [...(this.marketVersions.get(path) ?? [])].at(-1);
    const before = last === undefined ? undefined : this.longLists.get(last);
    if (!before || !('value' in before.read) || !Array.isArray(before.read.value) || !isLastingWire(before.read.value)) return null;
    const { list } = before;
    before.rows ??= before.rows === null ? null : rowsOf(list);
    const old: readonly object[] = before.read.value;
    const { starts, fields } = before.rows ?? {};
    if (!starts || !fields || starts.length !== old.length + 1 || text.slice(0, starts[0]) !== list.slice(0, starts[0])) return null;
    const now: ListRows = { starts: starts.slice(), fields: [...fields] };
    const moved: { readonly row: number; readonly was: object | null }[] = [];
    const texts: string[] = [];
    const first = placeOf(starts, 0);
    let at = first;
    for (const [row, was] of old.entries()) {
      const start = placeOf(starts, row);
      const next = placeOf(starts, row + 1);
      if (text.slice(at, at + next - start) === list.slice(start, next)) at += next - start;
      else {
        const known: RowFields | null =
          fields[row] === undefined ? (fields[row] = fieldsOf(list.slice(start, next - 1), was)) : fields[row];
        const part: MovedRow | null = known ? movedFields({ list, start, fields: known }, text, at) : null;
        const rowEnd = part?.end ?? endOfValue(text, at);
        if (rowEnd < 0 || text[rowEnd] !== list[next - 1]) return null;
        texts.push(part ? `{${part.moved.join()}}` : text.slice(at, rowEnd));
        moved.push({ row, was: part ? was : null });
        now.fields[row] = part?.fields;
        at = rowEnd + 1;
      }
      now.starts[row + 1] = at;
    }
    if (at !== end) return null;
    try {
      const value = [...old];
      const { value: fresh } = decodeVenueWire<{ value: object[] }>(JSON.parse(`{"value":[${texts.join()}]}`));
      if (fresh.length !== moved.length) return null;
      for (const [i, one] of fresh.entries()) {
        const { row, was } = moved[i] ?? { row: old.length, was: null };
        value[row] = was ? Object.assign({ ...was }, one) : one;
      }
      const times = decodeVenueWire<object>(JSON.parse(`{${text.slice(end + 1)}`));
      const read = { ...before.read, value: lastingWire(value, text.slice(first - 1, end)), ...times };
      this.keepList({ path, text, read, fillRequest: undefined, rows: now });
      return read;
    } catch {
      // Let the ordinary reader report any malformed JSON, amounts or times.
      return null;
    }
  }

  /** Practice normally adds a few rows after a trade. Reuse only an exact match through the last old row, including
   * the account generation. Parse the addition as a standalone array so it cannot close the list and add envelope fields. */
  private appendedFills(request: string, text: string): object | null {
    const end = endOfList(text);
    if (!end) return null;
    for (const [list, key] of this.fillRequests) {
      const n = list.length - 1;
      if (key !== request || n >= end || text[n] !== ',' || text.slice(0, n) !== list.slice(0, n)) continue;
      const before = this.longLists.get(list)?.read;
      if (!before || !('value' in before) || !Array.isArray(before.value)) continue;
      try {
        const added: unknown = JSON.parse(`[${text.slice(n + 1, end)}`);
        if (!Array.isArray(added) || !added.length) return null;
        const tail = decodeVenueWire<{ value: unknown[] }>({ value: added });
        const times = decodeVenueWire<object>(JSON.parse(`{${text.slice(end + 1)}`));
        const value = lastingWire([...before.value, ...tail.value], text.slice(list.indexOf(',"value":') + ',"value":'.length, end));
        const read = { ...before, value, ...times };
        this.fillRequests.delete(list);
        this.keepList({ path: '/fills', text, read, fillRequest: request });
        return read;
      } catch {
        // Let the ordinary reader report any malformed JSON, amounts or times.
        return null;
      }
    }
    return null;
  }

  private keepList(entry: { path: string; text: string; read: unknown; fillRequest: string | undefined; rows?: ListRows }): void {
    const { path, text, read, fillRequest, rows } = entry;
    const end = endOfLongList(path, text);
    if (end === 0 || typeof read !== 'object' || read === null) return;
    const list = text.slice(0, end);
    if (!this.longLists.has(list)) this.longListsSize += end;
    this.longLists.set(list, { list, read, ...(rows ? { rows } : {}) });
    if (fillRequest !== undefined) this.fillRequests.set(list, fillRequest);
    this.usedLast(path, list);
    for (const oldest of this.longLists.keys()) {
      if (this.longListsSize <= LONG_LISTS_KEPT) break;
      this.dropList(oldest);
    }
  }

  private usedLast(path: string, list: string): void {
    if (!MARKET_LISTS_KEPT.has(path)) return;
    const versions = this.marketVersions.get(path) ?? new Set<string>();
    this.marketVersions.set(path, versions);
    versions.delete(list);
    versions.add(list);
    for (const oldest of versions) {
      if (versions.size <= MARKET_LIST_VERSIONS_KEPT) break;
      this.dropList(oldest);
    }
  }

  private dropList(list: string): void {
    if (this.longLists.delete(list)) this.longListsSize -= list.length;
    this.fillRequests.delete(list);
    for (const versions of this.marketVersions.values()) versions.delete(list);
  }

  private bumpAccountEpoch(accountKey: string | null): void {
    if (accountKey === null) return;
    this.mutationSeq += 1;
    this.accountEpochs.delete(accountKey);
    this.accountEpochs.set(accountKey, this.mutationSeq);
    if (this.accountEpochs.size > MAX_ACCOUNT_EPOCHS) {
      const oldest = this.accountEpochs.keys().next().value;
      if (oldest !== undefined) this.accountEpochs.delete(oldest);
    }
    const prefix = `${accountKey}\u0000`;
    for (const key of this.inFlightReads.keys()) {
      if (key.startsWith(prefix)) this.inFlightReads.delete(key);
    }
    for (const key of this.inFlightFills.keys()) {
      if (key.startsWith(prefix)) this.inFlightFills.delete(key);
    }
    for (const [key, entry] of this.etagReads) {
      if (entry.accountKey === accountKey) this.dropEtagRead(key);
    }
  }

  private singleflightKey(req: {
    readonly accountKey: string | null;
    readonly lane: RequestLane | null;
    readonly path: string;
    readonly bodyJson: string;
  }): string {
    const { accountKey, lane, path, bodyJson } = req;
    if (accountKey === null) return `\u0000${lane ?? ''}\u0000${path}\u0000${bodyJson}`;
    const epoch = this.accountEpochs.get(accountKey) ?? 0;
    return `${accountKey}\u0000${epoch}\u0000${lane ?? ''}\u0000${path}\u0000${bodyJson}`;
  }

  private singleflight<T>(inflight: Map<string, Promise<T>>, key: string, run: () => Promise<T>): Promise<T> {
    const existing = inflight.get(key);
    if (existing) return existing;
    const promise = run().finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });
    inflight.set(key, promise);
    return promise;
  }

  private async sendRead<T>(req: {
    readonly path: string;
    readonly bodyJson: string;
    readonly lane: RequestLane | null;
    readonly accountKey?: string | null;
  }): Promise<T> {
    this.opts.onRead?.(req.path);
    const answer = await this.post<T>(req);
    if (!answer.ok) {
      const { kind, detail, busySeconds } = answer.failure;
      // Only said, and not given as `retryAfterSeconds`: the app would wait for it and then send by itself what somebody pressed up to a minute before.
      const refused = this.down(busySeconds === undefined ? `${this.venue.displayName} ${NO_READ[kind]}` : venueBusyWords(busySeconds));
      refused.cause = new Error(`${req.path}: ${detail}`);
      throw refused;
    }
    return answer.value;
  }

  private read(path: string, body: Record<string, unknown>): Promise<unknown> {
    const lane = requestLane();
    let empty = true;
    for (const _ in body) {
      empty = false;
      break;
    }
    const bodyJson = empty ? '{}' : JSON.stringify(encodeVenueWire(body));
    const accountKey = bodyAccountKey(body);
    if (ACCOUNT_MUTATING_PATHS.has(path)) {
      this.bumpAccountEpoch(accountKey);
      return this.sendRead<unknown>({ path, bodyJson, lane, accountKey }).finally(() => this.bumpAccountEpoch(accountKey));
    }
    // A confirmation needs a reading started after this request, even if another confirmation is in flight.
    if (asksFresh(body) || !SINGLEFLIGHT_READS.has(path)) return this.sendRead<unknown>({ path, bodyJson, lane, accountKey });
    const key = this.singleflightKey({ accountKey, lane, path, bodyJson });
    const send = () => this.sendRead<unknown>({ path, bodyJson, lane, accountKey });
    if (accountKey === null || !PERMISSION_READS.has(path) || lane === null || lane === 'watch')
      return this.singleflight(this.inFlightReads, key, send);
    return this.permission({ of: `${accountKey}\u0000${path}`, bodyJson, isNow: body.now === true }, (asked) =>
      asked.isNow ? send() : this.singleflight(this.inFlightReads, key, send),
    );
  }

  /** A question with `now` is always asked, and what was kept before it is dropped. */
  private async permission(
    asked: { readonly of: string; readonly bodyJson: string; readonly isNow: boolean },
    ask: (asked: { readonly isNow: boolean }) => Promise<unknown>,
  ): Promise<unknown> {
    const key = `${asked.of}\u0000${asked.bodyJson}`;
    if (asked.isNow) this.dropPermissions(asked.of);
    const kept = this.permissions.get(key);
    const askedAt = Date.now();
    if (kept && askedAt >= kept.askedAt && askedAt - kept.askedAt < PERMISSION_KEPT_MS) return kept.answer;
    const seq = this.permissionsSeq;
    const answer = await ask(asked);
    if (asked.isNow) this.dropPermissions(asked.of);
    else if (seq === this.permissionsSeq) {
      this.permissions.delete(key);
      this.permissions.set(key, { answer, askedAt });
      if (this.permissions.size > MAX_PERMISSIONS) this.permissions.delete(this.permissions.keys().next().value ?? key);
    }
    return answer;
  }

  /** An owner's permission counts for their sub-accounts too, and it is rare, so all of them go. */
  private forgetPermissions(): void {
    this.permissionsSeq += 1;
    this.permissions.clear();
  }

  private dropPermissions(of: string): void {
    this.permissionsSeq += 1;
    for (const key of this.permissions.keys()) if (key.startsWith(`${of}\u0000`)) this.permissions.delete(key);
  }

  private readFillsPage(body: {
    readonly account: UserVenueAccount;
    readonly since: Date;
    readonly past: boolean;
    readonly opts?: { readonly fresh: true };
  }): Promise<UserVenueFillsPage> {
    const lane = requestLane();
    const bodyJson = JSON.stringify(encodeVenueWire(body));
    const accountKey = accountKeyOf(body.account);
    const send = () => this.sendRead<UserVenueFillsPage>({ path: '/fills', bodyJson, lane, accountKey });
    // Fresh fills were asked for after this request, even if the same page is on its way to somebody else.
    if (body.opts) return send();
    return this.singleflight(this.inFlightFills, this.singleflightKey({ accountKey, lane, path: '/fills', bodyJson }), send);
  }

  watchBook(symbol: string, depth: number, listener: VenueBookListener): () => void {
    return this.watchEvents({ path: '/book-stream', query: { symbol, depth: String(depth) }, onRefusal: listener.onRefusal }, (data) =>
      listener.onBook(readVenueAnswer<AsOf<VenueBook>>(data)),
    );
  }

  watchTrades(symbol: string, listener: VenueTradesListener): () => void {
    return this.watchEvents({ path: '/trades-stream', query: { symbol }, onRefusal: listener.onRefusal }, (data) =>
      listener.onTrades(decodeVenueWire<readonly VenuePrint[]>(JSON.parse(data))),
    );
  }

  watchMarks(listener: VenueMarksListener): () => void {
    return this.watchEvents({ path: '/marks-stream', query: {}, onRefusal: listener.onRefusal }, (data) =>
      listener.onMarks(decodeVenueWire<AsOf<VenueMarksUpdate>>(JSON.parse(data))),
    );
  }

  private watchEvents(
    stream: {
      readonly path: '/book-stream' | '/trades-stream' | '/marks-stream';
      readonly query: Record<string, string>;
      readonly onRefusal: (refusal: VenueRefusal) => void;
    },
    onData: (data: string) => void,
  ): () => void {
    const { path, query, onRefusal } = stream;
    const f = this.opts.fetch ?? fetch;
    let stopped = false;
    let current: AbortController | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const down = (detail: string) =>
      onRefusal({ venueId: this.venue.id, code: 'venue_down', detail: `${this.venue.displayName}: ${path}: ${detail}` });
    const open = async (): Promise<void> => {
      if (stopped) return;
      const abort = new AbortController();
      current = abort;
      let silence: ReturnType<typeof setTimeout> | null = null;
      const heard = () => {
        if (silence) clearTimeout(silence);
        silence = setTimeout(() => abort.abort(new Error('silent')), BOOK_STREAM_SILENT_MS);
        silence.unref?.();
      };
      try {
        const url = new URL(path, this.opts.baseUrl);
        for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
        const res = await f(url, { method: 'GET', headers: { accept: 'text/event-stream' }, signal: abort.signal });
        if (!res.ok || !res.body) {
          await res.body?.cancel();
          down(`HTTP ${res.status}`);
        } else {
          heard();
          await readServerEvents(
            res.body,
            (event) => {
              if (stopped) return;
              if (event.event === 'refusal') {
                const refusal = decodeVenueWire<VenueRefusal>(JSON.parse(event.data));
                onRefusal({ ...refusal, venueId: refusal.venueId ?? this.venue.id });
              } else onData(event.data);
            },
            heard,
          );
          if (!stopped) down('the stream ended');
        }
      } catch (err) {
        if (!stopped) down(err instanceof Error ? err.message : String(err));
      } finally {
        if (silence) clearTimeout(silence);
      }
      if (stopped) return;
      retry = setTimeout(() => void open(), BOOK_STREAM_RETRY_MS);
      retry.unref?.();
    };
    void open();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      current?.abort();
    };
  }

  async submit(prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome> {
    const accountKey = accountKeyOf(prepared.account);
    const changesPermissions = !ORDER_INTENTS.has(prepared.intent.kind);
    this.bumpAccountEpoch(accountKey);
    if (changesPermissions) this.forgetPermissions();
    try {
      const answer = await this.post<VenueSubmitOutcome>({
        path: '/submit',
        bodyJson: JSON.stringify(encodeVenueWire({ prepared, signature })),
        lane: requestLane(),
        timeoutMs: this.opts.submitTimeoutMs,
      });
      if (answer.ok) {
        const o = answer.value as { definite?: unknown };
        if (typeof o.definite !== 'boolean') return { definite: false, reason: 'venue_error_after_send' };
        return answer.value;
      }
      switch (answer.failure.kind) {
        case 'not_sent':
          throw this.down(`${this.venue.displayName}: /submit: nothing was sent on this attempt: ${answer.failure.detail}`);
        case 'timeout':
          return { definite: false, reason: 'timeout' };
        case 'connection_lost':
          return { definite: false, reason: 'connection_lost' };
        case 'error_after_send':
          return { definite: false, reason: 'venue_error_after_send' };
      }
    } finally {
      this.bumpAccountEpoch(accountKey);
      if (changesPermissions) this.forgetPermissions();
    }
  }
}
