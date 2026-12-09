// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Destination, WithdrawAsset } from './contracts';

/**
 * J-wallet-05 on the screen. #1: the networks the asset list opens, its default chosen. #3: "Get the fee" stores one
 * quote for exactly these terms and shows the fee, what arrives and what leaves the balance; a blank fee rule is a
 * refusal in words, and changing the amount drops the quote. #4: the limit line is svc-pay's own read, and an amount
 * above what can be sent now is refused at the field. #6 and #7: confirming asks for a fresh step-up and sends once with
 * that token as the bearer; a refusal names the blocker, says nothing is held and reads the balance again.
 */

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
const mutate = vi.fn();
const query = vi.fn();
// The form also reads the caller's campaign rewards (the locked-rewards note): none here.
const noRewards = { ok: true, data: { rewards: [], totals: [], more: false } };
const route = (module: string, ...rest: unknown[]) => (module === 'campaigns' ? Promise.resolve(noRewards) : query(module, ...rest));
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => ({
    userId: 'u1',
    api: {
      mutate,
      query: route,
      call: (record: { kind: string; module: string; path: string; output: unknown }, input: unknown, options?: unknown) =>
        (record.kind === 'query' ? route : mutate)(record.module, record.path, input, record.output, options),
    },
  }),
}));
const mint = vi.fn();
vi.mock('./withdraw-step-up', async (original) => ({
  ...(await original<typeof import('./withdraw-step-up')>()),
  mintWithdrawToken: (...args: unknown[]) => mint(...args),
}));
const reloads = { held: 0 };
vi.mock('./holdings', () => ({
  useHoldings: () => ({
    resource: { status: 'ready', data: { assets: [{ assetId: 'USDT', available: '300' }], spaces: [], holdings: [] } },
    reload: () => void (reloads.held += 1),
  }),
}));
const WALLET = '0x52908400098527886E0F7030069857D2E4169EE7';
const ROW: Destination = {
  destinationId: '22222222-2222-4222-8222-222222222222',
  label: 'Cold wallet',
  kind: 'crypto',
  ref: WALLET,
  addedAt: '2026-10-01T10:00:00Z',
  coolingOffEndsAt: '2026-10-02T10:00:00Z',
  coolingBlocker: null,
  assetId: 'USDT',
  network: 'ethereum',
  state: 'active',
};
const ASSETS: WithdrawAsset[] = [
  {
    assetId: 'USDT',
    precision: 6,
    networks: [
      { networkId: 'ethereum', label: 'TEST Ethereum' },
      { networkId: 'base', label: 'TEST Base' },
    ],
    defaultNetworkId: 'ethereum',
  },
];
vi.mock('./components', async (original) => {
  const real = await original<typeof import('./components')>();
  // The room reads by its records now: each record's read is served from the same answers, by its path.
  const useBankRead = (procedure: string) =>
    procedure === 'ramps.destinations.networks'
      ? { resource: { status: 'ready', data: ASSETS }, reload: () => undefined }
      : { resource: { status: 'ready', data: [ROW] }, reload: () => undefined };
  return { ...real, useBankRead, useBankRecord: (record: { path: string }) => useBankRead(record.path) };
});
import { WithdrawForm } from './WithdrawForm';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const LIMITS = {
  tier: 'full',
  assetId: 'USDT',
  perTx: '100',
  rolling24h: '200',
  used24h: '0',
  remaining: { perTx: '100', rolling24h: '200' },
  maxNow: '100',
};
const RULES = { assetId: 'USDT', networkId: 'ethereum', minimum: '10', maximum: '1000', step: '0.5', tag: 'none' };
/** svc-pay's reads: the limit line and the network's rules, each by its own procedure. */
const reads = (rules: unknown = { ok: true, data: RULES }, limits: unknown = { ok: true, data: LIMITS }) =>
  query.mockImplementation(async (_module: string, procedure: string) => (procedure === 'withdrawal.networkRules' ? rules : limits));
const quoteFor = (amount: string, over: Record<string, unknown> = {}) => ({
  quoteRef: 'q',
  assetId: 'USDT',
  networkId: 'ethereum',
  amount,
  feeMode: 'on_top',
  fees: [{ kind: 'network', amount: '1.5' }],
  feeTotal: '1.5',
  netAmount: amount,
  totalDebit: (Number(amount) + 1.5).toString(),
  feeSource: 'fixed',
  quotedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 300_000).toISOString(),
  expired: false,
  acceptedBy: null,
  ...over,
});
let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  mutate.mockReset();
  query.mockReset();
  mint.mockReset();
  reloads.held = 0;
  reads();
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
  sessionStorage.clear();
});

async function mount() {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<WithdrawForm />));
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
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement;
async function press(name: string) {
  await act(async () => void button(name).click());
}
const text = () => document.body.textContent ?? '';
const fee = () => document.querySelector('[data-testid="withdraw-fee"]')!.textContent ?? '';

describe('sending crypto out (J-wallet-05)', () => {
  it('gets one quote for exactly these terms, shows the fee, what arrives and what leaves, and drops it when the amount changes', async () => {
    mutate.mockResolvedValue({ ok: true, data: quoteFor('25') });
    await mount();
    await type('Amount', '25');
    await press('Get the fee');
    expect(mutate).toHaveBeenCalledTimes(1);
    const [module, procedure, input] = mutate.mock.calls[0]!;
    expect([module, procedure]).toEqual(['pay', 'withdrawal.quote']);
    expect(input).toMatchObject({ assetId: 'USDT', networkId: 'ethereum', amount: '25' });
    expect(input.quoteRef).toMatch(/^withdraw-quote:/);
    expect(fee()).toContain('1.5 USDT');
    const review = document.querySelector('[data-testid="withdraw-review"]')!.textContent;
    expect(review).toContain('Arrives25 USDT');
    expect(review).toContain('Leaves your balance26.5 USDT');
    expect(text()).toContain('The fee is added to the amount.');
    await type('Amount', '26');
    expect(fee()).toContain('Get the fee to see it');
    expect(document.querySelector('[data-testid="withdraw-review"]')!.textContent).not.toContain('Arrives');
  });
});
