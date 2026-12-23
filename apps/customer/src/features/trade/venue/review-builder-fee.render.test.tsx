// @vitest-environment happy-dom
// A perpetual immediate-or-cancel order priced too far away to fill pays no builder fee because nothing fills, not
// because it is a spot buy; it still carries the fee, so the venue still needs the approval before it takes the order.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../../session';
import type { OrderIntent, VenuePreview, VenueUp } from '../venue-api';
import type { VenueAccount } from './VenueKit';
import { ReviewDialog } from './VenueReview';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: { address: '0x116d8f7751e72306d499dd61ae826e46a726c632', feeBps: '0.5' },
  test: true,
  routes: false,
};

const INTENT: OrderIntent = {
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'buy',
  type: 'limit',
  amount: '0.01',
  price: '500',
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: 'order:tester:eth-perp:far',
  builderFee: null,
};

const FAR_IOC: VenuePreview = {
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  lock: { asset: 'USDC', amount: '1' },
  role: 'taker',
  venueFee: { known: true, value: { asset: 'USDC', amount: '0' } },
  builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
  builderFeeBps: '0.5',
  fill: { known: false },
  perpetual: {
    leverageBps: 50_000,
    marginMode: 'isolated',
    initialMargin: { known: true, value: '1' },
    liquidationPrice: { known: false },
  },
};

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function review(value: VenuePreview, approved: string) {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const run = vi.fn(async () => ({ kind: 'wallet_failed', message: 'declined' }) as never);
  const onConfirm = vi.fn();
  const unread = { data: null, failure: null, reload: vi.fn() };
  const account: VenueAccount = {
    balances: unread,
    positions: unread,
    openOrders: unread,
    fills: unread,
    approval: { data: { venueId: 'test-venue', asOf: '2026-12-04T00:00:00Z', value: approved }, failure: null, reload: vi.fn() },
    reload: vi.fn(),
  };
  act(() =>
    root!.render(
      <TestSessionProvider>
        <ReviewDialog
          title="Review: open long"
          preview={{ venueId: 'test-venue', asOf: '2026-12-04T00:00:00Z', value }}
          intent={INTENT}
          status={STATUS}
          account={account}
          owner="0x1111111111111111111111111111111111111111"
          run={run}
          confirmLabel="Open long"
          result={null}
          onConfirm={onConfirm}
          onClose={vi.fn()}
        />
      </TestSessionProvider>,
    ),
  );
  const sheet = document.querySelector<HTMLElement>('[data-testid="venue-review"]')!;
  const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open long')!;
  return { sheet, confirm, run, onConfirm, line: (name: string) => sheet.querySelector(`[data-line="${name}"]`)?.textContent?.trim() };
}

it('a perp immediate-or-cancel order that can’t fill says so, and never mentions spot', () => {
  const { sheet, confirm, line } = review(FAR_IOC, '0.5');
  expect(line('builder-fee')).toBe('None: at this price the order would fill nothing now');
  expect(sheet.textContent).not.toMatch(/spot/i);
  expect(line('builder-approval')).toBe('Signed, up to 0.5 bps');
  expect(confirm.disabled).toBe(false);
});

it('still asks for the builder approval the venue needs before it takes that order: declined, no order is sent', async () => {
  const { confirm, line, run, onConfirm } = review(FAR_IOC, '0');
  expect(line('builder-approval')).toMatch(/^Not signed/);
  await act(async () => confirm.click());
  expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'approve_builder_fee' }), expect.anything());
  expect(onConfirm).not.toHaveBeenCalled();
});

it('a fully discounted fee reads zero, not "fills nothing"', () => {
  const { line } = review({ ...FAR_IOC, feeDiscount: { source: 'rank', bps: 10_000 } }, '0.5');
  expect(line('builder-fee')).toBe('0 USDC');
});
