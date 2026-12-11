import { describe, expect, it } from 'vitest';
import { type TokenConfig } from '@intafaced/auth';
import { exchangePrincipal } from './principal-exchange.js';

const tokens: TokenConfig = {
  secret: 'edge-test-jwt-signing-secret-32-chars',
  issuer: 'intafaced',
  audience: 'intafaced',
  accessTtlSeconds: 900,
};

const EDGE_SECRET = 'edge-test-principal-secret-32-chars!';
const LISTED = 'trade';
const FOREIGN = 'pay';

const options = {
  tokens,
  edgeSecret: EDGE_SECRET,
  region: 'GB',
  identityUrl: 'http://identity.test',
  identityOwnershipSecret: 'edge-test-identity-authority-secret-32',
};



describe('API key product/module scope at the session door', () => {







  it('forwards x-product to identity exchange; never a reserved header', async () => {
    const seen: { url?: string; headers?: Headers; body?: { product?: string } } = {};
    await exchangePrincipal(
      { authorization: 'Bearer ifc_bound', 'x-product': LISTED, 'x-intafaced-product': FOREIGN },
      {
        ...options,
        fetch: async (input, init) => {
          seen.url = String(input);
          seen.headers = new Headers(init?.headers);
          seen.body = JSON.parse(String(init?.body)) as { product?: string };
          return new Response(null, { status: 401 });
        },
      },
    );
    expect(seen.url).toContain('/trpc/exchangeApiKeyForProduct');
    expect(seen.headers?.get('x-product')).toBe(LISTED);
    expect(seen.headers?.get('x-intafaced-product')).toBeNull();
    expect(seen.body?.product).toBe(LISTED);
  });

});
