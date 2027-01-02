import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import {
  USER_VENUE_READS,
  VENUE_LANE_HEADER,
  VenueRefusalError,
  VenueWireError,
  decodeVenueWire,
  encodeVenueWire,
  isTestVenue,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueCircleRoute,
  type UserVenueDepositRoute,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import { MOST_ACCOUNT_SEATS } from './account-seats.js';
import { BOX_HISTORY_KEEP_MS, boxBudgetBeside, type VenueLane } from './budget.js';
import {
  PERP_COLLATERAL_ASSET,
  type FetchLike,
  type HyperliquidNonceSource,
  type HyperliquidOptions,
  type VenueWeightMinute,
} from './core.js';
import { formatAmount } from '@intafaced/ledger-client/money';
import { circleRoutes, type ReadPage } from './circle-fee.js';
import { isJourneyRead, JOURNEY_READ_HEADER, journeyRead } from './journey-read.js';
import { HL_TESTNET } from './network.js';
import { HyperliquidUserVenue, type HlStart, type VenueLock } from './venue.js';

export const HL_TESTNET_WALLET_CHAIN_ID = HL_TESTNET.walletChainId;

/**
 * External: Hyperliquid docs (for-developers/api/bridge2): the minimum deposit is 5 USDC; a smaller amount is not credited and is lost.
 * External: Hyperliquid docs (for-developers/api/usdc, Legacy Bridge): a deposit "is credited to the account that sent it".
 * A deposit is credited "in less than 1 minute".
 */
export const HL_TESTNET_DEPOSIT_ROUTE: UserVenueDepositRoute = {
  chainId: HL_TESTNET_WALLET_CHAIN_ID,
  token: HL_TESTNET.bridgePays.token,
  tokenDecimals: HL_TESTNET.bridgePays.tokenDecimals,
  address: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
  asset: PERP_COLLATERAL_ASSET,
  minimum: '5',
  confirmations: null,
  network: HL_TESTNET.bridgePays.network,
  warning: null,
  credits: 'sender',
  arrivalSeconds: 60,
};

export interface UserVenueServerInfo {
  /** What is left of the minute for a page. */
  readonly weightLeft?: () => number | null;
  readonly chainId: number;
  readonly deposit: UserVenueDepositRoute | null;
  /** The way in over Circle, with what it costs now. Null: nobody can say that now, so it isn't offered. */
  readonly circleDeposit?: () => Promise<UserVenueCircleRoute | null>;
  readonly source?: ReplaySource;
  readonly walletReads?: VenueWalletReads;
  readonly lock?: VenueLock;
}

/** The founders' release over the wire. `real: false`: this venue holds no real money and has no lock. */
export type RealMoneyAnswer =
  | { readonly real: false }
  | { readonly real: true; readonly refused: string; readonly counted: boolean }
  | {
      readonly real: true;
      readonly refused: null;
      /** Whether the order that was asked about has gone out once, or may have. */
      readonly counted: boolean;
      readonly commit: string;
      readonly allows: readonly string[];
      readonly accounts: readonly string[];
      readonly largest: string;
      readonly largestPerDay: string;
      readonly endsAt: string;
    };

async function realMoney(lock: VenueLock | null, order: string | null): Promise<RealMoneyAnswer> {
  if (lock === null) return { real: false };
  const counted = order !== null && (await lock.counted({ purpose: 'trade', key: order }));
  try {
    const { commit, allows, accounts, largest, largestPerDay, endsAt } = await lock.release();
    return {
      real: true,
      refused: null,
      counted,
      commit,
      allows,
      accounts,
      largest: formatAmount(largest),
      largestPerDay: formatAmount(largestPerDay),
      endsAt: endsAt.toISOString(),
    };
  } catch (error) {
    return { real: true, refused: messageOf(error), counted };
  }
}

export interface VenueWalletReads {
  readonly baseUrl: string;
  readonly perpDexs: readonly string[];
}

export interface ReplaySource {
  readonly kind: 'hl-recorded' | 'hl-testnet' | 'practice';
  readonly recording: string | null;
  readonly trader: string | null;
  readonly misses: () => readonly unknown[];
  readonly save?: () => number;
}

type Answer = readonly [number, unknown];

interface ReadRoute {
  readonly name: string;
  readonly args: readonly string[];
}

const READ_BY_PATH: ReadonlyMap<string, ReadRoute> = new Map(
  Object.entries(USER_VENUE_READS).map(([name, spec]): [string, ReadRoute] => [spec.path, { name, args: spec.args }]),
);

export interface UserVenueRequest {
  readonly method: string;
  readonly path: string;
  readonly rawBody: string;
}

/** What was made of an answer that can't change any more. A venue that gives many readers one frozen answer has it packed once. */
function madeOnce<T>(kept: WeakMap<object, T>, of: unknown, make: () => T): T {
  if (of === null || typeof of !== 'object' || !Object.isFrozen(of)) return make();
  const before = kept.get(of);
  if (before !== undefined) return before;
  const made = make();
  kept.set(of, made);
  return made;
}
const wires = new WeakMap<object, unknown>();
const texts = new WeakMap<object, string | undefined>();

const MAX_NAMES_KEPT = 1_000;
const keepsWhatItIs = new Map<string, boolean>();
/** Whether the wire carries what stands under this name as it is. The wire's own list of those names decides, asked once for each name. */
function passesAsItIs(key: string): boolean {
  let passes = keepsWhatItIs.get(key);
  if (passes === undefined) {
    const probe = new Date(0);
    const packed = encodeVenueWire({ [key]: probe });
    passes = packed !== null && typeof packed === 'object' && Reflect.get(packed, key) === probe;
    if (keepsWhatItIs.size < MAX_NAMES_KEPT) keepsWhatItIs.set(key, passes);
  }
  return passes;
}

const isLasting = (value: unknown): value is object => value !== null && typeof value === 'object' && Object.isFrozen(value);

/** The same as `encodeVenueWire`, and a frozen part of a frozen value is packed once too: a market that moved keeps what didn't. */
const wireOf = (value: unknown): unknown =>
  madeOnce(wires, value, () => {
    if (value === null || typeof value !== 'object' || value instanceof Date) return encodeVenueWire(value);
    if (Array.isArray(value)) return Object.freeze(value.map(wireOf));
    // A copy that is then changed takes about half the time of one that is built up name by name.
    const out: Record<string, unknown> = { ...value };
    for (const key of Object.keys(out)) {
      const inner = out[key];
      if (inner === undefined) delete out[key];
      else if ((typeof inner === 'bigint' || (typeof inner === 'object' && inner !== null)) && !passesAsItIs(key)) out[key] = wireOf(inner);
    }
    return Object.freeze(out);
  });

const AS_OF_KEYS: ReadonlySet<string> = new Set(['venueId', 'account', 'value', 'asOf', 'reportedAt']);
const MAX_ETAG_SCOPES = 4_096;
// Readers may outlive this process. Start each instance in a fresh range, then just increment.
let nextEtag = BigInt(`0x${randomBytes(16).toString('hex')}`);
const etags = new WeakMap<object, { scope: string; tag: string; more?: Map<string, string> }>();

function etagOf(of: object, scope: string): string {
  const existing = etags.get(of);
  if (existing !== undefined) {
    if (existing.scope === scope) return existing.tag;
    let more = existing.more;
    if (!more) {
      more = new Map();
      existing.more = more;
    }
    const found = more.get(scope);
    if (found !== undefined) return found;
    const tag = `"v${++nextEtag}"`;
    more.set(scope, tag);
    if (more.size > MAX_ETAG_SCOPES) {
      const oldest = more.keys().next().value;
      if (oldest !== undefined) more.delete(oldest);
    }
    return tag;
  }
  const tag = `"v${++nextEtag}"`;
  etags.set(of, { scope, tag });
  return tag;
}

interface EtagMeta {
  readonly etag: string;
  readonly scope: string;
  readonly asOf: string;
  readonly reportedAt: string | null | undefined;
  readonly rows: readonly unknown[] | null;
}

const MAX_DELTA_BASES = 64;
const deltaBases = new Map<string, { readonly scope: string; readonly rows: readonly unknown[] }>();

function rememberDeltaBase(etag: string, scope: string, rows: readonly unknown[]): void {
  deltaBases.delete(etag);
  deltaBases.set(etag, { scope, rows });
  if (deltaBases.size > MAX_DELTA_BASES) {
    const oldest = deltaBases.keys().next().value;
    if (oldest !== undefined) deltaBases.delete(oldest);
  }
}

const fastFeedRuleCache = new WeakMap<object, string>();

/** Fast inline wire JSON for common changed values in field-level deltas without WeakMap/Object.freeze churn. */
function fastWireValueJson(key: string, cv: unknown): string {
  if (cv === null) return 'null';
  const t = typeof cv;
  if (t === 'string') return JSON.stringify(cv);
  if (t === 'number' || t === 'boolean') return String(cv);
  if (t === 'bigint') return `"${String(encodeVenueWire(cv))}"`;
  if (cv instanceof Date) return `"${cv.toISOString()}"`;
  if (typeof cv === 'object' && !Array.isArray(cv) && !passesAsItIs(key)) {
    const known: unknown = Reflect.get(cv, 'known');
    if (known === false) {
      let count = 0;
      for (const _ in cv) count += 1;
      if (count === 1) return '{"known":false}';
    } else if (known === true) {
      const inner: unknown = Reflect.get(cv, 'value');
      if (typeof inner === 'bigint') {
        let count = 0;
        for (const _ in cv) count += 1;
        if (count === 2) return `{"known":true,"value":"${String(encodeVenueWire(inner))}"}`;
      } else if (key === 'feed' && inner !== null && typeof inner === 'object' && !Array.isArray(inner)) {
        const state: unknown = Reflect.get(inner, 'state');
        const lastOracleUpdateAt: unknown = Reflect.get(inner, 'lastOracleUpdateAt');
        const staleRule: unknown = Reflect.get(inner, 'staleRule');
        if (
          typeof state === 'string' &&
          lastOracleUpdateAt instanceof Date &&
          staleRule !== null &&
          typeof staleRule === 'object' &&
          Object.isFrozen(staleRule)
        ) {
          let fCount = 0;
          for (const _ in inner) fCount += 1;
          let rCount = 0;
          for (const _ in cv) rCount += 1;
          if (fCount === 3 && rCount === 2) {
            let sr = fastFeedRuleCache.get(staleRule);
            if (sr === undefined) {
              sr = JSON.stringify(encodeVenueWire(staleRule));
              fastFeedRuleCache.set(staleRule, sr);
            }
            return `{"known":true,"value":{"state":${JSON.stringify(state)},"lastOracleUpdateAt":"${lastOracleUpdateAt.toISOString()}","staleRule":${sr}}}`;
          }
        }
      }
    }
  }
  const wv = t === 'object' && !passesAsItIs(key) ? wireOf(cv) : cv;
  return (isLasting(wv) ? madeOnce(texts, wv, () => written(wv)) : written(wv)) ?? 'null';
}

/**
 * Field-level patch between two raw row objects with identical non-`undefined` keys, encoding ONLY changed values to wire JSON.
 * Returns `''` if every field is equal (row can be skipped), or `null` to fall back to full-row replacement (added/removed/`undefined` keys or >50% changed).
 */
function rawObjectPatchJson(baseRow: unknown, curRow: unknown): string | null {
  if (
    baseRow === null ||
    curRow === null ||
    typeof baseRow !== 'object' ||
    typeof curRow !== 'object' ||
    Array.isArray(baseRow) ||
    Array.isArray(curRow)
  )
    return null;
  let total = 0;
  let changed = 0;
  const parts: string[] = [];
  for (const k in curRow) {
    if (k === '__proto__') return null;
    const cv: unknown = Reflect.get(curRow, k);
    // Any undefined field is omitted on JSON wire; fall back to full row so removals are exact.
    if (cv === undefined) return null;
    const bv: unknown = Reflect.get(baseRow, k);
    // Added field (absent or undefined in base): fall back to full row.
    if (bv === undefined) return null;
    total += 1;
    if (cv === bv || (cv instanceof Date && bv instanceof Date && cv.getTime() === bv.getTime())) continue;
    changed += 1;
    parts.push(`${JSON.stringify(k)}:${fastWireValueJson(k, cv)}`);
  }
  if (total < 4 || changed * 2 > total) return null;
  let bCount = 0;
  for (const k in baseRow) {
    if (Reflect.get(baseRow, k) !== undefined) bCount += 1;
  }
  // Removed field in curRow (present in baseRow, absent in curRow): fall back to full row.
  if (bCount !== total) return null;
  if (changed === 0) return '';
  return `{${parts.join(',')}}`;
}

function rawDeltaPatchJson(
  meta: EtagMeta,
  rawAnswer: object,
  opts: { readonly scope: string; readonly ifNoneMatch: string | readonly string[] | undefined; readonly fieldPatch: boolean },
): { readonly baseEtag: string; readonly body: string } | null {
  const { scope, ifNoneMatch, fieldPatch } = opts;
  const cur = meta.rows;
  if (!cur || cur.length < 4 || ifNoneMatch === undefined) return null;
  const raw = typeof ifNoneMatch === 'string' ? ifNoneMatch : ifNoneMatch.join(',');
  let baseEtag: string | null = null;
  let baseRows: readonly unknown[] | null = null;
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    const found = deltaBases.get(candidate);
    if (found && found.scope === scope && found.rows.length === cur.length) {
      baseEtag = candidate;
      baseRows = found.rows;
      break;
    }
  }
  if (!baseEtag || !baseRows) return null;
  const patches: string[] = [];
  for (let i = 0; i < cur.length; i += 1) {
    const row = cur[i];
    const prev = baseRows[i];
    if (row === prev) continue;
    if (fieldPatch) {
      const fp = rawObjectPatchJson(prev, row);
      if (fp === '') continue;
      if (fp !== null) {
        patches.push(`[${i},1,${fp}]`);
        continue;
      }
    }
    const wRow = wireOf(row);
    const rowJson = (isLasting(wRow) ? madeOnce(texts, wRow, () => written(wRow)) : written(wRow)) ?? 'null';
    patches.push(`[${i},0,${rowJson}]`);
  }
  if (patches.length > cur.length >> 1 && !fieldPatch) return null;
  const envelope: string[] = [];
  const venueId: unknown = Reflect.get(rawAnswer, 'venueId');
  const account: unknown = Reflect.get(rawAnswer, 'account');
  if (typeof venueId === 'string') envelope.push(`"venueId":${JSON.stringify(venueId)}`);
  if (typeof account === 'string') envelope.push(`"account":${JSON.stringify(account)}`);
  envelope.push(`"asOf":${JSON.stringify(meta.asOf)}`);
  if (meta.reportedAt !== undefined) envelope.push(`"reportedAt":${meta.reportedAt === null ? 'null' : JSON.stringify(meta.reportedAt)}`);
  envelope.push(`"patch":[${patches.join(',')}]`);
  return { baseEtag, body: `{${envelope.join(',')}}` };
}

