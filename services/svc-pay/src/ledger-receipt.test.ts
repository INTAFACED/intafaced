import { afterEach, describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { createLedgerClient, type PayLedger } from './ledger-client.js';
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
    const ledger = createLedgerClient('http://ledger.test', 'fixture-internal-service-secret-32-chars');
    const ack = await postPayRecipe(ledger, call);
    expect(ack.entries).toHaveLength(0);
    expect(wire).toEqual(call);
    // A lookup the ledger cannot answer stays a failure; it never reads as "not booked".
    globalThis.fetch = async () => new Response('down', { status: 503 });
    await expect(ledger.getTxByKey(request.idempotencyKey)).rejects.toThrow('/trpc/txByKey failed (503)');
  });
  it('refuses a malformed compact ACK without treating it as a no-effect receipt', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ txId: '', postedAt: 'invalid' }));
    const ledger = createLedgerClient('http://ledger.test', 'fixture-internal-service-secret-32-chars');
    // The shared client refuses it before the receipt check: a malformed acknowledgement is "outcome unknown", never a success.
    await expect(postPayRecipe(ledger, call)).rejects.toThrow('svc-ledger invalid post acknowledgement; outcome unknown');
  });
  it('refuses rich receipts with changed original key or legs even when current balances differ', async () => {
    const book = new MemoryLedger();
    await book.post(
      recipes.deposit({
        userId: '11111111-1111-4111-8111-111111111111',
        assetId: 'USDT',
        amount: parseAmount('100'),
        rail: 'card-sandbox',
        railRef: 'fixture-credit',
      }),
    );
    const receipt = await book.post(request);
    const readOnlyIdentity: PayLedger = {
      postRecipe: async () => ({
        ...receipt,
        entries: receipt.entries.map((entry, index) => (index === 0 ? { ...entry, amount: parseAmount('41') } : entry)),
      }),
      balance: book.balance.bind(book),
      balances: book.balances.bind(book),
      getTx: book.getTx.bind(book),
      getTxByKey: book.getTxByKey.bind(book),
    };
    await expect(postPayRecipe(readOnlyIdentity, call)).rejects.toMatchObject({ code: 'pay.ledger_receipt_mismatch' });
    await expect(
      postPayRecipe({ ...readOnlyIdentity, postRecipe: async () => ({ ...receipt, idempotencyKey: 'other-key' }) }, call),
    ).rejects.toMatchObject({ code: 'pay.ledger_receipt_mismatch' });
    expect((await postPayRecipe({ ...readOnlyIdentity, postRecipe: async () => receipt }, call)).id).toBe(receipt.id);
  });
});
