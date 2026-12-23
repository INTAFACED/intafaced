// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BANK_OWN_MOVES_LIST, BANK_OWN_MOVES_RECORD_DEPOSIT } from '@intafaced/contracts/bank-own-moves-procedures';
import { BANK_PAY_YOURSELF_SUMMARY } from '@intafaced/contracts/bank-pay-yourself-procedures';
import { BANK_SPACES_LIST } from '@intafaced/contracts/bank-spaces-list';
import type { VenueUp } from '../venue-api';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../session';
import { TestVenueProvider } from '../venue/venue.testkit';

const OWNER = '0x1111111111111111111111111111111111111111';
const HASH = `0x${'ab'.repeat(32)}`;
const ROUTE = {
  chainId: 84532,
  token: '0x2222222222222222222222222222222222222222',
  tokenDecimals: 6,
  address: '0x3333333333333333333333333333333333333333',
  asset: 'USDC',
};
const MOVE = {
  id: 'move-1',
  direction: 'in' as const,
  assetId: 'USDC',
  amount: '600',
  wallet: OWNER,
  status: 'sent' as const,
  partner: 'TEST partner',
  partnerRef: null,
  partnerFee: null,
  deliveryTx: `0x${'cd'.repeat(32)}`,
  depositTx: null as string | null,
  depositConfirmed: false,
  createdAt: '2026-12-04T00:00:00.000Z',
  sentAt: '2026-12-04T00:00:01.000Z',
  depositAt: null as string | null,
};
const refused = (code: string) => ({ ok: false as const, reason: 'unavailable', message: `refused: ${code}`, code });

const world = vi.hoisted(() => ({
  sends: 0,
  recordRefusals: 0,
  recorded: [] as string[],
  deposits: null as null | { ok: boolean; data?: unknown },
  balances: null as null | { ok: boolean; data?: unknown },
  spaces: [] as unknown[],
  minimum: null as string | null,
}));

function callFor(record: unknown, input: { depositTx?: string }) {
  if (record === BANK_PAY_YOURSELF_SUMMARY) return { ok: true, data: { partnerFee: '0' } };
  if (record === BANK_SPACES_LIST) return { ok: true, data: world.spaces };
  if (record === BANK_OWN_MOVES_LIST)
    return { ok: true, data: [world.recorded.length > 0 && world.recordRefusals === 0 ? { ...MOVE, depositTx: world.recorded[0] } : MOVE] };
  if (record === BANK_OWN_MOVES_RECORD_DEPOSIT) {
    world.recorded.push(input.depositTx!);
    if (world.recordRefusals > 0) {
      world.recordRefusals -= 1;
      return refused('bank.unavailable');
    }
    return { ok: true, data: { ...MOVE, depositTx: input.depositTx, depositAt: '2026-12-04T00:00:02.000Z' } };
  }
  return refused('not.in.this.test');
}

const api = {
  call: vi.fn(async (record: unknown, input: { depositTx?: string }) => callFor(record, input)),
  rest: vi.fn(async (path: string) => {
    if (path === '/venue/status')
      return {
        ok: true,
        data: {
          enabled: true,
          available: true,
          test: true,
          chainId: ROUTE.chainId,
          deposit: { ...ROUTE, minimum: world.minimum, arrivalSeconds: 60 },
        },
      };
    if (path === '/venue/deposits') return world.deposits;
    if (path === '/venue/balances') return world.balances;
    return refused('not.in.this.test');
  }),
};
const venueApi = new Proxy(
  {},
  { get: (_, name) => (name === 'then' ? undefined : async () => (name === 'balances' ? world.balances : refused('venue_down'))) },
);
const STATUS = {
  enabled: true,
  available: true,
  test: true,
  chainId: null,
  venue: { id: 'test-venue', displayName: 'TEST venue simulator', proofLevel: 'simulator' },
  venues: [],
} as Partial<VenueUp> as VenueUp;

vi.mock('./TradingStatement', () => ({ TradingStatement: () => null }));

const testWallet = {
  status: 'connected' as const,
  address: OWNER,
  chainId: 84532,
  guard: null,
  connected: null,
  wallets: [],
  problem: null,
  connect: async () => undefined,
  disconnect: () => undefined,
  switchNetwork: async () => undefined,
  sign: async (request: { kind: string }) => {
    if (request.kind !== 'transaction') return { status: 'failed' as const, message: 'not in this test' };
    world.sends += 1;
    await Promise.resolve();
    return { status: 'sent' as const, hash: HASH };
  },
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { TestWalletProvider } from '../../protocol';
const { TradingAccountSheet } = await import('./TradingAccountSheet');
const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue');

function installLocks() {
  const held = new Set<string>();
  const locks = {
    request: async (name: string, _opts: unknown, run: (lock: { name: string } | null) => unknown) => {
      if (held.has(name)) return run(null);
      held.add(name);
      try {
        return await run({ name });
      } finally {
        held.delete(name);
      }
    },
  };
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
}

let tabs: { host: HTMLDivElement; root: Root }[];
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  installLocks();
  world.sends = 0;
  world.recordRefusals = 0;
  world.recorded = [];
  world.spaces = [];
  world.minimum = null;
  world.deposits = { ok: true, data: { venueId: 'test-venue', asOf: '2026-12-04T00:00:00.000Z', value: [] } };
  world.balances = { ok: true, data: { venueId: 'test-venue', asOf: '2026-12-04T00:00:00.000Z', value: recorded.balances } };
  tabs = [];
});
afterEach(() => {
  for (const tab of tabs) {
    act(() => tab.root.unmount());
    tab.host.remove();
  }
  vi.useRealTimers();
});

