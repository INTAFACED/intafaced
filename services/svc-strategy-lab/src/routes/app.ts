import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ZodError, type z } from 'zod';
import { EDGE_PRINCIPAL_HEADER } from '@intafaced/contracts/edge';
import { div, formatAmount, mul, parseAmount } from '@intafaced/money-math';
import {
  LAB_DELETE_IDEA,
  REFUSALS,
  REFUSAL_HTTP_STATUS,
  coinSchema,
  confirmRequestSchema,
  draftRequestSchema,
  elsewhereRequestSchema,
  ideaRequestSchema,
  intervalSchema,
  marketReplySchema,
  testRequestSchema,
  type RefusalCode,
} from '@intafaced/strategy-lab-contract';
import type { Settings } from '../env.js';
import { BPS, iso } from '../fx.js';
import { accountOf, confirmDraft, createDraft, createIdea, listIdeas, listStrategies } from '../lab/ideas.js';
import { deleteIdea } from '../lab/forget.js';
import { together, tryElsewhere } from '../lab/markets.js';
import type { Tests } from '../lab/tests.js';
import type { Wants } from '../lab/wants.js';
import type { Coins } from '../market/coins.js';
import type { History } from '../market/history.js';
import { Refusal, messageOf, refusalFrom } from '../refusal.js';
import { lockAccount, type Sql } from '../store/db.js';

export interface AppParts {
  readonly sql: Sql;
  readonly settings: Pick<Settings, 'env' | 'appFee' | 'signedIn'>;
  readonly history: History;
  readonly coins: Coins;
  readonly tests: Tests;
  readonly wants: Pick<Wants, 'ask'>;
}

const statusOf = (code: RefusalCode): number => REFUSAL_HTTP_STATUS[REFUSALS[code]];
/** A "no" in the shape of every other service: the code at the top, and once more beside the words. */
const sayNo = (
  reply: FastifyReply,
  status: number,
  { code, message, ...more }: { readonly code: string; readonly message: string } & Refusal['more'],
): FastifyReply => reply.status(status).send({ code, error: { code, message }, ...more });

// Postgres cannot store these two in text or JSON, so they are refused at the door and not deep inside.
const unstorable = (value: unknown): boolean =>
  typeof value === 'string'
    ? value.includes('\u0000') || /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(value)
    : value !== null && typeof value === 'object' && Object.entries(value).some(([k, v]) => unstorable(k) || unstorable(v));

const HERE: ReadonlySet<string> = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const CAME_THROUGH_A_DOOR = [EDGE_PRINCIPAL_HEADER, 'x-forwarded-for', 'x-forwarded-host', 'forwarded', 'cf-connecting-ip', 'origin'];
const isFromHere = ({ socket, headers }: FastifyRequest['raw']): boolean =>
  HERE.has(socket.remoteAddress ?? '') && CAME_THROUGH_A_DOOR.every((name) => headers[name] === undefined);

/** What a browser may be told to fix: a status between 400 and 499 that Fastify itself has given. */
function askedWrongly(error: unknown): number | null {
  if (error === null || typeof error !== 'object' || !('statusCode' in error)) return null;
  const { statusCode } = error;
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500 ? statusCode : null;
}

