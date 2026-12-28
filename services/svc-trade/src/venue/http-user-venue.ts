import {
  VENUE_LANE_HEADER,
  VenueRefusalError,
  decodeVenueWire,
  encodeVenueWire,
  lastingWire,
  readFillPages,
  readVenueAnswer,
  userVenueReads,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueFillsPage,
  type UserVenue,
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
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { readServerEvents } from '@intafaced/contracts/push-stream';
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

export function readDepositRoute(raw: unknown): UserVenueDepositRoute | null {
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
  };
}

type Failure = { readonly kind: 'not_sent' | 'timeout' | 'connection_lost' | 'error_after_send'; readonly detail: string };

/** People read these on their screens, so they name no address of ours. The address and the reason are the error's cause, for the log. */
const NO_READ: Readonly<Record<Failure['kind'], string>> = {
  not_sent: 'could not be reached',
  timeout: 'did not answer in time',
  connection_lost: 'could not be reached',
  error_after_send: 'gave no usable answer',
};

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
  '/balances',
  '/balance-glance',
  '/open-orders',
  '/order-by-client-id',
  '/order-history',
  '/fills',
  '/positions',
  '/withdrawal',
  '/withdrawal-terms',
  '/deposit-routes',
  '/deposits',
  '/arrivals',
  '/departures',
  '/own-moves',
  '/builder-fee-approval',
  '/fee-status',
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
const ACCOUNT_MUTATING_PATHS: ReadonlySet<string> = new Set(['/copy-account', '/undo-copy', '/forget-copied', '/read-for-copy']);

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
  headers: Headers,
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

export class HttpUserVenue implements Pick<UserVenue, 'venue' | 'submit' | 'watchBook' | 'watchTrades' | 'watchMarks'> {
  /** The long lists read out last, by their own text up to the end of the list. They are asked for all the time, so the very same list is not read out twice. */
  private readonly longLists = new Map<string, object>();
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
  private readonly accountEpochs = new Map<string, number>();

  private constructor(
    readonly venue: UserVenueDescriptor,
    readonly chainId: number,
    private readonly opts: HttpUserVenueOptions,
    readonly depositRoute: UserVenueDepositRoute | null = null,
    readonly walletReads: VenueWalletReads | null = null,
  ) {}

  static async connect(opts: HttpUserVenueOptions): Promise<ConnectedHttpUserVenue> {
    const info = await HttpUserVenue.info(opts);
    const client = new HttpUserVenue(info.venue, info.chainId, opts, info.depositRoute, info.walletReads);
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
    let body: { venue?: UserVenueDescriptor; chainId?: unknown; deposit?: unknown; walletReads?: unknown };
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
      depositRoute: readDepositRoute(body.deposit),
      walletReads: readWalletReads(body.walletReads),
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
  }): Promise<{ ok: true; value: T } | { ok: false; failure: Failure }> {
    const { path, bodyJson, lane, accountKey = null, timeoutMs = this.opts.timeoutMs } = req;
    const f = this.opts.fetch ?? fetch;
    const etagKey = SINGLEFLIGHT_READS.has(path) ? `${path}\u0000${bodyJson}` : null;
    const startEpoch = accountKey === null ? 0 : (this.accountEpochs.get(accountKey) ?? 0);
    const cached = etagKey === null ? undefined : this.etagReads.get(etagKey);
    let res: Response;
    try {
      res = await f(new URL(path, this.opts.baseUrl), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(lane === null ? {} : { [VENUE_LANE_HEADER]: lane }),
          ...(cached ? { 'if-none-match': cached.etag } : {}),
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
    if (reused === null) {
      try {
        text = await res.text();
        reused = res.ok ? this.sameList(path, text) : null;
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
    if (!res.ok) return { ok: false, failure: { kind: 'error_after_send', detail: `HTTP ${res.status}` } };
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
    const list = text.slice(0, end);
    const read = end === 0 ? undefined : this.longLists.get(list);
    if (!read) return null;
    this.longLists.delete(list);
    this.longLists.set(list, read);
    this.usedLast(path, list);
    return { ...read, ...decodeVenueWire<object>(JSON.parse(`{${text.slice(end + 1)}`)) };
  }

  /** Practice normally adds a few rows after a trade. Reuse only an exact match through the last old row, including
   * the account generation. Parse the addition as a standalone array so it cannot close the list and add envelope fields. */
  private appendedFills(request: string, text: string): object | null {
    const end = endOfList(text);
    if (!end) return null;
    for (const [list, key] of this.fillRequests) {
      const n = list.length - 1;
      if (key !== request || n >= end || text[n] !== ',' || text.slice(0, n) !== list.slice(0, n)) continue;
      const before = this.longLists.get(list);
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

  private keepList(entry: { path: string; text: string; read: unknown; fillRequest: string | undefined }): void {
    const { path, text, read, fillRequest } = entry;
    const end = endOfLongList(path, text);
    if (end === 0 || typeof read !== 'object' || read === null) return;
    const list = text.slice(0, end);
    if (!this.longLists.has(list)) this.longListsSize += end;
    this.longLists.set(list, read);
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
      const refused = this.down(`${this.venue.displayName} ${NO_READ[answer.failure.kind]}`);
      refused.cause = new Error(`${req.path}: ${answer.failure.detail}`);
      throw refused;
    }
    return answer.value;
  }

  private read(path: string, body: Record<string, unknown>): Promise<unknown> {
    const lane = requestLane();
    const bodyJson = JSON.stringify(encodeVenueWire(body));
    const accountKey = bodyAccountKey(body);
    if (ACCOUNT_MUTATING_PATHS.has(path)) {
      this.bumpAccountEpoch(accountKey);
      return this.sendRead<unknown>({ path, bodyJson, lane, accountKey }).finally(() => this.bumpAccountEpoch(accountKey));
    }
    // A confirmation needs a reading started after this request, even if another confirmation is in flight.
    if (asksFresh(body) || !SINGLEFLIGHT_READS.has(path)) return this.sendRead<unknown>({ path, bodyJson, lane, accountKey });
    const key = this.singleflightKey({ accountKey, lane, path, bodyJson });
    return this.singleflight(this.inFlightReads, key, () => this.sendRead<unknown>({ path, bodyJson, lane, accountKey }));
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
    this.bumpAccountEpoch(accountKey);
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
    }
  }
}
