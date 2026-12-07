import { describe, expect, it, vi } from 'vitest';

/**
 * The fraud evaluator and the dispute case reach no ledger writer. With ledger-client cut down to its amount helpers
 * (the root answers only what @intafaced/ledger-client/money exports, so a recipe, a client or a memory ledger is not
 * there) and every other subpath refusing to load, both modules load and every path through them runs. Outcome posts
 * live in chargeback-ledger.ts: chargeback-unwired.test.ts holds each one to its recipe.
 */
const { refuse } = vi.hoisted(() => ({
  refuse: (): never => {
    throw new Error('a fraud module loaded a ledger-client writer');
  },
}));
vi.mock('@intafaced/ledger-client', async () => ({ ...(await vi.importActual<object>('@intafaced/ledger-client/money')) }));
vi.mock('@intafaced/ledger-client/recipes', refuse);
vi.mock('@intafaced/ledger-client/testing', refuse);
vi.mock('@intafaced/ledger-client/testing/ledger-door', refuse);
vi.mock('@intafaced/ledger-client/testing/saga', refuse);
vi.mock('@intafaced/ledger-client/history-page', refuse);
vi.mock('@intafaced/ledger-client/post-recipe', refuse);
vi.mock('@intafaced/ledger-client/operator-reverse', refuse);
vi.mock('@intafaced/ledger-client/gate', refuse);

describe('the fraud evaluator and the dispute case reach no ledger writer', () => {
  it('the cut is in force: the root has no recipes, no client and no memory ledger', async () => {
    const root: object = await import('@intafaced/ledger-client');
    expect(Object.keys(root)).toContain('parseAmount');
    for (const writer of ['recipes', 'MemoryLedger', 'createHttpLedgerClient', 'chargebackOpen', 'chargebackWon', 'chargebackShortfall']) {
      expect(Object.keys(root), writer).not.toContain(writer);
    }
  });
});
