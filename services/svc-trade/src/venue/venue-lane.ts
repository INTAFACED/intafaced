import { AsyncLocalStorage } from 'node:async_hooks';
import type { FastifyInstance } from 'fastify';

export type RequestLane = 'order' | 'person';

const lanes = new AsyncLocalStorage<RequestLane>();

export const inOrderLane = <T>(send: () => T): T => lanes.run('order', send);

export const requestLane = (): RequestLane | null => lanes.getStore() ?? null;

export function installRequestLane(app: Pick<FastifyInstance, 'addHook'>): void {
  app.addHook('onRequest', (req, _reply, done) => lanes.run(req.routeOptions.config.venueLane ?? 'person', done));
}
