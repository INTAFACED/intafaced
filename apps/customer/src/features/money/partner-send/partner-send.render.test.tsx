// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The partner Withdraw's request id is one ask's business key. A send whose reply is lost keeps it for a retry
 * of the same terms, so the partner answers the send it may have made; other terms after a lost reply are another ask,
 * sent under a new request id, never the old key with new terms.
 */

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
const query = vi.fn();
const mutate = vi.fn();
vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({
    userId: 'u1',
    api: {
      query,
      mutate,
      call: (record: { kind: string; module: string; path: string }, input: unknown, options?: unknown) =>
        (record.kind === 'query' ? query : mutate)(record.module, record.path, input, options),
    },
  }),
}));
const mint = vi.fn();
vi.mock('../withdraw-step-up', async (original) => ({
  ...(await original<typeof import('../withdraw-step-up')>()),
  mintWithdrawToken: (...args: unknown[]) => mint(...args),
}));
const HOLDS = {
  held: true,
  label: 'TEST partner bank',
  reported: true,
  asOf: '2026-11-30T00:00:00Z',
  balances: [{ assetId: 'USDT', balance: '100', balanceAsOf: '2026-11-30T00:00:00Z', heldBack: '0', withdrawable: '100' }],
  holds: [],
  released: [],
};
const NETWORKS = [
  {
    assetId: 'USDT',
    precision: 6,
    networks: [
      { networkId: 'base', label: 'TEST Base' },
      { networkId: 'ethereum', label: 'TEST Ethereum' },
    ],
    defaultNetworkId: 'base',
  },
];
vi.mock('../components', async (original) => {
  const real = await original<typeof import('../components')>();
  return {
    ...real,
    useBankRecord: (record: { path: string }) => ({
      resource: { status: 'ready', data: record.path === 'partnerHolds' ? HOLDS : NETWORKS },
      reload: () => undefined,
    }),
  };
});
import { PartnerSend } from './PartnerSend';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ADDRESS = '0x52908400098527886e0f7030069857d2e4169ee7';
const OTHER = '0x000000000000000000000000000000000000dead';
let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  query.mockReset();
  mutate.mockReset();
  mint.mockReset();
  // The quote echoes the terms it was asked, with the partner's TEST fee of 1.
  query.mockImplementation(
    async (_module: string, _path: string, ask: { assetId: string; networkId: string; address: string; amount: string }) => ({
      ok: true,
      data: {
        ...ask,
        networkLabel: 'TEST Base',
        fee: '1',
        total: '0',
        arrives: ask.amount,
        withdrawable: '100',
        heldAt: 'TEST partner bank',
      },
    }),
  );
  mint.mockResolvedValue({ ok: true, data: { accessToken: 'one-use', expiresAt: '2026-11-30T05:10:00Z' } });
  // Every send's reply is lost: the partner may or may not have made it.
  mutate.mockResolvedValue({ ok: false, reason: 'uncertain', status: 504, message: 'gateway timeout' });
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
});

async function render() {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<PartnerSend />));
}
function field(label: string): HTMLInputElement {
  const found = [...document.querySelectorAll('label')].find((l) => l.textContent === label);
  const input = found && document.getElementById(found.htmlFor);
  if (!(input instanceof HTMLInputElement)) throw new Error(`no field labelled ${label}`);
  return input;
}
async function type(label: string, value: string) {
  const input = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name);
async function press(name: string) {
  const found = button(name);
  if (!found) throw new Error(`no button ${name}`);
  await act(async () => void found.click());
}
/** Reads the fee, confirms with a code, and closes the dialog once the reply is lost. */
async function sendLost(amount: string) {
  await press('Get the fee');
  await press(`Withdraw ${amount} USDT`);
  const code = document.querySelector('input[name="withdraw-stepup-code"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(code, '123456');
    code.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => void code.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(document.querySelector('[data-testid="failure"]')?.textContent).toContain('gateway timeout');
  await press('Not now');
}
const sends = () =>
  mutate.mock.calls.map(([, path, input]) => ({ path, ...(input as { requestId: string; amount: string; address: string }) }));

describe('the partner Withdraw request id after a lost reply', () => {
  it('a retry of the same terms reuses the request id; changed terms send under a new one', async () => {
    await render();
    await type('Address', ADDRESS);
    await type('Amount', '25');
    await sendLost('25');
    // The same terms again: the same ask, so the partner answers any send it made under the key.
    await sendLost('25');
    // The amount changes: another ask, under a new request id.
    await type('Amount', '30');
    await sendLost('30');
    // Then the address: another ask again.
    await type('Address', OTHER);
    await sendLost('30');
    const [first, retry, otherAmount, otherAddress] = sends();
    expect(sends().map((s) => s.path)).toEqual(Array(4).fill('ramps.partnerSend.start'));
    expect([first!.amount, retry!.amount, otherAmount!.amount, otherAddress!.address]).toEqual(['25', '25', '30', OTHER]);
    expect(retry!.requestId).toBe(first!.requestId);
    expect(otherAmount!.requestId).not.toBe(first!.requestId);
    expect(otherAddress!.requestId).not.toBe(otherAmount!.requestId);
    expect(otherAddress!.requestId).not.toBe(first!.requestId);
  });

  it('terms changed and changed back are the same ask: the old request id', async () => {
    await render();
    await type('Address', ADDRESS);
    await type('Amount', '25');
    await sendLost('25');
    await type('Amount', '30');
    await type('Amount', '25');
    await sendLost('25');
    const [first, again] = sends();
    expect(again!.requestId).toBe(first!.requestId);
  });
});
