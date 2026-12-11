// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider } from '../session';
import { AuthForm } from './AuthForm';

let host: HTMLDivElement, root: Root;
const fetcher = vi.fn();

async function fill(name: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal('fetch', fetcher);
  fetcher.mockReset().mockImplementation(async (url: string) =>
    String(url).includes('auth.refresh')
      ? new Response(JSON.stringify({ error: { message: 'No session', data: { code: 'auth.session_invalid' } } }), { status: 401 })
      : String(url).includes('auth.login')
        ? new Response(
            JSON.stringify({ error: { message: 'auth.invalid_credentials', data: { intafacedCode: 'auth.invalid_credentials' } } }),
            {
              status: 401,
            },
          )
        : new Response(JSON.stringify({ error: { message: 'Isolated unavailable' } }), { status: 503 }),
  );
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, _options: unknown, callback: (lock: object) => unknown) => callback({}) },
  });
  history.replaceState(null, '', '/login');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <SessionProvider>
        <AuthForm register={false} />
      </SessionProvider>,
    ),
  );
  await act(async () => {
    await vi.waitFor(() => expect(host.querySelector('input[name="password"]')).not.toBeNull());
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('a wrong password shows plain words, with the code only as a labelled reference', async () => {
  await fill('identifier', 'test@example.test');
  await fill('password', 'a-wrong-password-1');
  await act(async () => void host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await act(async () => {
    await vi.waitFor(() => expect(host.querySelector('[data-testid="refusal-reference"]')).not.toBeNull());
  });
  const failure = host.querySelector('[data-testid="failure"]')!.parentElement!;
  expect(failure.textContent).toContain('Those details did not work');
  expect(host.querySelector('[data-testid="refusal-reference"]')!.textContent).toBe('Reference · auth.invalid_credentials');
  // The code never stands alone: every place it appears is inside the labelled reference.
  for (const node of failure.querySelectorAll('[lang="zxx"]')) expect(node.closest('[data-testid="refusal-reference"]')).not.toBeNull();
});
