import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { VenueMarginSamples } from './venue-margin-samples.js';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER } from '@intafaced/contracts/edge';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import {
  VenueRefusalError,
  hasSubAccountReads,
  isTestVenue,
  VenueWireError,
  decodeVenueWire,
  encodeVenueWire,
  lastingWire,
  venueBalanceFigures,
  venuePositionFigures,
  type VenueIntent,
  type VenueSignature,
  type VenueSigner,
  type VenueCandleInterval,
  VENUE_BOOK_FIGURES,
  VENUE_CANDLE_INTERVALS,
  venueClientOrderId,
  venueSymbolBody,
  venueWireText,
} from '@intafaced/venue-contracts';
import { toCcxtError } from '../ccxt-errors.js';
import { asksOnly, letsKeys, orderWrite, privateRead, privateWrite, publicRead } from '../route-inventory.js';
import { SERVER_EVENT_KEEPALIVE, serverEventText } from '@intafaced/contracts/push-stream';

import { refuseRetailPriceImprovement } from '../spot/rpi.js';
import { withOrigins } from './fill-origins.js';
import { UserVenueDoor, UserVenueDoorError, orderKeyOfIdempotencyKey, refusedBeforeSending } from './user-venue-door.js';
import type { PartsCover } from './entry-exits.js';
import type { UserVenueRouter } from './venue-router.js';
import { isRecord } from '@intafaced/contracts/guards';
import {
  figureWays,
  marketColumns,
  splitVenueMarket,
  type VenueMarketColumns,
  type VenueMovedFigures,
} from '@intafaced/contracts/trade-venue-door';
import { TRADE_VENUE_DEMO } from '@intafaced/contracts/trade-venue-demo-procedures';
import { SessionKeys } from './session-key.js';
import { takesBack } from './wallet-connection.js';
import { watchPublicMarks } from './public-marks.js';
import { presentConversion, presentConvertQuote, presentPairs, type ConvertSigner, type VenueConverts } from './venue-convert.js';
import type {
  AsOf,
  UserVenue,
  UserVenueAccount,
  UserVenueWithdrawal,
  VenueBookFigures,
  VenueRefusal,
  WithdrawalRouteChosen,
} from '@intafaced/venue-contracts';
import type { LoggedBuilderFee } from '../builder-fee/builder-fee-store.js';
import { tradeTier } from '@intafaced/auth';

const BOOK_STREAM_KEEPALIVE_MS = 15_000;

const PUBLIC_BOOK_STREAM_MAX_PER_CLIENT = 64;

const PUBLIC_BOOK_STREAM_LIMIT_CODE = 'trade.public_book_stream_limit' as const;
const PUBLIC_TRADES_STREAM_LIMIT_CODE = 'trade.public_trades_stream_limit' as const;
const PUBLIC_MARKS_STREAM_LIMIT_CODE = 'trade.public_marks_stream_limit' as const;

class PublicBookStreamCap {
  readonly maxPerClient: number;
  readonly #open = new Map<string, number>();

  constructor(
    readonly what: 'book' | 'trades' | 'marks' = 'book',
    readonly code: string = PUBLIC_BOOK_STREAM_LIMIT_CODE,
    maxPerClient: number = PUBLIC_BOOK_STREAM_MAX_PER_CLIENT,
  ) {
    this.maxPerClient = maxPerClient;
  }

  acquire(clientKey: string): (() => void) | null {
    const current = this.#open.get(clientKey) ?? 0;
    if (current >= this.maxPerClient) return null;
    this.#open.set(clientKey, current + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (this.#open.get(clientKey) ?? 1) - 1;
      if (remaining <= 0) this.#open.delete(clientKey);
      else this.#open.set(clientKey, remaining);
    };
  }
}

function streamClientKey(req: FastifyRequest): string {
  const raw = req.raw.socket?.remoteAddress ?? req.ip;
  const trimmed = raw ? raw.trim() : '';
  if (!trimmed) return 'unknown';
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

export interface UserVenueRestDeps {
  requirePrincipal: (req: FastifyRequest, reply: FastifyReply) => Principal | null;
  requireTradeJurisdiction: (req: FastifyRequest, reply: FastifyReply, principal: Principal) => boolean;
  tradeAccessBlocker?: (req: FastifyRequest, principal: Principal) => { code: string; message: string } | null;
  slippageCapBps?: number | null;
  spreadLimitBps?: number | null;
  converts?: VenueConverts | null;
  deskUsers?: { touch(userId: string): void } | null;
  marginSamples?: Pick<VenueMarginSamples, 'keep'> | null;
  now?: () => Date;
  builderFeesOf?: ((userId: string, account: UserVenueAccount, since: Date) => Promise<readonly LoggedBuilderFee[]>) | null;
  coverParts?: (req: FastifyRequest, principal: Principal) => PartsCover | null;
}

type Query = {
  owner?: string;
  subAccount?: string;
  leverageBps?: string;
  fresh?: string;
  marginMode?: string;
  clientOrderId?: string;
  clientOrderKey?: string;
  since?: string;
  symbol?: string;
  cursor?: string;
  limit?: string;
  idempotencyKey?: string;
  actionKey?: string;
  venueId?: string;
  side?: string;
  asset?: string;
  range?: string;
  origins?: string;
  includeFigures?: string;
};

function idempotencyHeader(req: FastifyRequest): string | undefined {
  const v = req.headers['idempotency-key'];
  return Array.isArray(v) ? v.join(',') : v;
}

const guardIn = (body: unknown): unknown => (typeof body === 'object' && body !== null && 'guard' in body ? body.guard : null);

export function venueRefusalReply(reply: FastifyReply, err: unknown) {
  const notSent = refusedBeforeSending(err) ? { sent: false as const } : {};
  if (err instanceof VenueRefusalError) {
    const down = err.refusal.code === 'venue_down';
    const said = err.refusal.retryAfterSeconds;
    const wait = down && typeof said === 'number' && Number.isInteger(said) && said > 0 ? said : null;
    if (wait !== null) reply.header('retry-after', String(wait));
    if (err.cause) reply.log.warn({ err: err.cause, venueId: err.refusal.venueId }, 'a venue read had no usable answer');
    return reply.code(down ? 503 : 422).send({
      code: down ? 'ExchangeNotAvailable' : 'InvalidOrder',
      message: err.refusal.detail,
      intafacedCode: `trade.venue.${err.refusal.code}`,
      refusal: err.refusal,
      ...(wait !== null ? { retryAfterSeconds: wait } : {}),
      ...notSent,
    });
  }
  if (err instanceof UserVenueDoorError) {
    if (err.code === 'idempotency.in_progress') reply.header('retry-after', '1');
    return reply.code(err.status).send({
      code:
        err.status === 404
          ? 'NotFound'
          : err.status === 422
            ? 'InvalidOrder'
            : err.status === 503
              ? 'ExchangeNotAvailable'
              : err.status === 423
                ? 'AccountSuspended'
                : 'BadRequest',
      message: err.message,
      intafacedCode: err.code,
      ...notSent,
    });
  }
  if (err instanceof StepUpCheckError) {
    const unavailable = err.code === 'identity.step_up_unavailable';
    return reply
      .code(unavailable ? 503 : 403)
      .send({ code: unavailable ? 'ExchangeNotAvailable' : 'PermissionDenied', message: err.message, intafacedCode: err.code, ...notSent });
  }
  if (err instanceof VenueWireError)
    return reply.code(400).send({ code: 'BadRequest', message: err.message, intafacedCode: 'trade.venue_request_invalid', ...notSent });
  const shared = toCcxtError(err);
  if (shared) {
    return reply.code(shared.status).send({ ...shared.body, ...notSent });
  }
  throw err;
}

async function streamPublicBook(
  reply: FastifyReply,
  cap: PublicBookStreamCap,
  watch: (listener: {
    readonly onBook: (book: unknown) => void;
    readonly onRefusal: (refusal: VenueRefusal) => void;
  }) => Promise<() => void>,
) {
  const release = cap.acquire(streamClientKey(reply.request));
  if (!release) {
    reply.header('retry-after', '1');
    return reply.code(429).send({
      code: 'RateLimitExceeded',
      message: `at most ${cap.maxPerClient} open public ${cap.what} streams per client`,
      intafacedCode: cap.code,
      retryAfter: 1,
    });
  }
  const queued: string[] = [];
  let live = false;
  const send = (text: string) => {
    if (live) {
      if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.write(text);
    } else {
      queued.push(text);
    }
  };
  let stop: () => void;
  try {
    stop = await watch({
      onBook: (book) => send(serverEventText(venueWireText(book))),
      onRefusal: (refusal) => send(serverEventText(JSON.stringify(refusal), 'refusal')),
    });
  } catch (error) {
    release();
    return venueRefusalReply(reply, error);
  }
  const readerLeftWhileWatchOpened = reply.raw.destroyed || reply.request.raw.socket.destroyed;
  if (readerLeftWhileWatchOpened) {
    stop();
    release();
    return;
  }
  let keepalive: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (keepalive) clearInterval(keepalive);
    stop();
    release();
  };
  reply.hijack();
  reply.raw.once('close', cleanup);
  try {
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    reply.raw.flushHeaders();
    for (const text of queued) reply.raw.write(text);
  } catch {
    cleanup();
    return;
  }
  if (reply.raw.destroyed) {
    cleanup();
    return;
  }
  live = true;
  keepalive = setInterval(() => {
    if (reply.raw.destroyed || reply.raw.writableEnded) {
      cleanup();
      return;
    }
    reply.raw.write(SERVER_EVENT_KEEPALIVE);
  }, BOOK_STREAM_KEEPALIVE_MS);
  keepalive.unref();
}

