// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '11111111-1111-4111-8111-111111111111';
const session = { api: { canWrite: () => true }, userId: USER, session: { accessToken: 'test' } };
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => session,
}));
const opened = vi.hoisted(() => vi.fn());
vi.mock('./rooms', () => ({
  BankRoutes: function Room() {
    useEffect(() => {
      opened();
    }, []);
    return <a href="/verification">Verify now</a>;
  },
}));

import { MoneyRoutes } from './MoneyRoutes';
import { pendingKey } from './pending-outcomes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  opened.mockClear();
  localStorage.clear();
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function settle() {
  for (let i = 0; i < 20; i += 1)
    await act(async () => {
      await Promise.resolve();
    });
}

describe('a bank room opens once', () => {
  it('keeps the same link on the page when there is no unconfirmed bank write to bring back', async () => {
    act(() => root.render(<MoneyRoutes path="/bank/cards" />));
    const link = host.querySelector('a[href="/verification"]');
    expect(link).not.toBeNull();
    await settle();
    expect(host.querySelector('a[href="/verification"]')).toBe(link);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('opens again when this tab still holds an unconfirmed bank write to bring back, and shows it', async () => {
    const reference = '22222222-2222-4222-8222-222222222222';
    sessionStorage.setItem(
      pendingKey(USER),
      JSON.stringify([{ reference, title: 'TEST transfer', procedure: 'transfers.create', recordRefs: {} }]),
    );
    act(() => root.render(<MoneyRoutes path="/bank/cards" />));
    await settle();
    expect(opened).toHaveBeenCalledTimes(2);
    expect(host.querySelector('#bank-unconfirmed')?.textContent).toContain(reference);
  });
});