function isIsoDateString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !Number.isNaN(Date.parse(value));
}

function rawEtagMetaOf(rawAnswer: unknown): EtagMeta | null {
  if (rawAnswer === null || typeof rawAnswer !== 'object' || Array.isArray(rawAnswer) || !('value' in rawAnswer)) return null;
  const { value } = rawAnswer;
  if (value === null || typeof value !== 'object') return null;
  const payloadFrozen = Object.isFrozen(rawAnswer);
  const valueFrozen = Object.isFrozen(value);
  if (!payloadFrozen && !valueFrozen) return null;
  for (const [key, inner] of Object.entries(rawAnswer)) {
    if (inner === undefined) continue;
    if (!AS_OF_KEYS.has(key)) return null;
  }
  const rawAsOf: unknown = Reflect.get(rawAnswer, 'asOf');
  const asOf =
    rawAsOf instanceof Date && !Number.isNaN(rawAsOf.getTime()) ? rawAsOf.toISOString() : isIsoDateString(rawAsOf) ? rawAsOf : null;
  if (asOf === null) return null;
  const venueId: unknown = Reflect.get(rawAnswer, 'venueId');
  if (venueId !== undefined && typeof venueId !== 'string') return null;
  const account: unknown = Reflect.get(rawAnswer, 'account');
  if (account !== undefined && typeof account !== 'string') return null;
  const rawRep: unknown = Object.hasOwn(rawAnswer, 'reportedAt') ? Reflect.get(rawAnswer, 'reportedAt') : undefined;
  let reportedAt: string | null | undefined;
  if (rawRep === undefined || rawRep === null) reportedAt = rawRep;
  else if (rawRep instanceof Date && !Number.isNaN(rawRep.getTime())) reportedAt = rawRep.toISOString();
  else if (isIsoDateString(rawRep)) reportedAt = rawRep;
  else return null;
  const target: object = valueFrozen ? value : rawAnswer;
  const scope = `${venueId === undefined ? '0' : `1:${venueId}`}\u0000${account === undefined ? '0' : `1:${account}`}`;
  const rows = valueFrozen && Array.isArray(value) ? value : null;
  return { etag: etagOf(target, scope), scope, asOf, reportedAt, rows };
}

