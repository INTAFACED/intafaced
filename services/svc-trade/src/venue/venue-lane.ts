import { AsyncLocalStorage } from 'node:async_hooks';

const personLane = new AsyncLocalStorage<true>();

function asPerson<T>(fn: () => T): T {
  return personLane.run(true, fn);
}

export const inPersonLane = (): boolean => personLane.getStore() === true;

export function installPersonLane(app: {
  addHook(name: 'onRequest', hook: (req: unknown, reply: unknown, done: () => void) => void): unknown;
}): void {
  app.addHook('onRequest', (_req, _reply, done) => asPerson(done));
}
