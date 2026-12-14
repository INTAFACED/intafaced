// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import type { ApiClient } from '../../../shared/api';
import { PqMoneyIn } from './PqMoneyIn';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = `0x${'a'.repeat(40)}`;
const PQ = `0x${'b'.repeat(40)}`;
const venue = vi.hoisted(() => ({
  sendKeys: [] as string[],
  definite: false,
}));

vi.mock('../embedded-wallet/trading-session', () => ({
  createTradingSessionApi: () => ({
    door: async () => ({ ok: true, data: { enabled: true, available: true, test: true, venue: { id: 'TEST-venue' } } }),
    prepare: async (ask: { intent: { sendKey: string } }) => {
      venue.sendKeys.push(ask.intent.sendKey);
      return { ok: true, data: { signed: true, actionKey: `action:${ask.intent.sendKey}`, prepared: { digest: '0x01' } } };
    },
    submit: async () => ({
      ok: true,
      data: { outcome: venue.definite ? { definite: true, accepted: true } : { definite: false } },
    }),
  }),
}));
vi.mock('../embedded-wallet/embedded-wallet-api', () => ({
  createEmbeddedWalletApi: () => ({
    status: async () => ({ ok: true, data: { provider: 'TEST', wallet: { address: OWNER, providerWalletId: 'w1' } } }),
  }),
}));
vi.mock('../../trade', () => ({ venueApi: () => ({ agents: async () => ({ ok: true, data: { value: [] } }) }) }));
vi.mock('../embedded-wallet/provider-client', () => ({ embeddedWalletClient: () => ({ signTypedData: vi.fn() }) }));
vi.mock('./post-quantum-api', async (original) => ({
  ...(await original<typeof import('./post-quantum-api')>()),
  createPqMoneyApi: () => ({
    balances: async () => ({ ok: true, data: { asOf: '2026-12-01T10:00:00.000Z', value: [] } }),
    arrivals: async () => ({ ok: true, data: { asOf: '2026-12-01T10:00:00.000Z', value: [] } }),
  }),
}));

const account = { address: PQ } as ProtocolPqAccount;
let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  localStorage.clear();
  venue.sendKeys = [];
  venue.definite = false;
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  unmount();
  host.remove();
  vi.restoreAllMocks();
});

function unmount() {
  if (!root) return;
  const mounted = root;
  root = null;
  act(() => mounted.unmount());
}

async function mount() {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <PqMoneyIn
        api={{} as ApiClient}
        userId="u1"
        account={account}
        limits={null}
        moving
        onMoveIn={() => {}}
        onClose={() => {}}
        onWithdraw={() => {}}
        onMoved={() => {}}
        onRefusal={() => {}}
      />,
    ),
  );
  await act(async () => {});
}

async function moveIn(amount: string) {
  const input = host.querySelector('input');
  if (!input) throw new Error('no amount field');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, amount);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const button = [...host.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === 'Move into it');
  expect(button, 'the move-in sheet’s Move into it key').toBeDefined();
  if (!button) return;
  await act(async () => button.click());
  await act(async () => {});
}

describe('Post-quantum money-in keeps an unknown send’s key (#13962)', () => {
  it('a press after the room remounts reuses the unknown send’s key', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(1_000);
      await mount();
      await moveIn('5');
      unmount();
      vi.setSystemTime(2_000);
      await mount();
      await moveIn('5');
      expect(venue.sendKeys).toHaveLength(2);
      expect(venue.sendKeys[1]).toBe(venue.sendKeys[0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a definite answer frees the key, so the next send is a new one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(1_000);
      venue.definite = true;
      await mount();
      await moveIn('5');
      unmount();
      vi.setSystemTime(2_000);
      await mount();
      await moveIn('5');
      expect(venue.sendKeys).toHaveLength(2);
      expect(venue.sendKeys[1]).not.toBe(venue.sendKeys[0]);
    } finally {
      vi.useRealTimers();
    }
  });
});
