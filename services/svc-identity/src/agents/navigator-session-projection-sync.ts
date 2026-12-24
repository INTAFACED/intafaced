import type postgres from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import { lockFounderControls } from '../controls/founder-control-lock.js';

async function ignoreProjectionError(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch {}
}

async function open(tx: Queryable, sessionId: string, userId: string): Promise<void> {
  await tx`
      INSERT INTO navigator_session_projections (session_id, user_id, status)
      SELECT s.id::text, s.user_id::text, 'open'
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ${sessionId}::uuid AND u.id = ${userId}::uuid
        AND u.status = 'active' AND NOT s.revoked AND s.expires_at > clock_timestamp()
      ON CONFLICT (session_id) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        status = 'open',
        published_at = now()
    `;
}

async function close(tx: Queryable, sessionId: string): Promise<void> {
  await tx`
      UPDATE navigator_session_projections
      SET status = 'closed', published_at = now()
      WHERE session_id = ${sessionId}
    `;
}

export async function syncNavigatorSessionOpen(sql: postgres.Sql, sessionId: string, userId: string): Promise<void> {
  await ignoreProjectionError(() =>
    transaction(
      sql,
      async (tx) => {
        await lockFounderControls(tx);
        await open(tx, sessionId, userId);
      },
      { isolation: 'read committed' },
    ),
  );
}

export async function syncNavigatorSessionClosed(sql: postgres.Sql, sessionId: string): Promise<void> {
  await ignoreProjectionError(() =>
    transaction(
      sql,
      async (tx) => {
        await lockFounderControls(tx);
        await close(tx, sessionId);
      },
      { isolation: 'read committed' },
    ),
  );
}

/**
 * A refresh ends one session and begins the next: both in one write. The refresh doesn't wait for it, because `readSession` judges by the sessions
 * themselves: the lock here is one for everybody, and it is held until the disk has the write.
 */
export async function syncNavigatorSessionRotated(sql: postgres.Sql, rotated: { from: string; to: string; userId: string }): Promise<void> {
  await ignoreProjectionError(() =>
    transaction(
      sql,
      async (tx) => {
        await lockFounderControls(tx);
        await close(tx, rotated.from);
        await open(tx, rotated.to, rotated.userId);
      },
      { isolation: 'read committed' },
    ),
  );
}

export async function syncNavigatorSessionsClosedForUser(sql: postgres.Sql, userId: string): Promise<void> {
  await ignoreProjectionError(() =>
    transaction(
      sql,
      async (tx) => {
        await lockFounderControls(tx);
        await tx`
      UPDATE navigator_session_projections
      SET status = 'closed', published_at = now()
      WHERE user_id = ${userId} AND status = 'open'
    `;
      },
      { isolation: 'read committed' },
    ),
  );
}
