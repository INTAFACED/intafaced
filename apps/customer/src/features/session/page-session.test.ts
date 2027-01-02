// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import type { Session } from './session-restore';

const ANN = '0f6c1c5e-0000-4000-8000-00000000000a',
  BEN = '0f6c1c5e-0000-4000-8000-00000000000b';
const session = (userId: string): Session =>
  ({ userId, accessToken: `of ${userId}`, expiresAt: new Date(Date.now() + 900_000).toISOString() }) as Session;
afterEach(() => {
  delete window.__ifcFrame;
  vi.unstubAllGlobals();
});

// Catches: somebody with every file in the cache who never sees their last screen, because the app was quicker than the page's own question and nobody told
// the page's first picture who this is; and a visitor's desk drawn for somebody while nobody can say who they are.
it("tells the page's first picture who this is, as soon as the server has said it", async () => {
  const told: (string | null)[] = [];
  window.__ifcFrame = { tell: (who: string | null) => told.push(who) } as never;
  let answers: () => Response = () => new Response('', { status: 503 });
  vi.stubGlobal('fetch', () => Promise.resolve(answers()));
  const { pageSession } = await import('./page-session');
  expect(told).toEqual([]);
  vi.useFakeTimers();
  const began = pageSession.start();
  await vi.advanceTimersByTimeAsync(2_000);
  await began;
  expect(pageSession.getState().restoreFailed).toBe(true);
  expect(told).toEqual([]);
  answers = () => new Response(JSON.stringify({ result: { data: session(ANN) } }), { status: 200 });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(told.at(-1)).toBe(ANN);
  const { DEVICE_SESSION_KEY_PREFIX, tabKeyStore } = await import('../../shared/device-session-key');
  tabKeyStore().setItem(`${DEVICE_SESSION_KEY_PREFIX}${ANN}`, 'TEST key');
  pageSession.commit(session(ANN));
  expect(tabKeyStore().length).toBe(1);
  pageSession.commit(session(BEN));
  expect(tabKeyStore().length, 'what signs for one person leaves before another is in').toBe(0);
  expect(told.at(-1)).toBe(BEN);
  pageSession.clear();
  expect(told.at(-1)).toBe(null);
  pageSession.stop();
  vi.useRealTimers();
});