function matchesIfNoneMatch(header: string | readonly string[] | undefined, etag: string): boolean {
  if (header === undefined) return false;
  const raw = typeof header === 'string' ? header : header.join(',');
  if (raw === etag) return true;
  return raw.split(',').some((part) => part.trim() === etag);
}

/** An answer with a time of its own around a value that can't change any more: the time is new for every reader, the value isn't. */
function aroundFrozen(answer: unknown): readonly [string, unknown][] | null {
  if (answer === null || typeof answer !== 'object' || Object.isFrozen(answer) || !('value' in answer)) return null;
  const { value } = answer;
  if (value === null || typeof value !== 'object' || !Object.isFrozen(value)) return null;
  return fieldsOf(answer);
}
const fieldsOf = (answer: object): [string, unknown][] => Object.entries(answer).filter(([, inner]) => inner !== undefined);

function answerWire(answer: unknown): unknown {
  const fields = aroundFrozen(answer);
  if (!fields) return wireOf(answer);
  return Object.fromEntries(fields.map(([key, inner]) => [key, wireOf(inner)]));
}

function written(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch (err) {
    // An answer that still holds a bigint: a function called for every value is slow, so only such an answer pays for it.
    if (!(err instanceof TypeError)) throw err;
    return JSON.stringify(value, (_key, inner: unknown) => (typeof inner === 'bigint' ? inner.toString() : inner));
  }
}

