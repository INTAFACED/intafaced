import type { FastifyInstance } from 'fastify';
import type { Sql } from 'postgres';
import type { ServiceBodyBindMode } from '@intafaced/contracts';
import { openAccountSchema, type OpenAccount } from '@intafaced/contracts/identity';
import { serviceOfRequest, type IdentityS2s } from './s2s-door.js';

/** Null: there is no such account, or it isn't open. */
export async function openAccount(sql: Sql, userId: string): Promise<OpenAccount | null> {
  const [row] = await sql`SELECT id AS "userId", handle::text AS handle FROM users WHERE id = ${userId} AND status = 'active'`;
  return row === undefined ? null : openAccountSchema.parse(row);
}

/**
 * Whether an account is open, and what it is called now, for payments between people alone: whoever somebody paid or was paid by stays payable, also while
 * strangers can't find them by their name. It takes an account and never a name, so nobody is found by it. `readSecret` opens this and nothing else, for a
 * room that doesn't hold the word of the whole stack.
 */
export function registerOpenAccountRead(
  app: FastifyInstance,
  deps: {
    readonly internalSecret: string;
    readonly bodyBind: ServiceBodyBindMode | undefined;
    readonly readSecret: string | undefined;
    readonly s2s?: IdentityS2s | undefined;
    readonly read: (userId: string) => Promise<OpenAccount | null>;
  },
): void {
  app.get<{ Params: { userId: string } }>('/internal/open-account/:userId', async (req, reply) => {
    const service =
      serviceOfRequest(req, deps.internalSecret, deps.bodyBind, deps.s2s).service ??
      serviceOfRequest(req, deps.readSecret, 'require').service;
    if (service === null) return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    if (service !== 'svc-personal-pay') return reply.code(403).send({ error: 'unavailable', code: 'identity.forbidden' });
    const { userId } = req.params;
    const open = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(userId) ? await deps.read(userId) : null;
    void reply.header('cache-control', 'no-store');
    return open ?? reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
  });
}
