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
async function mount() {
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
});

describe('words carried to the support desk (J-support-public-01 #4)', () => {
  // Catches: carried words that aren't searched for, or that reach our server, which keeps a search that finds nothing.
  it('runs the carried words on the device, takes them off the address, and keeps them when the desk mounts again', async () => {
    history.replaceState(null, '', '/support?q=withdrawal');
    await mount();
    expect(field().value).toBe('withdrawal');
    expect(host.textContent).toContain('Deposits and withdrawals');
    expect(host.textContent).not.toContain('Order status');
    expect(JSON.stringify(asked)).not.toContain('withdrawal');
    expect(location.pathname + location.search).toBe('/support');
    act(() => root.unmount());
    await mount();
    expect(field().value).toBe('withdrawal');
  });

  it("keeps the person's own later search, not the carried words", async () => {
    history.replaceState(null, '', '/support?q=passkey');
    await mount();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'withdraw');
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
    act(() => root.unmount());
    await mount();
    expect(field().value).toBe('withdraw');
  });

  it('lets newly carried words win over a kept search, and keeps the rest of the entry state', async () => {
    history.replaceState({ router: 'kept', supportHelpSearch: { userId: 'user-1', q: 'withdraw' } }, '', '/support?q=passkey');
    await mount();
    expect(field().value).toBe('passkey');
    expect(history.state).toEqual({ router: 'kept', supportHelpSearch: { userId: 'user-1', q: 'passkey' } });
  });

  it("never shows another account's kept search", async () => {
    history.replaceState({ supportHelpSearch: { userId: 'user-1', q: 'withdraw' } }, '', '/support');
    who.userId = 'user-2';
    await mount();
    expect(field().value).toBe('');
  });

  it('starts empty on a fresh visit', async () => {
    history.replaceState(null, '', '/support');
    await mount();
    expect(field().value).toBe('');
    expect(asked).toContainEqual({ q: '', limit: 500 });
  });
});
