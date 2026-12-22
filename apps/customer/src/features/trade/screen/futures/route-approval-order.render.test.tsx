// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../../../session';
import type { OrderIntent, RoutePreview, VenuePreview, VenueUp } from '../../venue-api';
import type { Checklist } from './pre-trade-checklist';
import type { ActionResult, RunAction } from '../../venue/VenueKit';
import { RoutedReview } from './VenueRoutes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(x: Partial<T>): T => x as T;

const STATUS = partial<VenueUp>({
  enabled: true,
  available: true,
  test: true,
  venue: { id: 'venue-a', displayName: 'TEST Venue A', proofLevel: 'partner-sandbox' },
  builder: { address: '0x1111111111111111111111111111111111111111', feeBps: '5' },
});

const PREVIEW = partial<VenuePreview>({
  venueFee: { known: true, value: { amount: '2', asset: 'USDC' } },
  builderFee: { known: true, value: { amount: '3', asset: 'USDC' } },
  perpetual: partial<NonNullable<VenuePreview['perpetual']>>({ leverageBps: 100000 }),
});

const ROUTE = partial<RoutePreview>({
  symbol: 'BTC-PERP',
  side: 'buy',
  amount: '0.1',
  quoteAsset: 'USDC',
  chosen: partial<NonNullable<RoutePreview['chosen']>>({
    venueId: 'venue-b',
    displayName: 'TEST Venue B',
    test: true,
    cost: {
      venueId: 'venue-b',
      fillsNow: '0.1',
      averagePrice: '100000',
      fillsWhole: true,
      notional: '10000',
      knownFees: '5',
      total: '10005',
      unknownFees: [],
    },
    preview: {
      venueId: 'venue-b',
      asOf: '2026-12-13T10:00:00.000Z',
      value: PREVIEW,
    },
  }),
  others: [
    partial<RoutePreview['others'][number]>({
      venueId: 'venue-a',
      displayName: 'TEST Venue A',
      fillsNow: '0.1',
      total: '10010',
    }),
  ],
  excluded: [],
});

const INTENT: OrderIntent = {
  kind: 'place_order',
  symbol: 'BTC-PERP',
  side: 'buy',
  type: 'limit',
  amount: '0.1',
  price: '100000',
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: 'order:test:1',
  builderFee: null,
};

const NO_CHECKLIST: Checklist = { on: false, items: [] };

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T10:00:00.000Z'));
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function open(rest: (path: string) => Promise<unknown>, run: RunAction) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => {
    mounted.render(
      <TestSessionProvider
        value={{
          session: { userId: '00000000-0000-4000-8000-000000000001' },
          api: { rest, query: vi.fn(), mutate: vi.fn(), call: vi.fn(), plain: vi.fn(), canWrite: () => true },
        }}
      >
        <RoutedReview
          title="Review order"
          route={ROUTE}
          intent={INTENT}
          tick="0.1"
          status={STATUS}
          owner="0x2222222222222222222222222222222222222222"
          run={run}
          resend={vi.fn()}
          confirmLabel="Open long"
          checklist={NO_CHECKLIST}
          onSent={vi.fn()}
          onClose={() => mounted.render(null)}
        />
      </TestSessionProvider>,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
}
const press = (name: string) =>
  act(async () => {
    [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!.click();
  });

describe('RoutedReview builder-fee approval placement', () => {
  // Catches: rendering the builder-fee approval dialog below the full route details list inside Sheet, pushing its second paragraph and buttons off the bottom of the 720px viewport so the end picture is clipped; types, lint, and selector-presence tests miss DOM order.
  it('places the builder-fee approval dialog above the route details list so it is never cut off at the bottom of the sheet', async () => {
    const rest = vi.fn(async (path: string) => {
      if (path.includes('/builder-fee-approval'))
        return { ok: true as const, data: { value: '0', asOf: '2026-12-13T10:00:00.000Z', test: true } };
      return { ok: true as const, data: {} };
    });
    await open(rest, vi.fn());

    const openLong = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Open long');
    expect(openLong).toBeTruthy();
    await act(async () => {
      openLong!.click();
    });

    const approval = host.querySelector('[data-testid="venue-route-approval"]');
    const details = host.querySelector('[data-testid="venue-route-review"] dl.lt-kv');
    expect(approval).not.toBeNull();
    expect(details).not.toBeNull();
    expect(approval!.querySelector('[data-line="approval-public"]')).not.toBeNull();
    expect(approval!.compareDocumentPosition(details!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // Catches: an order that goes out although its trader closed the review while the wallet asked about the fee; the approval's answer is a valid one.
  it('a fee approved after the review was closed sends no order', async () => {
    const rest = async () => ({ ok: true as const, data: { value: '0', asOf: '2026-12-13T10:00:00.000Z', test: true } });
    let approve!: (answer: ActionResult) => void;
    const run = vi.fn<RunAction>(() => new Promise((resolve) => (approve = resolve)));
    await open(rest, run);
    await press('Open long');
    await press('Approve in wallet');
    await press('Close');
    expect(host.querySelector('[data-testid="venue-route-review"]')).toBeNull();
    await act(async () => approve({ kind: 'outcome', outcome: { accepted: true } } as ActionResult));
    expect(run.mock.calls.map(([sent]) => sent.kind)).toEqual(['approve_builder_fee']);
  });
});
