// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createApiClient } from '../../shared/api';
import { TestSessionProvider } from '../session';
import { readStreamTiming } from './developers-streams';
import { ExplorerPage } from './explorer/ExplorerPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const accessGateAnswering = (body: unknown) =>
  vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.credentials === 'omit') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(body), { status: 200 });
  });

// Catches: Service status saying "Not answering" about a stream service that is up, because its read left the page's cookies out.
it('the stream read passes an access gate in front of the app', async () => {
  vi.stubGlobal('fetch', accessGateAnswering({ streams: [] }));
  expect(await readStreamTiming(new AbortController().signal)).not.toMatchObject({ reason: 'unreachable' });
});

// Catches: the API explorer's own-origin request never reaching the API behind an access gate.
it('the explorer request passes an access gate in front of the app', async () => {
  const fetch = accessGateAnswering({ answered: true });
  vi.stubGlobal('fetch', fetch);
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <TestSessionProvider value={{ mode: 'Personal', userId: 'u1', api: createApiClient() }}>
        <ExplorerPage title="Explorer" />
      </TestSessionProvider>,
    ),
  );
  const key = host.querySelector<HTMLInputElement>('input[name="key"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(key, 'a-live-key');
    key.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => void host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await vi.waitFor(() => expect(host.querySelector('[data-testid="explorer-answer"]')).not.toBeNull());
  expect(fetch).toHaveBeenCalledOnce();
  expect(host.querySelector('[data-testid="explorer-status"]')?.textContent ?? '').toContain('200');
});
