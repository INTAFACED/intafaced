// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// TEST data only. The review before a request is sent (Support's send, reply, close, rate and attach, and the other rooms
// that share it) never shows the account's internal id.
const USER = '11111111-1111-4111-8111-111111111111';
const { api, session } = vi.hoisted(() => ({ api: { canWrite: () => true }, session: {} }));
vi.mock('../session', () => ({ useSession: () => ({ userId: USER, api, session }) }));

import { useAction } from './common';
import { useKitAction } from './volt-action';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each([
  ['useAction', useAction],
  ['useKitAction', useKitAction],
])('%s: the review shows what will be sent and no account id', async (_name, useReview) => {
  function Room() {
    const action = useReview('support');
    const review = () =>
      action.stage({
        title: 'Send this request?',
        content: 'Cannot sign in',
        confirm: 'Send request',
        success: 'Sent',
        run: () => Promise.resolve({ ok: true, data: null }),
      });
    return (
      <>
        <button type="button" onClick={review}>
          Review
        </button>
        {action.dialog}
      </>
    );
  }
  await act(async () => root.render(<Room />));
  await act(async () => host.querySelector('button')!.click());
  const text = document.body.textContent ?? '';
  expect(text).toContain('Cannot sign in');
  expect(text).toContain('Send request');
  expect(text).not.toContain(USER);
});
