// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const world = vi.hoisted(() => ({
  queries: {
    'developerKeys.list': { ok: true, data: { keys: [], cap: { limit: 5, live: 0 } } },
    'developerKeys.scopes': { ok: true, data: { scopes: [] } },
    'subAccounts.list': { ok: true, data: [] },
    'webauthn.list': { ok: true, data: [] },
  } as Record<string, unknown>,
}));
const api = {
  query: (_service: string, procedure: string) => Promise.resolve(world.queries[procedure] ?? { ok: true, data: [] }),
  mutate: () => Promise.resolve({ ok: false, reason: 'refused', status: 400, code: 'test.not_sent', message: 'not sent' }),
  call: (record: { path: string; kind: 'query' | 'mutation' }) =>
    record.path.startsWith('developer.apiVersion.')
      ? Promise.resolve({ ok: true, data: { version: null, setAt: null } })
      : record.kind === 'query'
        ? api.query('identity', record.path)
        : api.mutate(),
  plain: () => Promise.resolve({ ok: true, data: { state: 'none', asOf: '2026-11-07T08:00:00.000Z', keyId: '' } }),
};
vi.mock('../session/session', () => ({ useSession: () => ({ userId: '12345678-1234-4234-8234-123456789abc', api }) }));
vi.mock('../session/webauthn', () => ({ requestPasskeyAssertion: () => Promise.resolve({ ok: false, reason: 'cancelled' }) }));

import { AccountRoutes } from './AccountRoutes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-02T09:00:00.000Z'));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  history.replaceState(null, '', '/uc/safe/api-keys/new');
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

async function draw(path: string, ready: () => boolean) {
  await act(async () => root.render(<AccountRoutes path={path} />));
  for (let tick = 0; !ready() && tick < 200; tick += 1) await act(async () => {});
}
const dialog = () => host.querySelector<HTMLElement>('[role="dialog"]');

describe('API keys at Create a key (beta blueprint fold of /uc/safe/api-keys/new, issue 15059)', () => {
  // Catches: /uc/safe/api-keys/new opening a page of its own instead of API keys with Create a key over it, or the
  // sheet's close leaving the person on the form's address with the form gone.
  it('opens API keys with the Create a key sheet over it, and closing it goes back to API keys', async () => {
    await draw('/uc/safe/api-keys?at=create', () => dialog()?.querySelector('input[name="name"]') != null);
    expect(host.querySelector('h1')?.textContent).toBe('API keys');
    expect(dialog()?.querySelector('h2')?.textContent).toBe('Create an API key');
    expect(dialog()?.querySelector('input[name="name"]')).not.toBeNull();
    expect([...dialog()!.querySelectorAll('button')].some((button) => button.textContent === 'Create with a passkey')).toBe(true);
    act(() => dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
    expect(location.pathname).toBe('/uc/safe/api-keys');
  });

  // Catches: the Create a key sheet opening over API keys at its own address, so the list of keys is covered for everyone.
  it('draws API keys with no sheet at its own address', async () => {
    await draw('/uc/safe/api-keys', () => host.querySelector('#api-keys-cap') !== null);
    expect(host.querySelector('h1')?.textContent).toBe('API keys');
    expect(dialog()).toBeNull();
  });
});
