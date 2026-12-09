import { afterEach, describe, expect, it, vi } from 'vitest';
import { serviceAuthHeadersForBody, WALLET_SIGNATURE_VERIFY_PATH } from '@intafaced/contracts';
import { createIdentityVoteSignatures } from './vote-signature.js';

const USER = '11111111-1111-4111-8111-111111111111';
const SIGNATURE = `0x${'ab'.repeat(65)}`;

describe('createIdentityVoteSignatures', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('posts a service-signed body to identity and reads its answer', async () => {
    // One fixed second for the call and for the headers it is compared with, so every header, the timestamp and the
    // signature over it included, is compared exactly (a real clock crossing a second between the two failed: #7264).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-06T09:00:00.500Z'));
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const port = createIdentityVoteSignatures('http://identity.test/', 's'.repeat(32), async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return new Response(JSON.stringify({ state: 'linked', address: `0x${'cd'.repeat(20)}` }), { status: 200 });
    });
    const input = { userId: USER, message: 'TEST', signature: SIGNATURE };
    expect(await port.verify(input)).toEqual({ state: 'linked', address: `0x${'cd'.repeat(20)}` });
    expect(calls[0]!.url).toBe(`http://identity.test${WALLET_SIGNATURE_VERIFY_PATH}`);
    expect(calls[0]!.init.body).toBe(JSON.stringify(input));
    const expected = serviceAuthHeadersForBody('svc-token', 's'.repeat(32), JSON.stringify(input));
    for (const [name, value] of Object.entries(expected)) {
      expect((calls[0]!.init.headers as Record<string, string>)[name], name).toBe(value);
    }
    expect(calls[0]!.init.redirect).toBe('error');
  });
});
