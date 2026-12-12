// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

vi.mock('../session/session', async (original) => {
  const api = {
    canWrite: () => true,
    call: async (record: { name: string }) =>
      record.name === 'identity.factorStatus'
        ? { ok: true, data: { authenticator: { on: false }, passkeys: { count: 0 } } }
        : { ok: false, reason: 'error', message: `unread ${record.name}` },
  };
  const session = { session: null, userId: '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f', api };
  return { ...(await original<object>()), useSession: () => session as never, useApi: () => api as never };
});

import { GridWithdraw } from '../trade/screen/copybots/GridWithdraw';
import { CardDetailsReveal } from './cards-room/CardSecrets';

// Catches: a confirmation offering a person with no second factor a key that goes on with no approval, which the server always refuses (grid profit withdrawal #15469, card details #15475); no type or other test sees which keys the two real confirmation parts draw.
it('with no second factor, a grid profit withdrawal offers only adding a passkey, card details offer no way on, and nothing is sent', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-13T00:00:00.000Z'));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const gridWithdraw = vi.fn();
  const bot = { botId: 'grid-test-1', quoteAsset: 'USDC', withdrawableProfit: '40' };
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const press = async (name: RegExp) => {
    const button = [...document.querySelectorAll('button')].find((each) => name.test(each.textContent ?? ''));
    if (!button) throw new Error(`no button ${name}: ${document.body.textContent}`);
    await act(async () => button.click());
    await act(async () => {
      for (let turn = 0; turn < 50; turn++) await Promise.resolve();
    });
  };
  await act(async () => root.render(<GridWithdraw bot={bot as never} api={{ gridWithdraw } as never} onDone={() => undefined} />));
  await press(/^Withdraw profit$/);
  const input = document.querySelector('input') as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '25');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press(/^Continue$/);
  const keys = () => [...document.querySelectorAll('[data-testid="step-up-confirm"] button')].map((each) => each.textContent);
  expect(keys()).toEqual(['Add passkey']);
  expect(gridWithdraw).not.toHaveBeenCalled();

  const offered = { details: true, pin: true, wallet: true, test: true, walletNotOffered: false };
  await act(async () => root.render(<CardDetailsReveal card={{ id: 'card-test-1', status: 'active' } as never} offered={offered} />));
  await press(/^Show card number and security code$/);
  expect(document.querySelector('[data-testid="step-up-confirm"]')?.textContent).toContain('Add one in Security first.');
  expect(keys()).toEqual([]);
  act(() => root.unmount());
  vi.useRealTimers();
});
