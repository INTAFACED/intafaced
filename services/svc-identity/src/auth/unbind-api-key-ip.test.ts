import { describe, expect, it } from 'vitest';
import { ApiKeyIpError } from './auth-service-ip.js';
import { unbindApiKeyIpAllowlist } from './unbind-api-key-ip.js';

const KEY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LISTED = '203.0.113.10';
const KEEP = '198.51.100.7';

function fakeSqlSequence(results: unknown[][]) {
  let i = 0;
  const fn = async () => results[Math.min(i++, results.length - 1)] ?? [];
  return fn as unknown as Parameters<typeof unbindApiKeyIpAllowlist>[0];
}

describe('unbindApiKeyIpAllowlist', () => {
  it('refuses invalid IPs, a missing key, and an IP that is not on the list', async () => {
    await expect(unbindApiKeyIpAllowlist(fakeSqlSequence([[]]), USER, KEY, '10.0.0.0/8')).rejects.toMatchObject({
      code: 'auth.ip_invalid',
    });
    await expect(unbindApiKeyIpAllowlist(fakeSqlSequence([[]]), USER, KEY, LISTED)).rejects.toBeInstanceOf(ApiKeyIpError);
    await expect(unbindApiKeyIpAllowlist(fakeSqlSequence([[{ id: KEY, ip_allowlist: [KEEP] }]]), USER, KEY, LISTED)).rejects.toMatchObject({
      code: 'auth.not_found',
    });
  });
});