/** Whether two values that came off the wire (text, amounts, times, lists and plain objects) say the same. It allocates nothing: a list of markets has some forty thousand of them. */
function readsTheSame(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date) return b instanceof Date && a.getTime() === b.getTime();
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((one, i) => readsTheSame(one, b[i]));
  if (!isRecord(a) || !isRecord(b) || b instanceof Date) return false;
  for (const key in a) if (!readsTheSame(a[key], b[key])) return false;
  for (const key in b) if (!(key in a)) return false;
  return true;
}

type MarketsRead = Awaited<ReturnType<UserVenueDoor['markets']>>;
type ListedRow = MarketsRead['value'][number];
type RulesRow = ReturnType<typeof splitVenueMarket<ListedRow>>['rules'];
/** One market's figures, each under its way through the market, as they read on the wire. */
type Figures = ReadonlyMap<string, unknown>;
type Halves = { readonly rules: RulesRow; readonly figures: Figures };

/**
 * The list of markets for a page, in its two halves. Each answer comes from a read of the venue that was under way or started when it was
 * asked for: what is kept here only tells what moved since, and never answers for the venue. Nothing that checks an order reads it.
 */
class MarketHalvesDesk {
  private reading: Promise<MarketsRead> | null = null;
  private readonly split = new WeakMap<ListedRow, Halves>();
  private rules: readonly RulesRow[] = [];
  private columns: VenueMarketColumns = lastingWire(marketColumns([]));
  private rulesVersion = '';
  /** Each market's figures, and the turn in which each of them last changed. */
  private moving: { figures: Figures; readonly changedIn: Map<string, number> }[] = [];
  private allFigures: VenueMarketColumns | null = null;
  private series = '';
  private turn = 0;

  constructor(private readonly door: UserVenueDoor) {}

  /** The two halves are asked for in one breath, so they come from one read. */
  private read(): Promise<MarketsRead> {
    this.reading ??= this.door
      .markets()
      .then((read) => {
        this.take(read.value);
        return read;
      })
      .finally(() => (this.reading = null));
    return this.reading;
  }

  private halvesOf(row: ListedRow): Halves {
    const kept = this.split.get(row);
    if (kept) return kept;
    const { rules, figures } = splitVenueMarket(row);
    const halves = { rules, figures: new Map(Object.entries(figureWays(encodeVenueWire(figures)))) };
    // The door gives the very same row for a market in which nothing changed. One that could still change is read again.
    if (Object.isFrozen(row)) this.split.set(row, halves);
    return halves;
  }

  private take(listed: readonly ListedRow[]): void {
    const halves = listed.map((row) => this.halvesOf(row));
    const rules = halves.map((one) => one.rules);
    // The same rules keep the text they were written in.
    if (this.rulesVersion === '' || !readsTheSame(rules, this.rules)) {
      const columns = marketColumns(rules.map(encodeVenueWire));
      this.rulesVersion = createHash('sha256').update(JSON.stringify(columns)).digest('base64url');
      this.columns = lastingWire(columns);
    }
    this.rules = rules;
    const figures = halves.map((one) => one.figures);
    const follows = (now: Figures, i: number): boolean => {
      const old = this.moving[i]?.figures;
      if (old === now) return true;
      return old?.size === now.size && old.get('symbol') === now.get('symbol') && [...now.keys()].every((way) => old.has(way));
    };
    if (this.series === '' || figures.length !== this.moving.length || !figures.every(follows)) {
      // Another market, or a figure that came or went: whoever held the list before gets all of it.
      this.series = randomUUID();
      this.turn = 0;
      this.moving = figures.map((one) => ({ figures: one, changedIn: new Map() }));
      this.allFigures = null;
      return;
    }
    const turn = this.turn + 1;
    for (const [i, one] of this.moving.entries()) {
      const now = figures[i];
      if (!now || now === one.figures) continue;
      for (const [way, value] of now) {
        if (readsTheSame(value, one.figures.get(way))) continue;
        one.changedIn.set(way, turn);
        this.turn = turn;
      }
      one.figures = now;
    }
    if (this.turn === turn) this.allFigures = null;
  }

  async rulesNow() {
    const read = await this.read();
    return { ...read, value: this.columns, version: this.rulesVersion };
  }

  async figuresNow(since: string | undefined) {
    const read = { ...(await this.read()), rules: this.rulesVersion };
    const version = `${this.series}.${this.turn}`;
    const from = this.turnOf(since);
    if (from === null) {
      this.allFigures ??= lastingWire(marketColumns(this.moving.map((one) => Object.fromEntries(one.figures))));
      return { ...read, value: this.allFigures, version, since: null };
    }
    const value: VenueMovedFigures = {};
    const next = new Map<string, number>();
    this.moving.forEach(({ figures, changedIn }, i) => {
      for (const [way, turn] of changedIn) {
        if (turn <= from) continue;
        const column = (value[way] ??= { skip: [], values: [] });
        column.skip.push(i - (next.get(way) ?? 0));
        column.values.push(figures.get(way));
        next.set(way, i + 1);
      }
    });
    return { ...read, value, version, since };
  }

  /** The turn a version names, if it is one of this series. Any other reader gets every market. */
  private turnOf(version: string | undefined): number | null {
    const [series, turn, more] = (version ?? '').split('.');
    if (series !== this.series || turn === undefined || more !== undefined || !/^\d{1,15}$/.test(turn)) return null;
    return Number(turn) <= this.turn ? Number(turn) : null;
  }
}

