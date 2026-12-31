import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { Refusal, writtenCalls } from '@intafaced/feature-kit';
import { MONEY_CARRY, MONEY_LET_GO, MONEY_PROMISE_READ, MONEY_PURSE, MONEY_TAKE, ROOM_OF, type Room } from '@intafaced/money-contract';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { App } from './app.js';
import type { Settings } from './env.js';
import * as promises from './promises.js';

/** Asked by services of ours alone. Which part of the app speaks follows from whose signature it is, and never from what the call says. */
export function registerRoutes(server: FastifyInstance, app: App, env: Settings['env']): void {
  retainRawBody(server);
  const room = roomReader(env);
  const serve = writtenCalls(server, 'money');
  serve(MONEY_TAKE, ({ req, input }) => promises.take(app, room(req), input));
  serve(MONEY_CARRY, ({ req, input }) => promises.carry(app, room(req), input));
  serve(MONEY_PROMISE_READ, ({ req, input }) => promises.read(app, room(req), input.key));
  serve(MONEY_LET_GO, ({ req, input }) => promises.letGo(app, room(req), input.key));
  serve(MONEY_PURSE, ({ req, input }) => {
    room(req);
    return promises.purse(app, input.wallet);
  });
}

function roomReader(env: Settings['env']): (req: FastifyRequest) => Room {
  const { serviceVerifier: verifier, s2sMode: mode } = s2sFromEnv(env, 'svc-money');
  return (req) => {
    const { service } = verifyServiceRequest(req, { verifier, mode, legacySecret: env.INTERNAL_SERVICE_SECRET, bodyBindMode: 'require' });
    const known = Object.entries(ROOM_OF).find(([name]) => name === service);
    if (known === undefined) throw new Refusal('money.service_only', 'Only a part of the app that pays can ask this.');
    return known[1];
  };
}
