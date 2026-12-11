// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Destination, WithdrawAsset } from './contracts';

/**
 * J-wallet-04 #2 and #4 on the screen: a mistyped address is refused with its reason before any call or any code is
 * asked for; a good one asks for a fresh confirmation and sends exactly that entry with the one-use token as its bearer;
 * Remove asks for the same confirmation and sends a business key, so a retry is the same removal. J-wallet-04 #3: the
 * bank's check runs before any code is asked for; a changed character is refused at the field, and a look-alike of a
 * saved address shows a warning that must be ticked before the save, which then says the customer checked it.
 */

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
const mutate = vi.fn();
const query = vi.fn();
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => ({
    userId: 'u1',
    api: {
      mutate,
      query,
      call(
        this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
        record: { kind: string; module: string; path: string; output: unknown },
        input?: unknown,
        opts?: unknown,
      ) {
        return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
          record.module,
          record.path,
          input,
          record.output,
          opts,
        ]);
      },
    },
  }),
}));
const mint = vi.fn();
vi.mock('./withdraw-step-up', async (original) => ({
  ...(await original<typeof import('./withdraw-step-up')>()),
  mintWithdrawToken: (...args: unknown[]) => mint(...args),
}));
const reloads = { book: 0 };
let rows: Destination[] = [];
const ASSETS: WithdrawAsset[] = [
  {
    assetId: 'USDT',
    precision: 6,
    networks: [
      { networkId: 'ethereum', label: 'TEST Ethereum' },
      { networkId: 'base', label: 'TEST Base' },
    ],
    defaultNetworkId: 'base',
  },
];
vi.mock('./components', async (original) => {
  const real = await original<typeof import('./components')>();
  // The room reads by its records now: each record's read is served from the same answers, by its path.
  const useBankRead = (procedure: string) =>
    procedure === 'ramps.destinations.networks'
      ? { resource: { status: 'ready', data: ASSETS }, reload: () => undefined }
      : { resource: { status: 'ready', data: rows }, reload: () => void (reloads.book += 1) };
  return { ...real, useBankRead, useBankRecord: (record: { path: string }) => useBankRead(record.path) };
});
import { WithdrawalAddresses } from './WithdrawalAddresses';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const GOOD = '0x52908400098527886E0F7030069857D2E4169EE7';
let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  mutate.mockReset();
  mint.mockReset();
  query.mockReset();
  query.mockResolvedValue({ ok: true, data: { address: 'ok', lookalike: null } });
  reloads.book = 0;
  rows = [];
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
});

async function mount() {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<WithdrawalAddresses />));
}
function field(label: string): HTMLInputElement | HTMLSelectElement {
  const found = [...document.querySelectorAll('label.lt-field')].find((l) => l.querySelector('span')?.textContent === label);
  return found!.querySelector('input, select') as HTMLInputElement | HTMLSelectElement;
}
async function type(label: string, value: string) {
  const input = field(label);
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
async function submit(form: HTMLFormElement) {
  await act(async () => void form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
}
async function confirmWithCode() {
  const code = document.querySelector('input[name="withdraw-stepup-code"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(code, '123456');
    code.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await submit(code.closest('form')!);
}
const addForm = () => document.querySelector('form[aria-label="Add an address"]') as HTMLFormElement;

describe('checking the address before the confirmation (W-withdraw-03)', () => {
  it('refuses an address on the fraud list at the form, in words, before asking for a code (J-wallet-05 #2)', async () => {
    query.mockResolvedValue({ ok: true, data: { address: 'ok', lookalike: null, fraudListed: true } });
    await mount();
    await type('Label', 'TEST fraud-listed wallet');
    await type('Asset', 'USDT');
    await type('Address', GOOD);
    await submit(addForm());
    expect(addForm().querySelector('[role="alert"]')?.textContent).toBe(
      'This address is on our fraud list, so it can’t be saved. Nothing was saved.',
    );
    expect(document.querySelector('input[name="withdraw-stepup-code"]')).toBeNull();
    expect(mint).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });

  it.each([
    ['bank.destination_sanctions_listed', 'This address is on the sanctions list, so it can’t be saved. Nothing was saved.'],
    [
      'bank.destination_sanctions_unset',
      'No address can be saved: the sanctions list for withdrawal addresses isn’t set. Nothing was saved.',
    ],
  ])('puts the sanctions refusal %s on save in the customer’s words', async (code, words) => {
    mint.mockResolvedValue({ ok: true, data: { accessToken: 'one-use', expiresAt: '2026-10-23T01:10:00Z' } });
    mutate.mockResolvedValue({ ok: false, reason: 'error', message: 'The bank refused', code });
    await mount();
    await type('Label', 'Cold wallet');
    await type('Asset', 'USDT');
    await type('Address', GOOD);
    await submit(addForm());
    await confirmWithCode();
    expect(document.body.textContent).toContain(words);
    expect(reloads.book).toBe(0);
  });
});
