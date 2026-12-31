import type { SignedInOf } from '@intafaced/feature-kit';
import { person, Refusal, writtenCalls } from '@intafaced/feature-kit';
import {
  DRAWN_LIST,
  FOLLOW_BESIDE,
  FOLLOW_GET,
  FOLLOW_MAKE,
  LOOK_CREATE,
  LOOK_FORGET,
  LOOK_READ,
  LOOKS_LIST,
  type Look,
  termsSchema,
  withoutBorrowing,
  wantsAskedSchema,
} from '@intafaced/follow-contract';
import { DRAWN_FROM } from '@intafaced/follow-contract/drawn';
import { EDGE_PRINCIPAL_HEADER } from '@intafaced/contracts/edge';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Besides } from './beside.js';
import { Follows, FULL, isFew, NoSuchFollow, Unread } from './follows.js';
import type { Looks } from './looks.js';
import { FRESH_MS } from './looks.js';
import { FOR_ALL, type Store } from './store.js';

export interface AppOptions {
  readonly store: Store;
  /** Null: what it needs isn't set, and `unset` says which. */
  readonly looks: Looks | null;
  /** Null: as `looks`. */
  readonly follows: Follows | null;
  readonly besides: Besides | null;
  readonly unset: 'follow.app_fee_unset' | 'follow.source_unset' | null;
  readonly signedIn: SignedInOf;
  readonly perHour: number;
  /** The traders that were drawn by lot. None: nobody reads them here. */
  readonly drawn: readonly string[];
  readonly logLevel: string;
  /** Tests read the log. */
  readonly logTo?: { write(line: string): void };
  readonly isUp: () => Promise<boolean>;
}

const UNSET = {
  'follow.app_fee_unset': 'What our fee is hasn’t been set yet, and without it the answer would be too good.',
  'follow.source_unset': 'Past trades can’t be read here yet.',
} as const;

/** What a copy did in ninety days: at most two thousand orders and what holding cost each hour. */
const COPY_MOST = 1024 * 1024;
const HERE: ReadonlySet<string> = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const CAME_THROUGH_A_DOOR = [EDGE_PRINCIPAL_HEADER, 'x-forwarded-for', 'x-forwarded-host', 'forwarded', 'cf-connecting-ip', 'origin'];
const isFromHere = ({ socket, headers }: FastifyRequest['raw']): boolean =>
  HERE.has(socket.remoteAddress ?? '') && CAME_THROUGH_A_DOOR.every((name) => headers[name] === undefined);
const standsAsked = z.strictObject({ followId: z.string().uuid(), userId: z.string().uuid() });
const endedAsked = z.strictObject({ followId: z.string().uuid() });

