// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BANK_ADD_MONEY_METHODS } from '@intafaced/contracts/bank-add-money-procedures';
import { BANK_ADD_MONEY_START } from '@intafaced/contracts/bank-add-money-2-procedures';
import { BANK_CURRENCIES_LIST } from '@intafaced/contracts/bank-currencies-procedures';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { AddMoneyPart, walletDeliveryMessage } from './AddMoneyRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const OWNER = `0x${'1'.repeat(40)}`;
const way = { method: 'pay_by_bank', rail: 'rail.bank', quote: null, blocker: null, standIn: null, payStandIn: null };
const world = {
  asked: [] as Record<string, unknown>[],
  messages: [] as string[],
  signs: true,
};
const api = {
  canWrite: () => true,
  call: (record: { path: string }, input: Record<string, unknown>) => {
    if (record.path === BANK_CURRENCIES_LIST.path) return Promise.resolve({ ok: true, data: { currencies: [{ assetId: 'USDC' }] } });
    if (record.path === BANK_ADD_MONEY_METHODS.path) return Promise.resolve({ ok: true, data: { methods: [way] } });
    if (record.path !== BANK_ADD_MONEY_START.path) return new Promise(() => {});
    world.asked.push(input);
    return Promise.resolve({ ok: false, reason: 'error', message: 'TEST stop' });
  },
};
const wallet = {
  status: 'connected',
  address: OWNER,
  sign: async (ask: { message: string }) => {
    world.messages.push(ask.message);
    return world.signs ? { status: 'signed', signature: '0xTEST' } : { status: 'rejected' };
  },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(world, { asked: [], messages: [], signs: true });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const press = async (name: string) => {
  const found = () => [...host.querySelectorAll('button')].find((one) => one.textContent === name);
  await vi.waitFor(() => expect(found(), name).toBeDefined());
  await act(async () => found()!.click());
};
const pick = async (name: string, value: string) => {
  const found = () => host.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
  await vi.waitFor(() => expect(found(), value).not.toBeNull());
  await act(async () => found()!.click());
};
const type = async (name: string, value: string) => {
  const label = [...host.querySelectorAll('label')].find((one) => one.textContent?.startsWith(name))!;
  const input = document.getElementById(label.htmlFor) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
async function buyToWallet() {
  await act(async () =>
    root.render(
      <TestWalletProvider value={wallet}>
        <TestSessionProvider value={{ userId: 'a0000000-0000-4000-8000-000000000001', api }}>
          <AddMoneyPart />
        </TestSessionProvider>
      </TestWalletProvider>,
    ),
  );
  await pick('add-money-deliver', 'wallet');
  await type('Amount', '3');
  await type('Country you pay from', 'NL');
  await press('See ways to pay');
  await pick('add-money-method', 'pay_by_bank');
  await press('Continue');
  await press('Ask for this payment');
}

// Catches: a purchase the person sent to their own wallet reaching their balance here instead, because the request lost the wallet or its proof; both fields are optional, so no type asks for them.
it('a purchase to my wallet names that wallet and carries the proof it signed for this request', async () => {
  await buyToWallet();
  expect(world.asked).toHaveLength(1);
  expect(world.asked[0]).toMatchObject({ assetId: 'USDC', amount: '3', walletAddress: OWNER, walletSignature: '0xTEST' });
  expect(world.messages).toEqual([walletDeliveryMessage(world.asked[0]!.requestId as string, OWNER)]);
});

// Catches: a purchase asked for after the person refused to sign, which would go out without the wallet they chose.
it('asks for nothing when the wallet does not sign', async () => {
  world.signs = false;
  await buyToWallet();
  expect(world.asked).toEqual([]);
  expect(host.querySelector('[data-testid="add-money-unsigned"]')).not.toBeNull();
});
