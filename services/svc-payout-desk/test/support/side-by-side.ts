import { freePort } from '@intafaced/feature-test-kit';
import { inject } from 'vitest';
import { copyOf } from './database.js';
import { ServerProcess, World, type StartOptions } from './world.js';

/** What tests need that run side by side as firms of one server, so that a whole file starts as few of them as it can. */

/** A world on a copy of the database that has our tables. The copy goes with the Postgres of the run. */
export async function newWorld(chain: { blockSeconds?: number } = {}): Promise<World> {
  return World.create((await copyOf(inject('ready')!)).url, chain, true);
}

/** A server alone. A world begins two more with each, for a test that kills one after another: here they would only slow down the first. */
export async function startAlone(w: World, options: StartOptions = {}): Promise<void> {
  // With a port that is known, all three begin before the call comes back, and so the other two can go at once.
  const up = w.start({ ...options, env: { ...options.env, HTTP_PORT: String(await freePort()) } });
  ServerProcess.noMore();
  try {
    await up;
  } catch (err) {
    // Something else on this machine took the port between looking and listening.
    if (!String(err).includes('EADDRINUSE')) throw err;
    await startAlone(w, options);
  }
}

/**
 * Makes everything that is in a block now final, a few blocks at a time. While a server reads as many at once as make a payment final, it
 * answers everybody "Try again in a moment", and the other tests are its customers too. `atOnce`: well under `finalAfter`, also when two
 * tests do this at the same moment.
 */
export async function finalizeGently(w: World, atOnce = 4): Promise<void> {
  for (let left = w.chain.finalAfter + 2; left > 0; left -= atOnce) {
    await w.chain.client.mine({ blocks: Math.min(left, atOnce) });
    await w.caughtUp();
  }
}
