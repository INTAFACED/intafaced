import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { NOTIFY_HEARD, NOTIFY_WAY_GONE } from '@intafaced/contracts/notify-ways-procedures';
import { rawBodyOf } from '@intafaced/contracts/raw-body';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { verifyServiceRequest, type ServiceRequestAuthOptions } from '@intafaced/contracts/service-auth-http';
import type { TargetStore } from './channel-store.js';
import { devicesThatHear, type LiveSignIns } from './device-hearing.js';
import { heardSince } from './heard.js';

const Found = z.object({ gone: z.boolean() });

export interface WaysGoneDeps {
  readonly sql: Sql;
  readonly targets: Pick<TargetStore, 'verified' | 'endSignIns'>;
  readonly liveSignIns: LiveSignIns;
}
/** Fails where nobody can say. */
export async function wayGone({ sql, targets, liveSignIns }: WaysGoneDeps, userId: string, from: Date, to: Date): Promise<boolean> {
  // A device that was signed out goes only when somebody looks, so this looks first. When that was nobody here knows, so it counts as having gone just now.
  const devices = (await targets.verified(userId)).filter((one) => one.channel === 'push');
  let ends: Promise<void> | null = null;
  const hear = await devicesThatHear({ endSignIns: (...of) => (ends = targets.endSignIns(...of)) }, liveSignIns, userId, devices);
  if (hear === 'unknown') throw new Error('nobody can say which devices are still signed in');
  await ends;
  const [found] = Found.array().parse(
    await sql`SELECT EXISTS (SELECT 1 FROM notify.ways_gone WHERE user_id = ${userId} AND gone_at BETWEEN ${from} AND ${to}) AS gone`,
  );
  return found?.gone ?? false;
}

export interface WaysGoneDoor {
  readonly auth: ServiceRequestAuthOptions;
  /** A word for this one door, for whoever gets no other. */
  readonly readSecret: string | undefined;
}
function callerOf(req: FastifyRequest, { auth, readSecret }: WaysGoneDoor): string | null {
  const { service } = verifyServiceRequest(req, auth);
  if (service || !readSecret || auth.mode === 'keypair' || Object.keys(req.headers).some((name) => name.startsWith('x-intafaced-s2s-')))
    return service;
  return verifyServiceHeaders(req.headers, readSecret, { rawBody: rawBodyOf(req), mode: 'require' }).service;
}

/** Both questions of whoever holds something back until its owner could hear of it. */
export function registerWaysGone(app: FastifyInstance, deps: WaysGoneDeps & WaysGoneDoor & { readonly chats: () => boolean }): void {
  /** `answers`: null for what isn't a question. */
  const door = (asked: typeof NOTIFY_WAY_GONE | typeof NOTIFY_HEARD, answers: (body: unknown) => (() => Promise<object>) | null) =>
    app.post(asked.path, async (req, reply) => {
      const service = callerOf(req, deps);
      if (service === null) return reply.code(401).send({ error: 'service credentials required', code: 'notify.unauthenticated' });
      if (!asked.access.callers.some((one) => one === service))
        return reply.code(403).send({ error: 'not read by this service', code: 'notify.forbidden' });
      const answer = answers(req.body);
      if (answer === null) return reply.code(400).send({ error: 'not a person and what is asked of them', code: 'notify.input_invalid' });
      try {
        return await answer();
      } catch (err) {
        app.log.warn({ err }, `nobody could answer ${asked.name}`);
        return reply.code(503).send({ error: 'not known right now', code: 'notify.ways_unavailable' });
      }
    });
  door(NOTIFY_WAY_GONE, (body) => {
    const { data } = NOTIFY_WAY_GONE.input.safeParse(body);
    return data
      ? async () => ({ userId: data.userId, gone: await wayGone(deps, data.userId, new Date(data.from), new Date(data.to)) })
      : null;
  });
  door(NOTIFY_HEARD, (body) => {
    const { data } = NOTIFY_HEARD.input.safeParse(body);
    return data
      ? async () => ({ userId: data.userId, since: (await heardSince(deps, data.userId, data.notice))?.toISOString() ?? null })
      : null;
  });
}
