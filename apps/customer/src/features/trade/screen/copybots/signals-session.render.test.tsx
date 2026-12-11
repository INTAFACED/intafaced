// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: null as null | { accessToken: string; userId: string } }));
vi.mock('../../../session/session', async (original) => ({
  ...(await original<typeof import('../../../session')>()),
  useSession: () => ({ session: state.session, userId: state.session?.userId ?? null }),
  useApi: () => ({}),
}));
vi.mock('./live', () => ({
  useLive: () => ({ status: 'loading', data: null, failure: null, reload: () => {}, at: null }),
}));

import { SignalsRoom } from './SignalsRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  state.session = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const publishForm = () => host.querySelector('form[aria-label="Publish a signal"]');

describe('signals and webhooks wait for the session itself, not its context (#8342)', () => {
  it('shows the publish form once the boot refresh brings a session', async () => {
    state.session = { accessToken: 'session-token', userId: 'u1' };
    await act(async () => root.render(<SignalsRoom path="/trade/bots/signals/publish" />));
    expect(publishForm()).not.toBeNull();
  });
});
