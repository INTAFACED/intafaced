// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL_EMBEDDED_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import type { ApiClient } from '../../../shared/api';
import { PqMoneyIn } from './PqMoneyIn';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = `0x${'a'.repeat(40)}`;
const PQ = `0x${'b'.repeat(40)}`;
const venue = {
  sendKeys: [] as string[],
  definite: false,
  away: false,
};

vi.mock('../embedded-wallet/provider-client', () => ({ embeddedWalletClient: () => ({ signTypedData: vi.fn() }) }));

const testApi: ApiClient = Object.assign({} as ApiClient, {
  call: async (record: { path: string }) => {
    if (record.path === PROTOCOL_EMBEDDED_WALLET_STATUS.path)
      return { ok: true, data: { provider: 'TEST', wallet: { address: OWNER, providerWalletId: 'w1' } } };
    throw new Error(`unexpected ${record.path}`);
  },
  rest: async (path: string, _schema: unknown, opts?: { body?: unknown }) => {
    if (path === '/venue/status') return { ok: true, data: { enabled: true, available: true, test: true, venue: { id: 'TEST-venue' } } };
    if (path === '/venue/prepare') {
      const ask = opts?.body as { intent: { sendKey: string } };
      venue.sendKeys.push(ask.intent.sendKey);
      if (venue.away) return { ok: false, reason: 'error', code: 'edge.not_sent', message: 'TEST not sent' };
      return { ok: true, data: { signed: true, actionKey: `action:${ask.intent.sendKey}`, prepared: { digest: '0x01' } } };
    }
    if (path === '/venue/submit')
      return { ok: true, data: { outcome: venue.definite ? { definite: true, accepted: true } : { definite: false } } };
    if (path === '/venue/agents') return { ok: true, data: { value: [] } };
    if (path === '/venue/balances' || path === '/venue/arrivals')
      return { ok: true, data: { asOf: '2026-12-01T10:00:00.000Z', value: [] } };
    throw new Error(`unexpected ${path}`);
  },
});

const account = { address: PQ } as ProtocolPqAccount;
let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  localStorage.clear();
  venue.sendKeys = [];
  venue.definite = false;
  venue.away = false;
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
        api={testApi}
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

  // Catches: a second try that went nowhere taken as the end of the first, so the third press sends the money again (#17295).
  it('a second press that was never sent keeps the unknown send’s key', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (const [at, away] of [
        [1_000, false],
        [2_000, true],
        [3_000, false],
      ] as const) {
        vi.setSystemTime(at);
        venue.away = away;
        await mount();
        await moveIn('5');
        unmount();
      }
      expect(venue.sendKeys).toHaveLength(3);
      expect(new Set(venue.sendKeys).size).toBe(1);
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
