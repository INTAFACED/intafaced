import type { FastifyInstance, FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify';
import type { Principal } from '@intafaced/auth';
import { badRequest, permissionDenied } from './ccxt-errors.js';
import { privateRead } from './route-inventory.js';

/**
 * Many reads of one signed-in person in one question. A page that is open asks the same dozen things every two seconds, and it is
 * their number that costs, here and at the edge, not their size. Each part goes to its own route with the caller's own headers, so
 * who may read what is decided there, exactly as if it had come alone.
 */
export const TOGETHER_PATH = '/api/v1/together';
export const TOGETHER_MOST = 24;
const LATE_MS = 1_000;
/** Only what a page reads: every step of the address starts with a letter or a digit, so no part climbs out of these two doors. */
const PART = /^\/api\/(v1\/venue|trade\/trpc)(\/[A-Za-z0-9][A-Za-z0-9._-]*)+(\?[^#\s]*)?$/;
/** These never end, or are files. */
const NOT_A_READ = /\/(stream|file)(\?|$)/;

const partOf = (address: string): string | null =>
  PART.test(address) && !NOT_A_READ.test(address) ? address.replace(/^\/api\/trade\//, '/') : null;

/**
 * A process that only reads (`TRADE_PART=reads`) says this when a question has to reach the whole service, and the edge then asks there.
 * Nothing else is answered by it: an order that comes to the wrong process goes nowhere.
 */
const NOT_HERE = {
  status: 421,
  body: { code: 'ExchangeNotAvailable', message: 'Only reads are answered here', intafacedCode: 'trade.reads_only' },
};
/**
 * The whole service knows by a person's reads that they are at their desk (`active-users.ts`, 30 seconds). So one of the questions a
 * page asks every two seconds goes there every twenty, at a moment of each person's own, which every reader tells without asking another.
 */
const COMES_BY_EVERY_MS = 20_000;
const COMES_BY_FOR_MS = 2_500;
const comesBy = (userId: string, at: number): boolean =>
  (at + (Number.parseInt(userId.slice(0, 8), 16) || 0)) % COMES_BY_EVERY_MS < COMES_BY_FOR_MS;

/** Where a part comes from. A connection from outside has an address, so nobody can say this. */
const WITHIN = 'within svc-trade';

/** A gathered question stands in the log once, and one of its parts only when something is wrong with it. */
export const partsSayLittle: NonNullable<FastifyServerOptions['childLoggerFactory']> = (...[logger, bindings, options, req]) =>
  logger.child(bindings, req.socket.remoteAddress === WITHIN ? { ...options, level: 'warn' } : options);

export function keepToTogether(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    if (req.raw.socket.remoteAddress === WITHIN || ['/health', '/ready', TOGETHER_PATH].includes(req.url.split('?')[0] ?? '')) return;
    return reply.code(NOT_HERE.status).send(NOT_HERE.body);
  });
}

export interface TogetherDeps {
  readonly requirePrincipal: (req: FastifyRequest, reply: FastifyReply) => Principal | null;
  readonly readsOnly: boolean;
  readonly lateMs?: number;
  readonly now?: () => number;
}

export function attachTogether(app: FastifyInstance, deps: TogetherDeps): void {
  const { requirePrincipal, readsOnly, lateMs = LATE_MS, now = Date.now } = deps;
  /** What its own route says, word for word, or null: then the page asks for this part alone, and the whole service answers. */
  const answer = async (req: FastifyRequest, url: string): Promise<string> => {
    const { statusCode, headers, payload } = await app.inject({ method: 'GET', url, headers: req.headers, remoteAddress: WITHIN });
    const said = /^application\/json\b/.test(String(headers['content-type'])) && payload !== '';
    return said && !(readsOnly && statusCode >= 500) ? `{"status":${statusCode},"body":${payload}}` : 'null';
  };

  app.get<{ Querystring: { ask?: string | string[] } }>(TOGETHER_PATH, privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return reply;
    if (principal.kid) {
      const refused = permissionDenied('An API key asks for one thing at a time', 'scope.denied');
      return reply.code(refused.status).send(refused.body);
    }
    const asked = [req.query.ask ?? []].flat();
    const parts = asked.map(partOf).filter((part) => part !== null);
    if (asked.length === 0 || asked.length > TOGETHER_MOST || parts.length < asked.length) {
      const refused = badRequest(`ask names 1 to ${TOGETHER_MOST} reads of this service`, 'trade.venue_request_invalid');
      return reply.code(refused.status).send(refused.body);
    }
    if (readsOnly && comesBy(principal.userId, now())) return reply.code(NOT_HERE.status).send(NOT_HERE.body);
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** One slow part doesn't hold up the others. */
    const late = new Promise<string>((go) => (timer = setTimeout(go, lateMs, 'null')));
    const answers = await Promise.all(parts.map((url) => Promise.race([answer(req, url).catch(() => 'null'), late])));
    clearTimeout(timer);
    return reply
      .code(200)
      .type('application/json; charset=utf-8')
      .send(`{"answers":[${answers.join(',')}]}`);
  });
}
