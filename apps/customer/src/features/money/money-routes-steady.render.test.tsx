// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const session = { userId: 'u1', session: { accessToken: 'TEST' }, api: { canWrite: () => true } };
const restored = vi.hoisted(() => ({ finish: () => {} }));
vi.mock('./pending-outcomes', async (original) => ({
  ...(await original<typeof import('./pending-outcomes')>()),
  restorePendingOutcomes: () => new Promise<void>((resolve) => (restored.finish = resolve)),
}));
const builds = vi.hoisted(() => ({ count: 0 }));
vi.mock('./rooms', () => ({
  BankRoutes: () => {
    useEffect(() => void (builds.count += 1), []);
    return <a href="/verification">Verify now</a>;
  },
}));
import { TestSessionProvider } from '../session';
import { MoneyRoutes } from './MoneyRoutes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: a bank room torn down and built again when the search for an unconfirmed write ends, so the link being pressed is replaced; a React key is invisible to types and lint, and no other test opens a room while that search is still running.
it('a bank room stays the same room when the search for an unconfirmed write finishes', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={session as never}>
        <MoneyRoutes path="/bank/cards" />
      </TestSessionProvider>,
    ),
  );
  const link = host.querySelector('a');
  expect(link).not.toBeNull();
  await act(async () => restored.finish());
  expect(host.querySelector('a')).toBe(link);
  expect(builds.count).toBe(1);
  act(() => root.unmount());
  host.remove();
});
