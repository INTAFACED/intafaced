/**
 * ONE BOT PASS NOW, FOR THE JOURNEY STACK: `POST /internal/jobs/bot-pass`.
 *
 * The grid tick and the TWAP scheduler run on the algo jobs timer. A journey that shows a pause leaves a running bot
 * alone, or that a halted symbol stops a bot's slices (J-copy-bots-otc-12 #2, #3), asks for one pass here instead of
 * waiting out timer intervals. This door runs one whole pass of each, the same pass the timer runs, and answers
 * what it did: the live grids it ticked, and each TWAP parent's tick result (`paused_by_platform` names the halt).
 *
 * A pass already running is waited out first, then the door's own pass runs, so the pass it reports began after the
 * call and saw everything written before it. The timer's tick still skips while a pass runs, as the job host always has.
 * It runs only what the timer runs anyway; with the scheduler off (`TRADE_ALGO_JOBS_ENABLED`) it refuses
 * `trade.bot_jobs_off` and runs nothing, so it never drives a bot the stack was started without. Only the stack's own
 * signed caller (`local-test-stack`) is answered, so no customer request and no other service reaches it.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { AlgoTickReport } from './twap-engine.js';

export const BOT_PASS_PATH = '/internal/jobs/bot-pass';
const BOT_PASS_CALLERS: ReadonlySet<string> = new Set(['local-test-stack']);

/** What one bot pass did: the live grid bots it ticked, and each TWAP parent's tick, in order. */
export type BotPass = { grids: string[]; algos: AlgoTickReport[] };

/**
 * One job's passes, one at a time. `tick` is the timer's: it skips while a pass runs, and a failed pass rejects so the
 * job host logs it, as before. `pass` is the door's: it waits out a pass already running, then runs a whole one of its own.
 */
export function serialPasses<T>(run: () => Promise<T>): { tick(): Promise<void>; pass(): Promise<T> } {
  let running: Promise<T> | null = null;
  const start = (): Promise<T> => {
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
      await start();
    },
    async pass() {
      while (running) await running.catch(() => undefined);
      return start();
    },
  };
}

function callerOf(req: FastifyRequest, secret: string, s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode }): string | null {
  if (typeof secret !== 'string' || secret.length === 0) return null;
  try {
    return verifyServiceRequest(req, { verifier: s2s?.verifier, mode: s2s?.mode, legacySecret: secret, bodyBindMode: 'require' }).service;
  } catch {
    return null;
  }
}

export function registerBotPassDoor(
  app: FastifyInstance,
  deps: {
    secret: string;
    s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode };
    /** The algo jobs timer is on: off, the door runs nothing. */
    jobsEnabled: boolean;
    pass: () => Promise<BotPass>;
  },
): void {
  app.post(BOT_PASS_PATH, async (req, reply) => {
    const caller = callerOf(req, deps.secret, deps.s2s);
    if (caller === null) return reply.code(401).send({ error: 'service credentials required', code: 'trade.unauthenticated' });
    if (!BOT_PASS_CALLERS.has(caller)) {
      return reply.code(403).send({ error: 'one bot pass is run for the journey stack only', code: 'trade.bot_pass_forbidden' });
    }
    if (!deps.jobsEnabled) {
      return reply
        .code(409)
        .send({ error: 'the algo scheduler is off (TRADE_ALGO_JOBS_ENABLED), so no bot pass runs', code: 'trade.bot_jobs_off' });
    }
    let done: BotPass;
    try {
      done = await deps.pass();
    } catch (err) {
      req.log.error({ err }, 'bot pass run by its job door failed');
      return reply.code(500).send({ error: 'the bot pass failed; its log line names why', code: 'trade.bot_pass_failed' });
    }
    req.log.info({ caller, grids: done.grids.length, algos: done.algos.length }, 'bot pass run by its job door');
    return { ok: true, ...done };
  });
}
