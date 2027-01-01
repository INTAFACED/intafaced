import { endAccess } from './end-access.js';
import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import type { SecurityLockView } from '@intafaced/contracts';

export type SecurityLockCode =
  | 'identity.security_locked'
  | 'identity.security_lock_by_support'
  | 'identity.security_lock_nothing_to_prove'
  | 'identity.security_lock_unlock_wait_unset'
  | 'identity.security_lock_not_found';

export class SecurityLockError extends Error {
  constructor(
    readonly code: SecurityLockCode,
    readonly unlocksAt: Date | null = null,
  ) {
    super(code);
    this.name = 'SecurityLockError';
  }
}

export function parseSecurityLockUnlockWait(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  if (!/^\d+$/.test(raw.trim())) throw new Error('IDENTITY_SECURITY_LOCK_UNLOCK_WAIT_SECONDS must be whole seconds');
  const n = Number(raw.trim());
  if (n > 30 * 24 * 3600) throw new Error('IDENTITY_SECURITY_LOCK_UNLOCK_WAIT_SECONDS is above 30 days');
  return n;
}

type LockRow = {
  set_by: 'self' | 'support';
  locked_at: Date;
  unlock_requested_at: Date | null;
  unlocks_at: Date | null;
  holds: boolean;
};

export async function openLock(tx: Queryable, userId: string): Promise<(LockRow & { id: string }) | null> {
  const rows = await tx<Array<LockRow & { id: string }>>`
    SELECT id, set_by, locked_at, unlock_requested_at, unlocks_at,
           (unlocks_at IS NULL OR unlocks_at > now()) AS holds
      FROM account_security_locks WHERE user_id = ${userId} AND state = 'locked'`;
  return rows[0] ?? null;
}

export function viewOf(userId: string, row: LockRow | null): SecurityLockView {
  if (!row || !row.holds) {
    return { userId, locked: false, lockedAt: null, setBy: null, unlockRequestedAt: null, unlocksAt: null };
  }
  return {
    userId,
    locked: true,
    lockedAt: row.locked_at.toISOString(),
    setBy: row.set_by,
    unlockRequestedAt: row.unlock_requested_at ? row.unlock_requested_at.toISOString() : null,
    unlocksAt: row.unlocks_at ? row.unlocks_at.toISOString() : null,
  };
}

export async function assertNotSecurityLocked(tx: Queryable, userId: string): Promise<void> {
  const row = await openLock(tx, userId);
  if (row?.holds) throw new SecurityLockError('identity.security_locked', row.unlocks_at);
}

export async function securityLockHolds(tx: Queryable, userId: string): Promise<boolean> {
  return (await openLock(tx, userId))?.holds === true;
}

/** Whoever is signed in can be the one support locked it against, so only support ends that one. */
export function assertOwnersToEnd(open: Pick<LockRow, 'set_by' | 'holds'> | null): void {
  if (open?.holds && open.set_by === 'support') throw new SecurityLockError('identity.security_lock_by_support');
}

type WarnLog = { warn(obj: Record<string, unknown>, msg: string): void };

export type SecurityLockChange = SecurityLockView & { changed: boolean };

export class SecurityLock {
  private log: WarnLog = {
    warn: (obj, msg) => process.stderr.write(`${JSON.stringify({ level: 'warn', ...obj, msg })}\n`),
  };

  constructor(
    private readonly sql: Sql,
    private readonly unlockWaitSeconds: number | undefined,
  ) {}

  useLogger(log: WarnLog): void {
    this.log = log;
  }

  async read(userId: string): Promise<SecurityLockView | null> {
    const user = await this.sql<Array<{ id: string }>>`SELECT id FROM users WHERE id = ${userId}`;
    if (!user[0]) return null;
    return viewOf(userId, await openLock(this.sql, userId));
  }

  async lock(userId: string, by: { kind: 'self' | 'support'; userId: string }): Promise<SecurityLockChange> {
    const { change } = await this.lockWith(userId, by, async () => undefined);
    return change;
  }

