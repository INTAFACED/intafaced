import { AsyncLocalStorage } from 'node:async_hooks';
import type { FastifyInstance } from 'fastify';

/** `exit`: a close, a cancel or a stop. The venue's server keeps room for it that an order that opens something can't use. */
export type RequestLane = 'exit' | 'order' | 'person' | 'watch';

const lanes = new AsyncLocalStorage<RequestLane>();

export const inExitLane = <T>(send: () => T): T => lanes.run('exit', send);

export const inOrderLane = <T>(send: () => T): T => lanes.run('order', send);

/** The margin watch's reads of accounts that may hold a position: the venue's server keeps room for them that no other job can use. */
export const inWatchLane = <T>(read: () => T): T => lanes.run('watch', read);

export const requestLane = (): RequestLane | null => lanes.getStore() ?? null;

/**
 * A page that only reads can be given what was read minutes ago, with that time on it. Whoever presses something decides by the answer (may they leave, is
 * nothing open, which orders are taken back), so a call that changes something has it read like an order, unless its route says that it only reads.
 */
export function installRequestLane(app: Pick<FastifyInstance, 'addHook'>): void {
  app.addHook('onRequest', (req, _reply, done) =>
    lanes.run(req.routeOptions.config.venueLane ?? (req.method === 'GET' || req.method === 'HEAD' ? 'person' : 'order'), done),
  );
}