export function buildApp({ sql, settings, history, coins, tests, wants }: AppParts): FastifyInstance {
  const { env } = settings;
  const app = Fastify({
    bodyLimit: 128 * 1024,
    // What somebody tests is their business: the log has the route only.
    logger: { level: env.LOG_LEVEL, serializers: { req: (req) => ({ method: req.method, route: req.routeOptions?.url }) } },
  });

  app.setErrorHandler((error, request, reply) => {
    const refusal = refusalFrom(error);
    if (refusal) return sayNo(reply, statusOf(refusal.code), { code: refusal.code, message: refusal.detail, ...refusal.more });
    if (error instanceof ZodError) {
      const detail = error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
      return sayNo(reply, 400, { code: 'lab.input_invalid', message: detail });
    }
    const status = askedWrongly(error);
    if (status !== null) return sayNo(reply, status, { code: 'lab.input_invalid', message: messageOf(error) });
    request.log.error({ err: error }, 'request failed');
    return sayNo(reply, 500, { code: 'lab.failed', message: 'something broke on our side. Nothing you confirmed is lost; ask again' });
  });
  app.setNotFoundHandler((_req, reply) => sayNo(reply, 404, { code: 'lab.not_found', message: 'there is nothing here' }));

  app.addHook('preHandler', async (request) => {
    if (unstorable(request.body)) throw new Refusal('lab.input_invalid', 'the text contains a character that cannot be stored');
  });

  /** The front door says who asks, signed. Nothing in the address or the body can name another person. */
  const who = async (request: FastifyRequest): Promise<string> => {
    const person = settings.signedIn(request.headers);
    if (person === null) throw new Refusal('lab.sign_in', 'please sign in first');
    return accountOf(sql, person.id);
  };

  // ---- from an idea to a strategy ----
  app.post('/v1/drafts', async (req) =>
    createDraft(
      { sql, history, coins },
      { accountId: await who(req), perHour: env.LAB_DRAFTS_PER_HOUR },
      draftRequestSchema.parse(req.body),
    ),
  );
  app.post<{ Params: { draftId: string } }>('/v1/drafts/:draftId/confirm', async (req) => {
    const accountId = await who(req);
    const { hash } = confirmRequestSchema.parse(req.body);
    return sql.begin(async (tx) => {
      await lockAccount(tx, accountId);
      return confirmDraft(tx, accountId, { draftId: req.params.draftId, hash });
    });
  });
  app.get('/v1/strategies', async (req) => ({ strategies: await listStrategies(sql, await who(req)) }));

  // ---- the period and the tests ----
  app.get<{ Params: { coin: string } }>('/v1/markets/:coin', async (req): Promise<z.infer<typeof marketReplySchema>> => {
    await who(req);
    const coin = coinSchema.safeParse(req.params.coin);
    if (!coin.success) throw new Refusal('lab.market_unknown', 'this is not a market name');
    const look = await history.look(coin.data);
    const { sizeDecimals, bid, ask } = look;
    const spread = bid === null || ask === null || ask <= bid ? null : mul(div(ask - bid, (ask + bid) / 2n), BPS);
    return {
      coin: coin.data,
      sizeDecimals,
      spreadBps: spread === null ? null : formatAmount((spread / 10n ** 14n) * 10n ** 14n),
      spreadFrom:
        spread === null
          ? 'the order book cannot be read just now, so the spread is not known'
          : 'one look at the order book just now. It is often wider when prices move fast',
      venueFeeBps: formatAmount(parseAmount('4.5')),
      venueFeeFrom: "Hyperliquid's published fee for taking a perp order without any discount",
      appFeeBps: settings.appFee === null ? null : formatAmount(settings.appFee.bps),
      appFeeLabel: settings.appFee?.label ?? null,
      earliest: await Promise.all(
        intervalSchema.options.map(async (interval) => ({
          interval,
          day: iso((await history.span(look, interval)).from).slice(0, 10),
        })),
      ),
    };
  });
  app.post('/v1/ideas', async (req) =>
    createIdea({ sql, history }, { accountId: await who(req), perHour: env.LAB_IDEAS_PER_HOUR }, ideaRequestSchema.parse(req.body)),
  );
  app.get('/v1/ideas', async (req) => ({ ideas: await listIdeas(sql, await who(req)) }));
  app.post<{ Params: { ideaId: string } }>('/v1/ideas/:ideaId/delete', async (req) => {
    LAB_DELETE_IDEA.input.parse(req.body ?? {});
    return deleteIdea(sql, await who(req), req.params.ideaId);
  });
  app.post<{ Params: { ideaId: string } }>('/v1/ideas/:ideaId/tests', async (req) =>
    tests.ask({ accountId: await who(req), ideaId: req.params.ideaId, kind: 'try' }, testRequestSchema.parse(req.body)),
  );
  app.post<{ Params: { ideaId: string } }>('/v1/ideas/:ideaId/final', async (req) =>
    tests.ask({ accountId: await who(req), ideaId: req.params.ideaId, kind: 'final' }, testRequestSchema.parse(req.body)),
  );
  app.get<{ Params: { ideaId: string } }>('/v1/ideas/:ideaId/tests', async (req) => ({
    tests: await tests.list(await who(req), req.params.ideaId),
  }));
  app.get<{ Params: { testId: string } }>('/v1/tests/:testId', async (req) => tests.read(await who(req), req.params.testId));
  const limits = { drafts: env.LAB_DRAFTS_PER_HOUR, ideas: env.LAB_IDEAS_PER_HOUR };
  app.post<{ Params: { testId: string } }>('/v1/tests/:testId/markets', async (req) =>
    tryElsewhere(
      { sql, history, tests, limits },
      { accountId: await who(req), testId: req.params.testId },
      elsewhereRequestSchema.parse(req.body),
    ),
  );
  app.get<{ Params: { testId: string } }>('/v1/tests/:testId/markets', async (req) => together(sql, await who(req), req.params.testId));

  // ---- for the runs that trade a tested strategy ----
  // Only a program on this machine asks here, and the answer is about nobody: the strategy comes with the question. The front door passes
  // nothing on that begins with /internal (`isS2sPath` in services/svc-edge/src/routes.ts), and what came through any door is not answered.
  app.post('/internal/wants', async (req, reply) => {
    if (!isFromHere(req.raw)) return sayNo(reply, 404, { code: 'lab.not_found', message: 'there is nothing here' });
    return wants.ask(req.body);
  });

  app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
  app.get('/ready', async (_req, reply) => {
    const up = await sql`SELECT 1`.then(
      () => true,
      () => false,
    );
    return reply.status(up ? 200 : 503).send({ ready: up, appFee: settings.appFee?.label ?? 'not set: tests are refused' });
  });
  return app;
}
