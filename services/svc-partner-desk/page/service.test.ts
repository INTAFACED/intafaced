import { afterEach, expect, it, vi } from 'vitest';

type Service = {
  api(method: string, path: string): Promise<unknown>;
  isShut(): boolean;
  settings(): Promise<unknown>;
  linkTo(code?: string, post?: string): string;
};
const load = async () => (await import('./service.js')) as Service;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
const said = (page: Service) =>
  page.api('GET', '/v1/me').then(
    () => 'an answer',
    (e: Error & { code?: string }) => [e.message, e.code],
  );

// Catches: a tab left open that says "try again in a moment" for ever, and an order that counts as refused because the door answered for the service.
it('a door that has shut is said as that, with what helps, and never counts as an answer of the service', async () => {
  const asked = vi.fn(async (_path: string, _init: RequestInit) => ({ type: 'opaqueredirect', ok: false, status: 0 }));
  vi.stubGlobal('fetch', asked);
  const page = await load();
  expect(page.isShut()).toBe(false);
  expect(await said(page)).toEqual([expect.stringMatching(/^Your sign-in to this page has ended\. Load the page again/), undefined]);
  expect(asked.mock.calls[0]![1].redirect).toBe('manual');
  expect(page.isShut()).toBe(true);
});

it('a broken line is only away for a moment', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  const page = await load();
  expect(await said(page)).toEqual([expect.stringMatching(/Try again in a moment/), undefined]);
  expect(page.isShut()).toBe(false);
});

// Catches: a leader who posts a link to the page where nobody can join any more, or to nowhere.
it('a leader’s link opens the app where members trade there, and this page everywhere else', async () => {
  vi.stubGlobal('location', { origin: 'https://desks.test' });
  const link = async (appUrl: string | null) => {
    vi.resetModules();
    vi.stubGlobal('fetch', async () => Response.json({ appUrl }));
    const page = await load();
    await page.settings();
    return [page.linkTo('F3VgSKeCTZf1anc5', 'aBcD'), page.linkTo()];
  };
  expect((await link(null))[0]).toBe('https://desks.test/#invite=F3VgSKeCTZf1anc5&post=aBcD');
  expect(await link('https://app.test')).toEqual(['https://app.test/join/F3VgSKeCTZf1anc5', 'https://app.test/']);
});
