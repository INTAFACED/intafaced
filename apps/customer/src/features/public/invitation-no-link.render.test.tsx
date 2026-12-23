// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestSessionProvider } from '../session';
import { Invitation } from './Invitation';

const world = {
  userId: null as string | null,
  api: {
    canWrite: () => true,
    query: () => new Promise(() => {}),
    mutate: () => new Promise(() => {}),
    call: () => new Promise(() => {}),
  },
  session: { accessToken: 'TEST-token' },
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
async function open() {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestSessionProvider value={{ userId: world.userId, session: world.userId ? world.session : null, api: world.api }}>
        <Invitation />
      </TestSessionProvider>,
    ),
  );
}
const card = () => host.querySelector('[data-testid="invitation__card"]')!.textContent;

beforeEach(() => {
  history.replaceState(null, '', '/invite');
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  world.userId = null;
});

describe('/invite with no invitation link', () => {
  // Catches: an open invitation page telling a signed-in person to sign in, or sending them to a room that is gone; only the rendered page shows it.
  it('a signed-in person is never asked to sign in', async () => {
    world.userId = '12345678-1234-4234-8234-123456789abc';
    await open();
    expect(card()).toContain('Open the invitation link you were sent');
    expect(card()).toContain('Ask the person who invited you to send their link again.');
    expect(card()).not.toMatch(/sign[- ]in|your account/i);
  });
});

describe('/invite with an invitation link', () => {
  // Catches: "Create account" losing the invitation on the way, so the person who invited is never credited.
  it('carries the invitation to sign-up and to sign-in', async () => {
    const invite = '33333333-3333-4333-8333-333333333333';
    history.replaceState(null, '', `/invite?token=${invite}`);
    await open();
    const links = [...host.querySelectorAll('[data-testid="invitation__card"] a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([`/login?invite=${invite}`, `/register?invite=${invite}`]);
  });
});
