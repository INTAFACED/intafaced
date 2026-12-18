import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { AlgoTickReport } from './twap-engine.js';

const BOT_PASS_PATH = '/internal/jobs/bot-pass';
const BOT_PASS_CALLERS: ReadonlySet<string> = new Set(['local-test-stack']);

export type BotPass = { grids: string[]; algos: AlgoTickReport[] };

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
