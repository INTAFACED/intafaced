// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VenueUp } from '../venue-api';
import { SubAccountsPanel } from './SubAccounts';
import { TestVenueProvider } from './venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const ASOF = '2026-12-22T00:00:00Z';
const STATUS = { enabled: true, available: true, venue: { id: 'test', displayName: 'TEST venue' }, test: true } as VenueUp;
const run = vi.fn();
const balances = vi.fn();
const free = (amount: string) =>
  balances.mockResolvedValue({ ok: true, data: { asOf: ASOF, value: [{ asset: 'BTC', free: amount, locked: '0', total: amount }] } });

let page: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(ASOF), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  run.mockReset().mockResolvedValue({
    kind: 'outcome',
    outcome: { definite: true, accepted: true, order: null },
    reused: false,
    clientOrderId: null,
    nonce: '1',
  });
  balances.mockReset();
  free('3');
  page = document.createElement('div');
  document.body.append(page);
  root = createRoot(page);
  act(() =>
    root.render(
      <TestVenueProvider
        api={{ balances }}
        read={(_load: unknown, key: string | null) => ({
          data: key?.startsWith('subs:') ? { asOf: ASOF, value: [{ subAccount: '0xsub', name: 'TEST savings' }] } : null,
          failure: null,
          reload: vi.fn(),
        })}
      >
        <SubAccountsPanel
          owner={OWNER}
          status={STATUS}
          balances={{ asOf: ASOF, value: [{ asset: 'BTC', free: '3', locked: '0', total: '3' }] } as never}
          run={run}
          onMoved={vi.fn()}
        />
      </TestVenueProvider>,
    ),
  );
  const amount = page.querySelector<HTMLInputElement>('input[aria-label="Amount to move"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(amount, '1');
    amount.dispatchEvent(new Event('input', { bubbles: true }));
  });
});
afterEach(() => {
  act(() => root.unmount());
  page.remove();
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const key = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
const press = async (name: string) => {
  await act(async () => key(name).click());
  await pass(10);
};
const line = (name: string) => document.querySelector(`[data-testid="sub-account-review"] [data-line="${name}"]`)?.textContent;

// Catches: coins moved to another account at one press, with neither account nor what stays behind shown first.
it('names the amount, both accounts and what stays, and moves it once, on Confirm', async () => {
  await press('Move to sub-account');
  expect(run).not.toHaveBeenCalled();
  expect(['amount', 'from', 'to', 'left'].map(line)).toEqual(['1 BTC', 'Your main account', 'TEST savings', '2 BTC']);
  await pass(700);
  await act(async () => {
    key('Confirm move').click();
    key('Confirm move').click();
  });
  await pass(10);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'sub_account_transfer', subAccount: '0xsub', asset: 'BTC', amount: '1' });
});

// Catches: a transfer signed for more than is left, or on a balance nobody could read.
it('moves nothing when the balance no longer covers it or cannot be read', async () => {
  await press('Move to sub-account');
  free('0.5');
  await pass(700);
  await press('Confirm move');
  expect(document.body.textContent).toContain('Only 0.5 BTC is free in your main account');
  balances.mockResolvedValue({ ok: false, reason: 'unreachable', message: 'TEST down' });
  await press('Confirm move');
  expect(document.body.textContent).toContain('could not be read, so nothing was sent');
  expect(run).not.toHaveBeenCalled();
});

// Catches: a transfer without an answer called refused, so it is sent a second time.
it('a move with no answer is said to be unknown', async () => {
  run.mockReset().mockRejectedValue(new Error('TEST gone'));
  await press('Move to sub-account');
  await pass(700);
  await press('Confirm move');
  const said = page.querySelector('[data-testid="venue-outcome"]')?.textContent;
  expect(said).toMatch(/^Not known/);
  expect(said).not.toMatch(/refused|nothing was/i);
});