/** The same as `written`. Of a frozen list the rows that are frozen too are written once, whatever list they stand in next. */
const rowsWritten = (rows: readonly unknown[]): string[] =>
  rows.map((row) => (isLasting(row) ? madeOnce(texts, row, () => written(row)) : written(row)) ?? 'null');

const fieldsWritten = (fields: readonly (readonly [string, unknown])[]): string[] =>
  fields.map(([key, inner]) => `${JSON.stringify(key)}:${userVenueAnswerJson(inner)}`);

/** A frozen answer around a frozen list. A long list is copied once: its rows and the fields around it have the same comma between them. */
function listWritten(answer: object, rows: readonly unknown[]): string {
  const fields = fieldsOf(answer);
  const at = fields.findIndex(([key]) => key === 'value');
  const before = fieldsWritten(fields.slice(0, at));
  const after = fieldsWritten(fields.slice(at + 1));
  const [first = '', ...rest] = rowsWritten(rows);
  const parts = [...before, `"value":[${first}`, ...rest];
  parts[parts.length - 1] += ']';
  parts.push(...after);
  parts[0] = `{${parts[0]}`;
  parts[parts.length - 1] += '}';
  return parts.join(',');
}

export function userVenueAnswerJson(payload: unknown): string {
  if (!isLasting(payload)) {
    const fields = aroundFrozen(payload);
    return fields ? `{${fieldsWritten(fields).join(',')}}` : (written(payload) ?? '');
  }
  return (
    madeOnce(texts, payload, () => {
      if (Array.isArray(payload)) return payload.some(isLasting) ? `[${rowsWritten(payload).join(',')}]` : written(payload);
      return 'value' in payload && Array.isArray(payload.value) && isLasting(payload.value) && payload.value.some(isLasting)
        ? listWritten(payload, payload.value)
        : written(payload);
    }) ?? ''
  );
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function answerUserVenueRaw(
  venue: UserVenue,
  info: UserVenueServerInfo,
  { method, path, rawBody }: UserVenueRequest,
): Promise<readonly [number, unknown, boolean]> {
  if (method === 'GET' && path === '/health') {
    const source = info.source ? { kind: info.source.kind, recording: info.source.recording, trader: info.source.trader } : null;
    return [
      200,
      {
        ok: true,
        ...(isTestVenue(venue.venue) ? { label: 'TEST' } : {}),
        venue: venue.venue.id,
        chainId: info.chainId,
        ...(source ? { source } : {}),
      },
      false,
    ];
  }
  // Our own walks wait for this on the live test network, as a page would.
  if (method === 'GET' && path === '/weight') return [200, { left: info.weightLeft?.() ?? null }, false];
  // What the founders signed, as it holds this moment: the first thing the first real trade looks at.
  // With an order's id behind it: also whether that order has gone out.
  const asked = method === 'GET' ? /^\/real-money(?:\/(0x[0-9a-f]{32}))?$/.exec(path) : null;
  if (asked) return [200, await realMoney(info.lock ?? null, asked[1] ?? null), false];
  if (method === 'GET' && path === '/replay/misses') return [200, { misses: info.source?.misses() ?? [] }, false];
  if (method === 'GET' && path === '/venue')
    return [
      200,
      {
        ...(isTestVenue(venue.venue) ? { label: 'TEST' } : {}),
        venue: venue.venue,
        chainId: info.chainId,
        deposit: info.deposit,
        ...(info.circleDeposit ? { circleDeposit: await info.circleDeposit() } : {}),
        ...(info.walletReads ? { walletReads: info.walletReads } : {}),
      },
      false,
    ];
  if (method !== 'POST') return [405, { error: 'POST only' }, false];
  if (path === '/recording/save')
    return info.source?.save ? [200, { saved: info.source.save() }, false] : [404, { error: 'this venue records nothing' }, false];
  const emptyRaw = rawBody === '' || rawBody === '{}';
  let parsed: unknown;
  if (emptyRaw) {
    parsed = EMPTY_BODY;
  } else {
    try {
      parsed = rawBody.trim() === '' ? EMPTY_BODY : JSON.parse(rawBody);
    } catch (err) {
      return [400, { error: messageOf(err) }, false];
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
      return [400, { error: 'the body must be a JSON object' }, false];
  }
  try {
    if (path === '/submit') {
      const { prepared, signature } = decodeVenueWire<{ prepared: PreparedVenueAction; signature: VenueSignature }>(parsed);
      return [200, encodeVenueWire(await venue.submit(prepared, signature)), false];
    }
    const body = parsed === EMPTY_BODY ? EMPTY_BODY : decodeVenueWire<Record<string, unknown>>(parsed);
    const read = READ_BY_PATH.get(path);
    if (!read) return [404, { error: `no route ${path}` }, false];
    const fn: unknown = Reflect.get(venue, read.name);
    if (typeof fn !== 'function') {
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'not_offered',
        detail: `${venue.venue.displayName} does not offer ${read.name}`,
      });
    }
    const value: unknown = await Reflect.apply(
      fn,
      venue,
      read.args.map((name) => body[name]),
    );
    return [200, value, true];
  } catch (err) {
    if (err instanceof VenueRefusalError) return [422, { refusal: err.refusal }, false];
    if (err instanceof VenueWireError) return [400, { error: err.message }, false];
    return [500, { error: messageOf(err) }, false];
  }
}

