// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { MoveMoneySheet } from './MoveMoneySheet';

const OWNER = '0x1111111111111111111111111111111111111111';
const AT = '2026-12-23T04:00:00.000Z';
const NONCE = String(Date.parse(AT));
const TOKEN = `0x${'ab'.repeat(20)}`;
const TX = `0x${'cd'.repeat(32)}`;
const ARBITRUM = { chainId: 421614, network: 'Arbitrum Sepolia', token: TOKEN, tokenDecimals: 6 };
const BASE = { chainId: 84532, network: 'Base Sepolia', token: TOKEN, tokenDecimals: 6 };
const fast = (on: typeof ARBITRUM, over: object = {}) => ({
  ...on,
  networkFee: '0.2',
  openingFee: '0',
  sendFee: '0.01',
  arrivalSeconds: 10,
  ...over,
});
const RECORD = {
  nonce: NONCE,
  asset: 'USDC-PERP',
  amount: '100',
  destination: OWNER,
  status: 'pending',
  fee: { known: true, value: '0.0022' },
  networkFee: { known: false },
  requestedAt: AT,
  leftAt: AT,
  arrivesOn: ARBITRUM,
  arrivalSeconds: 10,
};

function world() {
  const server = {
    fast: [fast(ARBITRUM), fast(BASE)] as object[],
    record: null as object | null,
    refuse: [] as string[],
    submitFails: 0,
    prepared: [] as { intent: { withdrawalKey: string; route?: object } }[],
    submitted: [] as string[],
    approvals: 0,
  };
  const known: Record<string, () => unknown> = {
    'protocol.venueWallet.authorize': () => ({ address: OWNER, action: 'withdraw', live: true, expiresAt: '2099-01-01T00:00:00.000Z' }),
    'identity.factorStatus': () => ({ authenticator: { on: true }, passkeys: { count: 0 } }),
    'identity.stepUp.begin': () => ({ challengeId: '00000000-0000-4000-8000-0000000000c1', totp: true, webauthn: null }),
    'identity.stepUp.complete': () => ({ stepUpApprovalId: `approval-${++server.approvals}` }),
    'bank.ownMoves.list': () => [],
  };
  const read = (value: unknown) => ({ ok: true, data: { venueId: 'test-venue', asOf: AT, value } });
  const api = {
    canWrite: () => true,
    call: async (record: { name: string }) =>
      known[record.name] ? { ok: true, data: known[record.name]!() } : { ok: false, reason: 'error', message: `unread ${record.name}` },
    rest: async (path: string, _schema: unknown, options?: { body?: never }) => {
      if (path === '/venue/status')
        return {
          ok: true,
          data: { enabled: true, available: true, test: true, chainId: 421614, venue: { id: 'test-venue', displayName: 'TEST venue' } },
        };
      if (path === '/venue/account-summary') return read({ asset: 'USDC-PERP', withdrawable: '500' });
      if (path === '/venue/balances') return read([{ asset: 'USDC-PERP', free: '500', locked: '0', total: '500' }]);
      if (path === '/venue/withdrawal-terms')
        return read({
          asset: 'USDC-PERP',
          fee: { known: false },
          networkFee: { known: true, value: '1' },
          arrivalSeconds: 300,
          arrivesOn: ARBITRUM,
          fast: server.fast,
        });
      if (path === '/venue/prepare') {
        server.prepared.push(options!.body!);
        const code = server.refuse.shift();
        if (code) return { ok: false, reason: 'refused', code, message: `${code}: refused` };
        return {
          ok: true,
          data: {
            actionKey: `action:${server.prepared.length}`,
            reused: false,
            signed: false,
            prepared: {
              nonce: NONCE,
              digest: '0xdigest',
              signer: { role: 'owner', address: OWNER },
              typedData: { domain: { chainId: 421614 }, types: {}, primaryType: 'TEST', message: {} },
            },
          },
        };
      }
      if (path === '/venue/submit') {
        server.submitted.push((options!.body! as { actionKey: string }).actionKey);
        if (server.submitFails-- > 0) return { ok: false, reason: 'uncertain', message: 'No answer arrived.' };
        return { ok: true, data: { outcome: { definite: true, accepted: true } } };
      }
      if (path.startsWith('/venue/withdrawals/')) return read(server.record);
      return { ok: false, reason: 'error', message: `unread ${path}` };
    },
  };
  return { server, api };
}

