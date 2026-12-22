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

const refreshed = (userId: string, nextFrontUserIds?: ReadonlySet<string>) => {
  const auth = partial<AuthService>({
    refresh: vi.fn(async () => ({ userId, accessToken: 'a', refreshToken: 'r', expiresAt: new Date('2026-12-23T00:15:00.000Z') })) as never,
  });
  return createIdentityRouter(auth, {} as RankService, nextFrontUserIds ? { nextFrontUserIds } : {})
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

  it('refuses to start on a value that is not a user id', () => {
    expect(() => parseNextFrontUserIds(`${LISTED},*`)).toThrow(/IDENTITY_NEXT_FRONT_USER_IDS/);
  });
});