export async function answerUserVenue(venue: UserVenue, info: UserVenueServerInfo, req: UserVenueRequest): Promise<Answer> {
  const [status, payload, isRawRead] = await answerUserVenueRaw(venue, info, req);
  return [status, isRawRead ? answerWire(payload) : payload];
}

const BOOK_STREAM_KEEPALIVE_MS = 15_000;

/** Actions and state changes always run once received, even if the caller stops waiting for the reply. */
const UNDROPPABLE_PATHS: ReadonlySet<string> = new Set([
  '/submit',
  '/prepare',
  '/recording/save',
  '/copy-account',
  '/undo-copy',
  '/forget-copied',
  '/start-run',
  '/add-to-run',
  '/bring-run-back',
]);

/** Non-pure-read routes that must never emit ETag or return 304 Not Modified. */
const ETAG_EXCLUDED_PATHS: ReadonlySet<string> = new Set([
  ...UNDROPPABLE_PATHS,
  '/read-for-copy',
  '/visitor-reading',
  '/replay-from-address',
  '/replay-lookup',
  '/replay-own-account',
  '/replay-run',
]);

const lanes = new AsyncLocalStorage<VenueLane>();
export const requestLane = (): VenueLane => lanes.getStore() ?? 'background';

const callers = new AsyncLocalStorage<AbortSignal>();
/** Aborted once whoever sent the request this runs for has hung up. */
export const requestCaller = (): AbortSignal | null => callers.getStore() ?? null;

