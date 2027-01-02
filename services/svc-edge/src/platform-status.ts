import type { ModuleId } from '@intafaced/config';
import {
  PLATFORM_PARTS,
  PLATFORM_STATUS_PATH,
  type PlatformPart,
  type PlatformPartStatus,
  type PlatformReason,
  type PlatformStatus,
} from '@intafaced/contracts/platform-status';
import { sleep } from '@intafaced/contracts/sleep';
import type { FastifyInstance } from 'fastify';
import { resolveUpstreamBase, UPSTREAMS } from './routes.js';

/**
 * Whether INTAFACED works right now, for anybody who asks. This door asks the services behind it by itself, and never because somebody looks, so a crowd on the
 * page costs the exchange nothing. What wasn't measured, or not lately, is unknown and never told as working.
 */
const EVERY_MS = 30_000;
/** While something is wrong we look more often, so that the page says soon that it is over. */
const WRONG_EVERY_MS = 10_000;
/** So old a measurement says nothing about now. */
const WORTH_MS = 3 * EVERY_MS;
const ANSWERS_WITHIN_MS = 5_000;
/** A service that takes a new version is gone for a moment. Only what is still gone after this is told as gone. */
const AGAIN_MS = 4_000;
/** The busiest market there is: its book changes many times a second. */
const SYMBOL = 'BTC-PERP';
const BOOK_OLD_MS = 2 * 60_000;
/** Alerts are looked at every few seconds. */
const LOOK_OLD_MS = 2 * 60_000;

/** What one service answered. Null: nothing, or something that isn't an answer. 'unset': it has no address here, so nobody asked. */
export type Heard = { readonly status: number; readonly body: unknown } | null | 'unset';
export interface Facts {
  readonly identity: Heard;
  readonly trade: Heard;
  readonly book: Heard;
  readonly protocol: Heard;
  /** Whether that service runs at all: it waits for its network before it says anything else. */
  readonly protocolRuns: Heard;
  readonly notify: Heard;
  /** A person switched new orders off at this door. */
  readonly stopped: boolean;
}
type Judged = Pick<PlatformPartStatus, 'state' | 'why'>;

const WORKS: Judged = { state: 'works', why: null };
const UNKNOWN: Judged = { state: 'unknown', why: null };
const down = (why: PlatformReason): Judged => ({ state: 'down', why });
const partly = (why: PlatformReason): Judged => ({ state: 'partly', why });

const at = (of: unknown, ...path: readonly string[]): unknown =>
  path.reduce<unknown>((one, key) => (typeof one === 'object' && one !== null ? Reflect.get(one, key) : undefined), of);
const good = (heard: Heard): boolean => heard !== null && heard !== 'unset' && heard.status === 200;
/** A time that can't be read is as good as an old one. */
const older = (time: unknown, than: number, now: number): boolean => !(typeof time === 'string' && now - Date.parse(time) <= than);

/** Null: the exchange answers us, and what it says is of now. */
function exchangeFault(book: Heard, now: number): PlatformReason | 'unknown' | null {
  if (book === 'unset') return 'unknown';
  if (book === null) return 'exchange_away';
  if (book.status !== 200) {
    const code = String(at(book.body, 'intafacedCode') ?? at(book.body, 'code'));
    if (code.endsWith('user_venue_off')) return 'not_connected';
    // This exchange has no such market, so its book says nothing about the others.
    return /(?:not_offered|unknown_market)$/.test(code) ? 'unknown' : 'exchange_away';
  }
  const [bids, asks] = [at(book.body, 'value', 'bids'), at(book.body, 'value', 'asks')];
  const both = Array.isArray(bids) && bids.length > 0 && Array.isArray(asks) && asks.length > 0;
  return both && !older(at(book.body, 'reportedAt') ?? at(book.body, 'asOf'), BOOK_OLD_MS, now) ? null : 'exchange_old';
}

/** One verdict for each part, from what was heard and nothing else. */
export function judge(facts: Facts, now: number): Record<PlatformPart, Judged> {
  const { identity, trade, protocol, notify } = facts;
  const exchange = exchangeFault(facts.book, now);
  /** What needs our trading service and the exchange behind it. */
  const atExchange = (old: (why: PlatformReason) => Judged): Judged | null =>
    trade === 'unset' || exchange === 'unknown'
      ? UNKNOWN
      : !good(trade)
        ? down('away')
        : exchange === null
          ? null
          : exchange === 'exchange_old'
            ? old(exchange)
            : down(exchange);

  const account = (): Judged =>
    identity === 'unset' ? UNKNOWN : !good(identity) || at(identity, 'body', 'database') !== true ? down('away') : WORKS;

  const trading = (): Judged => {
    const fault = atExchange(partly);
    if (fault) return fault;
    const orders = at(trade, 'body', 'newOrders');
    if (facts.stopped || orders === 'stopped') return partly('new_orders_stopped');
    return orders === 'open' ? WORKS : UNKNOWN;
  };

  // A wallet signs in svc-protocol, and money travels on the network it reads. The exchange still pays out what was asked before.
  const moves = (): Judged => {
    const fault = atExchange(partly);
    if (fault) return fault;
    if (protocol === 'unset') return UNKNOWN;
    if (good(protocol)) return WORKS;
    return good(facts.protocolRuns) ? partly('network_away') : down('away');
  };

  const alerts = (): Judged => {
    if (notify === 'unset') return UNKNOWN;
    if (!good(notify)) return down('away');
    const own = at(notify, 'body', 'alerts', 'venue', 'canFire');
    if (own === undefined) return UNKNOWN;
    if (own !== true || at(notify, 'body', 'fanoutEnabled') !== true) return down('not_connected');
    if (older(at(notify, 'body', 'alerts', 'sweep', 'lastAt'), LOOK_OLD_MS, now)) return down('late');
    // An alert is looked at with the exchange's own prices.
    return atExchange(partly) ?? WORKS;
  };
  return { account: account(), trading: trading(), moves: moves(), alerts: alerts() };
}

