// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../session';
import { CardDetailsReveal } from './cards-room/CardSecrets';
import { StepUpConfirm } from './StepUpConfirm';

const api = {
  canWrite: () => true,
  call: async (record: { name: string }) =>
    record.name === 'identity.factorStatus'
      ? { ok: true, data: { authenticator: { on: false }, passkeys: { count: 0 } } }
      : { ok: false, reason: 'error', message: `unread ${record.name}` },
};
const session = { session: null, userId: '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f', api };

// Catches: a confirmation offering a person with no second factor a key that goes on with no approval, which the server always refuses; no type or other test sees which keys the two real confirmation parts draw.
it('with no second factor, a confirmation offers only adding a passkey or an authenticator app, card details offer no way on, and nothing is approved', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-13T00:00:00.000Z'));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const onApproved = vi.fn();
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const press = async (name: RegExp) => {
    const button = [...document.querySelectorAll('button')].find((each) => name.test(each.textContent ?? ''));
    if (!button) throw new Error(`no button ${name}: ${document.body.textContent}`);
    await act(async () => button.click());
    await act(async () => {
      for (let turn = 0; turn < 50; turn++) await Promise.resolve();
    });
  };
  const words = { why: 'why', code: 'code', codeHint: 'hint', codeShort: 'short', noFactor: 'A passkey is needed.' };
  await act(async () =>
    root.render(
      <TestSessionProvider value={session}>
        <StepUpConfirm request={() => ({}) as never} words={words} disabled={false} onApproved={onApproved} />
      </TestSessionProvider>,
    ),
  );
  const keys = () => [...document.querySelectorAll('[data-testid="step-up-confirm"] button')].map((each) => each.textContent);
  expect(keys()).toEqual(['Add passkey', 'Use an authenticator app']);
  expect(document.body.textContent).toContain('A passkey is needed.');
  expect(onApproved).not.toHaveBeenCalled();

  const offered = { details: true, pin: true, wallet: true, test: true, walletNotOffered: false };
  await act(async () =>
    root.render(
      <TestSessionProvider value={session}>
        <CardDetailsReveal card={{ id: 'card-test-1', status: 'active' } as never} offered={offered} />
      </TestSessionProvider>,
    ),
  );
  await press(/^Show card number and security code$/);
  expect(document.querySelector('[data-testid="step-up-confirm"]')?.textContent).toContain('Add one in Security first.');
  expect(keys()).toEqual([]);
  act(() => root.unmount());
  vi.useRealTimers();
});
