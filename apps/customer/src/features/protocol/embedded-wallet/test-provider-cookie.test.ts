import { afterEach, expect, it, vi } from 'vitest';
import { testProviderClient } from './test-provider-client';

afterEach(() => vi.unstubAllGlobals());

// Catches: the TEST provider's client calls going out without the page's cookies, which an access gate in front of the beta
// redirects off the origin, so every wallet action reads as the provider down; types and the stubbed-post tests miss it.
it("the TEST provider is asked with the page origin's cookies, so an access gate in front of the beta lets it through", async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ result: '0x66eee' }), { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  expect(await testProviderClient().read('eth_chainId', [], 421614)).toBe('0x66eee');
  expect(fetch).toHaveBeenCalledWith('/__test-wallet-provider/client/rpc', expect.objectContaining({ credentials: 'same-origin' }));
});
