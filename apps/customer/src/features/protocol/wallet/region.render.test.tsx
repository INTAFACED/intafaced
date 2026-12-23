// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { SendRoom } from './SendRoom';
import { WalletHomeRoom } from './WalletHomeRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

const unanswered = () => new Promise(() => undefined);
const api = { query: unanswered, mutate: unanswered, call: unanswered, rest: unanswered, canWrite: () => true };
const SERVED = { status: 'ready', data: { configuredChainId: 84532, reachable: true, observedChainId: 84532 } };
const refused = (code: string) => ({ status: 'failed', failure: { ok: false, reason: 'forbidden', message: 'x', code } });

async function open(room: ReactNode, region: unknown) {
  const resources = (_load: unknown, key: string) => ({
    resource: key.endsWith(':region') ? region : { status: 'loading' },
    reload: () => undefined,
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root!.render(
      <TestSessionProvider value={{ session: null, userId: 'u-1', api }}>
        <TestResourceProvider value={resources as never}>{room}</TestResourceProvider>
      </TestSessionProvider>,
    ),
  );
}
const notice = () => document.querySelector('[data-notice="region"]');

// Catches: a visitor from a country we refuse still being offered the send form; the refusal is one code among many, and every type allows a screen that ignores it.
it.each(['edge.geo_blocked', 'denied.region_blocked'])('a region refused with %s is named, and Send offers no form', async (code) => {
  await open(<SendRoom />, refused(code));
  expect(notice()?.getAttribute('data-code')).toBe(code);
  expect(notice()?.textContent).toBe('This service is not available in your region.');
  expect(document.querySelector('[data-permit-refused="region"]')).not.toBeNull();
  expect(document.querySelector('form')).toBeNull();
  act(() => root!.unmount());

  await open(<WalletHomeRoom />, refused(code));
  expect(notice()?.getAttribute('data-code')).toBe(code);
});

it('a region we serve gets the send form and no such notice, and so does another failure', async () => {
  for (const region of [SERVED, refused('edge.upstream_unavailable')]) {
    await open(<SendRoom />, region);
    expect(notice()).toBeNull();
    expect(document.querySelector('form')).not.toBeNull();
    act(() => root!.unmount());
  }
});
