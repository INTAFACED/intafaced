// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenuePosition } from '../../venue-api';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { useCrossAvailable } from './use-cross-available';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MARKET: Pick<VenueMarket, 'marginModes' | 'listedBy'> = { marginModes: ['cross', 'isolated'], listedBy: { known: false } };
const held = (size: string): Pick<VenuePosition, 'symbol' | 'side' | 'size'>[] => [{ symbol: 'BTC-PERP', side: 'long', size }];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const FREE_BY_HELD: Record<string, string> = { '0.1': '9000', '0.3': '8700' };

function Free({ heldNow }: { heldNow: ReturnType<typeof held> }) {
  return <output>{useCrossAvailable(MARKET, { owner: '0x1', venueId: 'test', heldNow }).free}</output>;
}

function show(size: string) {
  act(() =>
    root.render(
      <TestVenueProvider
        owner="0x1"
        api={{}}
        read={(_load: unknown, key: string) => {
          const free = Object.entries(FREE_BY_HELD).find(([one]) => key.endsWith(`:${one}`))?.[1];
          return {
            data: free ? { asOf: '2026-11-25T00:00:00Z', value: { crossAvailable: { known: true, value: free } } } : null,
            failure: null,
            reload: vi.fn(),
          };
        }}
      >
        <Free heldNow={held(size)} />
      </TestVenueProvider>,
    ),
  );
}

describe('the free margin behind a cross estimate', () => {
  // Catches: the minute-old free margin of before a fill beside the position of after it, which counts that position's margin twice and moves the ticket's liquidation price about 1 % away from the review's; both reads type-check alone.
  it('is read again as soon as what the account holds changes', () => {
    show('0.1');
    expect(host.textContent).toBe('9000');
    show('0.3');
    expect(host.textContent).toBe('8700');
  });
});
