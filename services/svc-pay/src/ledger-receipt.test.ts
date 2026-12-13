import { afterEach, describe, expect, it } from 'vitest';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { createLedgerClient } from './ledger-client.js';
import { postPayRecipe } from './ledger-receipt.js';
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const call: PostRecipeCall = {
  recipe: 'withdrawHold',
  input: {
    userId: '11111111-1111-4111-8111-111111111111',
    assetId: 'USDT',
    amount: '40',
    rail: 'card-sandbox',
    withdrawalId: 'original-business-id:0',
  },
};
const request = postRecipeRequest(call).request;
describe('payment ledger receipt identity', () => {
  it('accepts request-linked compact HTTP ACKs and keeps unavailable receipt reads unavailable', async () => {
    let wire: unknown;
    globalThis.fetch = async (_url, init) => {
      wire = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          txId: 'tx-original',
          idempotencyKey: request.idempotencyKey,
          module: request.module,
          reason: request.reason,
          hash: 'hash-original',
          postedAt: '2026-10-11T00:00:00.000Z',
          entries: [],
        }),
      );
    };
    const ledger = createLedgerClient('http://ledger.test', 'fixture-internal-service-secret-32-chars', undefined);
    const ack = await postPayRecipe(ledger, call);
    expect(ack.entries).toHaveLength(0);
    expect(wire).toEqual(call);
    globalThis.fetch = async () => new Response('down', { status: 503 });
    await expect(ledger.getTxByKey(request.idempotencyKey)).rejects.toThrow('/trpc/txByKey failed (503)');
  });
});