  async lockWith<T>(
    userId: string,
    by: { kind: 'self' | 'support'; userId: string },
    record: (tx: Queryable, lock: { id: string; changed: boolean }) => Promise<T>,
  ): Promise<{ change: SecurityLockChange; recorded: T }> {
    const result = await transaction(this.sql, async (tx) => {
      const user = await tx<Array<{ id: string }>>`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      if (!user[0]) throw new SecurityLockError('identity.security_lock_not_found');
      const open = await openLock(tx, userId);
      let row: LockRow & { id: string };
      let changed: boolean;
      if (open?.holds) {
        // Once support has locked it, it stays support's lock, whoever locks it again.
        const supportTakesOver = by.kind === 'support' && open.set_by === 'self';
        if (!open.unlocks_at && !supportTakesOver) {
          row = open;
          changed = false;
        } else {
          const kept = await tx<Array<LockRow & { id: string }>>`
            UPDATE account_security_locks SET unlock_requested_at = NULL, unlocks_at = NULL
                   ${supportTakesOver ? tx`, set_by = 'support', set_by_user_id = ${by.userId}` : tx``}
             WHERE id = ${open.id}
            RETURNING id, set_by, locked_at, unlock_requested_at, unlocks_at, true AS holds`;
          row = kept[0]!;
          changed = true;
        }
      } else {
        if (open) await tx`UPDATE account_security_locks SET state = 'ended', ended_at = unlocks_at WHERE id = ${open.id}`;
        const made = await tx<Array<LockRow & { id: string }>>`
          INSERT INTO account_security_locks (user_id, set_by, set_by_user_id) VALUES (${userId}, ${by.kind}, ${by.userId})
          RETURNING id, set_by, locked_at, unlock_requested_at, unlocks_at, true AS holds`;
        row = made[0]!;
        changed = true;
      }
      await endAccess(tx, userId, { kind: 'assistant' });
      const recorded = await record(tx, { id: row.id, changed });
      return { view: viewOf(userId, row), changed, recorded };
    });
    if (result.changed) this.log.warn({ userId, setBy: by.kind, byUserId: by.userId }, 'identity.security_locked');
    return { change: { ...result.view, changed: result.changed }, recorded: result.recorded };
  }

  async assertOwnersToEnd(userId: string): Promise<void> {
    assertOwnersToEnd(await openLock(this.sql, userId));
  }

  assertUnlockConfigured(): void {
    if (this.unlockWaitSeconds === undefined) throw new SecurityLockError('identity.security_lock_unlock_wait_unset');
  }

  async requestUnlock(userId: string): Promise<SecurityLockChange> {
    const wait = this.unlockWaitSeconds;
    if (wait === undefined) throw new SecurityLockError('identity.security_lock_unlock_wait_unset');
    const result = await transaction(this.sql, async (tx) => {
      const user = await tx<Array<{ id: string }>>`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      if (!user[0]) throw new SecurityLockError('identity.security_lock_not_found');
      const open = await openLock(tx, userId);
      assertOwnersToEnd(open);
      if (!open?.holds || open.unlocks_at) return { view: viewOf(userId, open), changed: false, unlocksAt: open?.unlocks_at ?? null };
      const asked = await tx<LockRow[]>`
        UPDATE account_security_locks
           SET unlock_requested_at = asked.at, unlocks_at = asked.at + make_interval(secs => ${wait})
          FROM (SELECT clock_timestamp() AS at) AS asked
         WHERE id = ${open.id}
        RETURNING set_by, locked_at, unlock_requested_at, unlocks_at, (unlocks_at > asked.at) AS holds`;
      return { view: viewOf(userId, asked[0]!), changed: true, unlocksAt: asked[0]!.unlocks_at };
    });
    if (result.changed) {
      this.log.warn({ userId, unlocksAt: result.unlocksAt?.toISOString() ?? null }, 'identity.security_unlock_requested');
    }
    return { ...result.view, changed: result.changed };
  }
}
