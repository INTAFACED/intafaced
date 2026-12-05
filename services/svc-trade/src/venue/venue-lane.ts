import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * WHICH VENUE READS A PERSON IS WAITING ON: every read svc-trade makes while answering a request runs in the `person`
 * lane; every other read (a watch, a poster, a recon, any timer or event) is background. The venue server lets a person's
 * read go first and holds background reads to a share of the box's one address (packages/venue-hyperliquid budget.ts),
 * so a new background job can never take the desks' room. Nothing is marked by hand: a request is a person's.
 */
const personLane = new AsyncLocalStorage<true>();

/** Runs `fn`, and everything it starts, in the person lane: the request hook (`installPersonLane`) does this for each request. */
export function asPerson<T>(fn: () => T): T {
  return personLane.run(true, fn);
}

/** True inside a person's request. */
export const inPersonLane = (): boolean => personLane.getStore() === true;

/** Every request's handling runs in the person lane. Installed before any route. */
export function installPersonLane(app: {
  addHook(name: 'onRequest', hook: (req: unknown, reply: unknown, done: () => void) => void): unknown;
}): void {
  app.addHook('onRequest', (_req, _reply, done) => asPerson(done));
}
