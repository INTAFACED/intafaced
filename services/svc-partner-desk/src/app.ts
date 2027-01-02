import { readFileSync } from 'node:fs';
import { dirname, join as joinPath } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { formatAmount } from '@intafaced/money-math';
import {
  PARTNER_DESK_ACCEPT_SPLIT,
  PARTNER_DESK_APPROVE,
  PARTNER_DESK_CREATE,
  PARTNER_DESK_JOIN,
  PARTNER_DESK_LEAVE,
  PARTNER_DESK_NEW_SPLIT,
  PARTNER_DESK_PREPARE_ORDER,
  PARTNER_DESK_SESSION_CHALLENGE,
  PARTNER_DESK_SESSION_OPEN,
  PARTNER_DESK_STATEMENT,
  PARTNER_DESK_SUBMIT_ORDER,
  tidyName,
} from '@intafaced/partner-desk-contract';
import { BETA_TESTNET_CHAIN_IDS } from '@intafaced/config';
import { HL_TESTNET_API_URL } from '@intafaced/venue-hyperliquid';
import type { z } from 'zod';
import { personKey, sure, fieldOf, messageOf } from '@intafaced/feature-kit';
import { openCalls } from './callers.js';
import type { Context } from './context.js';
import { shareTooSmall } from './env.js';
import {
  acceptSplit,
  createDesk,
  deskView,
  join,
  leave,
  membershipOf,
  newSplit,
  ownDesk,
  readInvite,
  submitApproval,
  waitingApproval,
} from './domain/desks.js';
import { leaderPart, leaderShares } from './domain/early.js';
import { serviceCalls } from './service-calls.js';
import { practiceVenue } from './practice.js';
import {
  fairBetweenGroups,
  orderView,
  ownOrder,
  payerOf,
  prepareOrder,
  recentOrders,
  submitOrder,
  type AsCaller,
} from './domain/orders.js';
import { accountOf, endSession, openChallenge, openSession } from './domain/sessions.js';
import { settleAccount } from './domain/settle.js';
import { feePercent, sharePercent } from './domain/split.js';
import { closeToday, statementCsv, statementFor } from './domain/for-leader.js';
import { Refusal } from './errors.js';
import { builderHasEnough, builderModeIsStandard, onBehalfOf } from './venue/client.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Made by `page/make.mjs`, beside the built service. */
const PAGE_DIR = joinPath(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'page');

function parsed<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const { success, data, error } = schema.safeParse(value ?? {});
  if (success) return data;
  const { path, message } = sure(error.issues[0]);
  throw new Refusal('request.invalid', inWords(path, value), { field: path.join('.') || 'request', problem: message });
}

/** A request that can't be read, said to the person who made it. What a program needs to know about it stands in `details`. */
function inWords(path: readonly PropertyKey[], value: unknown): string {
  const field = path.findLast((part) => typeof part === 'string');
  if (field === 'name') {
    const name = tidyName(String(fieldOf(value, 'name') ?? ''));
    if (name === '') return 'Give your group a name first. Your members see it.';
    if (name.length > 60) return 'This name is too long. It can have up to 60 characters.';
    return 'This name can’t be used as it is. Begin with a letter, a number or an emoji, and leave out unusual signs.';
  }
  if (field === 'ledBy') return 'Write your name the way your members know it, for example @nightshift, with up to 40 characters.';
  if (field === 'address') return 'This address can’t be right. It begins with 0x and has 40 more letters and numbers. Copy it once more.';
  if (field === 'share') return 'This part can’t be read. Write a percentage with at most 3 decimals, for example 60.';
  if (field === 'size' || field === 'limitPrice') return 'This amount can’t be read. Write it in digits, for example 250.';
  if (field === 'signature') return 'The signature of your wallet didn’t arrive whole. Sign once more.';
  if (field === 'inviteCode') return 'This invite link isn’t whole. Ask your leader to send it again.';
  return 'Something in this couldn’t be read, so nothing was done. Reload the page and try again.';
}

function idOf({ params }: FastifyRequest, notFound: 'desk.not_found' | 'order.not_found' | 'approval.not_found'): string {
  const id = String(fieldOf(params, 'id'));
  if (!UUID.test(id)) throw new Refusal(notFound, 'There is nothing under this id.');
  return id;
}

/** The session of a person: in `x-partner-desk-key`, or in `Authorization`, which INTAFACED's front door takes away. */
const tokenOf = (req: FastifyRequest): string | undefined => personKey(req.headers, 'partner-desk');

/** Every refusal has its name at the top as well: the app reads it there. */
const refusalBody = (code: string, message: string, details?: Readonly<Record<string, unknown>>) => ({
  code,
  error: { code, message, ...(details ? { details } : {}) },
});

interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** What has to be right before an order can go out. What each one found is for our own log, never for an answer. */
async function checksOf(ctx: Context): Promise<readonly Check[]> {
  const checks: Check[] = [];
  const check = async (name: string, run: () => Promise<string>, ok: (detail: string) => boolean = () => true) => {
    try {
      const detail = await run();
      checks.push({ name, ok: ok(detail), detail });
    } catch (error) {
      checks.push({ name, ok: false, detail: error instanceof Refusal ? error.message : 'failed' });
    }
  };
  const { PARTNER_DESK_BUILDER_ADDRESS: builder, PARTNER_DESK_APP_FEE_TENTHS_BP: fee } = ctx.env;
  await check(
    'database',
    async () => ((await ctx.sql`SELECT 1 FROM partner_desk.__migrations LIMIT 1`).length === 1 ? 'migrated' : 'not migrated'),
    (d) => d === 'migrated',
  );
  await check(
    'app fee',
    async () => (fee === undefined ? 'not set' : feePercent(fee)),
    (d) => d !== 'not set',
  );
  const share = ctx.env.VENUE_WEIGHT_PER_MINUTE;
  const small = share === undefined ? 'not set' : shareTooSmall(share, ctx.env);
  checks.push({ name: 'request share', ok: small === null, detail: small ?? `${share} points a minute` });
  await check("leader's part", async () => {
    const { everybody, own, early, days, most, named } = leaderShares(ctx.env);
    const [begun] = await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM partner_desk.early_leaders`;
    return `up to ${sharePercent(everybody)}, and ${own.size} leaders have their own. Early leaders up to ${sharePercent(early)} for ${days} days: ${named.size} named, ${sure(begun).n} begun, at most ${most}`;
  });
  if (builder === undefined) checks.push({ name: 'fee account', ok: false, detail: 'not set' });
  else {
    const standing = ctx.venue.builderStanding(builder.toLowerCase());
    let enough = false;
    let standard = false;
    // Members place their orders in the app, on its practice exchange, and that one asks a fee account for nothing. Ours starts there without a cent.
    const asksNone = ctx.env.PARTNER_DESK_PRACTICE === 'on' && ctx.env.PARTNER_DESK_APP_URL !== undefined;
    await check(
      'fee account balance',
      async () => {
        const { accountValue } = await standing;
        enough = builderHasEnough(accountValue);
        return `${formatAmount(accountValue)} USDC (${asksNone ? 'the practice exchange asks for none' : 'needs 100'})`;
      },
      () => enough || asksNone,
    );
    await check(
      'fee account mode',
      async () => {
        const { mode } = await standing;
        standard = builderModeIsStandard(mode);
        return mode;
      },
      () => standard,
    );
  }
  return checks;
}

const networkOf = (ctx: Context): string =>
  ctx.env.PARTNER_DESK_PRACTICE === 'on'
    ? 'Practice, on an exchange of our own on this machine'
    : ctx.env.HL_API_URL === HL_TESTNET_API_URL
      ? 'Hyperliquid testnet'
      : 'FAKE venue on this machine';

const PAGE_FILES: Readonly<Record<string, readonly [string, string]>> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/page.js': ['page.js', 'text/javascript; charset=utf-8'],
  '/page.css': ['page.css', 'text/css; charset=utf-8'],
  '/glass.woff2': ['glass.woff2', 'font/woff2'],
};

export async function buildApp(ctx: Context): Promise<FastifyInstance> {
  const app = Fastify({
    // Which desk, wallet or order somebody asks about is their business: the log has the route only.
    logger: { level: ctx.env.LOG_LEVEL, serializers: { req: (req) => ({ method: req.method, route: req.routeOptions?.url }) } },
    bodyLimit: 32_768,
  });
  /** Someone who never had a desk or a membership here, so nobody has checked that wallet yet. They have a small room of their own at the venue's limit. */
  const isNew = async (account: string): Promise<boolean> =>
    (
      await ctx.sql`
        SELECT 1 FROM partner_desk.desks WHERE leader = ${account}
        UNION ALL SELECT 1 FROM partner_desk.members WHERE account = ${account} LIMIT 1`
    ).length === 0;
  /** A signed-in call. What it asks of the venue counts against this account's share, and preparing and placing orders have their own room. */
  const signedIn =
    <T>(run: (account: string, req: FastifyRequest, reply: FastifyReply) => Promise<T>, lane: 'person' | 'leaving' = 'person') =>
    async (req: FastifyRequest, reply: FastifyReply): Promise<T> => {
      const account = await accountOf(ctx, tokenOf(req));
      const caller = lane !== 'leaving' && (await isNew(account)) ? ({ lane: 'stranger', account } as const) : { lane, account };
      return onBehalfOf(caller, () => run(account, req, reply));
    };
  /** The room for orders is for those who can place one: nobody else can use it up. Finding out who that is can already be refused. */
  const placing =
    (account: string, closes: () => boolean | Promise<boolean>): AsCaller =>
    async (run) => {
      const payer = (await isNew(account)) ? ({ lane: 'stranger', account } as const) : await payerOf(ctx, account);
      const fair = payer.lane === 'order' && !(await closes());
      return onBehalfOf(payer, () => (fair ? inItsGroupsPart(account)(run) : run()));
    };
  const inItsGroupsPart = fairBetweenGroups(ctx);
  /** What a member does in INTAFACED's app alone on the real servers. Leaving and ending the fee stay open here too: nobody is held in a group. */
  const byMembersHere =
    ctx.env.PARTNER_DESK_PRODUCTION === 'on'
      ? {
          preHandler: async () => {
            throw new Refusal('member.only_in_the_app', `Members join and trade in INTAFACED’s app: ${ctx.env.PARTNER_DESK_APP_URL}`);
          },
        }
      : {};
  const lastRead = new Map<string, number>();

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof Refusal) return reply.code(error.status).send(refusalBody(error.code, error.message, error.details));
    const status = fieldOf(error, 'statusCode');
    if (typeof status === 'number' && status < 500)
      return reply.code(status).send(refusalBody('request.invalid', inWords([], null), { field: 'request', problem: messageOf(error) }));
    req.log.error({ err: error }, 'request failed');
    return reply
      .code(500)
      .send(refusalBody('internal', 'Something went wrong here. Nothing about your order is assumed: read it again to see how it stands.'));
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send(refusalBody('request.not_found', 'There is nothing at this address.')));
  const open = openCalls(ctx);
  serviceCalls(app, ctx, parsed);
  if (ctx.env.PARTNER_DESK_PRACTICE === 'on') practiceVenue(app, ctx.env.HL_API_URL);
  app.addHook('onSend', async (_req, reply) => {
    reply.header('cache-control', 'no-store').header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer');
  });

  app.get('/health', async () => ({ ok: true, service: ctx.env.SERVICE_NAME }));
  let lastChecked = '';
  // Anybody can ask this, so it answers yes or no. Whoever runs the service reads the reason in its log, once for each change.
  app.get('/ready', async (_req, reply) => {
    const checks = await checksOf(ctx);
    const failing = checks.filter((c) => !c.ok).map((c) => c.name);
    const ok = failing.length === 0;
    const now = failing.join();
    if (now !== lastChecked) app.log[ok ? 'info' : 'warn']({ checks }, ok ? 'ready again' : `not ready: ${failing.join(', ')}`);
    lastChecked = now;
    return reply.code(ok ? 200 : 503).send({ ok });
  });
  app.get('/v1/config', async () => ({
    network: networkOf(ctx),
    fake: ctx.env.HL_API_URL !== HL_TESTNET_API_URL,
    practice: ctx.env.PARTNER_DESK_PRACTICE === 'on',
    // Nobody outside reaches a program on this machine, so there the page asks through here.
    venueUrl: ctx.env.PARTNER_DESK_PRACTICE === 'on' ? '/practice' : ctx.env.HL_API_URL,
    leaderShareMax: ctx.env.PARTNER_DESK_LEADER_SHARE_MAX ?? null,
    appUrl: ctx.env.PARTNER_DESK_APP_URL ?? null,
    testNetworks: [...BETA_TESTNET_CHAIN_IDS.keys()],
  }));

  app.post('/v1/session/challenge', async (req) => {
    open(req);
    return openChallenge(ctx, parsed(PARTNER_DESK_SESSION_CHALLENGE.input, req.body).address);
  });
  app.post('/v1/session', async (req) => {
    open(req);
    const input = parsed(PARTNER_DESK_SESSION_OPEN.input, req.body);
    return openSession(ctx, input.nonce, input.signature);
  });
  app.post(
    '/v1/session/end',
    signedIn(async (_account, req) => {
      await endSession(ctx, tokenOf(req));
      return { ended: true };
    }),
  );
  app.get(
    '/v1/me',
    signedIn(async (address) => {
      const desks = await ctx.sql<{ id: string; name: string; inviteCode: string }[]>`
        SELECT id, name, invite_code AS "inviteCode" FROM partner_desk.desks WHERE leader = ${address} ORDER BY created_ms`;
      return {
        address,
        desks: [...desks],
        leaderPart: await leaderPart(ctx, address),
        ...(await membershipOf(ctx, address)),
        approvalStillToSign: await waitingApproval(ctx, address),
        orders: await recentOrders(ctx, address),
      };
    }),
  );

  app.post(
    '/v1/desks',
    signedIn(async (me, req) => createDesk(ctx, me, parsed(PARTNER_DESK_CREATE.input, req.body))),
  );
  app.get(
    '/v1/desks/:id',
    signedIn(async (me, req) => deskView(ctx, me, idOf(req, 'desk.not_found'))),
  );
  app.post(
    '/v1/desks/:id/splits',
    signedIn(async (me, req) =>
      newSplit(ctx, { leader: me, deskId: idOf(req, 'desk.not_found'), input: parsed(PARTNER_DESK_NEW_SPLIT.input, req.body) }),
    ),
  );
  app.get<{ Params: { code: string } }>('/v1/invites/:code', async (req) => {
    open(req);
    return readInvite(ctx, req.params.code);
  });
  app.post(
    '/v1/desks/:id/members',
    byMembersHere,
    signedIn(async (me, req) =>
      join(ctx, { account: me, deskId: idOf(req, 'desk.not_found'), input: parsed(PARTNER_DESK_JOIN.input, req.body) }),
    ),
  );
  app.post(
    '/v1/desks/:id/members/me/split',
    byMembersHere,
    signedIn(async (me, req) =>
      acceptSplit(ctx, { account: me, deskId: idOf(req, 'desk.not_found'), input: parsed(PARTNER_DESK_ACCEPT_SPLIT.input, req.body) }),
    ),
  );
  app.post(
    '/v1/desks/:id/members/me/approval',
    signedIn(async (me, req) =>
      submitApproval(ctx, { account: me, deskId: idOf(req, 'approval.not_found'), input: parsed(PARTNER_DESK_APPROVE.input, req.body) }),
    ),
  );
  app.post(
    '/v1/desks/:id/members/me/leave',
    signedIn(
      async (me, req) =>
        leave(ctx, { account: me, deskId: idOf(req, 'desk.not_found'), input: parsed(PARTNER_DESK_LEAVE.input, req.body) }),
      'leaving',
    ),
  );

  app.post(
    '/v1/orders/prepare',
    byMembersHere,
    signedIn(async (me, req) => {
      const key = req.headers['idempotency-key'];
      const input = parsed(PARTNER_DESK_PREPARE_ORDER.input, req.body);
      return prepareOrder(ctx, {
        account: me,
        key: typeof key === 'string' ? key : undefined,
        input,
        asCaller: placing(me, () => input.reduceOnly),
      });
    }),
  );
  app.post(
    '/v1/orders/:id/submit',
    byMembersHere,
    signedIn(async (me, req) => {
      const id = idOf(req, 'order.not_found');
      return submitOrder(ctx, {
        account: me,
        id,
        signed: parsed(PARTNER_DESK_SUBMIT_ORDER.input, req.body),
        asCaller: placing(me, async () => (await ownOrder(ctx, me, id)).reduce_only),
      });
    }),
  );
  app.get(
    '/v1/orders/:id',
    signedIn(async (account, req) => {
      const id = idOf(req, 'order.not_found');
      const order = await ownOrder(ctx, account, id);
      const now = performance.now();
      // However often a page or a bot asks, the venue is asked once in a while.
      if (!order.settled && now - (lastRead.get(account) ?? Number.NEGATIVE_INFINITY) >= ctx.env.ORDER_READ_GAP_MS) {
        if (lastRead.size > 10_000) lastRead.clear();
        lastRead.set(account, now);
        await settleAccount(ctx, order.account).catch((error: unknown) => ctx.warn('reading an order back failed', error));
      }
      return orderView(ctx, await ownOrder(ctx, account, id));
    }),
  );

  app.get(
    '/v1/desks/:id/statement',
    signedIn(async (me, req, reply) => {
      const desk = await ownDesk(ctx, me, idOf(req, 'desk.not_found'));
      const query = parsed(PARTNER_DESK_STATEMENT.input, req.query);
      const view = await statementFor(ctx, desk, query);
      if (query.format !== 'csv') return view;
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="partner-desk-${view.from.slice(0, 10)}-to-${view.to.slice(0, 10)}.csv"`)
        .send(statementCsv(view));
    }),
  );

  app.post(
    '/v1/desks/:id/close-today',
    signedIn(async (me, req) => closeToday(ctx, await ownDesk(ctx, me, idOf(req, 'desk.not_found')))),
  );

  for (const [path, [file, type]] of Object.entries(PAGE_FILES))
    app.get(path, async (_req, reply) =>
      reply
        .header('content-type', type)
        .header(
          'content-security-policy',
          `default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; font-src 'self'; connect-src 'self'${ctx.env.PARTNER_DESK_PRACTICE === 'on' ? '' : ` ${ctx.env.HL_API_URL}`}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        )
        .send(readFileSync(joinPath(PAGE_DIR, file))),
    );
  return app;
}
