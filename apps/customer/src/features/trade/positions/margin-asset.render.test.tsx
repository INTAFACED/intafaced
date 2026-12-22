// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { venueSubAccountAssetSchema } from '@intafaced/contracts/trade-venue-door';
import { TestPolledProvider } from '../../protocol';
import { TestVenueProvider } from '../venue/venue.testkit';
import { SubAccounts } from './AllVenuesPositions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AS_OF = '2026-12-07T10:00:00.000Z';
const SUB = '0x00000000000000000000000000000000000000a1';
const balance = (asset: string, free: string) => ({ asset, free, locked: '0', total: free });
const MAIN = [balance('USDC', '900'), balance('USDC-PERP', '250.5')];
const ON_SUB = [balance('USDC', '40'), balance('USDC-PERP', '12.25')];

const answers: Record<string, unknown> = {
  subs: [{ subAccount: SUB, name: 'TEST desk two' }],
  'main-b': MAIN,
  'sub-b': ON_SUB,
};
const readOf = (key: string) => {
  const value = answers[key.split(':')[0]!] ?? [];
  return { data: { asOf: AS_OF, value }, failure: null, reload: () => undefined, live: false };
};

const api = { balances: async () => ({ ok: true, data: { asOf: AS_OF, value: MAIN } }) };

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(AS_OF) }));
afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const VENUE = {
  id: 'hyperliquid-testnet',
  name: 'TEST venue',
  down: null,
  modes: ['one_way'],
  moves: false,
  marginAsset: venueSubAccountAssetSchema.parse('USDC-PERP'),
} as const;

function draw(run: Parameters<typeof SubAccounts>[0]['run']): HTMLElement {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <TestPolledProvider value={(_load, key) => readOf(key) as never}>
        <TestVenueProvider api={api}>
          <SubAccounts owner="0xowner" venue={VENUE} mainRows={[]} marketOf={() => null as never} run={run} onDone={() => undefined} />
        </TestVenueProvider>
      </TestPolledProvider>,
    ),
  );
  return host;
}

it('J-derivatives-05 #7: the margin move sends the venue’s own margin asset, not spot USDC', async () => {
  const run = vi.fn<Parameters<typeof SubAccounts>[0]['run']>(async () => ({ ok: true, outcome: { status: 'accepted' } }) as never);
  const el = draw(run);
  const amount = el.querySelector('[data-testid="positions-move-margin"] input') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(amount, '10');
    amount.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const button = [...el.querySelectorAll('[data-testid="positions-move-margin"] button')].find((b) => b.textContent === 'Move margin')!;
  await act(async () => {
    (button as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(document.querySelector('[data-testid="sub-account-review"] [data-line="left"]')?.textContent).toBe('240.5 USDC-PERP');
  expect(run).not.toHaveBeenCalled();
  await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
  await act(async () => {
    [...document.querySelectorAll('button')].find((b) => b.textContent === 'Confirm move')!.click();
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0]![0]).toMatchObject({
    kind: 'sub_account_transfer',
    subAccount: SUB,
    direction: 'into_sub_account',
    asset: 'USDC-PERP',
    amount: '10',
  });
});

it('J-derivatives-05 #7: main-free and sub-free show the venue’s margin balance, not the spot USDC beside it', () => {
  const el = draw(vi.fn());
  expect(el.querySelector('[data-value="main-free"]')?.textContent).toBe('250.5');
  expect(el.querySelector('[data-value="sub-free"]')?.textContent).toBe('12.25');
});
