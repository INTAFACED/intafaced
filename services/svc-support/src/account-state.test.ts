import { afterEach, describe, expect, it, vi } from 'vitest';
import { SERVICE_BODY_DIGEST_HEADER, SERVICE_HEADER, SERVICE_SIGNATURE_HEADER } from '@intafaced/contracts';
import { createAccountStateClient } from './account-state.js';

const USER = '11111111-1111-4111-8111-111111111111';
const SECRET = 'an-internal-service-secret-long-enough';

function stubFetch(impl: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const spy = vi.fn(async (url: unknown, init: unknown) => impl(String(url), (init ?? {}) as RequestInit));
  vi.stubGlobal('fetch', spy);
  return spy;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('account state read port', () => {
  it('reads the published projection over S2S credentials', async () => {
    const spy = stubFetch(() => json({ userId: USER, status: 'frozen', kycTier: 'basic' }));
    const client = createAccountStateClient('http://identity:4002/', SECRET);

    expect(await client.stateOf(USER)).toEqual({ userId: USER, status: 'frozen', kycTier: 'basic' });

    const [url, init] = spy.mock.calls[0]!;
    expect(String(url)).toBe(`http://identity:4002/internal/account/${USER}`);
    const headers = (init as RequestInit).headers as Record<string, string>;
    // Unauthenticated would 401 at identity; asserting the headers here is what
    // caught the rank-perks defect where a client was never given credentials
    // and every call failed closed on the running fleet.
    expect(headers[SERVICE_HEADER]).toBe('svc-support');
    expect(headers[SERVICE_SIGNATURE_HEADER]).toBeTruthy();
    expect(headers[SERVICE_BODY_DIGEST_HEADER]).toBeTruthy();
  });
});
