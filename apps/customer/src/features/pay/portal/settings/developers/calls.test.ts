import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../../../../shared/api';
import { createPortalApi } from '../../api';
import { settingsBApi } from '../b-client';

const ME = '11111111-1111-4111-8111-111111111111';

async function calledBy(userId: string | null) {
  const calls: string[] = [];
  const api = createApiClient({
    fetch: async (input: RequestInfo | URL) => {
      const [, service, procedure] = new URL(String(input), 'http://127.0.0.1').pathname.match(/^\/api\/([a-z0-9-]+)\/trpc\/(.+)$/) ?? [];
      calls.push(`${service} ${decodeURIComponent(procedure ?? '')}`);
      return new Response(JSON.stringify({ error: { message: 'TEST: no service' } }), { status: 503 });
    },
  });
  const keys = settingsBApi(api, userId);
  const access = createPortalApi(api, userId);
  const answers = [
    await keys.keysList(),
    await keys.keyCreate({ name: 'TEST key', scopes: ['pay:read'] }),
    await keys.keyRevoke(ME),
    await access.myAccess(),
    await access.merchant(),
    await access.teamMe(),
  ];
  return { calls, answers };
}

describe('what the business developer room may call', () => {
  it("names only the person's own keys and their own seat in a business", async () => {
    const api = createApiClient({ fetch: async () => new Response('{}') });
    // A call added to either client has to be listed here and made in `calledBy`, so no founder's call gets in unseen.
    expect([...Object.keys(settingsBApi(api, ME)), ...Object.keys(createPortalApi(api, ME))].sort()).toEqual([
      'keyCreate',
      'keyRevoke',
      'keysList',
      'merchant',
      'myAccess',
      'teamMe',
    ]);
    const { calls } = await calledBy(ME);
    expect([...new Set(calls)].sort()).toEqual([
      'identity apiKeys.create',
      'identity apiKeys.list',
      'identity apiKeys.revoke',
      'pay merchant.me',
      'pay merchant.myAccess',
      'pay merchantOps.team.me',
    ]);
  });

  it('refuses without a session before any request leaves', async () => {
    const { calls, answers } = await calledBy(null);
    expect(calls).toEqual([]);
    for (const answer of answers) expect(answer).toMatchObject({ ok: false, reason: 'unauthorized' });
  });
});