export function attachUserVenueRoutes(app: FastifyInstance, router: UserVenueRouter | null, deps: UserVenueRestDeps): void {
  const publicBookStreamCap = new PublicBookStreamCap();
  const publicTradesStreamCap = new PublicBookStreamCap('trades', PUBLIC_TRADES_STREAM_LIMIT_CODE);
  const publicMarksStreamCap = new PublicBookStreamCap('marks', PUBLIC_MARKS_STREAM_LIMIT_CODE);
  const doneWithdrawals = createDoneWithdrawalsCache();
  async function admit(req: FastifyRequest, reply: FastifyReply, scope: Scope): Promise<Principal | null> {
    const principal = deps.requirePrincipal(req, reply);
    if (!principal) return null;
    try {
      requireScope(principal, scope);
    } catch (error) {
      void venueRefusalReply(reply, error);
      return null;
    }
    if (!deps.requireTradeJurisdiction(req, reply, principal)) return null;
    deps.deskUsers?.touch(principal.userId);
    return principal;
  }

  async function labelled<T extends object>(d: UserVenueDoor, value: T) {
    const test = isTestVenue((await d.venue()).venue);
    return { ...value, environment: test ? ('demo' as const) : ('live' as const), test };
  }

  async function answer(
    reply: FastifyReply,
    run: (d: UserVenueDoor, r: UserVenueRouter) => Promise<unknown>,
    venueId?: string | null,
    replayed?: (value: unknown) => boolean,
  ) {
    try {
      if (!router)
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      const value = await run(await router.door(venueId), router);
      if (replayed?.(value)) reply.header('idempotent-replayed', 'true');
      return reply.code(200).type('application/json; charset=utf-8').send(venueWireText(value));
    } catch (error) {
      return venueRefusalReply(reply, error);
    }
  }

  function body<T>(req: FastifyRequest): T {
    const raw = req.body;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new VenueWireError('the body must be a JSON object');
    return decodeVenueWire<T>(raw);
  }

  app.get('/api/v1/venue/status', privateRead, async (req, reply) => {
    const principal = deps.requirePrincipal(req, reply);
    if (!principal) return;
    try {
      requireScope(principal, 'trade:read');
    } catch (error) {
      return venueRefusalReply(reply, error);
    }
    if (!router) return reply.code(200).send({ enabled: false });
    const primary = await router.primary.status();
    return reply.code(200).send(encodeVenueWire({ ...primary, routes: router.routes, venues: await router.venues() }));
  });

  app.get('/api/v1/venue/demo', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (_d, r) => TRADE_VENUE_DEMO.output.parse(await r.demo()));
  });

  app.get('/api/v1/venue/markets', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (d) => d.markets(), (req.query as Query).venueId);
  });

  const halvesDesks = new WeakMap<UserVenueDoor, MarketHalvesDesk>();
  const halvesOf = (d: UserVenueDoor): MarketHalvesDesk => {
    const desk = halvesDesks.get(d) ?? new MarketHalvesDesk(d);
    halvesDesks.set(d, desk);
    return desk;
  };
  /** The same list in two halves: its rules, which `/together` answers with 304 while they stay the same, and what moves. */
  app.get<{ Querystring: Query }>('/api/v1/venue/market-rules', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (d) => halvesOf(d).rulesNow(), req.query.venueId);
  });
  app.get<{ Querystring: Query }>('/api/v1/venue/market-figures', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (d) => halvesOf(d).figuresNow(req.query.since), req.query.venueId);
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/gated-list', privateRead, async (req, reply) => {
    const principal = deps.requirePrincipal(req, reply);
    if (!principal) return;
    try {
      requireScope(principal, 'trade:read');
    } catch (error) {
      return venueRefusalReply(reply, error);
    }
    const account = deps.tradeAccessBlocker ? deps.tradeAccessBlocker(req, principal) : null;
    return answer(reply, async (d) => d.gatedList(account, tradeTier(principal)), req.query.venueId);
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/eligible-instruments', privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (d) => d.eligibleInstruments(tradeTier(principal)), req.query.venueId);
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/builder-fees', privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(
      reply,
      async (d) => {
        const rowsOf = deps.builderFeesOf;
        if (!rowsOf) throw new UserVenueDoorError('builder-fee records are not mounted here', 'trade.venue_builder_fees_unmounted', 503);
        const since = new Date(req.query.since ?? '');
        if (Number.isNaN(since.getTime())) throw new VenueWireError('since is required (an ISO time)');
        const account = await d.readableAccount(req.query.owner ?? '', req.query.subAccount ?? null);
        const rows = await rowsOf(principal.userId, account, since);
        return {
          venueId: account.venueId,
          value: rows.map((r) => ({
            fillId: r.fillId,
            amount: r.amount,
            asset: r.assetId,
            filledAt: r.filledAt,
            status: r.status,
            refusalCode: r.refusalCode,
            ledgerTxId: r.ledgerTxId,
          })),
          asOf: (deps.now ?? (() => new Date()))(),
        };
      },
      req.query.venueId,
    );
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/best-prices', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (d) => {
      if (!req.query.symbol) throw new VenueWireError('symbol is required');
      const venue = await d.venue();
      if (!venue.bestPrices)
        throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no book' });
      const best = await venue.bestPrices(req.query.symbol);
      const cap = deps.slippageCapBps ?? null;
      const spread = deps.spreadLimitBps ?? null;
      return {
        ...best,
        slippageCapBps: cap === null ? { known: false } : { known: true, value: String(cap) },
        spreadLimitBps: spread === null ? { known: false } : { known: true, value: String(spread) },
      };
    });
  });

  app.get<{ Querystring: Query & { base?: string } }>('/api/v1/venue/margin-rules', publicRead, async (req, reply) => {
    return answer(
      reply,
      async (d) => {
        const base = req.query.base ?? '';
        if (!/^[A-Za-z0-9]{1,20}$/.test(base)) throw new VenueWireError('base is the asset, as BTC');
        return d.marginRules(base);
      },
      req.query.venueId,
    );
  });

  const timeIn = (raw: string | undefined, name: string): Date | undefined => {
    if (raw === undefined || raw === '') return undefined;
    const at = new Date(raw);
    if (Number.isNaN(at.getTime())) throw new VenueWireError(`${name} must be an ISO time`);
    return at;
  };
  const isCandleInterval = (raw: string): raw is VenueCandleInterval => Object.hasOwn(VENUE_CANDLE_INTERVALS, raw);
  app.get<{ Querystring: Query & { base?: string; interval?: string; limit?: string } }>(
    '/api/v1/venue/spot-candles',
    publicRead,
    async (req, reply) => {
      return answer(
        reply,
        async (d) => {
          const base = req.query.base ?? '';
          if (!/^[A-Za-z0-9]{1,20}$/.test(base)) throw new VenueWireError('base is the asset, as BTC');
          const interval = req.query.interval ?? '';
          if (!isCandleInterval(interval)) throw new VenueWireError(`interval is one of ${Object.keys(VENUE_CANDLE_INTERVALS).join(', ')}`);
          return d.spotCandles(base, interval, whole(req.query.limit, 'limit', 500, 240));
        },
        req.query.venueId,
      );
    },
  );

  app.get<{ Querystring: Query }>('/api/v1/venue/chart-markets', publicRead, async (req, reply) => {
    return answer(reply, async (d) => d.chartMarkets(), req.query.venueId);
  });
  app.get<{ Querystring: Query & { symbol?: string; interval?: string; limit?: string; since?: string; before?: string } }>(
    '/api/v1/venue/chart-candles',
    publicRead,
    async (req, reply) => {
      return answer(
        reply,
        async (d) => {
          const interval = req.query.interval ?? '';
          if (!isCandleInterval(interval)) throw new VenueWireError(`interval is one of ${Object.keys(VENUE_CANDLE_INTERVALS).join(', ')}`);
          return d.chartCandles({
            symbol: symbolOf(req.query.symbol),
            interval,
            limit: whole(req.query.limit, 'limit', UserVenueDoor.CHART_CANDLE_DEPTH, 240),
            since: timeIn(req.query.since, 'since'),
            openBefore: timeIn(req.query.before, 'before'),
          });
        },
        req.query.venueId,
      );
    },
  );

  app.get<{ Querystring: Query & { base?: string; symbol?: string; since?: string } }>(
    '/api/v1/venue/funding-history',
    publicRead,
    async (req, reply) => {
      return answer(reply, async (d) => {
        const { base = '', symbol } = req.query;
        if (symbol === undefined && !/^[A-Za-z0-9]{1,20}$/.test(base)) throw new VenueWireError('base is the asset, as BTC');
        const since = new Date(req.query.since ?? '');
        if (Number.isNaN(since.getTime())) throw new VenueWireError('since is required (an ISO time)');
        return d.fundingHistory(symbol === undefined ? { base } : { symbol: symbolOf(symbol) }, since);
      });
    },
  );

  app.get<{ Querystring: Query & { symbol?: string; kind?: string; since?: string } }>(
    '/api/v1/venue/price-history',
    publicRead,
    async (req, reply) => {
      return answer(reply, async (d) => {
        const symbol = req.query.symbol ?? '';
        if (!/^[A-Za-z0-9][A-Za-z0-9/._-]{0,63}$/.test(venueSymbolBody(symbol)))
          throw new VenueWireError('symbol is a perpetual, as BTC-PERP');
        const kind = req.query.kind;
        if (kind !== 'mark' && kind !== 'index') throw new VenueWireError('kind is mark or index');
        const since = new Date(req.query.since ?? '');
        if (Number.isNaN(since.getTime())) throw new VenueWireError('since is required (an ISO time)');
        return d.priceHistory(symbol, kind, since);
      });
    },
  );

  app.get<{ Querystring: MarketQuery }>('/api/v1/venue/open-interest', publicRead, async (req, reply) => {
    return answer(reply, async (d) => d.openInterestStats(symbolOf(req.query.symbol)), req.query.venueId);
  });
  app.get<{ Querystring: MarketQuery }>('/api/v1/venue/risk-limits', publicRead, async (req, reply) => {
    return answer(reply, async (d) => d.riskLimits(symbolOf(req.query.symbol)), req.query.venueId);
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/fees', publicRead, async (req, reply) => {
    return answer(reply, async (d) => d.publicFees(), req.query.venueId);
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/market-states', publicRead, async (req, reply) => {
    return answer(reply, async (d) => d.marketStates(), req.query.venueId);
  });

  app.get<{ Querystring: MarketQuery & { depth?: string } }>('/api/v1/venue/public-book', publicRead, async (req, reply) => {
    return answer(reply, async (d) => d.publicBook(symbolOf(req.query.symbol), whole(req.query.depth, 'depth', 50, 20)), req.query.venueId);
  });
  app.get<{ Querystring: MarketQuery & { depth?: string } }>('/api/v1/venue/public-book/stream', publicRead, async (req, reply) =>
    streamPublicBook(reply, publicBookStreamCap, async (listener) => {
      if (!router)
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      const d = await router.door(req.query.venueId);
      return d.watchPublicBook(symbolOf(req.query.symbol), whole(req.query.depth, 'depth', 50, 20), listener);
    }),
  );
  // The market's own prints, as the stream below sends them to anybody: a page begins with these and goes on with that.
  app.get<{ Querystring: MarketQuery }>('/api/v1/venue/public-trades', publicRead, async (req, reply) => {
    return answer(
      reply,
      async (d) => d.publicTrades(symbolOf(req.query.symbol), whole(req.query.limit, 'limit', 100, 50)),
      req.query.venueId,
    );
  });
  app.get<{ Querystring: MarketQuery }>('/api/v1/venue/public-trades/stream', publicRead, async (req, reply) =>
    streamPublicBook(reply, publicTradesStreamCap, async (listener) => {
      if (!router)
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      const d = await router.door(req.query.venueId);
      return d.watchPublicTrades(symbolOf(req.query.symbol), {
        onTrades: (value, test) => listener.onBook({ value, test }),
        onRefusal: listener.onRefusal,
      });
    }),
  );
  app.get<{ Querystring: Query }>('/api/v1/venue/public-marks/stream', publicRead, async (req, reply) =>
    streamPublicBook(reply, publicMarksStreamCap, async (listener) => {
      if (!router)
        throw new UserVenueDoorError(
          'the user-venue door is off on this deployment (TRADE_USER_VENUE_URL unset)',
          'trade.user_venue_off',
          404,
        );
      const door = await router.door(req.query.venueId);
      return watchPublicMarks(door, { onMarks: listener.onBook, onRefusal: listener.onRefusal });
    }),
  );
  app.get<{ Querystring: Query }>('/api/v1/venue/tickers', publicRead, async (req, reply) => {
    return answer(reply, async (d) => d.publicTickers(), req.query.venueId);
  });
  app.get<{ Querystring: Query }>('/api/v1/venue/spreads', publicRead, async (req, reply) => {
    return answer(reply, async (d) => d.publicSpreads(), req.query.venueId);
  });

  app.get<{ Querystring: Query & { window?: string } }>('/api/v1/venue/analytics', publicRead, async (req, reply) => {
    return answer(reply, async (d) => d.publicAnalytics(symbolOf(req.query.symbol), req.query.window), req.query.venueId);
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/vaults', publicRead, async (req, reply) => {
    return answer(
      reply,
      async (d) => {
        const venue = await d.venue();
        if (!venue.vaults)
          throw new VenueRefusalError({
            venueId: venue.venue.id,
            code: 'not_offered',
            detail: `${venue.venue.displayName} lists no vaults`,
          });
        return venue.vaults();
      },
      req.query.venueId,
    );
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/staking', publicRead, async (req, reply) => {
    return answer(
      reply,
      async (d) => {
        const venue = await d.venue();
        if (!venue.staking)
          throw new VenueRefusalError({
            venueId: venue.venue.id,
            code: 'not_offered',
            detail: `${venue.venue.displayName} lists no staking`,
          });
        return venue.staking();
      },
      req.query.venueId,
    );
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/insurance-fund', publicRead, async (req, reply) => {
    return answer(
      reply,
      async (d) => {
        const venue = await d.venue();
        const none = () => ({ venueId: venue.venue.id, value: { known: false } as const, asOf: new Date() });
        const read = venue.insuranceFund
          ? await venue.insuranceFund().catch((err: unknown) => {
              if (err instanceof VenueRefusalError && err.refusal.code === 'not_offered') return none();
              throw err;
            })
          : none();
        return { ...read, venueName: venue.venue.displayName };
      },
      req.query.venueId,
    );
  });

  app.get<{ Querystring: MarketQuery }>('/api/v1/venue/liquidation-alerts', publicRead, async (req, reply) => {
    return answer(
      reply,
      async (d) => {
        const symbol = req.query.symbol === undefined ? null : symbolOf(req.query.symbol);
        const limit = whole(req.query.limit, 'limit', 500, 50);
        const venue = await d.venue();
        if (!venue.liquidationAlerts)
          throw new VenueRefusalError({
            venueId: venue.venue.id,
            code: 'not_offered',
            detail: `${venue.venue.displayName} publishes no liquidation alerts`,
          });
        const listed = new Set((await d.markets()).value.map((m) => m.symbol));
        if (symbol !== null && !listed.has(symbol))
          throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: `${symbol} is not a market listed here` });
        const read = await venue.liquidationAlerts(symbol, limit);
        return {
          ...read,
          value: read.value
            .filter((x) => listed.has(x.symbol))
            .map((x) => ({ kind: x.kind, symbol: x.symbol, side: x.side, size: x.size, price: x.price, alertedAt: x.alertedAt })),
        };
      },
      req.query.venueId,
    );
  });

  const whole = (raw: string | undefined, name: string, most: number, fallback: number) => {
    if (raw === undefined) return fallback;
    const n = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
    if (!(n >= 1 && n <= most)) throw new VenueWireError(`${name} is a whole number from 1 to ${most}`);
    return n;
  };
  const symbolOf = (raw: string | undefined) => {
    if (!raw || !/^[A-Za-z0-9]{1,20}-[A-Za-z0-9]{1,20}$/.test(venueSymbolBody(raw)))
      throw new VenueWireError('symbol is the venue market, as BTC-USDC');
    return raw;
  };
  const figuresOf = (raw: string): VenueBookFigures => {
    const figures = VENUE_BOOK_FIGURES.find((one) => String(one) === raw);
    if (figures === undefined) throw new VenueWireError(`figures is one of ${VENUE_BOOK_FIGURES.join(', ')}`);
    return figures;
  };
  type MarketQuery = Query & { depth?: string; figures?: string; limit?: string; interval?: string; since?: string; before?: string };
  app.get<{ Querystring: MarketQuery }>('/api/v1/venue/book', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    const { symbol, depth, figures } = req.query;
    return answer(reply, async (d) =>
      figures === undefined
        ? d.marketBook(symbolOf(symbol), whole(depth, 'depth', 50, 20))
        : d.marketWideBook(symbolOf(symbol), figuresOf(figures)),
    );
  });
  app.get<{ Querystring: MarketQuery }>('/api/v1/venue/trades', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (d) => d.marketTrades(symbolOf(req.query.symbol), whole(req.query.limit, 'limit', 500, 50)));
  });
  app.get<{ Querystring: MarketQuery }>('/api/v1/venue/candles', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (d) => {
      const interval = req.query.interval ?? '';
      if (!Object.hasOwn(VENUE_CANDLE_INTERVALS, interval))
        throw new VenueWireError(`interval is one of ${Object.keys(VENUE_CANDLE_INTERVALS).join(', ')}`);
      const [since, openBefore] = [timeIn(req.query.since, 'since'), timeIn(req.query.before, 'before')];
      return d.marketCandles({
        symbol: symbolOf(req.query.symbol),
        interval: interval as VenueCandleInterval,
        limit: whole(req.query.limit, 'limit', UserVenueDoor.CHART_CANDLE_DEPTH, 240),
        since,
        openBefore,
        // An open chart asks again by itself: while its newest minutes can't be read it keeps the ones that are held, and says until when.
        soFar: !since && !openBefore,
      });
    });
  });

  type Account = Awaited<ReturnType<UserVenueDoor['account']>>;
  type AccountRead = { account: Account; principal: Principal };
  const accountReads: Record<string, (d: UserVenueDoor, q: Query, ctx: AccountRead) => Promise<unknown>> = {
    '/api/v1/venue/balances': async (d, q, { account: a }) => {
      const venue = await d.venue();
      const read = await venue.balances(a);
      return q.includeFigures === 'true' ? { ...read, figures: venueBalanceFigures(venue.venue, read, new Date()) } : read;
    },
    '/api/v1/venue/orders/open': async (d, _q, { account: a, principal: p }) => d.openOrders(p, a),
    '/api/v1/venue/orders/over-time': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.ordersOverTime)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} carries out no order over time`,
        });
      return venue.ordersOverTime(a);
    },
    '/api/v1/venue/positions': async (d, q, { account: a }) => {
      const venue = await d.venue();
      const read = await venue.positions(a);
      return q.includeFigures === 'true' ? { ...read, figures: venuePositionFigures(venue.venue, read, new Date()) } : read;
    },
    '/api/v1/venue/agents': async (d, _q, { account: a }) => (await d.venue()).agents(a),
    '/api/v1/venue/sub-accounts': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (a.subAccount !== null) throw new VenueWireError('sub-accounts are read on the main account: send no subAccount');
      if (!hasSubAccountReads(venue))
        throw new VenueRefusalError({
          venueId: a.venueId,
          code: 'not_offered',
          detail: `${venue.venue.displayName} offers no sub-accounts`,
        });
      return venue.subAccounts(a);
    },
    '/api/v1/venue/orders/by-client-id': async (d, q, { account: a, principal: p }) => {
      if (q.clientOrderId && q.clientOrderKey) throw new VenueWireError('send clientOrderId or clientOrderKey, not both');
      const id = q.clientOrderKey ? venueClientOrderId(a.venueId, q.clientOrderKey) : q.clientOrderId;
      if (!id) throw new VenueWireError('clientOrderId or clientOrderKey is required');
      return d.orderByClientId(p, a, id);
    },
    '/api/v1/venue/fills': async (d, q, { account: a }) => {
      const since = new Date(q.since ?? '');
      if (Number.isNaN(since.getTime())) throw new VenueWireError('since is required (an ISO time)');
      const venue = await d.venue();
      const read = await venue.fills(a, since, true);
      return q.origins === 'true' ? withOrigins(venue, a, read) : read;
    },
    '/api/v1/venue/deposits': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.deposits)
        throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no deposit list' });
      return venue.deposits(a);
    },
    '/api/v1/venue/withdrawals': async (d, _q, { account, principal }) =>
      signedWithdrawalsAsVenueReports(d, { principal, account }, doneWithdrawals),
    '/api/v1/venue/arrivals': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.arrivals)
        throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no credit list' });
      return venue.arrivals(a, true);
    },
    '/api/v1/venue/departures': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.departures)
        throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no list of sends out' });
      return venue.departures(a, true);
    },
    '/api/v1/venue/own-moves': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.ownMoves)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: 'this venue publishes no list of moves to sub-accounts and vaults',
        });
      return venue.ownMoves(a, true);
    },
    '/api/v1/venue/loan': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.loan) throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'nothing is lent here' });
      return venue.loan(a);
    },
    '/api/v1/venue/withdrawal-terms': async (d, q, { account: a }) => {
      if (!q.asset || !/^[A-Z0-9]{2,12}(?:-[A-Z0-9]{2,12})?$/.test(q.asset)) throw new VenueWireError('asset is required');
      const venue = await d.venue();
      if (!venue.withdrawalTerms)
        throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no withdrawal terms' });
      return venue.withdrawalTerms(q.asset, a);
    },
    '/api/v1/venue/deposit-routes': async (d) => {
      const venue = await d.venue();
      if (!venue.depositRoutes)
        throw new VenueRefusalError({ venueId: venue.venue.id, code: 'not_offered', detail: 'this venue publishes no deposit routes' });
      return venue.depositRoutes();
    },
    '/api/v1/venue/leverage': async (d, q, { account: a }) => {
      if (!q.symbol) throw new VenueWireError('symbol is required');
      return (await d.venue()).leverage(a, q.symbol, q.fresh === '1' ? { fresh: true } : undefined);
    },
    '/api/v1/venue/leverage-change': async (d, q, { account: a }) => {
      if (!q.symbol) throw new VenueWireError('symbol is required');
      const bps = Number(q.leverageBps);
      if (!Number.isInteger(bps) || bps < 1) throw new VenueWireError('leverageBps is a whole number of basis points of 1x');
      if (q.marginMode !== 'cross' && q.marginMode !== 'isolated') throw new VenueWireError('marginMode is cross or isolated');
      const venue = await d.venue();
      if (!venue.leverageChange)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} states no margin difference for a leverage change`,
        });
      return venue.leverageChange(a, q.symbol, bps, q.marginMode);
    },
    '/api/v1/venue/isolated-margin': async (d, q, { account: a }) => {
      if (!q.symbol) throw new VenueWireError('symbol is required');
      const venue = await d.venue();
      if (!venue.isolatedMargin)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reads no isolated position margin`,
        });
      return venue.isolatedMargin(a, q.symbol);
    },
    '/api/v1/venue/account-summary': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.accountSummary)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reports no account margin summary`,
        });
      const read = await venue.accountSummary(a);
      // the figure is for somebody who may be near liquidation: it never waits for the disk to have the note of it
      void deps.marginSamples?.keep(a, read);
      return read;
    },
    '/api/v1/venue/account-history': async (d, q, { account: a }) => {
      const range = q.range;
      if (range !== 'day' && range !== 'week' && range !== 'month' && range !== 'all')
        throw new VenueWireError('range is day, week, month or all');
      const venue = await d.venue();
      if (!venue.accountHistory)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} publishes no account value history`,
        });
      return venue.accountHistory(a, range);
    },
    '/api/v1/venue/account-mode': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.accountMode)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} does not report the account mode`,
        });
      return venue.accountMode(a);
    },
    '/api/v1/venue/position-mode': async (d, q, { account: a }) => {
      if (!q.symbol) throw new VenueWireError('symbol is required');
      const venue = await d.venue();
      if (!venue.positionMode)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} does not report a position mode`,
        });
      return venue.positionMode(a, q.symbol);
    },
    '/api/v1/venue/vault-holdings': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.vaultHoldings)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reports no vault positions`,
        });
      return venue.vaultHoldings(a);
    },
    '/api/v1/venue/lending': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.lentAndOwed)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} lends and borrows nothing`,
        });
      return venue.lentAndOwed(a);
    },
    '/api/v1/venue/staking-account': async (d, _q, { account: a }) => {
      const venue = await d.venue();
      if (!venue.stakingAccount)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reports no staking`,
        });
      return venue.stakingAccount(a);
    },
    '/api/v1/venue/liquidation': async (d, q, { account: a }) => {
      if (!q.symbol) throw new VenueWireError('symbol is required');
      const venue = await d.venue();
      if (!venue.liquidationStatus)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reports no liquidation state`,
        });
      return venue.liquidationStatus(a, q.symbol);
    },
    '/api/v1/venue/liquidations': async (d, q, { account: a }) => {
      const since = new Date(q.since ?? 0);
      if (Number.isNaN(since.getTime())) throw new VenueWireError('since is an ISO time');
      const venue = await d.venue();
      if (!venue.liquidations)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reports no liquidations`,
        });
      return venue.liquidations(a, since);
    },
    '/api/v1/venue/deleverages': async (d, q, { account: a }) => {
      const since = new Date(q.since ?? 0);
      if (Number.isNaN(since.getTime())) throw new VenueWireError('since is an ISO time');
      const venue = await d.venue();
      if (!venue.deleverages)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reports no auto-deleveraging`,
        });
      return venue.deleverages(a, since);
    },
    '/api/v1/venue/market-margin': async (d, q, { account: a }) => {
      if (!q.symbol) throw new VenueWireError('symbol is required');
      const venue = await d.venue();
      if (!venue.marketMargin)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reads no market margin account`,
        });
      return venue.marketMargin(a, q.symbol);
    },
    '/api/v1/venue/settlements': async (d, q, { account: a }) => {
      const since = new Date(q.since ?? '');
      if (Number.isNaN(since.getTime())) throw new VenueWireError('since is required (an ISO time)');
      const venue = await d.venue();
      if (!venue.settlements)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reports no market settlements`,
        });
      return venue.settlements(a, since);
    },
    '/api/v1/venue/funding-payments': async (d, q, { account: a }) => {
      const since = new Date(q.since ?? '');
      if (Number.isNaN(since.getTime())) throw new VenueWireError('since is required (an ISO time)');
      const venue = await d.venue();
      if (!venue.fundingPayments)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} reports no funding payments`,
        });
      return venue.fundingPayments(a, since, true);
    },
    '/api/v1/venue/scheduled-cancel': async (d, _q, { account: a, principal: p }) => {
      const venue = await d.venue();
      if (!venue.venue.scheduledCancel || !venue.scheduledCancel)
        throw new VenueRefusalError({
          venueId: venue.venue.id,
          code: 'not_offered',
          detail: `${venue.venue.displayName} offers no scheduled cancel`,
        });
      return venue.scheduledCancel(a, await d.signedScheduledCancels(p, a));
    },
    '/api/v1/venue/fee-tier': async (d, _q, { account: a }) => d.accountFees(a),
    '/api/v1/venue/builder-fee-approval': async (d, _q, { account: a }) => {
      const builder = d.publishedBuilderAddress();
      if (!builder)
        throw new VenueRefusalError({
          venueId: a.venueId,
          code: 'builder_fee_not_published',
          detail: 'our builder is not published (owner value blank)',
        });
      return (await d.venue()).builderFeeApproval(a, builder);
    },
    '/api/v1/venue/referral': async (d, _q, { account: a }) => d.referral(a),
  };
  for (const path of [
    '/api/v1/venue/balances',
    '/api/v1/venue/orders/open',
    '/api/v1/venue/orders/over-time',
    '/api/v1/venue/positions',
    '/api/v1/venue/agents',
    '/api/v1/venue/sub-accounts',
    '/api/v1/venue/orders/by-client-id',
    '/api/v1/venue/fills',
    '/api/v1/venue/deposits',
    '/api/v1/venue/withdrawals',
    '/api/v1/venue/arrivals',
    '/api/v1/venue/departures',
    '/api/v1/venue/own-moves',
    '/api/v1/venue/loan',
    '/api/v1/venue/lending',
    '/api/v1/venue/withdrawal-terms',
    '/api/v1/venue/deposit-routes',
    '/api/v1/venue/leverage',
    '/api/v1/venue/leverage-change',
    '/api/v1/venue/isolated-margin',
    '/api/v1/venue/account-summary',
    '/api/v1/venue/account-history',
    '/api/v1/venue/account-mode',
    '/api/v1/venue/position-mode',
    '/api/v1/venue/vault-holdings',
    '/api/v1/venue/staking-account',
    '/api/v1/venue/liquidation',
    '/api/v1/venue/liquidations',
    '/api/v1/venue/deleverages',
    '/api/v1/venue/market-margin',
    '/api/v1/venue/settlements',
    '/api/v1/venue/funding-payments',
    '/api/v1/venue/scheduled-cancel',
    '/api/v1/venue/builder-fee-approval',
    '/api/v1/venue/referral',
    '/api/v1/venue/fee-tier',
  ]) {
    const read = accountReads[path]!;
    app.get<{ Querystring: Query }>(path, privateRead, async (req, reply) => {
      const principal = await admit(req, reply, 'trade:read');
      if (!principal) return;
      return answer(
        reply,
        async (d) =>
          read(d, req.query, { account: await d.readableAccount(req.query.owner ?? '', req.query.subAccount ?? null), principal }),
        req.query.venueId,
      );
    });
  }

  app.get<{ Params: { nonce: string }; Querystring: Query }>('/api/v1/venue/withdrawals/:nonce', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(
      reply,
      async (d) =>
        (await d.venue()).withdrawal(await d.readableAccount(req.query.owner ?? '', req.query.subAccount ?? null), req.params.nonce),
      req.query.venueId,
    );
  });

  function bodyOr<T>(req: FastifyRequest, reply: FastifyReply): T | null {
    try {
      return body<T>(req);
    } catch (error) {
      void venueRefusalReply(reply, error);
      return null;
    }
  }

  function checkNoRpi(req: FastifyRequest, reply: FastifyReply): boolean {
    try {
      refuseRetailPriceImprovement(req.body);
      if (typeof req.body === 'object' && req.body !== null && 'intent' in req.body) {
        refuseRetailPriceImprovement(req.body.intent);
      }
      return true;
    } catch (err) {
      void venueRefusalReply(reply, err);
      return false;
    }
  }

  app.post('/api/v1/venue/preview', letsKeys('trades', orderWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    if (!checkNoRpi(req, reply)) return;
    const b = bodyOr<{ owner?: string; intent?: VenueIntent; venueId?: string | null; requestDeadline?: string | null }>(req, reply);
    if (!b) return;
    return answer(
      reply,
      async (d) => {
        d.assertRequestDeadline(b.requestDeadline ?? null);
        return d.preview(principal, b.owner ?? '', b.intent as VenueIntent);
      },
      b.venueId,
    );
  });

  const forwardedOf = (req: FastifyRequest): Record<string, string> => {
    const h = (name: string) => {
      const v = req.headers[name];
      return Array.isArray(v) ? v[0] : v;
    };
    const raw = h(EDGE_PRINCIPAL_HEADER);
    const sig = h(EDGE_SIGNATURE_HEADER);
    if (!raw || !sig) return {};
    return { [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: sig, 'x-intafaced-region': h('x-intafaced-region') ?? 'XX' };
  };
  const converts = (): VenueConverts => {
    if (!deps.converts) throw new UserVenueDoorError('venue Convert is not wired on this deployment', 'trade.venue_convert_unwired', 503);
    return deps.converts;
  };
  app.get('/api/v1/venue/convert/pairs', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (d) => presentPairs(await converts().forPerson(forwardedOf(req)).pairs(d)));
  });
  app.get<{ Querystring: { from?: string; to?: string } }>('/api/v1/venue/convert/route', privateRead, async (req, reply) => {
    if (!(await admit(req, reply, 'trade:read'))) return;
    return answer(reply, async (d) => {
      const { market, side, cash } = await converts()
        .forPerson(forwardedOf(req))
        .route(d, req.query.from ?? '', req.query.to ?? '');
      return cash
        ? { kind: 'linked', symbol: market.symbol, side, cash: { asset: cash.cash, via: cash.coin, label: cash.label, test: cash.test } }
        : { kind: 'direct', symbol: market.symbol, side };
    });
  });
  app.post('/api/v1/venue/convert/quote', letsKeys('trades', asksOnly(privateWrite)), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (d) => {
      const b = body<{ owner?: string; from?: string; to?: string; amount?: bigint; quoteKey?: string; slippageBps?: number }>(req);
      const quote = await converts()
        .forPerson(forwardedOf(req))
        .quote(d, principal, {
          owner: b.owner ?? '',
          from: b.from ?? '',
          to: b.to ?? '',
          amount: b.amount ?? 0n,
          quoteKey: b.quoteKey ?? '',
          ...(b.slippageBps === undefined ? {} : { slippageBps: b.slippageBps }),
        });
      return presentConvertQuote(quote);
    });
  });
  app.post('/api/v1/venue/convert/accept', letsKeys('trades', orderWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (d) => {
      const b = body<{ owner?: string; quoteId?: string; signer?: ConvertSigner }>(req);
      return converts()
        .forPerson(forwardedOf(req))
        .accept(d, principal, { owner: b.owner ?? '', quoteId: b.quoteId ?? '', signer: b.signer });
    });
  });
  app.post('/api/v1/venue/convert/limit', letsKeys('trades', orderWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (d) => {
      const b = body<{
        owner?: string;
        from?: string;
        to?: string;
        amount?: bigint;
        price?: bigint;
        limitKey?: string;
        signer?: ConvertSigner;
      }>(req);
      return converts().limit(d, principal, {
        owner: b.owner ?? '',
        from: b.from ?? '',
        to: b.to ?? '',
        amount: b.amount ?? 0n,
        price: b.price ?? 0n,
        limitKey: b.limitKey ?? '',
        signer: b.signer,
      });
    });
  });
  app.post('/api/v1/venue/convert/submit', letsKeys('trades', orderWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(reply, async (d) => {
      const b = body<{ actionKey?: string; signature?: VenueSignature }>(req);
      return converts().submit(d, principal, { actionKey: b.actionKey ?? '', signature: b.signature });
    });
  });
  app.get<{ Querystring: { owner?: string } }>('/api/v1/venue/convert/history', privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (d) => {
      const read = await converts()
        .forPerson(forwardedOf(req))
        .history(d, principal, req.query.owner ?? '');
      return { conversions: read.conversions.map(presentConversion), asOf: read.asOf?.toISOString() ?? null };
    });
  });

  app.post('/api/v1/venue/prepare', letsKeys('trades', { config: { ...orderWrite.config, takesBack } }), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    if (!checkNoRpi(req, reply)) return;
    const b = bodyOr<{
      owner?: string;
      subAccount?: string | null;
      signer?: VenueSigner;
      intent?: VenueIntent;
      actionKey?: string | null;
      stepUpApprovalId?: string | null;
      venueId?: string | null;
      requestDeadline?: string | null;
      retryRefused?: boolean;
      removesStop?: boolean;
      replacedBy?: string | null;
      instant?: boolean | null;
      instantMaxQuote?: string | null;
      slippageBps?: number | null;
      reviewedAt?: string | null;
      acceptedRiskTier?: number | null;
    }>(req, reply);
    if (!b) return;
    return answer(
      reply,
      async (d) =>
        labelled(
          d,
          await d.prepare(principal, {
            retryRefused: b.retryRefused === true,
            removesStop: b.removesStop === true,
            replacedBy: b.replacedBy ?? null,
            owner: b.owner ?? '',
            subAccount: b.subAccount ?? null,
            signer: b.signer as VenueSigner,
            intent: b.intent as VenueIntent,
            actionKey: b.actionKey ?? null,
            stepUpApprovalId: b.stepUpApprovalId ?? null,
            idempotencyKey: idempotencyHeader(req) ?? null,
            requestDeadline: b.requestDeadline ?? null,
            instant: b.instant === true,
            instantMaxQuote: b.instantMaxQuote ?? null,
            slippageBps: b.slippageBps ?? null,
            guard: guardIn(req.body),
            reviewedAt: b.reviewedAt ?? null,
            acceptedRiskTier: b.acceptedRiskTier ?? null,
          }),
        ),
      b.venueId,
      (v) => (v as { reused?: boolean }).reused === true,
    );
  });

  const door = router?.primary ?? null;
  const sessions = door ? new SessionKeys({ door, ...door.sessionDeps }) : null;
  const session = (run: (s: SessionKeys) => Promise<unknown>) => () => run(sessions!);

  const beforeConnecting = async (owner: string) => sessions?.unconnected(owner);
  app.get<{ Querystring: Query }>(
    '/api/v1/venue/session',
    { ...privateRead, config: { ...privateRead.config, beforeConnecting } },
    async (req, reply) => {
      const principal = await admit(req, reply, 'trade:read');
      if (!principal) return;
      return answer(
        reply,
        session((s) => s.status(principal, req.query.owner ?? '')),
      );
    },
  );

  app.post('/api/v1/venue/session/start', privateWrite, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    return answer(
      reply,
      session((s) => {
        const b = body<{ owner?: string; agentAddress?: string; toClose?: unknown }>(req);
        if (b.toClose === true) return s.startClosing(principal, b.owner ?? '');
        return s.start(principal, b.owner ?? '', b.agentAddress ?? '');
      }),
    );
  });

  app.post(
    '/api/v1/venue/session/end',
    { ...privateWrite, config: { ...privateWrite.config, takesBack: () => true } },
    async (req, reply) => {
      const principal = await admit(req, reply, 'trade:write');
      if (!principal) return;
      return answer(
        reply,
        session((s) => {
          const b = body<{ owner?: string; sessionId?: unknown }>(req);
          if (b.sessionId !== undefined && typeof b.sessionId !== 'string') throw new VenueWireError('sessionId is a text');
          // The permission of a program that is not ours has no session. It is named by its address.
          if (b.sessionId?.startsWith('0x')) return s.endOther(principal, b.owner ?? '', b.sessionId);
          return s.end(principal, b.owner ?? '', b.sessionId);
        }),
      );
    },
  );

  app.post('/api/v1/venue/submit', letsKeys('trades', orderWrite), async (req, reply) => {
    const principal = await admit(req, reply, 'trade:write');
    if (!principal) return;
    const b = bodyOr<{ actionKey?: string; signature?: VenueSignature; requestDeadline?: string | null }>(req, reply);
    if (!b) return;
    return answer(
      reply,
      async (_d, r) => {
        const header = idempotencyHeader(req);
        let key = b.actionKey ?? '';
        if (header !== undefined) {
          const fromHeader = orderKeyOfIdempotencyKey(header);
          if (key !== '' && key !== fromHeader) throw new VenueWireError('with an Idempotency-Key, leave actionKey out');
          key = await (await r.doorOfAction(principal, fromHeader)).keyOfSignedTry(principal, fromHeader, b.signature?.digest);
        }
        const cover = deps.coverParts?.(req, principal) ?? null;
        const { door: onVenue, answer: sent } = await r.submitWithDoor(principal, {
          actionKey: key,
          signature: b.signature as VenueSignature,
          requestDeadline: b.requestDeadline ?? null,
          ...(cover ? { beforeFirstSend: cover.save } : {}),
        });
        await cover?.settle(sent).catch((err: unknown) => {
          req.log.warn({ err, actionKey: sent.actionKey }, 'trade.entry_exits.cover_unsettled');
        });
        return labelled(onVenue, sent).catch(() => sent);
      },
      null,
      (v) => (v as { replayed?: boolean }).replayed === true,
    );
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/orders', privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (d) => d.orders(principal, req.query.owner ?? '', req.query.cursor, req.query.limit), req.query.venueId);
  });

  app.get<{ Querystring: Query & Record<string, string | undefined> }>('/api/v1/venue/orders/history', privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(
      reply,
      async (d) => d.orderHistory(principal, await d.readableAccount(req.query.owner ?? '', req.query.subAccount ?? null), req.query),
      req.query.venueId,
    );
  });
  app.get<{ Querystring: Query }>('/api/v1/venue/orders/record', privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(
      reply,
      async (d) =>
        d.orderRecord(
          principal,
          await d.readableAccount(req.query.owner ?? '', req.query.subAccount ?? null),
          req.query.clientOrderId ?? '',
        ),
      req.query.venueId,
    );
  });

  app.get<{ Querystring: Query }>('/api/v1/venue/orders/by-key', privateRead, async (req, reply) => {
    const principal = await admit(req, reply, 'trade:read');
    if (!principal) return;
    return answer(reply, async (_d, r) => {
      const { idempotencyKey, actionKey } = req.query;
      if ((idempotencyKey === undefined) === (actionKey === undefined)) {
        throw new VenueWireError('give exactly one of idempotencyKey (the header you sent) or actionKey');
      }
      const key = idempotencyKey !== undefined ? orderKeyOfIdempotencyKey(idempotencyKey) : actionKey!;
      return (await r.doorOfAction(principal, key)).orderByKey(principal, key);
    });
  });
}

