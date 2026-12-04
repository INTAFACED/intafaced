import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const LIFE_MS = 300_000;
const signIns = vi.hoisted(() => ({ count: 0 }));
vi.mock('./journey.mjs', async () => ({ expect: (await import('vitest')).expect }));
vi.mock('../../../../tooling/scripts/local-test-gates.mjs', () => ({
  makeContext: async () => ({ url: () => 'http://ledger.test' }),
  approverSessions: async () => {
    signIns.count += 1;
    return { a: { treasuryToken: async () => String(Date.now() + LIFE_MS) } };
  },
}));

const { ledgerRead } = await import('./ledger-door.mjs');

describe('ledgerRead', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-04T12:00:00Z') });
    vi.stubGlobal('fetch', async (_url, { headers }) => {
      const expires = Number(headers.authorization.slice('Bearer '.length));
      return Date.now() < expires
        ? new Response('{"found":true}', { status: 200 })
        : new Response('{"message":"Access token expired","code":"token.expired"}', { status: 401 });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('still reads after the first token has run out, on the one sign-in', async () => {
    await expect(ledgerRead('/operator/stats')).resolves.toEqual({ found: true });
    vi.setSystemTime(Date.now() + LIFE_MS + 1);
    await expect(ledgerRead('/operator/stats')).resolves.toEqual({ found: true });
    expect(signIns.count).toBe(1);
  });
});
