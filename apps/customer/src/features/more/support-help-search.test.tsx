// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PLATFORM_KB_SPINE } from '@intafaced/contracts/support-platform-help';
import { TestSessionProvider } from '../session';
import { SupportHelpArticles } from './SupportHelpArticles';
import type { useAction } from './common';

const asked: unknown[] = [];
const who = { userId: 'user-1' };
const api = {
  query: async (_module: string, _procedure: string, input?: unknown) => {
    asked.push(input);
    return { ok: true, data: PLATFORM_KB_SPINE };
  },
  mutate: async () => ({ ok: false }),
  call(record: { kind: string; module: string; path: string }, input?: unknown): Promise<unknown> {
    const send = (record.kind === 'query' ? api.query : api.mutate) as (module: string, path: string, input?: unknown) => Promise<unknown>;
    return send(record.module, record.path, input);
  },
};

const action = {} as ReturnType<typeof useAction>;
let host: HTMLDivElement, root: Root;
async function mount(product: 'desktop' | 'phone' = 'desktop') {
  vi.stubGlobal('matchMedia', () => ({
    matches: product === 'desktop',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ api, userId: who.userId, session: { accessToken: 'token' } }}>
        <SupportHelpArticles action={action} onStartRequest={() => undefined} />
      </TestSessionProvider>,
    ),
  );
  await act(async () => undefined);
}
const field = () => host.querySelector<HTMLInputElement>('input')!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  asked.length = 0;
  who.userId = 'user-1';
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('words carried to the support desk (J-support-public-01 #4)', () => {
  /** What the browser itself still holds of this page: its address, its history entry and its storage. */
  const keptByTheBrowser = () => JSON.stringify([location.href, history.state, { ...localStorage }, { ...sessionStorage }]);
  async function searchFor(words: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), words);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
  }

  // Catches: carried words that aren't searched for, or that reach our server, which keeps a search that finds nothing.
  it('runs the carried words on the device, takes them off the address, and keeps them nowhere', async () => {
    history.replaceState(null, '', '/support?q=withdrawal');
    await mount();
    expect(field().value).toBe('withdrawal');
    expect(host.textContent).toContain('Deposits and withdrawals');
    expect(host.textContent).not.toContain('Order status');
    expect(JSON.stringify(asked)).not.toContain('withdrawal');
    expect(location.pathname + location.search).toBe('/support');
    expect(keptByTheBrowser()).not.toContain('withdrawal');
  });

  // Catches: a key or a recovery phrase pasted here by mistake that is back in the field after a reload.
  it.each(['desktop', 'phone'] as const)('keeps nothing that was typed here, so a reload starts empty (%s)', async (product) => {
    history.replaceState({ router: 'kept' }, '', '/support');
    await mount(product);
    const pasted = '0x9f3c7a51d2e84b069f3c7a51d2e84b06';
    await searchFor(pasted);
    expect(host.textContent).not.toContain('Order status');
    expect(keptByTheBrowser()).not.toContain(pasted.slice(0, 8));
    expect(history.state).toEqual({ router: 'kept' });
    expect(field().autocomplete).toBe('off');
    act(() => root.unmount());
    await mount(product);
    expect(field().value).toBe('');
  });

  it.each([
    ['carried words', '/support?q=passkey', 'passkey'],
    ['a plain visit', '/support', ''],
  ])('takes a search kept by an older version out of the entry on %s, and keeps the rest of the entry', async (_, address, shown) => {
    history.replaceState({ router: 'kept', supportHelpSearch: { userId: 'user-1', q: 'withdraw' } }, '', address);
    await mount();
    expect(field().value).toBe(shown);
    expect(history.state).toEqual({ router: 'kept' });
  });

  it('starts empty on a fresh visit', async () => {
    history.replaceState(null, '', '/support');
    await mount();
    expect(field().value).toBe('');
    expect(asked).toContainEqual({ q: '', limit: 500 });
  });
});
