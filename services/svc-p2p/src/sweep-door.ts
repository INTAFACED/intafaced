import type { FastifyInstance } from 'fastify';
import { type P2pS2s, p2pInternalServiceOf } from './s2s-auth.js';

export type SweepPassHanded = {
  fiatSentNotices: string[];
  followerNotices: { offerId: string; followerId: string }[];
};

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
