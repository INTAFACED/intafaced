import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { partial } from '@intafaced/service-kit/testing';
import { createNavigatorSessionStore, mapAuthSessionRow, NavigatorSessionPublishError } from './navigator-session-store.js';

describe('mapAuthSessionRow', () => {
  const now = new Date('2026-08-21T12:00:00.000Z');
  it('closes a frozen or closed identity even when its session row is otherwise live', () => {
    for (const user_status of ['frozen', 'closed'] as const) {
      expect(
        mapAuthSessionRow(
          { id: 'sess-1', user_id: 'user-1', user_status, revoked: false, expires_at: new Date('2026-08-22T12:00:00.000Z') },
          now,
        ).status,
      ).toBe('closed');
    }
  });

  it('maps a live auth session as open', () => {
    expect(
      mapAuthSessionRow(
        {
          id: 'sess-1',
          user_id: 'user-1',
          revoked: false,
          user_status: 'active',
          expires_at: new Date('2026-08-22T12:00:00.000Z'),
        },
        now,
      ),
    ).toEqual({ sessionId: 'sess-1', userId: 'user-1', status: 'open' });
  });

  it('maps revoked or expired sessions as closed', () => {
    expect(
      mapAuthSessionRow(
        {
          id: 'sess-2',
          user_id: 'user-2',
          revoked: true,
          user_status: 'active',
          expires_at: new Date('2026-08-22T12:00:00.000Z'),
        },
        now,
      ),
    ).toEqual({ sessionId: 'sess-2', userId: 'user-2', status: 'closed' });

    expect(
      mapAuthSessionRow(
        {
          id: 'sess-3',
          user_id: 'user-3',
          revoked: false,
          user_status: 'active',
          expires_at: new Date('2026-08-20T12:00:00.000Z'),
        },
        now,
      ),
    ).toEqual({ sessionId: 'sess-3', userId: 'user-3', status: 'closed' });
  });
});

describe('createNavigatorSessionStore error controls', () => {
  it('propagates database failures instead of converting unknown outcomes into missing authority', async () => {
    const dbFailure = new Error('connection reset by peer');
    const failingSql = partial<postgres.Sql>({
      begin: async () => {
        throw dbFailure;
      },
    });
    const store = createNavigatorSessionStore(failingSql);
    const sid = '55555555-5555-4555-8555-555555555555';
    const uid = '11111111-1111-4111-8111-111111111111';

    await expect(store.readSession(sid)).rejects.toBe(dbFailure);
    await expect(store.publishSession({ sessionId: sid, userId: uid, status: 'open' })).rejects.toSatisfy(
      (err: unknown) => err === dbFailure && !(err instanceof NavigatorSessionPublishError),
    );
    await expect(store.refreshFromAuthSessions()).rejects.toBe(dbFailure);
  });
});
