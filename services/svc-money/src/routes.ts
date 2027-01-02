import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { person, Refusal, signedInReader, writtenCalls } from '@intafaced/feature-kit';
import {
  MONEY_CAME_BACK,
  MONEY_CARD_ASKS,
  MONEY_CARRY,
  MONEY_DAY,
  MONEY_DAY_BACK,
  MONEY_DAY_READ,
  MONEY_DAY_TAKE,
  MONEY_LEAVES,
  MONEY_FOR,
  MONEY_GIVES_BACK,
  MONEY_LET_GO,
  MONEY_OFF,
  MONEY_ON,
  MONEY_OPEN,
  MONEY_PROMISE_READ,
  MONEY_PURSE,
  MONEY_RECEIPTS,
  MONEY_TAKE,
  ROOM_OF,
  type Room,
} from '@intafaced/money-contract';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { toUnits } from '@intafaced/money-contract';
import type { App } from './app.js';
import type { Settings } from './env.js';
import * as payers from './payers.js';
import * as promises from './promises.js';
import * as refunds from './refunds.js';
import { notice } from './tell.js';

export function registerRoutes(server: FastifyInstance, app: App, { env, trust }: Pick<Settings, 'env' | 'trust'>): void {
  retainRawBody(server);
  const asking = serviceReader(env);
  const room = roomReader(asking);
  const serve = writtenCalls(server, 'money');
  serve(MONEY_TAKE, ({ req, input }) => promises.take(app, room(req), input));
  serve(MONEY_CARRY, ({ req, input }) => promises.carry(app, room(req), input));
  serve(MONEY_PROMISE_READ, ({ req, input }) => promises.read(app, room(req), input));
  serve(MONEY_LET_GO, ({ req, input }) => promises.letGo(app, room(req), input));
  serve(MONEY_GIVES_BACK, ({ req, input }) => {
    if (room(req) !== 'get-paid') throw new Refusal('money.service_only', 'Only a shop can say that money goes back.');
    return refunds.givesBack(app, input);
  });
  serve(MONEY_CAME_BACK, ({ req, input }) => {
    if (room(req) !== 'people-pay') throw new Refusal('money.service_only', 'Only whoever keeps those payments can say this.');
    return refunds.cameBack(app, 'people-pay', input);
  });
  serve(MONEY_CARD_ASKS, async ({ req, input: { userId, key, amount } }) => {
    if (room(req) !== 'people-pay') throw new Refusal('money.service_only', 'Only whoever keeps the cards can ask this.');
    await notice(app.sql, { key: `asks:${key}`, user_id: userId, kind: 'card_asks', units: toUnits(amount) });
    return { ok: true as const };
  });
  serve(MONEY_PURSE, ({ req, input }) => {
    room(req);
    return promises.purse(app, input);
  });
  const bank = (req: FastifyRequest): void => {
    if (asking(req) !== 'svc-bank') throw new Refusal('money.service_only', 'Only whoever keeps Spending can ask this.');
  };
  serve(MONEY_DAY_TAKE, ({ req, input }) => (bank(req), payers.takeDay(app, input)));
  serve(MONEY_DAY_BACK, ({ req, input }) => (bank(req), payers.backToDay(app, input)));
  serve(MONEY_DAY_READ, ({ req, input }) => (bank(req), payers.dayLeft(app, input.userId)));

  const wallets = (req: FastifyRequest): void => {
    if (asking(req) !== 'svc-protocol') throw new Refusal('money.service_only', 'Only whoever keeps the wallets we made can ask this.');
  };
  serve(MONEY_LEAVES, ({ req, input }) => (wallets(req), payers.leaves(app, input)));

  const signedIn = signedInReader(trust, env.SERVICE_NAME);
  const me = (req: FastifyRequest): string => person(signedIn, 'money', req.headers).id;
  serve(MONEY_RECEIPTS, async ({ req, query }) => payers.receipts(app, me(req), query.before));
  serve(MONEY_FOR, async ({ req, query }) => payers.whatFor(app, me(req), query.transaction));
  serve(MONEY_OPEN, async ({ req }) => payers.open(app, me(req)));
  serve(MONEY_OFF, async ({ req }) => payers.off(app, me(req)));
  serve(MONEY_ON, async ({ req }) => payers.on(app, me(req)));
  serve(MONEY_DAY, async ({ req, input }) => payers.day(app, me(req), input.day));
}

/** Which service of ours asks: whose signature it is, and never what the call says. */
function serviceReader(env: Settings['env']): (req: FastifyRequest) => string | null {
  const { serviceVerifier: verifier, s2sMode: mode } = s2sFromEnv(env, 'svc-money');
  return (req) => verifyServiceRequest(req, { verifier, mode, legacySecret: env.INTERNAL_SERVICE_SECRET, bodyBindMode: 'require' }).service;
}
/** And with that, for which part of the app it speaks. */
function roomReader(asking: (req: FastifyRequest) => string | null): (req: FastifyRequest) => Room {
  return (req) => {
    const service = asking(req);
    const known = Object.entries(ROOM_OF).find(([name]) => name === service);
    if (known === undefined) throw new Refusal('money.service_only', 'Only a part of the app that pays can ask this.');
    return known[1];
  };
}
