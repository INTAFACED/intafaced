import { transaction, type Queryable } from '@intafaced/db';
import { founderChangeHash } from '@intafaced/contracts/founder-change-hash';
import type { Context } from '@intafaced/contracts';
import type { SupportLock } from '@intafaced/contracts/identity';
import type { Sql } from 'postgres';
import { openLock, viewOf } from './security-lock.js';
import {
  SUPPORT_RECOVERY_TARGET_SERVICE,
  SupportRecoveryError,
  consumeSecondPerson,
  lockOperatorSession,
  requireOperator,
  type Operator,
} from './support-recovery.js';

const SUPPORT_UNLOCK_ACTION_TYPE = 'identity.security_lock_end';

/**
 * How a security lock ends when its owner can't end it: support set it, or the owner lost what they prove themselves with, and while it
 * holds nothing can be reset. One operator asks with a reason and another one approves exactly that, for this lock and no later one.
 */
export interface SupportUnlockDeps {
  readonly sql: Sql;
  readonly now: () => Date;
}

type Asked = { readonly userId: string; readonly reason: string };

function asked(actor: Operator, input: Asked): Asked {
  const userId = input.userId.trim().toLowerCase();
  if (userId === actor.userId) throw new SupportRecoveryError('operator.denied');
  return { userId, reason: input.reason.trim() };
}

const payloadHash = ({ userId, reason }: Asked, lockId: string): string => founderChangeHash({ userId, reason }, lockId);

async function supportView(tx: Queryable, ask: Asked): Promise<SupportLock> {
  const open = await openLock(tx, ask.userId);
  return {
    lock: viewOf(ask.userId, open),
    approvalProposal: open?.holds
      ? {
          actionType: SUPPORT_UNLOCK_ACTION_TYPE,
          targetService: SUPPORT_RECOVERY_TARGET_SERVICE,
          targetId: ask.userId,
          expectedVersion: open.id,
          payloadHash: payloadHash(ask, open.id),
        }
      : null,
  };
}

export async function readLockForSupport(deps: SupportUnlockDeps, context: Context, input: Asked): Promise<SupportLock> {
  const actor = requireOperator(context);
  const ask = asked(actor, input);
  return transaction(deps.sql, async (tx) => {
    await lockOperatorSession(tx, actor, deps.now());
    await lockAccount(tx, ask.userId);
    return supportView(tx, ask);
  });
}

/** Asked again after a lost answer it finds no lock and says so, and uses no second approval. */
export async function endLockForSupport(
  deps: SupportUnlockDeps,
  context: Context,
  input: Asked & { readonly approvalId: string },
): Promise<SupportLock> {
  const actor = requireOperator(context);
  const ask = asked(actor, input);
  return transaction(deps.sql, async (tx) => {
    const now = deps.now();
    await lockOperatorSession(tx, actor, now);
    await lockAccount(tx, ask.userId);
    const open = await openLock(tx, ask.userId);
    if (!open?.holds) return supportView(tx, ask);
    const approver = await consumeSecondPerson(tx, actor, {
      approvalId: input.approvalId.trim(),
      actionType: SUPPORT_UNLOCK_ACTION_TYPE,
      userId: ask.userId,
      expectedVersion: open.id,
      payloadHash: payloadHash(ask, open.id),
      requestId: `security-lock-end:${open.id}`,
      now,
    });
    if (approver === null) throw new SupportRecoveryError('identity.security_lock_approval_required');
    await tx`
      UPDATE account_security_locks
         SET state = 'ended', ended_at = clock_timestamp(), unlock_requested_at = NULL, unlocks_at = NULL,
             ended_by = ${actor.userId}, ended_approved_by = ${approver}, end_reason = ${ask.reason}
       WHERE id = ${open.id}`;
    return supportView(tx, ask);
  });
}

async function lockAccount(tx: Queryable, userId: string): Promise<void> {
  const rows = await tx`SELECT 1 FROM users WHERE id = ${userId} FOR UPDATE`;
  if (rows.length === 0) throw new SupportRecoveryError('identity.support_recovery_not_found');
}
