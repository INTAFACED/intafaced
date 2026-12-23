import { describe, expect, it, vi } from 'vitest';
import type { Context } from '@intafaced/contracts';
import { partial } from '@intafaced/service-kit/testing';
import type { AuthService } from './auth/auth-service.js';
import { parseNextFrontUserIds } from './next-front.js';
import type { RankService } from './rank/rank-service.js';
import { createIdentityRouter } from './router.js';

const LISTED = '11111111-1111-4111-8111-11111111111a';
const OTHER = '22222222-2222-4222-8222-222222222222';
const anon: Context = { principal: null, service: null, region: 'DE', requestId: 'req-1' };

const refreshed = (userId: string, nextFrontUserIds?: ReadonlySet<string>, nextFrontForEveryone?: boolean) => {
  const auth = partial<AuthService>({
    refresh: vi.fn(async () => ({ userId, accessToken: 'a', refreshToken: 'r', expiresAt: new Date('2026-12-23T00:15:00.000Z') })) as never,
  });
  return createIdentityRouter(auth, {} as RankService, {
    ...(nextFrontUserIds ? { nextFrontUserIds } : {}),
    ...(nextFrontForEveryone ? { nextFrontForEveryone } : {}),
  })
    .createCaller(anon)
    .auth.refresh({ refreshToken: 'r' });
};

describe('who gets the new front', () => {
  // Catches: the unfinished front opening for somebody who isn't on the list, or for everybody when the list is blank.
  it('is said only to an account on the list', async () => {
    const list = parseNextFrontUserIds(` ${LISTED.toUpperCase()} `);
    expect(await refreshed(LISTED, list)).toMatchObject({ front: 'next' });
    expect(await refreshed(OTHER, list)).not.toHaveProperty('front');
    expect(await refreshed(LISTED, parseNextFrontUserIds(' , '))).not.toHaveProperty('front');
    expect(await refreshed(LISTED)).not.toHaveProperty('front');
  });

  // Catches: somebody who signs up at the new door and is sent back to the old front, because no list can know them yet.
  it('is said to every account and to visitors once it is for everyone, and to no visitor before', async () => {
    expect(await refreshed(OTHER, parseNextFrontUserIds(LISTED), true)).toMatchObject({ front: 'next' });
    const visitor = (options: object) =>
      createIdentityRouter(partial<AuthService>({}), {} as RankService, options)
        .createCaller(anon)
        .auth.visitorFront();
    expect(await visitor({ nextFrontForEveryone: true })).toEqual({ front: 'next' });
    expect(await visitor({ nextFrontUserIds: parseNextFrontUserIds(LISTED) })).toEqual({ front: null });
  });

  it('refuses to start on a value that is not a user id', () => {
    expect(() => parseNextFrontUserIds(`${LISTED},*`)).toThrow(/IDENTITY_NEXT_FRONT_USER_IDS/);
  });
});
