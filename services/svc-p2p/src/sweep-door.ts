import type { FastifyInstance } from 'fastify';
import { type P2pS2s, p2pInternalServiceOf } from './s2s-auth.js';

/** What one whole sweep pass handed to the bus again: the notices the fast path had not handed over. */
export type SweepPassHanded = {
  /** The trades whose buyer-paid notice the pass handed over. */
  fiatSentNotices: string[];
  /** The followed-trader notices the pass handed over, by ad and follower. */
  followerNotices: { offerId: string; followerId: string }[];
};

/**
 * svc-p2p's sweeps, one pass at a time. `tick` is the timer's: it skips while a pass runs, as the timer always has.
 * `pass` is the job door's: it waits out a pass already running, then runs a whole pass of its own, so the pass it
 * reports began after the call and saw everything written before it. `run` answers null when the pass failed.
 */
export function sweepPasses<T>(run: () => Promise<T | null>): { tick(): Promise<void>; pass(): Promise<T | null> } {
  let running: Promise<T | null> | null = null;
  const start = (): Promise<T | null> => {
    const current = run();
    running = current;
    void current
      .finally(() => {
        if (running === current) running = null;
      })
      .catch(() => undefined);
    return current;
  };
  return {
    async tick() {
      if (running) return;
      await start().catch(() => undefined);
    },
    async pass() {
      while (running) await running.catch(() => undefined);
      return start();
    },
  };
}

/**
 * The sweep's signed job door: one whole pass now, answering what it handed over again. It runs only what the timer
 * runs anyway, so it is open wherever svc-p2p runs; a journey uses it to see that a pass had its chance (J-p2p-01 #7,
 * J-p2p-02 #1, J-p2p-12 #4) without waiting for the timer. Only a signed service call other than svc-edge is answered,
 * so no customer request reaches it.
 */
export function registerSweepDoor(
  app: FastifyInstance,
  deps: { secret: string; s2s?: P2pS2s; pass: () => Promise<SweepPassHanded | null> },
): void {
  app.post('/internal/jobs/sweep', async (req, reply) => {
    const caller = p2pInternalServiceOf(req, deps.secret, 'require', deps.s2s);
    if (caller === null || caller === 'svc-edge') {
      return reply.code(401).send({ error: 'service credentials required', code: 'p2p.unauthenticated' });
    }
    const handed = await deps.pass();
    if (handed === null) return reply.code(500).send({ error: 'the sweep pass failed; its log line names why', code: 'p2p.sweep_failed' });
    req.log.info(
      { caller, fiatSentNotices: handed.fiatSentNotices.length, followerNotices: handed.followerNotices.length },
      'p2p sweep pass run by its job door',
    );
    return { ok: true, handed };
  });
}