type ListedWithdrawal = UserVenueWithdrawal & { readonly unanswered?: true };

/** Where a withdrawal the venue doesn't list yet arrives, and how long that way usually takes. Empty when the terms can't be read now. */
async function wayOf(
  venue: UserVenue,
  account: UserVenueAccount,
  { asset, route }: { readonly asset: string; readonly route?: WithdrawalRouteChosen },
): Promise<Pick<UserVenueWithdrawal, 'arrivesOn' | 'arrivalSeconds'>> {
  const terms = await venue.withdrawalTerms?.(asset, route ? account : undefined).catch(() => null);
  if (!terms) return {};
  if (!route) return { arrivalSeconds: terms.value.arrivalSeconds, ...(terms.value.arrivesOn ? { arrivesOn: terms.value.arrivesOn } : {}) };
  const fast = terms.value.fast?.find((r) => r.chainId === route.chainId);
  if (!fast) return {};
  const { chainId, network, token, tokenDecimals, arrivalSeconds } = fast;
  return { arrivesOn: { chainId, network, token, tokenDecimals }, arrivalSeconds };
}

const DONE_WITHDRAWALS_CACHE_MAX = 5_000;

interface DoneWithdrawalsCache {
  get(key: string): AsOf<UserVenueWithdrawal> | undefined;
  set(key: string, read: AsOf<UserVenueWithdrawal>): void;
  delete(key: string): void;
}

