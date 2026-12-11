// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider } from '../session';
import { PasswordRecovery } from './PasswordRecovery';

let host: HTMLDivElement, root: Root;
const fetcher = vi.fn();
const sent: { url: string; body: unknown }[] = [];
const TOKEN = 'A'.repeat(43);
const buttonNamed = (name: string) => Array.from(host.querySelectorAll('button')).find((button) => button.textContent === name);

function answer(redeem: () => Response) {
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.includes('auth.refresh'))
      return new Response(JSON.stringify({ error: { message: 'No session', data: { code: 'auth.session_invalid' } } }), { status: 401 });
    if (path.includes('supportRecovery.redeem')) {
      sent.push({ url: path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return redeem();
    }
    return new Response(JSON.stringify({ error: { message: 'Isolated unavailable' } }), { status: 503 });
  });
}
const refused =
  (code: string, status = 401) =>
  () =>
    new Response(JSON.stringify({ error: { message: code, data: { intafacedCode: code } } }), { status });

const partTitle = () => host.querySelector('#recovery-link h2')!.textContent;

async function render(path: string, at: 'recovery-link' | 'locked-out') {
  history.replaceState(null, '', path);
  await act(async () => root.render(<SessionProvider>{<PasswordRecovery at={at} />}</SessionProvider>));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal('fetch', fetcher);
  fetcher.mockReset();
  sent.length = 0;
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, _options: unknown, callback: (lock: object) => unknown) => callback({}) },
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('Get back in, at its support recovery parts', () => {
  it('spends the link only on Recover, drops the token from the address bar, and says what happened', async () => {
    answer(() => new Response(JSON.stringify({ result: { data: { recovered: true } } })));
    await render(`/recover-account?token=${TOKEN}`, 'recovery-link');
    expect(location.search).toBe('');
    expect(sent).toHaveLength(0);
    expect(host.textContent).not.toContain(TOKEN);
    await act(async () => buttonNamed('Recover')!.click());
    await act(async () => {
      await vi.waitFor(() => expect(partTitle()).toBe('Your account is recovered'));
    });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]!.body)).toContain(TOKEN);
    expect(host.querySelector('[role=status]')!.textContent).toContain('Sign in with your password');
  });

  it('a used or expired link reads as dead and points back to Support', async () => {
    answer(refused('identity.support_recovery_link_invalid'));
    await render(`/recover-account?token=${TOKEN}`, 'recovery-link');
    await act(async () => buttonNamed('Recover')!.click());
    await act(async () => {
      await vi.waitFor(() => expect(partTitle()).toBe('This recovery link does not work'));
    });
    expect(host.querySelector('#recovery-link a[href="#locked-out"]')).not.toBeNull();
    expect(host.querySelector('#locked-out')).not.toBeNull();
  });

  it('a page opened with no token never calls the service', async () => {
    answer(refused('unused'));
    await render('/recover-account', 'recovery-link');
    expect(partTitle()).toBe('This recovery link does not work');
    expect(buttonNamed('Recover')).toBeUndefined();
  });

  // Catches: the folded /recover-account or /cannot-sign-in opening Get back in at its top instead of at its part; nothing else checks where focus lands.
  it('opens at the part its old address named, with the reset steps still there', async () => {
    answer(refused('unused'));
    await render(`/recover-account?token=${TOKEN}`, 'recovery-link');
    expect(document.activeElement).toBe(host.querySelector('#recovery-link h2'));
    expect(host.querySelector('[aria-current=step] h2')!.textContent).toBe('Ask for a reset code');
    await act(async () => root.render(<></>));
    await render('/cannot-sign-in', 'locked-out');
    expect(document.activeElement).toBe(host.querySelector('#locked-out h2'));
    expect(host.querySelector('#locked-out h2')!.textContent).toBe('Locked out? A person answers');
    expect(host.querySelector('#recovery-link')).toBeNull();
  });
});