function serveEvents(req: http.IncomingMessage, res: http.ServerResponse, watch: (write: (frame: string) => void) => () => void): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  res.flushHeaders();
  const stop = watch((frame) => {
    if (!res.writableEnded) res.write(frame);
  });
  const keepalive = setInterval(() => {
    if (!res.writableEnded) res.write(': keepalive\n\n');
  }, BOOK_STREAM_KEEPALIVE_MS);
  keepalive.unref();
  let closed = false;
  const done = () => {
    if (closed) return;
    closed = true;
    clearInterval(keepalive);
    stop();
  };
  req.once('close', done);
  res.once('close', done);
}

/** Market and chart read paths eligible for row-delta retention and encoding. */
const DELTA_ROW_PATHS: ReadonlySet<string> = new Set(['/candles', '/markets', '/perpetual-prices', '/spot-now', '/spot-days']);

const EMPTY_BODY: Readonly<Record<string, unknown>> = Object.freeze({});

export function userVenueHandler(venue: UserVenue, info: UserVenueServerInfo): http.RequestListener {
  return (req, res) => {
    const reqUrl = req.url ?? '/';
    const url = req.method === 'POST' && reqUrl.startsWith('/') && !reqUrl.includes('?') ? null : new URL(reqUrl, 'http://venue');
    if (req.method === 'GET' && url !== null && url.pathname === '/book-stream') {
      const symbol = url.searchParams.get('symbol') ?? '';
      const depth = Number(url.searchParams.get('depth'));
      if (symbol === '' || !Number.isInteger(depth) || depth < 1 || depth > 50) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'symbol is required and depth is a whole number from 1 to 50' }));
        return;
      }
      if (!venue.watchBook) {
        res.writeHead(501, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: `${venue.venue.displayName} does not push its book` }));
        return;
      }
      const book = venue.watchBook.bind(venue);
      serveEvents(req, res, (write) => {
        let last: string | null = null;
        const once = (key: string, frame: string) => {
          if (key === last) return;
          last = key;
          write(frame);
        };
        return book(symbol, depth, {
          onBook: (b) => {
            const wire = answerWire(b);
            if (typeof wire === 'object' && wire !== null && !Array.isArray(wire) && 'value' in wire) {
              const valueJson = userVenueAnswerJson(wire.value);
              const key = `book:${valueJson}`;
              if (key === last) return;
              last = key;
              const body = Object.entries(wire)
                .filter(([, inner]) => inner !== undefined)
                .map(([field, inner]) =>
                  field === 'value' ? `"value":${valueJson}` : `${JSON.stringify(field)}:${userVenueAnswerJson(inner)}`,
                )
                .join(',');
              write(`data: {${body}}\n\n`);
              return;
            }
            const text = userVenueAnswerJson(wire);
            once(`book:${text}`, `data: ${text}\n\n`);
          },
          onRefusal: (refusal) => {
            const text = JSON.stringify(refusal);
            once(`refusal:${text}`, `event: refusal\ndata: ${text}\n\n`);
          },
        });
      });
      return;
    }
    if (req.method === 'GET' && url !== null && url.pathname === '/trades-stream') {
      const symbol = url.searchParams.get('symbol') ?? '';
      if (symbol === '') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'symbol is required' }));
        return;
      }
      if (!venue.watchTrades) {
        res.writeHead(501, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: `${venue.venue.displayName} does not push its trades` }));
        return;
      }
      const trades = venue.watchTrades.bind(venue);
      serveEvents(req, res, (write) => {
        let refused: string | null = null;
        return trades(symbol, {
          onTrades: (prints) => {
            refused = null;
            write(`data: ${userVenueAnswerJson(encodeVenueWire(prints))}\n\n`);
          },
          onRefusal: (refusal) => {
            const text = JSON.stringify(refusal);
            if (text === refused) return;
            refused = text;
            write(`event: refusal\ndata: ${text}\n\n`);
          },
        });
      });
      return;
    }
    if (req.method === 'GET' && url !== null && url.pathname === '/marks-stream') {
      if (!venue.watchMarks) {
        res.writeHead(501, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: `${venue.venue.displayName} does not push its marks` }));
        return;
      }
      const marks = venue.watchMarks.bind(venue);
      serveEvents(req, res, (write) =>
        marks({
          onMarks: (update) => write(`data: ${userVenueAnswerJson(encodeVenueWire(update))}\n\n`),
          onRefusal: (refusal) => write(`event: refusal\ndata: ${JSON.stringify(refusal)}\n\n`),
        }),
      );
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    const named = req.headers[VENUE_LANE_HEADER];
    const lane: VenueLane = named === 'exit' || named === 'order' || named === 'person' || named === 'watch' ? named : 'background';
    const left = new AbortController();
    res.once('close', () => {
      if (!res.writableFinished) left.abort();
    });
    req.on('end', () => {
      const method = req.method ?? 'GET';
      const path = url === null ? reqUrl : url.pathname;
      if (!UNDROPPABLE_PATHS.has(path) && (left.signal.aborted || res.destroyed)) return;
      const isEtagRead = method === 'POST' && READ_BY_PATH.has(path) && !ETAG_EXCLUDED_PATHS.has(path);
      const isDeltaRead = isEtagRead && DELTA_ROW_PATHS.has(path);
      const rawBody =
        chunks.length === 0
          ? ''
          : chunks.length === 1 && chunks[0] !== undefined
            ? chunks[0].toString('utf8')
            : Buffer.concat(chunks).toString('utf8');
      const answer = () => answerUserVenueRaw(venue, info, { method, path, rawBody });
      // An order on its way is never dropped: whoever sent it asks later what became of it.
      const forCaller = path === '/submit' ? answer : () => callers.run(left.signal, answer);
      lanes.run(lane, () =>
        (req.headers[JOURNEY_READ_HEADER] === '1' ? journeyRead.run(true, forCaller) : forCaller())
          .then(([status, rawPayload, isRawRead]) => {
            if (res.writableEnded || res.destroyed) return;
            const meta = status === 200 && isEtagRead && isRawRead ? rawEtagMetaOf(rawPayload) : null;
            const deltaScope = meta && isDeltaRead ? `${path}\u0000${meta.scope}` : null;
            if (meta?.rows && deltaScope !== null) rememberDeltaBase(meta.etag, deltaScope, meta.rows);
            if (meta && matchesIfNoneMatch(req.headers['if-none-match'], meta.etag)) {
              res.writeHead(304, {
                etag: meta.etag,
                'x-venue-as-of': meta.asOf,
                ...(meta.reportedAt !== undefined ? { 'x-venue-reported-at': meta.reportedAt === null ? 'null' : meta.reportedAt } : {}),
              });
              res.end();
              return;
            }
            if (
              meta &&
              deltaScope !== null &&
              (req.headers['x-venue-rows-delta'] === '1' || req.headers['x-venue-rows-delta'] === '2') &&
              rawPayload !== null &&
              typeof rawPayload === 'object'
            ) {
              const delta = rawDeltaPatchJson(meta, rawPayload, {
                scope: deltaScope,
                ifNoneMatch: req.headers['if-none-match'],
                fieldPatch: req.headers['x-venue-rows-delta'] === '2',
              });
              if (delta) {
                res.writeHead(200, {
                  'content-type': 'application/json',
                  etag: meta.etag,
                  'x-venue-rows-base': delta.baseEtag,
                });
                res.end(delta.body);
                return;
              }
            }
            const payload = isRawRead ? answerWire(rawPayload) : rawPayload;
            res.writeHead(status, { 'content-type': 'application/json', ...(meta ? { etag: meta.etag } : {}) });
            res.end(userVenueAnswerJson(payload));
          })
          .catch((err: unknown) => {
            if (res.writableEnded || res.destroyed) return;
            res.writeHead(500, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: messageOf(err) }));
          }),
      );
    });
  };
}

