import { syncNavigatorSessionClosed } from '../agents/navigator-session-projection-sync.js';
import { queueMail } from '../auth/mfa-reset.js';
import { UNPROVED_ADDRESS } from '../auth/password-reset.js';
import { assertNotSecurityLocked } from '../auth/security-lock.js';
import {
  assertContactsMayChange,
  assertLiveSession,
  consumeStepUp,
  insertProof,
  invalidCode,
  killPasswordResetProofs,
  MAIL_PORT_KEY,
  normaliseContactEmail,
  postgresCode,
  requirePublishedBudget,
  revokeOtherSessions,
  takeMatchingProof,
  transaction,
  writeAudit,
  type ContactDeps,
} from './contact-common.js';
import { ContactError } from './contact-common.js';

const SCOPE = 'identity.step_up.email_change';
const FIELD = 'newEmail';

export class EmailChange {
  private onConfirmed: ((userId: string) => Promise<void>) | undefined;

  constructor(private readonly deps: ContactDeps) {}

  useOnConfirmed(hook: (userId: string) => Promise<void>): void {
    this.onConfirmed = hook;
  }

  async begin(input: { userId: string; sessionId: string; newEmail: string; stepUpApprovalId: string }): Promise<{ accepted: true }> {
    const email = normaliseContactEmail(input.newEmail);
    if (!email) throw new ContactError('identity.email_invalid');
    const budget = requirePublishedBudget(this.deps);
    const mail = this.deps.mail;
    if (!mail) {
      this.deps.log.warn({ reason: 'mail', key: MAIL_PORT_KEY }, 'auth.change_unwired');
      throw new ContactError('auth.change_unwired', `Changing this contact is not available yet. ${MAIL_PORT_KEY} is not set.`);
    }
    await assertContactsMayChange(this.deps.sql, input.userId);
    await assertNotSecurityLocked(this.deps.sql, input.userId);
    await consumeStepUp(this.deps, { ...input, scope: SCOPE, field: FIELD, value: email });
    const proof = await insertProof(this.deps, {
      userId: input.userId,
      sessionId: input.sessionId,
      channel: 'email',
      target: email,
      ttlSeconds: budget.ttlSeconds,
    });
    try {
      await mail.send({ email, code: proof.code, expiresAt: proof.expiresAt, purpose: 'email-change' });
    } catch {
      this.deps.log.warn({ userId: input.userId, reason: 'delivery' }, 'identity.contact_change_delivery_failed');
    }
    return { accepted: true };
  }

  async confirm(input: { userId: string; sessionId: string; code: string }): Promise<{ ok: true }> {
    const budget = requirePublishedBudget(this.deps);
    const proof = await takeMatchingProof(this.deps, {
      userId: input.userId,
      channel: 'email',
      code: input.code,
      maxAttempts: budget.maxAttempts,
    });
    let revoked: string[] = [];
    try {
      revoked = await transaction(
        this.deps.sql,
        async (tx) => {
          const locked = await tx<Array<{ email: string; status: string; proved: boolean }>>`
            SELECT email, status, email_verified_at IS NOT NULL AS proved FROM users WHERE id = ${input.userId} FOR UPDATE
          `;
          const user = locked[0];
          if (!user || user.status !== 'active') throw invalidCode();
          const open = await tx<Array<{ id: string; attempts: number }>>`
            SELECT id, attempts FROM contact_change_proofs
            WHERE id = ${proof.id} AND consumed_at IS NULL AND attempts < ${budget.maxAttempts}
            FOR UPDATE
          `;
          if (!open[0]) throw invalidCode();
          await assertLiveSession(tx, input.userId, input.sessionId);
          await assertContactsMayChange(tx, input.userId);
          await assertNotSecurityLocked(tx, input.userId);
          const now = this.deps.now();
          await tx`UPDATE users SET email = ${proof.target}, updated_at = now() WHERE id = ${input.userId}`;
          await tx`UPDATE users SET email_verified_at = ${now} WHERE id = ${input.userId}`;
          await tx`UPDATE contact_change_proofs SET consumed_at = ${now} WHERE id = ${proof.id}`;
          await killPasswordResetProofs(tx, input.userId, now);
          const others = await revokeOtherSessions(tx, input.userId, input.sessionId);
          const id = await writeAudit(tx, {
            userId: input.userId,
            sessionId: input.sessionId,
            channel: 'email',
            event: 'confirm',
            oldTarget: user.email,
            newTarget: proof.target,
          });
          // In the same step as the change itself: whatever breaks after it, the old address still hears of it.
          await queueMail(tx, {
            userId: input.userId,
            key: `email-change-notice:${id}`,
            purpose: 'email-change-notice',
            recipient: user.email,
            code: null,
            ...(user.proved ? {} : { detail: UNPROVED_ADDRESS }),
            expiresAt: now,
            now,
          });
          return others;
        },
        { isolation: 'read committed', maxAttempts: 1 },
      );
    } catch (err) {
      if (postgresCode(err) === '23505') {
        await this.bump(proof.id, budget.maxAttempts);
        throw invalidCode();
      }
      throw err;
    }
    for (const id of revoked) await syncNavigatorSessionClosed(this.deps.sql, id);
    if (this.onConfirmed) {
      try {
        await this.onConfirmed(input.userId);
      } catch (err) {
        this.deps.log.warn(
          { userId: input.userId, reason: err instanceof Error ? err.name : 'error' },
          'merchant email invite claim failed',
        );
      }
    }
    this.deps.mailQueued?.();
    return { ok: true };
  }

  private async bump(proofId: string, maxAttempts: number): Promise<void> {
    await this.deps.sql`
      UPDATE contact_change_proofs SET attempts = attempts + 1
      WHERE id = ${proofId} AND consumed_at IS NULL AND attempts < ${maxAttempts}
    `;
  }
}