export function buildApp({
  store,
  looks,
  follows,
  besides,
  unset,
  signedIn,
  perHour,
  drawn,
  logLevel,
  logTo,
  isUp,
}: AppOptions): FastifyInstance {
  const app = Fastify({
    bodyLimit: 16 * 1024,
    trustProxy: false,
    // Which address somebody looks at is their business: the log has the route only.
    logger: {
      level: logLevel,
      ...(logTo ? { stream: logTo } : {}),
      serializers: { req: (req) => ({ method: req.method, route: req.routeOptions?.url }) },
    },
  });
  const serve = writtenCalls(app, 'follow');
  const who = (req: { readonly headers: Parameters<SignedInOf>[0] }): string => person(signedIn, 'follow', req.headers).id;
  const notFound = () => new Refusal('follow.look_not_found', 'There is no such look of yours.');
  const idOf = (params: Record<string, string>): string => {
    if (!z.string().uuid().safeParse(params.id).success) throw notFound();
    return params.id ?? '';
  };

  const told = async (look: Look): Promise<Look> =>
    look.state === 'ready' ? { ...look, notToFollow: Follows.never(look) ?? ((await follows?.isFull(look.address)) ? FULL : null) } : look;

  serve(LOOK_CREATE, async ({ input, req }) => {
    const me = who(req);
    const address = input.address.trim().toLowerCase();
    const { again } = input;
    const terms = withoutBorrowing(input.terms ?? termsSchema.parse({}));
    if (unset !== null) throw new Refusal(unset, UNSET[unset]);
    const since = new Date(Date.now() - FRESH_MS);
    const same = again ? null : await store.same(me, { address, terms, since });
    if (same) return told(same);
    const look = await store.add(me, { address, terms, perHour, again: again === true, freshSince: looks?.freshSince() ?? since });
    if (look === null)
      throw new Refusal('follow.too_many_requests', 'You asked for many of these in the last hour. Try again a little later.');
    looks?.wake();
    return told(look);
  });
  serve(LOOKS_LIST, async ({ req }) => ({
    looks: (await store.list(who(req))).map(({ answer, ...look }) => ({
      ...look,
      says: answer?.says[0] ?? null,
      short: answer && {
        verdict: answer.verdict,
        money: answer.money,
        between: answer.between,
        cannot: answer.cannot,
        few: answer.unknown.some(({ what }) => what === 'few_trades'),
      },
    })),
  }));
  serve(LOOK_READ, async ({ params, req }) => {
    const [me, id] = [who(req), idOf(params)];
    if (looks && (await store.anew(me, id))) looks.wake();
    const own = await store.read(me, id);
    const look = own ?? (await store.read(FOR_ALL, id));
    if (look === null) throw notFound();
    return own ? told(look) : { ...(await told(look)), isDrawn: true };
  });
  serve(DRAWN_LIST, async ({ req }) => {
    who(req);
    const looks = await store.drawn(drawn);
    return {
      from: drawn.length === 0 ? 0 : DRAWN_FROM,
      of: drawn.length,
      looks: looks.flatMap(({ id, address, readAt, answer }) => {
        if (!answer) return [];
        const { verdict, cannot, money, between, atTheirs, later, trader } = answer;
        return [{ id, address, readAt, verdict, cannot, money, between, atTheirs, later, made: trader.made, few: isFew({ answer }) }];
      }),
    };
  });
  serve(LOOK_FORGET, async ({ params, req }) => {
    const forgotten = await store.forget(who(req), idOf(params));
    if (forgotten === null) throw notFound();
    // Whatever is being read for them just now stops in the middle.
    looks?.drop(forgotten);
    return { forgotten: forgotten.length };
  });

  serve(FOLLOW_MAKE, async ({ input, req }) => {
    const me = who(req);
    const look = await store.read(me, input.lookId);
    if (look === null) throw notFound();
    if (look.isOld)
      throw new Refusal(
        'follow.look_not_ready',
        'This answer is from before copies had only their own money. Open it, and it is read again.',
      );
    if (unset !== null || !follows) throw new Refusal('follow.cannot_follow', 'Nobody can be followed here yet.');
    if (look.state !== 'ready' || !look.answer) throw new Refusal('follow.look_not_ready', 'Wait for the answer about them first.');
    if (input.yes.verdict !== look.answer.verdict || input.yes.few !== isFew(look))
      throw new Refusal('follow.yes_differs', 'The answer about them has changed. Look at it again before you follow.');
    const why = Follows.cannot(look);
    if (why !== null) throw new Refusal('follow.cannot_follow', why);
    const made = await follows.make(me, input.id, look);
    if (made === 'different') throw new Refusal('follow.follow_differs', 'That one stands for another trader already. Begin again.');
    if (made === 'full') throw new Refusal('follow.too_many_traders', FULL);
    if (made === 'too_many') throw new Refusal('follow.too_many_follows', 'You began many of these today. Try again tomorrow.');
    return made;
  });
  serve(FOLLOW_GET, async ({ params, req }) => {
    const id = z.string().uuid().safeParse(params.id);
    const one = id.success && follows ? await follows.show(who(req), id.data) : (who(req), null);
    if (one === null) throw new Refusal('follow.follow_not_found', 'There is no such one of yours.');
    return one;
  });

  serve(
    FOLLOW_BESIDE,
    async ({ params, input, req }) => {
      const id = z.string().uuid().safeParse(params.id);
      const one = id.success && follows ? await follows.followed(who(req), id.data) : (who(req), null);
      if (one === null || !besides) throw new Refusal('follow.follow_not_found', 'There is no such one of yours, or it hasn’t begun.');
      return besides.of(one, input);
    },
    COPY_MOST,
  );

  // For the runs in svc-trade that follow somebody. Only a program on this machine asks here: the front door passes nothing on that begins with
  // /internal (`isS2sPath` in services/svc-edge/src/routes.ts), and what came through any door is not answered.
  app.post('/internal/wants', async (req, reply) => {
    if (!isFromHere(req.raw) || !follows) return reply.status(404).send({ code: 'follow.not_found' });
    const asked = wantsAskedSchema.safeParse(req.body);
    if (!asked.success) return reply.status(400).send({ code: 'follow.input_invalid' });
    try {
      return await follows.wants(asked.data);
    } catch (error) {
      if (error instanceof NoSuchFollow) return reply.status(404).send({ code: 'follow.follow_not_found' });
      if (error instanceof Unread) return reply.status(503).send({ code: 'follow.unread', message: error.message });
      throw error;
    }
  });
  app.post('/internal/follow-stands', async (req, reply) => {
    if (!isFromHere(req.raw) || !follows) return reply.status(404).send({ code: 'follow.not_found' });
    const asked = standsAsked.safeParse(req.body);
    if (!asked.success) return reply.status(400).send({ code: 'follow.input_invalid' });
    try {
      return await follows.stands(asked.data.userId, asked.data.followId);
    } catch (error) {
      if (error instanceof Unread) return reply.status(503).send({ code: 'follow.unread', message: error.message });
      throw error;
    }
  });
  // Its run is over for good, and nothing of it is open or on its way: the trader's place is free for somebody else. Said twice it changes nothing.
  app.post('/internal/follow-ended', async (req, reply) => {
    if (!isFromHere(req.raw) || !follows) return reply.status(404).send({ code: 'follow.not_found' });
    const asked = endedAsked.safeParse(req.body);
    if (!asked.success) return reply.status(400).send({ code: 'follow.input_invalid' });
    await follows.letGo(asked.data.followId);
    return { ok: true };
  });

  app.get('/health', async () => ({ ok: true, service: 'svc-follow' }));
  app.get('/ready', async (_req, reply) => {
    const up = await isUp();
    return reply.status(up ? 200 : 503).send({ ready: up, missing: unset });
  });
  return app;
}
