// @vitest-environment happy-dom
import { act, memo } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { pageSession } from '../features/session/page-session';
import type { ProductProps } from './base/house';
import { still } from './base/known';
import { useLive } from './base/use-live';
import { cell } from './live/cell';
import type { Account, Plug } from './plug';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('./ui/glass', () => {
  // Like Home's own figures: it draws again only when what it shows has changed, and not because the page around it does.
  const Sum = memo(function Sum({ of }: { of: Plug['account'] }) {
    const account = useLive(of);
    return account.is === 'known' ? `You have $${account.value.equity}` : 'Sign in to see your money';
  });
  return { default: ({ plug }: ProductProps) => <Sum of={plug.account} /> };
});

const partial = <T,>(some: Partial<T>): T => some as T;
const known = (equity: string) => ({ is: 'known', value: partial<Account>({ equity }), at: 0 }) as const;
const looks = (state: 'visible' | 'hidden'): void => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};
afterEach(() => looks('visible'));

// Catches: the money of somebody who has signed out in another tab, in the first picture of this one when it is looked at again. And a tab that goes on drawing
// every price while nobody sees it.
it('lets go of what is theirs as soon as they have signed out elsewhere, also in a tab that nobody sees', async () => {
  const account = cell<Account>(known('49,312.40'));
  pageSession.subscribe(() => {
    if (!pageSession.getState().session) account.set({ is: 'unknown', why: 'Nobody is signed in.' });
  });
  pageSession.commit({ userId: '0f6c1c5e-0000-4000-8000-00000000000a', accessToken: 'TEST', expiresAt: '2099-01-01T00:00:00.000Z' });
  history.replaceState(null, '', '/home');
  document.body.innerHTML = '<div id="root"></div>';
  const page = document.getElementById('root')!,
    root = createRoot(page),
    { Front } = await import('./front'),
    plug = partial<Plug>({
      mode: 'practice',
      who: still({ is: 'known', value: { as: 'visitor', name: null, blocked: null }, at: 0 }),
      markets: still({ is: 'known', value: [], at: 0 }),
      quotes: still({ is: 'known', value: {}, at: 0 }),
      account,
    });
  await act(async () => root.render(<Front plug={plug} door={{} as Parameters<typeof Front>[0]['door']} />));
  await act(async () => vi.dynamicImportSettled());
  expect(page.textContent).toBe('You have $49,312.40');

  act(() => looks('hidden'));
  act(() => account.set(known('49,313.00')));
  expect(page.textContent).toBe('You have $49,312.40');
  // As it hears of it from another tab.
  act(() => pageSession.clear());
  expect(page.textContent).toBe('Sign in to see your money');
  act(() => root.unmount());
});
