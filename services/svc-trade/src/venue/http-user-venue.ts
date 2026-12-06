import {
  VENUE_LANE_HEADER,
  VenueRefusalError,
  decodeVenueWire,
  encodeVenueWire,
  userVenueReads,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueDepositRoute,
  type UserVenueDescriptor,
  type UserVenueReads,
  type AsOf,
  type VenueBook,
  type VenueBookListener,
  type VenuePrint,
  type VenueRefusal,
  type VenueTradesListener,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { readServerEvents } from '@intafaced/contracts/push-stream';
import { inPersonLane } from './venue-lane.js';

/**
 * A `UserVenue` reached over HTTP: the TEST venue simulator's loopback server today
 * (packages/venue-sim/src/http-server.ts, started by tooling/scripts/local-test-venue.mjs).
 *
 * Every call has a timeout. What a lost answer means depends on the call:
 *
 *   · `submit` — once the request may have left, a timeout, a dropped connection, a 5xx or an answer that does not
 *     parse is `{ definite: false }`: the action may have landed, and the caller reads it back and never prepares it
 *     again (user-venue.ts). Only a refused connection (nothing was sent) is a definite `venue_down` refusal.
 *   · every other call sends nothing that moves value, so any failure is `VenueRefusalError('venue_down')`.
 *
 * A 422 is the venue's own typed refusal and is thrown as `VenueRefusalError`, as the in-process venue throws it.
 */

export interface HttpUserVenueOptions {
  readonly baseUrl: string;
  /** Per call, milliseconds. */
  readonly timeoutMs: number;
  readonly fetch?: typeof fetch;
  /** Told each read's path as it is sent, from inside the caller's call (venue-read-callers.ts names who asked). */
  readonly onRead?: (path: string) => void;
}

/** `GET /venue`: the descriptor and the EIP-712 chain id the venue's actions name. */
export interface HttpVenueInfo {
  readonly venue: UserVenueDescriptor;
  readonly chainId: number;
  /** Where a wallet sends a token to fund its account on this venue; `null` when the venue names none. */
  readonly depositRoute: UserVenueDepositRoute | null;
  /** Where a person's browser makes their own-wallet reads itself; `null` when every read comes through the venue. */
  readonly walletReads: VenueWalletReads | null;
}

/**
 * A venue's public read endpoint, by address with no key, as `GET /venue` names it: the desk's own-wallet reads
 * go there from the person's own browser, so they count against the person's IP and not the box's one.
 */
export interface VenueWalletReads {
  /** An https origin, nothing after it. */
  readonly baseUrl: string;
  /** The venue's named perp DEXs, read beside its main one. */
  readonly perpDexs: readonly string[];
}

/** The venue's wallet reads as `GET /venue` names them, or null; one that is named but malformed is not used. */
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

/** The venue's deposit route as `GET /venue` names it, or null; one that is named but malformed is not used. */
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
  // The venue's published terms: each one it names but does not give in its form is not published (null), never guessed.
  const minimum = typeof r.minimum === 'string' && /^(0|[1-9]\d*)(\.\d+)?$/.test(r.minimum) ? r.minimum : null;
  const confirmations =
    typeof r.confirmations === 'number' && Number.isSafeInteger(r.confirmations) && r.confirmations > 0 ? r.confirmations : null;
  const network = typeof r.network === 'string' && r.network.trim() !== '' ? r.network : null;
  const warning = typeof r.warning === 'string' && r.warning.trim() !== '' ? r.warning : null;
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
  };
}

type Failure = { readonly kind: 'not_sent' | 'timeout' | 'connection_lost' | 'error_after_send'; readonly detail: string };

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

/** Classify a fetch that threw: refused before sending, timed out, or lost after sending. */
export function classifyFetchFailure(err: unknown): Failure {
  const name = (err as { name?: unknown } | null)?.name;
  if (name === 'TimeoutError' || name === 'AbortError') return { kind: 'timeout', detail: 'no answer within the timeout' };
  const code = causeCode(err);
  if (code && NOT_SENT_CODES.has(code)) return { kind: 'not_sent', detail: `the connection was refused (${code})` };
  return { kind: 'connection_lost', detail: `the connection was lost (${code ?? (err as Error)?.message ?? 'unknown'})` };
}

/** The client `connect` answers: the transport and `submit`, with every read from USER_VENUE_READS on it. */
export type ConnectedHttpUserVenue = HttpUserVenue & UserVenueReads;

/** After a book stream breaks, it is opened again no sooner than this. */
const BOOK_STREAM_RETRY_MS = 1_000;
/** A book stream that has sent nothing, not even its keepalive, for this long is treated as broken. */
const BOOK_STREAM_SILENT_MS = 40_000;

export class HttpUserVenue implements Pick<UserVenue, 'venue' | 'submit' | 'watchBook' | 'watchTrades'> {
  private constructor(
    readonly venue: UserVenueDescriptor,
    readonly chainId: number,
    private readonly opts: HttpUserVenueOptions,
    readonly depositRoute: UserVenueDepositRoute | null = null,
    readonly walletReads: VenueWalletReads | null = null,
  ) {}