export interface PlatformStatusDeps {
  readonly envLookup: (name: string) => string | undefined;
  readonly appEnv: string;
  readonly isKilled: (module: ModuleId) => boolean;
  readonly fetchFn?: typeof fetch;
  readonly now?: () => number;
  readonly againMs?: number;
}

export class PlatformWatch {
  private timer: NodeJS.Timeout | undefined;
  private ended = false;
  private seen = new Map<PlatformPart, PlatformPartStatus>();

  constructor(private readonly deps: PlatformStatusDeps) {}

  private clock = (): number => (this.deps.now ?? Date.now)();

  private async once(url: string): Promise<Heard> {
    try {
      const res = await (this.deps.fetchFn ?? fetch)(url, { signal: AbortSignal.timeout(ANSWERS_WITHIN_MS), redirect: 'error' });
      const text = await res.text();
      try {
        return { status: res.status, body: JSON.parse(text) };
      } catch {
        return null;
      }
    } catch {
      return null;
    }
  }
  private async ask(module: ModuleId, path: string): Promise<Heard> {
    const upstream = UPSTREAMS.find((one) => one.module === module);
    if (!upstream) return 'unset';
    const to = resolveUpstreamBase(upstream, this.deps.envLookup, this.deps.appEnv);
    if ('unwired' in to) return 'unset';
    // Whatever a person switched off at this door reaches nobody, however well it runs. Trading is another matter: closing goes on.
    if (module !== 'trade' && this.deps.isKilled(module)) return null;
    const first = await this.once(`${to.base}${path}`);
    if (good(first)) return first;
    await sleep(this.deps.againMs ?? AGAIN_MS);
    return this.once(`${to.base}${path}`);
  }

  async look(): Promise<void> {
    const [identity, trade, book, protocol, protocolRuns, notify] = await Promise.all([
      this.ask('identity', '/ready'),
      this.ask('trade', '/ready'),
      this.ask('trade', `/api/v1/venue/public-book?symbol=${SYMBOL}&depth=1`),
      this.ask('protocol', '/ready'),
      this.ask('protocol', '/health'),
      this.ask('notify', '/ready'),
    ]);
    const now = this.clock();
    const judged = judge({ identity, trade, book, protocol, protocolRuns, notify, stopped: this.deps.isKilled('trade') }, now);
    const checkedAt = new Date(now).toISOString();
    for (const part of PLATFORM_PARTS) {
      const last = this.seen.get(part),
        { state, why } = judged[part];
      const same = last?.state === state && last.why === why;
      this.seen.set(part, { part, state, why, checkedAt, since: same ? last.since : last && last.state !== 'unknown' ? checkedAt : null });
    }
  }

  start(): void {
    const round = async (): Promise<void> => {
      await this.look().catch(() => undefined);
      if (this.ended) return;
      const wrong = [...this.seen.values()].some((one) => one.why !== null);
      this.timer = setTimeout(() => void round(), wrong ? WRONG_EVERY_MS : EVERY_MS);
      this.timer.unref();
    };
    void round();
  }
  end(): void {
    this.ended = true;
    clearTimeout(this.timer);
  }

  read(): PlatformStatus {
    const now = this.clock();
    return {
      asOf: new Date(now).toISOString(),
      everyMs: EVERY_MS,
      parts: PLATFORM_PARTS.map((part) => {
        const one = this.seen.get(part);
        if (!one) return { part, state: 'unknown', why: null, checkedAt: null, since: null };
        return older(one.checkedAt, WORTH_MS, now) ? { ...one, state: 'unknown', why: null, since: null } : one;
      }),
    };
  }
}

export function registerPlatformStatus(app: FastifyInstance, watch: Pick<PlatformWatch, 'read'>): void {
  app.get(PLATFORM_STATUS_PATH, async (_req, reply) => reply.code(200).header('cache-control', 'no-store').send(watch.read()));
}
