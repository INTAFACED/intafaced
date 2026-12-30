import type { SignedInOf } from '@intafaced/feature-kit';
import { person, Refusal, writtenCalls } from '@intafaced/feature-kit';
import { LOOK_CREATE, LOOK_FORGET, LOOK_READ, LOOKS_LIST, termsSchema } from '@intafaced/follow-contract';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Looks } from './looks.js';
import { FRESH_MS } from './looks.js';
import type { Store } from './store.js';

export interface AppOptions {
  readonly store: Store;
  /** Null: what it needs isn't set, and `unset` says which. */
  readonly looks: Looks | null;
  readonly unset: 'follow.app_fee_unset' | 'follow.source_unset' | null;
  readonly signedIn: SignedInOf;
  readonly perHour: number;
  readonly logLevel: string;
  /** Tests read the log. */
  readonly logTo?: { write(line: string): void };
  readonly isUp: () => Promise<boolean>;
}

const UNSET = {
  'follow.app_fee_unset': 'What our fee is hasn’t been set yet, and without it the answer would be too good.',
  'follow.source_unset': 'Past trades can’t be read here yet.',
} as const;

export function buildApp({ store, looks, unset, signedIn, perHour, logLevel, logTo, isUp }: AppOptions): FastifyInstance {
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

  serve(LOOK_CREATE, async ({ input, req }) => {
    const me = who(req);
    const address = input.address.trim().toLowerCase();
    const { terms = termsSchema.parse({}), again } = input;
    if (unset !== null) throw new Refusal(unset, UNSET[unset]);
    const since = new Date(Date.now() - FRESH_MS);
    const same = again ? null : await store.same(me, { address, terms, since });
    if (same) return same;
    const look = await store.add(me, { address, terms, perHour, again: again === true, freshSince: looks?.freshSince() ?? since });
    if (look === null)
      throw new Refusal('follow.too_many_requests', 'You asked for many of these in the last hour. Try again a little later.');
    looks?.wake();
    return look;
  });
  serve(LOOKS_LIST, async ({ req }) => ({
    looks: (await store.list(who(req))).map(({ answer, ...look }) => ({
      ...look,
      says: answer?.says[0] ?? null,
      short: answer && {
        verdict: answer.verdict,
        money: answer.money,
        between: answer.between,
        few: answer.unknown.some(({ what }) => what === 'few_trades'),
      },
    })),
  }));
  serve(LOOK_READ, async ({ params, req }) => {
    const look = await store.read(who(req), idOf(params));
    if (look === null) throw notFound();
    return look;
  });
  serve(LOOK_FORGET, async ({ params, req }) => {
    const forgotten = await store.forget(who(req), idOf(params));
    if (forgotten === null) throw notFound();
    // Whatever is being read for them just now stops in the middle.
    looks?.drop(forgotten);
    return { forgotten: forgotten.length };
  });

  app.get('/health', async () => ({ ok: true, service: 'svc-follow' }));
  app.get('/ready', async (_req, reply) => {
    const up = await isUp();
    return reply.status(up ? 200 : 503).send({ ready: up, missing: unset });
  });
  return app;
}
