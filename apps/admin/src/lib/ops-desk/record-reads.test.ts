import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import type { FounderCallContext } from '@/lib/desk';
import { DESKS, allReads } from './catalog';
import { loadRead } from './server';

const ctx: FounderCallContext = {
  session: {
    userId: '11111111-1111-4111-8111-111111111111',
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    expiresAt: '2030-01-01T00:00:00.000Z',
    issuedAt: '2026-01-01T00:00:00.000Z',
    csrf: 'c'.repeat(43),
  },
  config: { origin: 'https://admin.example', edgeUrl: 'http://edge:4000', key: Buffer.alloc(32, 1) },
};
const loanBook = allReads(DESKS.bank).find((r) => r.id === 'bank.loan-book')!;
const UNREADABLE = { kind: 'failed', message: 'svc-bank answered in a shape this console does not understand.' };
const answer = (data: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ result: { data } })),
  );
afterEach(() => vi.unstubAllGlobals());

const BOOK = {
  asOf: '2026-10-17T03:00:00.000Z',
  openCount: 3,
  outstandingPrincipal: [{ assetId: 'USDC', amount: '10' }],
  bands: { healthy: 3, marginCall: 0, liquidation: 0, unpriced: 0 },
  unpriced: [],
  oldestPending: null,
};

describe('a desk read of a call with a record parses by that record', () => {
  it("loan book: the record's answer reads; one without the unpriced list the record requires does not", async () => {
    answer(BOOK);
    expect((await loadRead(ctx, loanBook)).part.kind).toBe('ok');
    const { unpriced: _unpriced, ...without } = BOOK;
    answer(without);
    expect((await loadRead(ctx, loanBook)).part).toMatchObject(UNREADABLE);
  });
  it('loan book: a reason the record does not know is unreadable, never shown as a figure', async () => {
    answer({ ...BOOK, unpriced: [{ loanId: 'loan-1', reason: 'something else' }] });
    expect((await loadRead(ctx, loanBook)).part).toMatchObject(UNREADABLE);
  });
});