function createDoneWithdrawalsCache(): DoneWithdrawalsCache {
  const entries = new Map<string, AsOf<UserVenueWithdrawal>>();
  return {
    get(key) {
      const hit = entries.get(key);
      if (!hit) return undefined;
      entries.delete(key);
      entries.set(key, hit);
      return hit;
    },
    set(key, read) {
      entries.delete(key);
      entries.set(key, read);
      if (entries.size > DONE_WITHDRAWALS_CACHE_MAX) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
    },
    delete(key) {
      entries.delete(key);
    },
  };
}

function doneWithdrawalKey(account: UserVenueAccount, askedAt: Date, nonce: string): string {
  return `${account.venueId}\u0000${account.owner.toLowerCase()}\u0000${(account.subAccount ?? '').toLowerCase()}\u0000${askedAt.getTime()}\u0000${nonce}`;
}

async function signedWithdrawalsAsVenueReports(
  d: UserVenueDoor,
  { principal, account }: { readonly principal: Principal; readonly account: UserVenueAccount },
  doneWithdrawals: DoneWithdrawalsCache,
) {
  const venue = await d.venue();
  const signed = await d.signedWithdrawals(principal, account);
  const readOne = async (w: (typeof signed)[number], allowCache: boolean) => {
    const key = doneWithdrawalKey(account, w.askedAt, w.nonce);
    if (allowCache) {
      const cached = doneWithdrawals.get(key);
      if (cached) return { ...w, read: cached, fromCache: true };
    }
    const read = await venue.withdrawal(account, w.nonce);
    if (read.account === undefined && read.value?.status === 'done') {
      doneWithdrawals.set(key, { ...read, value: read.value });
    }
    return { ...w, read, fromCache: false };
  };
  let reads = await Promise.all(signed.map((w) => readOne(w, true)));
  let [about, ...others] = new Set(reads.map(({ read }) => read.account));
  if (others.length > 0 && reads.some((r) => r.fromCache)) {
    for (const r of reads) {
      if (r.fromCache) doneWithdrawals.delete(doneWithdrawalKey(account, r.askedAt, r.nonce));
    }
    reads = await Promise.all(signed.map((w) => readOne(w, false)));
    [about, ...others] = new Set(reads.map(({ read }) => read.account));
  }
  if (others.length > 0)
    throw new VenueRefusalError({
      venueId: venue.venue.id,
      code: 'venue_down',
      detail: 'another account came to stand there while it was read',
    });
  // External: a venue may list a withdrawal only once it has paid it (Hyperliquid's bridge: minutes later). Until then one it accepted is
  // pending, and one whose answer was lost says so; it has failed once its signature is too old for the venue to take.
  const value = (
    await Promise.all(
      reads.map(async ({ nonce, askedAt, asked, venueSaid, read }): Promise<(ListedWithdrawal & { askedAt: Date })[]> => {
        if (read.value) return [{ ...read.value, askedAt }];
        if (venueSaid === 'refused') return [];
        // Where accounts take each other's place, one that was taken and isn't known here left the account that stood here before.
        if (venueSaid === 'accepted' && about !== undefined) return [];
        const { route, ...what } = asked;
        const unread = { nonce, ...what, fee: { known: false }, networkFee: { known: false }, askedAt } as const;
        if (venueSaid === 'lapsed') return [{ ...unread, status: 'failed' }];
        const way = await wayOf(venue, account, { asset: asked.asset, route });
        return [{ ...unread, status: 'pending', ...way, ...(venueSaid === 'nothing' ? { unanswered: true } : {}) }];
      }),
    )
  )
    .flat()
    .sort((x, y) => (y.requestedAt ?? y.askedAt).getTime() - (x.requestedAt ?? x.askedAt).getTime());
  const oldestRead = reads.reduce<Date | null>((oldest, { read }) => (oldest === null || read.asOf < oldest ? read.asOf : oldest), null);
  return { venueId: venue.venue.id, ...(about === undefined ? {} : { account: about }), asOf: oldestRead ?? new Date(), value };
}
