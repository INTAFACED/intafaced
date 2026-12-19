import type { Queryable } from '@intafaced/db';
import type { FastifyInstance } from 'fastify';
import type { Sql } from 'postgres';
import type {
  ServiceBodyBindMode,
  SupportWithdrawalFreezeInput,
  SupportWithdrawalFreezeRecordsInput,
  SupportWithdrawalFreezeRecordsResult,
  SupportWithdrawalFreezeResult,
} from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import {
  SUPPORT_WITHDRAWAL_FREEZE_CALLERS,
  SUPPORT_WITHDRAWAL_FREEZE_PATH,
  SUPPORT_WITHDRAWAL_FREEZE_RECORDS_PATH,
  supportWithdrawalFreezeInputSchema,
  supportWithdrawalFreezeRecordsInputSchema,
} from '@intafaced/contracts/support-withdrawal-freeze';
import { SecurityLockError, type SecurityLock } from './security-lock.js';
import { serviceOfRequest, type IdentityS2s } from '../s2s-door.js';

export async function freezeWithdrawalsForSupport(
  lock: Pick<SecurityLock, 'lockWith'>,
  input: SupportWithdrawalFreezeInput,
): Promise<SupportWithdrawalFreezeResult> {
  const { change, recorded } = await lock.lockWith(
    input.userId,
    { kind: 'support', userId: input.operatorId },
    async (tx: Queryable, held) => {
      const inserted = await tx<Array<{ id: string; recorded_at: Date }>>`
      INSERT INTO support_withdrawal_freezes (user_id, lock_id, ticket_id, operator_id, reason, lock_set)
      VALUES (${input.userId}, ${held.id}, ${input.ticketId}, ${input.operatorId}, ${input.reason}, ${held.changed})
      ON CONFLICT (ticket_id, lock_id) DO NOTHING
      RETURNING id, recorded_at`;
      if (inserted[0]) return { ...inserted[0], fresh: true };
      const first = await tx<Array<{ id: string; recorded_at: Date }>>`
      SELECT id, recorded_at FROM support_withdrawal_freezes WHERE ticket_id = ${input.ticketId} AND lock_id = ${held.id}`;
      return { ...first[0]!, fresh: false };
    },
  );
  const { changed: _changed, ...view } = change;
  return {
    recordedBy: 'svc-identity',
    lock: view,
    changed: recorded.fresh,
    auditId: recorded.id,
    recordedAt: recorded.recorded_at.toISOString(),
  };
}

export async function supportWithdrawalFreezeRecords(
  sql: Sql,
  input: SupportWithdrawalFreezeRecordsInput,
): Promise<SupportWithdrawalFreezeRecordsResult> {
  const rows = await sql<
    Array<{ id: string; ticket_id: string; operator_id: string; reason: string; lock_set: boolean; recorded_at: Date }>
  >`
    SELECT id, ticket_id, operator_id, reason, lock_set, recorded_at FROM support_withdrawal_freezes
     WHERE user_id = ${input.userId} AND ticket_id = ${input.ticketId}
     ORDER BY recorded_at, id LIMIT 50`;
  return {
    recordedBy: 'svc-identity',
    records: rows.map((row) => ({
      id: row.id,
      ticketId: row.ticket_id,
      operatorId: row.operator_id,
      reason: row.reason,
      lockSet: row.lock_set,
      recordedAt: row.recorded_at.toISOString(),
    })),
  };
}

export function registerSupportWithdrawalFreezeRoute(
  app: FastifyInstance,
  deps: {
    internalSecret: string;
    s2s?: IdentityS2s;
    bodyBind?: ServiceBodyBindMode;
    installRawBody?: boolean;
    freeze: (input: SupportWithdrawalFreezeInput) => Promise<SupportWithdrawalFreezeResult>;
    records?: (input: SupportWithdrawalFreezeRecordsInput) => Promise<SupportWithdrawalFreezeRecordsResult>;
  },
): void {
  if (deps.installRawBody !== false) retainRawBody(app);
  app.post(SUPPORT_WITHDRAWAL_FREEZE_PATH, async (req, reply) => {
    const { service } = serviceOfRequest(req, deps.internalSecret, 'require', deps.s2s);
    if (service === null) return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    if (!(SUPPORT_WITHDRAWAL_FREEZE_CALLERS as readonly string[]).includes(service))
      return reply
        .code(403)
        .send({ error: 'the withdrawal freeze is for the support service only', code: 'identity.support_freeze_forbidden' });
    const parsed = supportWithdrawalFreezeInputSchema.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'withdrawal freeze input is invalid', code: 'identity.support_freeze_input' });
    try {
      return await deps.freeze(parsed.data);
    } catch (err) {
      if (err instanceof SecurityLockError && err.code === 'identity.security_lock_not_found')
        return reply.code(404).send({ error: 'account not found', code: 'identity.account_not_found' });
      return reply.code(503).send({ error: 'withdrawal freeze unavailable', code: 'identity.support_freeze_unavailable' });
    }
  });
  const records = deps.records;
  if (!records) return;
  app.post(SUPPORT_WITHDRAWAL_FREEZE_RECORDS_PATH, async (req, reply) => {
    const { service } = serviceOfRequest(req, deps.internalSecret, 'require', deps.s2s);
    if (service === null) return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    if (!(SUPPORT_WITHDRAWAL_FREEZE_CALLERS as readonly string[]).includes(service))
      return reply
        .code(403)
        .send({ error: 'the withdrawal freeze is for the support service only', code: 'identity.support_freeze_forbidden' });
    const parsed = supportWithdrawalFreezeRecordsInputSchema.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'withdrawal freeze input is invalid', code: 'identity.support_freeze_input' });
    try {
      return await records(parsed.data);
    } catch {
      return reply.code(503).send({ error: 'withdrawal freeze unavailable', code: 'identity.support_freeze_unavailable' });
    }
  });
}
