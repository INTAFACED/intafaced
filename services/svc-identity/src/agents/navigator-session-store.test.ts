import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { partial } from '@intafaced/service-kit/testing';
import { createNavigatorSessionStore, NavigatorSessionPublishError } from './navigator-session-store.js';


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
