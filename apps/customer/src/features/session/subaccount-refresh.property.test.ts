import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionController, createSessionRefresher, type ChannelLike } from './session-restore';

// A tab that pressed "Use" on a sub-account keeps that choice through the silent refresh that lands while the request is
// still pending: whenever the press, the refresh and the answer fall, the tab ends acting as the sub-account, asked on the
// newest main-account token, and remembers the choice for a reload.

const USER = '11111111-1111-4111-8111-111111111111';
const SUB = '33333333-3333-4333-8333-333333333333';
const REFRESH_LEAD_MS = 30_000;

const session = (token: string, lifetimeMs: number) => ({
  userId: USER,
  accessToken: token,
  expiresAt: new Date(Date.now() + lifetimeMs).toISOString(),
});
const ok = (data: unknown) => new Response(JSON.stringify({ result: { data } }), { status: 200 });

function build(lifetimeMs: number, firstAnswer: Promise<void>) {
  let refreshes = 0;
  const fetcher = (async () => {
    refreshes += 1;
    return ok(session(`main${refreshes}`, lifetimeMs));
  }) as unknown as typeof fetch;
  const tab: { value: { userId: string; subAccountId: string } | null } = { value: null };
  const ask = vi.fn(async (main: { accessToken: string }) => {
    if (main.accessToken === 'main1') await firstAnswer;
    return {
      ok: true as const,
      data: { ...session(`sub-of-${main.accessToken}`, lifetimeMs), subAccountId: SUB, subAccountLabel: 'desk' },
    };
  });
  const controller = createSessionController({
    refresher: createSessionRefresher({ fetch: fetcher, locks: null, retryDelayMs: 0 }),
    logout: async () => ({ ok: true as const, data: { ok: true as const } }),
    openChannel: () => ({ onmessage: null, postMessage: () => undefined, close: () => undefined }) as ChannelLike,
    enterSubAccount: ask as never,
    tabMemory: { read: () => tab.value, write: (choice) => void (tab.value = choice) },
  });
  return { controller, ask, tab, refreshes: () => refreshes };
}

describe('a pending sub-account switch survives the silent refresh', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // Catches: the scheduled silent refresh committing the new main token in a way that clears the pending "Use" choice, so
  // the answer on the old token is dropped as superseded and the tab silently stays on the main account (and a reload
  // forgets the sub-account). Types and lint see nothing; the example test pins one press time and one answer delay.
  it('whenever Use is pressed before a silent refresh, the tab ends on the sub-account asked on the newest main token', async () => {
    const timing = fc.integer({ min: 45_000, max: 900_000 }).chain((lifetimeMs) =>
      fc.record({
        lifetimeMs: fc.constant(lifetimeMs),
        pressLeadMs: fc.integer({ min: 1, max: Math.min(20_000, lifetimeMs - REFRESH_LEAD_MS - 1) }),
        answerAfterRefreshMs: fc.integer({ min: 0, max: 10_000 }),
      }),
    );
    await fc.assert(
      fc.asyncProperty(timing, async ({ lifetimeMs, pressLeadMs, answerAfterRefreshMs }) => {
        vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
        let release!: () => void;
        const firstAnswer = new Promise<void>((resolve) => {
          release = resolve;
        });
        const { controller, ask, tab, refreshes } = build(lifetimeMs, firstAnswer);
        try {
          await controller.start();
          await vi.advanceTimersByTimeAsync(lifetimeMs - REFRESH_LEAD_MS - pressLeadMs);
          const switching = controller.enterSubAccount(SUB);
          await vi.advanceTimersByTimeAsync(pressLeadMs + 1_000);
          expect(refreshes()).toBe(2);
          await vi.advanceTimersByTimeAsync(answerAfterRefreshMs);
          release();
          const result = await switching;
          await vi.advanceTimersByTimeAsync(0);
          expect(result.ok).toBe(true);
          expect(ask.mock.calls.at(-1)?.[0].accessToken).toBe('main2');
          expect(controller.getState().session).toMatchObject({ accessToken: 'sub-of-main2', subAccountId: SUB });
          expect(tab.value).toEqual({ userId: USER, subAccountId: SUB });
        } finally {
          controller.stop();
          release();
        }
      }),
      { includeErrorInReport: true, numRuns: 50, seed: Math.floor(Math.random() * 2 ** 31) },
    );
  });
});