async function open(
  { api }: ReturnType<typeof world>,
  wallet: { name: string; rdns: string } = { name: 'TEST wallet', rdns: 'test.wallet' },
) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const settle = () =>
    act(async () => {
      for (let turn = 0; turn < 80; turn++) await Promise.resolve();
    });
  const connected = { info: { uuid: 'w', icon: '', ...wallet }, provider: {} };
  const value = {
    status: 'connected',
    connected,
    address: OWNER,
    chainId: 421614,
    guard: null,
    wallets: [],
    read: async () => null,
    receipt: async () => null,
    sign: async () => ({ status: 'signed', signature: '0xsig' }),
  };
  await act(async () =>
    root.render(
      <TestWalletProvider value={value as never}>
        <TestSessionProvider value={{ session: null, userId: 'TEST-user', api } as never}>
          <MoveMoneySheet start="withdraw" onClose={() => undefined} />
        </TestSessionProvider>
      </TestWalletProvider>,
    ),
  );
  await settle();
  const says = () => host.textContent ?? '';
  const line = (label: string) => {
    const term = [...host.querySelectorAll('dt')].find((each) => each.textContent === label);
    return term?.parentElement?.querySelector('dd')?.textContent ?? null;
  };
  const buttons = (name: RegExp) => [...host.querySelectorAll('button')].filter((each) => name.test(each.textContent ?? ''));
  const press = async (name: RegExp) => {
    if (!buttons(name)[0]) throw new Error(`no button ${name}: ${says()}`);
    await act(async () => buttons(name)[0]!.click());
    await settle();
  };
  const confirm = async () => {
    await press(/^Withdraw 100(\.00)? USDC$/);
    const field = host.querySelector<HTMLInputElement>('[data-testid="step-up-confirm"] input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '123456');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(/^Confirm$/);
  };
  const later = async (ms: number) => {
    await act(async () => vi.advanceTimersByTimeAsync(ms));
    await settle();
  };
  return { host, says, line, buttons, press, confirm, later, close: () => (act(() => root.unmount()), host.remove()) };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(AT));
});
afterEach(() => vi.useRealTimers());

// Catches: "arrived" said when the venue only took the money, and a slow one that goes quiet: both look right in every single read.
it('shows the fast way with its own fee and time, says arrived only once the money is in the wallet, and says so when it is late', async () => {
  const w = world();
  w.server.fast = [fast(ARBITRUM, { openingFee: '1' }), fast(BASE)];
  const sheet = await open(w);
  await sheet.press(/^100$/);
  expect(sheet.line('Network')).toBe('Arbitrum Sepolia');
  expect(sheet.line('Arrives')).toBe('About 10 seconds');
  expect(sheet.line('Network fee')).toBe('0.20 USDC');
  expect(sheet.line('One-time fee')).toBe('1.00 USDC, first withdrawal only');
  expect(sheet.line('You get')).toBe('99.80 USDC');
  await sheet.confirm();
  expect(w.server.prepared[0]!.intent.route).toEqual({ chainId: 421614, networkFee: '0.2', openingFee: '1' });

  const status = () => sheet.host.querySelector('[data-testid="move-receipt"]')?.getAttribute('data-status');
  expect(status()).toBe('waiting');
  expect(sheet.line('Left your trading account')).toBe('Waiting for the venue');
  w.server.record = RECORD;
  await sheet.later(2_000);
  expect(status()).toBe('waiting');
  expect(sheet.says()).toContain('Left your trading account, on its way');
  expect(sheet.line('Arrived in your wallet')).toBe('On its way, usually about 10 seconds');
  expect(sheet.line('Network fee')).toBe('0.20 USDC');

  await sheet.later(190_000);
  expect(status()).toBe('waiting');
  expect(sheet.host.querySelector('[data-testid="move-late"]')?.textContent).toContain('Taking longer than usual');

  // Long after the first ten minutes the receipt still finds the arrival.
  await sheet.later(15 * 60_000);
  w.server.record = {
    ...RECORD,
    status: 'done',
    networkFee: { known: true, value: '0.2' },
    txHash: TX,
    arrivedAt: '2026-12-23T04:19:00.000Z',
  };
  await sheet.later(30_000);
  expect(status()).toBe('done');
  expect(sheet.says()).toContain('Withdrawn to your wallet');
  expect(sheet.line('You got')).toBe('99.80 USDC');
  expect(sheet.host.querySelector('[data-testid="move-late"]')).toBeNull();
  sheet.close();
});

