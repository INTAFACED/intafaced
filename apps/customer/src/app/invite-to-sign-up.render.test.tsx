// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WayIn } from './way-in';

const invite = '33333333-3333-4333-8333-333333333333';

vi.mock('../shared/lazy-room', async (real) => ({
  ...(await real<typeof import('../shared/lazy-room')>()),
  lazyRoom: () =>
    function StubRoom({ way }: { way?: WayIn }) {
      if (way) return <p data-testid="sheet">{way.step === 'start' ? way.invite : way.step}</p>;
      return <a href={`/register?invite=${invite}`}>Create account</a>;
    },
}));

import { App } from './App';
import { closeWayIn } from './way-in';
import { TestSessionProvider } from '../features/session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => {
    closeWayIn();
    root.unmount();
  });
  host.remove();
});

async function open(path: string) {
  history.replaceState(null, '', path);
  const never = () => new Promise<never>(() => undefined);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ api: { query: never, mutate: never, call: never, rest: never, canWrite: () => false } }}>
        <App />
      </TestSessionProvider>,
    ),
  );
  await act(async () => undefined);
}
const sheet = () => host.querySelector('[data-testid="sheet"]')?.textContent;

describe('an invitation reaches the sign-up sheet', () => {
  // Catches: a friend's link opening sign-up without the invitation, so the person who invited is never credited; the link names it `token` and the form `invite`, and nothing ties the two.
  it("when a visitor opens a friend's link", async () => {
    await open(`/invite?token=${invite}`);
    expect(sheet()).toBe(invite);
  });

  // Catches: the same loss for a visitor who opens the sign-up address itself; it is a second place in the code.
  it('when a visitor opens the sign-up address with an invitation in it', async () => {
    await open(`/register?invite=${invite}`);
    expect(sheet()).toBe(invite);
  });
});