async function openTab() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  tabs.push({ host, root });
  await act(async () =>
    root.render(
      <TestWalletProvider value={testWallet}>
        <TestVenueProvider api={venueApi} owner={OWNER} actions={{ run: vi.fn() }}>
          <TestSessionProvider value={{ api, userId: 'u-1' }}>
            <TradingAccountSheet status={STATUS} onClose={() => {}} />
          </TestSessionProvider>
        </TestVenueProvider>
      </TestWalletProvider>,
    ),
  );
  await advance(10);
  return host;
}
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const finish = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLButtonElement>('[data-testid="move-in"] button')].find((b) =>
    /^(Deposit to|Record it)/.test(b.textContent ?? ''),
  );

describe('the move in: one deposit per move', () => {
  it('svc-bank fails to record the deposit: pressed again, the wallet is not asked again and the same hash is recorded', async () => {
    world.recordRefusals = 3;
    const tab = await openTab();
    await act(async () => finish(tab)!.click());
    await advance(10_000);
    expect(world.sends).toBe(1);
    const again = finish(tab);
    expect(again, 'the room offers to finish the move again').toBeTruthy();
    await act(async () => again!.click());
    await advance(10_000);
    expect(world.sends, 'the wallet is asked for one transfer').toBe(1);
    expect(world.recorded.length).toBeGreaterThanOrEqual(2);
    expect(new Set(world.recorded)).toEqual(new Set([HASH]));
  });

  it('two tabs press it: the wallet is asked once', async () => {
    const first = await openTab();
    const second = await openTab();
    await act(async () => {
      finish(first)!.click();
      finish(second)!.click();
    });
    await advance(10_000);
    expect(world.sends).toBe(1);
  });
});

describe('the move in: "credited" only from the venue', () => {
  it('the venue can’t be read: the move never reads credited', async () => {
    world.deposits = refused('venue_down');
    world.balances = refused('venue_down');
    const tab = await openTab();
    await act(async () => finish(tab)!.click());
    await advance(130_000);
    const said = tab.querySelector('[data-testid="move-in"]')!.textContent ?? '';
    expect(said).not.toMatch(/credited/);
    expect(said).toContain('Sent 600.00 USDC to TEST venue simulator, waiting for it to credit it.');
  });
});

const held = (assetId: string, balance: string) => ({
  id: `space-${assetId}`,
  assetId,
  kind: 'primary',
  name: 'Main',
  balance,
  ledgerAccount: null,
  heldAt: {
    label: 'TEST partner bank',
    asOf: '2026-12-04T00:00:00.000Z',
    figure: {
      state: 'known',
      source: 'TEST partner bank',
      amount: balance,
      asOf: '2026-12-04T00:00:00.000Z',
      staleAfterMs: 60_000,
      reason: null,
    },
  },
});

async function review(host: HTMLElement, amount: string) {
  const field = host.querySelector<HTMLInputElement>('[data-testid="move-in"] input[name="move-amount"]')!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(field, amount);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const button = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="move-in"] button')].find(
    (b) => b.textContent === 'Review move',
  )!;
  await act(async () => button.click());
  await advance(10);
}

describe('what the move costs and the least the venue credits (#16244)', () => {
  // Catches: the review asking for the second factor with no fee, time or minimum; nothing typed links the review to the terms.

  // Catches: a move the venue would never credit, so the money is lost; the amount is valid to every type and to the bank.
  it('an amount under the minimum is refused at Review, and the minimum itself goes on', async () => {
    world.spaces = [held('USDC', '1000')];
    world.minimum = '5';
    const tab = await openTab();
    await review(tab, '4.999999');
    expect(tab.querySelector('[data-testid="move-refusal"] [data-refusal-body]')?.textContent).toBe(
      'TEST venue simulator credits no deposit under 5 USDC, so 4.999999 USDC cannot move. Nothing was sent.',
    );
    expect(tab.querySelector('[data-testid="move-review"]')).toBeNull();
    await review(tab, '5');
    expect(tab.querySelector('[data-testid="move-review"]')).not.toBeNull();
  });

  // Catches: finishing a move already in the wallet when the venue's minimum is above it: the review's check never runs there.
  it('a move already in the wallet and under the minimum stays there: the wallet is not asked', async () => {
    const tab = await openTab();
    const button = finish(tab)!;
    world.minimum = '601';
    await act(async () => button.click());
    await advance(10_000);
    expect(world.sends).toBe(0);
    expect(tab.querySelector('[data-testid="move-refusal"] [data-refusal-body]')?.textContent).toContain('stays in your wallet');
  });
});