// Catches: a route that closed after the review being swapped for the slow one without its $1 and five minutes shown, or asked again under the first key.
it('when the fast way closes before it is sent, nothing is signed and the old way is shown with its own fee and time before a new ask', async () => {
  const w = world();
  const sheet = await open(w);
  await sheet.press(/^100$/);
  w.server.refuse = ['trade.venue_withdrawal_route_closed'];
  w.server.fast = [];
  await sheet.confirm();
  expect(sheet.says()).toContain('wasn’t available any more when it was to be sent, so nothing moved');
  expect(w.server.submitted).toEqual([]);

  await sheet.press(/^See the fee and time$/);
  expect(sheet.line('Arrives')).toBe('About 5 minutes');
  expect(sheet.line('Network fee')).toBe('1.00 USDC');
  expect(sheet.line('You get')).toBe('99.00 USDC');
  expect(sheet.says()).toContain('The faster way isn’t available right now');
  vi.setSystemTime(Date.parse(AT) + 60_000);
  await sheet.confirm();
  const [first, second] = w.server.prepared;
  expect(second!.intent).not.toHaveProperty('route');
  expect(second!.intent.withdrawalKey).not.toBe(first!.intent.withdrawalKey);
  expect(w.server.approvals).toBe(2);
  sheet.close();
});

// Catches: Phantom's owner paid out on a network their wallet doesn't list, with no word about it.
it('a wallet that doesn’t show Arbitrum gets a network it does show, and a plain warning when its owner picks the other', async () => {
  const w = world();
  const sheet = await open(w, { name: 'Phantom', rdns: 'app.phantom' });
  await sheet.press(/^100$/);
  expect(sheet.line('Network')).toBe('Base Sepolia');
  expect(sheet.host.querySelector('[data-testid="move-way-hidden"]')).toBeNull();
  await sheet.press(/^Base Sepolia$/);
  expect(sheet.host.querySelector('[data-way="421614"]')?.textContent).toContain('Your wallet doesn’t show it');
  expect(sheet.host.querySelector('[data-way="84532"]')?.textContent).toContain('Up to 0.21 USDC');
  await sheet.press(/^Arbitrum Sepolia(?!, standard)/);
  expect(sheet.line('Network')).toBe('Arbitrum Sepolia');
  expect(sheet.host.querySelector('[data-testid="move-way-hidden"]')?.textContent).toContain('Phantom doesn’t show Arbitrum Sepolia');
  await sheet.press(/^Use Base Sepolia$/);
  await sheet.confirm();
  expect(w.server.prepared[0]!.intent.route).toMatchObject({ chainId: 84532 });
  sheet.close();
});

// Catches: an answer lost after the wallet signed offered as "try again", which would send a second withdrawal.
it('after a lost answer it follows the one that was signed and offers no second one', async () => {
  const w = world();
  w.server.submitFails = 1;
  const sheet = await open(w);
  await sheet.press(/^100$/);
  await sheet.confirm();
  expect(sheet.says()).toContain('Waiting for the venue');
  expect(sheet.buttons(/Try again|Withdraw/)).toHaveLength(0);
  w.server.record = RECORD;
  await sheet.later(2_000);
  expect(sheet.says()).toContain('Left your trading account, on its way');
  expect(w.server.submitted).toHaveLength(1);
  sheet.close();
});
