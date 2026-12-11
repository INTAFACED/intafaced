// @vitest-environment happy-dom
// A new trader's first order is two steps on its review: approve our builder fee, then the order's own Confirm. The
// fee approval's answer is the approval's, never the order's: once the wallet signs it the review says the fee is
// approved and that the order is not sent yet, so nobody reads "The venue accepted it." as an order placed and leaves
// with no position (INTAFACED/intafaced#13368).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderIntent, VenuePreview, VenueUp } from '../venue-api';
import { ReviewDialog } from './VenueReview';
import type { ActionResult, VenueAccount } from './VenueKit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-04T15:40:00Z';
const OWNER = '0x1111111111111111111111111111111111111111';
const BUILDER = '0x2222222222222222222222222222222222222222';

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: { address: BUILDER, feeBps: '1' },
  test: true,
  routes: false,
};

// A TEST limit long whose preview carries our builder fee, so the review asks for the approval first.
const PREVIEW: VenuePreview = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  lock: { asset: 'USDC', amount: '9' },
  role: 'maker',
  venueFee: { known: true, value: { asset: 'USDC', amount: '0.009' } },
  builderFee: { known: true, value: { asset: 'USDC', amount: '0.009' } },
  perpetual: {
    leverageBps: 100_000,
    marginMode: 'isolated',
    initialMargin: { known: true, value: '9' },
    liquidationPrice: { known: false },
  },
};

const INTENT: OrderIntent = {
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'buy',
  type: 'limit',
  amount: '0.001',
  price: '90000',
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: 'review-fee-approval-1',
  builderFee: null,
};

/** The account as the review reads it: only the venue's record of the builder approval, which says none yet. */
const polled = { data: null, failure: null, reload: () => undefined } as const;
const account: VenueAccount = {
  balances: polled,
  openOrders: polled,
  fills: polled,
  positions: polled,
  approval: { data: { asOf: ASOF, venueId: 'hyperliquid', value: '0' }, failure: null, reload: () => undefined },
  reload: vi.fn(),
};

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

async function approveWith(answer: ActionResult) {
  const run = vi.fn(async () => answer);
  root = createRoot(host);
  act(() =>
    root!.render(
      <ReviewDialog
        title="Review your long"
        preview={{ asOf: ASOF, venueId: 'hyperliquid', value: PREVIEW }}
        intent={INTENT}
        status={STATUS}
        account={account}
        owner={OWNER}
        run={run}
        confirmLabel="Open long"
        result={null}
        onConfirm={() => undefined}
        onClose={() => undefined}
      />,
    ),
  );
  const approve = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Approve our builder fee in your wallet');
  if (!approve) throw new Error('the review offers no builder fee approval');
  await act(async () => approve.click());
  expect(run).toHaveBeenCalledWith({ kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '1' }, expect.anything());
  return [...document.querySelectorAll('[data-testid="venue-review"] [data-testid="venue-outcome"]')].map((n) => n.textContent ?? '');
}

describe('the order review after the builder fee approval (#13368)', () => {
  it('says the fee was approved and the order is not sent, never that the venue accepted it', async () => {
    const lines = await approveWith({
      kind: 'outcome',
      outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF },
      reused: false,
      clientOrderId: null,
      nonce: '1',
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Our builder fee is approved.');
    expect(lines[0]).toContain('Your order is not sent: press Open long to send it.');
    expect(lines[0]).not.toContain('The venue accepted it.');
  });

  it('names a refused approval as the approval refused, with the order not sent', async () => {
    const lines = await approveWith({
      kind: 'outcome',
      outcome: {
        definite: true,
        accepted: false,
        refusal: { venueId: 'hyperliquid', code: 'venue.refused', detail: 'TEST refusal' },
        asOf: ASOF,
      },
      reused: false,
      clientOrderId: null,
      nonce: '1',
    });
    expect(lines).toEqual(['The venue refused the builder fee approval: TEST refusal. Your order is not sent.']);
  });

  it('keeps the wallet decline in the words every action uses', async () => {
    const lines = await approveWith({ kind: 'rejected' });
    expect(lines).toEqual(['You cancelled in your wallet. Nothing was signed or sent.']);
  });
});
