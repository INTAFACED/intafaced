// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider } from '../session';
import { AuthForm } from './AuthForm';
import { publicAuthKey } from './public-auth-guards';

let host: HTMLDivElement, root: Root;
const fetcher = vi.fn();
const nativeGet = vi.fn();

function optionsCalls() {
  return fetcher.mock.calls.filter(([url]) => String(url).includes('webauthn.authOptions'));
}

function identifier() {
  return host.querySelector<HTMLInputElement>('input[name="identifier"]')!;
}
function passkey() {
  return Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Use a passkey')!;
}
async function click() {
  await act(async () => passkey().click());
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // External: Node 25's built-in localStorage shadows the DOM environment's default.
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal('fetch', fetcher);
  fetcher
    .mockReset()
    .mockImplementation(async (url: string) =>
      String(url).includes('auth.refresh')
        ? new Response(JSON.stringify({ error: { message: 'No session', data: { code: 'auth.session_invalid' } } }), { status: 401 })
        : new Response(JSON.stringify({ error: { message: 'Isolated unavailable' } }), { status: 503 }),
    );
  nativeGet.mockReset();
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  vi.stubGlobal('PublicKeyCredential', class {});
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get: nativeGet } });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, _options: unknown, callback: (lock: object) => unknown) => callback({}) },
  });
  localStorage.clear();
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
    await vi.waitFor(() => expect(passkey().disabled).toBe(false));
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('passkey identifier at the rendered form', () => {
  it('does not bypass the secure-context guard when recovering DOM autofill', async () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    identifier().value = 'passkey-dom@example.invalid';
    await click();
    expect(optionsCalls()).toHaveLength(0);
    expect(nativeGet).not.toHaveBeenCalled();
    expect(localStorage.getItem(publicAuthKey)).toBeNull();
  });

  it('keeps one running request and aborts its original context before a late reply', async () => {
    let release!: (response: Response) => void;
    const answer = fetcher.getMockImplementation()!;
    fetcher.mockImplementation((url: string, init: RequestInit) =>
      String(url).includes('webauthn.authOptions')
        ? new Promise<Response>((resolve) => {
            release = resolve;
          })
        : answer(url, init),
    );
    identifier().value = 'passkey-dom@example.invalid';
    await act(async () => {
      passkey().click();
      passkey().click();
    });
    expect(optionsCalls()).toHaveLength(1);
    const signal = optionsCalls()[0]![1].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    await act(async () => {
      history.pushState(null, '', '/login?redirect=%2Fuc%2Fsafe');
      dispatchEvent(new PopStateEvent('popstate'));
      release(new Response(JSON.stringify({ error: { message: 'Late isolated response' } }), { status: 503 }));
    });
    expect(signal.aborted).toBe(true);
    expect(host.querySelector('[data-testid="failure"]')).toBeNull();
    expect(identifier().value).toBe('');
    expect(location.search).toBe('?redirect=%2Fuc%2Fsafe');
    expect(nativeGet).not.toHaveBeenCalled();
  });
});