  /** Read the venue's descriptor (`GET /venue`) and build the client. Throws `VenueRefusalError('venue_down')` when unreachable. */
  static async connect(opts: HttpUserVenueOptions): Promise<ConnectedHttpUserVenue> {
    const info = await HttpUserVenue.info(opts);
    const client = new HttpUserVenue(info.venue, info.chainId, opts, info.depositRoute, info.walletReads);
    // Every read (venue-contracts user-venue-calls.ts): a new read is a line there, never a method here.
    return Object.assign(
      client,
      userVenueReads((path, body) => client.read(path, body)),
    );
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

  /** One POST. Returns the decoded body, or a failure saying how far the request got. Throws a 422 refusal. */
  private async post<T>(path: string, body: unknown): Promise<{ ok: true; value: T } | { ok: false; failure: Failure }> {
    const f = this.opts.fetch ?? fetch;
    let res: Response;
    try {
      res = await f(new URL(path, this.opts.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(inPersonLane() ? { [VENUE_LANE_HEADER]: 'person' } : {}) },
        body: JSON.stringify(encodeVenueWire(body)),
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
    } catch (err) {
      return { ok: false, failure: classifyFetchFailure(err) };
    }
    let parsed: unknown;
    try {
      // The same timeout signal covers reading the body.
      parsed = await res.json();
    } catch (err) {
      // The answer came and does not parse: the venue erred after the request was sent.
      if (err instanceof SyntaxError) return { ok: false, failure: { kind: 'error_after_send', detail: 'the answer is not JSON' } };
      const failure = classifyFetchFailure(err);
      return { ok: false, failure: failure.kind === 'not_sent' ? { kind: 'connection_lost', detail: failure.detail } : failure };
    }
    if (res.status === 422) {
      const refusal = (parsed as { refusal?: VenueRefusal }).refusal;
      if (refusal && typeof refusal.code === 'string')
        throw new VenueRefusalError({ ...refusal, venueId: refusal.venueId ?? this.venue.id });
    }
    if (!res.ok) return { ok: false, failure: { kind: 'error_after_send', detail: `HTTP ${res.status}` } };
    try {
      return { ok: true, value: decodeVenueWire<T>(parsed) };
    } catch (err) {
      return {
        ok: false,
        failure: { kind: 'error_after_send', detail: `the answer did not parse: ${err instanceof Error ? err.message : String(err)}` },
      };
    }
  }

  /** A call that moves nothing: any failure is the venue being down. */
  private async read<T>(path: string, body: unknown): Promise<T> {
    this.opts.onRead?.(path);
    const answer = await this.post<T>(path, body);
    if (!answer.ok) throw this.down(`${this.venue.displayName}: ${path}: ${answer.failure.detail}`);
    return answer.value;
  }

  /**
   * `UserVenue.watchBook`: the venue's `GET /book-stream`, its book pushed as it moves. A stream that breaks,
   * ends or goes silent is told as `venue_down` and opened again after `BOOK_STREAM_RETRY_MS`; its first event is the
   * whole book again, so nothing missed while it was away is kept.
   */
  watchBook(symbol: string, depth: number, listener: VenueBookListener): () => void {
    return this.watchEvents({ path: '/book-stream', query: { symbol, depth: String(depth) }, onRefusal: listener.onRefusal }, (data) =>
      listener.onBook(decodeVenueWire<AsOf<VenueBook>>(JSON.parse(data))),
    );
  }

  /**
   * `UserVenue.watchTrades`: the venue's `GET /trades-stream`, its prints pushed as they happen, oldest first. Broken,
   * ended or silent, it is told as `venue_down` and opened again as `watchBook` is; its first event is the prints held
   * then, which may repeat ones told before (a reader keys prints by trade id).
   */
  watchTrades(symbol: string, listener: VenueTradesListener): () => void {
    return this.watchEvents({ path: '/trades-stream', query: { symbol }, onRefusal: listener.onRefusal }, (data) =>
      listener.onTrades(decodeVenueWire<readonly VenuePrint[]>(JSON.parse(data))),
    );
  }

  /** One server-sent-events push from the venue, opened again after it breaks, ends or goes silent. */
  private watchEvents(
    stream: {
      readonly path: '/book-stream' | '/trades-stream';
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
    const answer = await this.post<VenueSubmitOutcome>('/submit', { prepared, signature });
    if (answer.ok) {
      const o = answer.value as { definite?: unknown };
      if (typeof o.definite !== 'boolean') return { definite: false, reason: 'venue_error_after_send' };
      return answer.value;
    }
    switch (answer.failure.kind) {
      case 'not_sent':
        // Nothing reached the venue on THIS attempt, but the same signed bytes may have landed on an earlier one: that
        // is no answer about the action, so it is the venue being down (nothing recorded), never a definite refusal.
        throw this.down(`${this.venue.displayName}: /submit: nothing was sent on this attempt: ${answer.failure.detail}`);
      case 'timeout':
        return { definite: false, reason: 'timeout' };
      case 'connection_lost':
        return { definite: false, reason: 'connection_lost' };
      case 'error_after_send':
        return { definite: false, reason: 'venue_error_after_send' };
    }
  }
}