export interface StartHyperliquidVenueOptions {
  readonly host: string;
  readonly port: number;
  readonly appEnv: string | null | undefined;
  readonly betaPosture?: string | null;
  readonly fetch?: FetchLike;
  readonly live?: boolean;
  readonly fastWithdrawals?: boolean;
  readonly fastWithdrawalsNotTo?: readonly number[];
  readonly source?: ReplaySource;
  readonly clock?: () => Date;
  readonly nonceSource?: HyperliquidNonceSource;
  readonly timeoutMs?: number;
  readonly perpDexs?: readonly string[];
  /**
   * Offer the way in over Circle too. Always on the real network, which has no other. On the test network it loses what is sent to an account
   * that the real one doesn't know, so there only a rehearsal asks for it.
   */
  readonly circleDeposits?: boolean;
  readonly fetchCircle?: ReadPage;
  /** Which of Hyperliquid's two networks, once and for good. Left out: the test network. */
  readonly start?: HlStart;
  readonly marketStream?: HyperliquidOptions['marketStream'];
  readonly onStreamed?: HyperliquidOptions['onStreamed'];
}

export async function startHyperliquidVenueServer(
  opts: StartHyperliquidVenueOptions,
): Promise<{ server: http.Server; venue: HyperliquidUserVenue; url: string }> {
  if (opts.host !== '127.0.0.1' && opts.host !== '::1' && opts.host !== 'localhost') {
    throw new Error(`the Hyperliquid venue listens on loopback only, not ${opts.host}`);
  }
  const start = opts.start ?? { network: HL_TESTNET };
  const { network } = start;
  const onTestnet = network.signing.name === 'testnet';
  const venueOptions: HyperliquidOptions = {
    appEnv: opts.appEnv,
    betaPosture: opts.betaPosture ?? null,
    walletChainId: network.walletChainId,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    // A recorded venue holds no recording of the other networks, so it offers only the bridge's own withdrawal.
    ...((opts.fastWithdrawals ?? !opts.fetch)
      ? { fastWithdrawals: (url: string, init: Parameters<FetchLike>[1]) => globalThis.fetch(url, init) }
      : {}),
    ...(opts.fastWithdrawalsNotTo ? { fastWithdrawalsNotTo: opts.fastWithdrawalsNotTo } : {}),
    ...((opts.live ?? !opts.fetch)
      ? {
          shareReads: true,
          budget: boxBudgetBeside(process.env.HL_OTHERS_WEIGHT_PER_MINUTE),
          lane: requestLane,
          caller: requestCaller,
          keepMs: BOX_HISTORY_KEEP_MS,
          ...(opts.marketStream !== undefined ? { marketStream: opts.marketStream } : opts.fetch ? {} : { marketStream: true as const }),
          accountSeats: MOST_ACCOUNT_SEATS,
          ...(opts.onStreamed ? { onStreamed: opts.onStreamed } : {}),
          onWeightMinute: (spent: VenueWeightMinute) =>
            process.stdout.write(`${JSON.stringify({ msg: 'hl.venue_weight_minute', limit: 1200, ...spent })}\n`),
        }
      : opts.marketStream !== undefined
        ? { shareReads: true, marketStream: opts.marketStream }
        : {}),
    ...(opts.clock ? { clock: opts.clock } : {}),
    ...(opts.nonceSource ? { nonceSource: opts.nonceSource } : {}),
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    ...(opts.perpDexs ? { perpDexs: opts.perpDexs } : {}),
    ownRead: isJourneyRead,
  };
  const venue = new HyperliquidUserVenue(venueOptions, start);
  const server = http.createServer(
    userVenueHandler(venue, {
      chainId: network.walletChainId,
      deposit: onTestnet ? HL_TESTNET_DEPOSIT_ROUTE : null,
      weightLeft: () => venue.weightLeft(),
      ...(opts.circleDeposits || !onTestnet
        ? {
            circleDeposit: circleRoutes(network, {
              fetch: opts.fetchCircle ?? ((url, init) => globalThis.fetch(url, init)),
              ...(opts.clock ? { clock: opts.clock } : {}),
            }),
          }
        : {}),
      ...(opts.source ? { source: opts.source } : {}),
      ...(start.lock ? { lock: start.lock } : {}),
      // The app that can sign never holds a line of its own to the real exchange: there it reads through us.
      ...(opts.fetch || !onTestnet ? {} : { walletReads: { baseUrl: network.apiUrl, perpDexs: [...(opts.perpDexs ?? [])] } }),
    }),
  );
  server.once('close', () => venue.closeMarketStream());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : opts.port;
  return { server, venue, url: `http://${opts.host}:${port}` };
}
