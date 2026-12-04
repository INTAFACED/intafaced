// @vitest-environment happy-dom
// A liquidation price the venue or the calculator works out ("42428.2818565401") shows at its own market's
// digits, and the return on margin at two decimals.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import type { VenueMarket, VenuePosition, VenueUp } from '../../../features/trade/venue-api';
import type { VenueAccount } from '../../../features/trade/venue/VenueKit';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { DeskViewProvider } from './desk-view';
import { Blotter } from './VenueBlotter';
import { VenueCalculator } from './VenueCalculator';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: null }) }));

const status = { venue: { displayName: 'TEST venue' }, test: true } as VenueUp;

let owner: string;
let ETH: VenueMarket;
let BTC: VenueMarket;
let position: VenuePosition;
beforeAll(async () => {
  const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  owner = venue.owner;
  ETH = {
    ...venue.markets.find((m) => m.symbol === 'ETH-PERP')!,
    marginTiers: { known: false },
    maintenanceMarginRate: { known: true, value: '0' },
  };
  BTC = venue.markets.find((m) => m.symbol === 'BTC-PERP')!;
  position = {
    ...venue.positions[0]!,
    symbol: 'BTC-PERP',
    entryPrice: '52343.1428',
    markPrice: '52446',
    liquidationPrice: { known: true, value: '42428.2818565401' },
  };
});

const read = <T,>(value: T) => ({
  data: { venueId: 'test-venue', asOf: '2026-12-01T00:00:00.000Z', value },
  failure: null,
  reload: () => {},
});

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

describe('Positions', () => {
  const draw = async (hideBalances: boolean, desk?: { onTrade: () => void }) => {
    const account: VenueAccount = {
      balances: read([]),
      openOrders: read([]),
      fills: read([]),
      positions: read([position]),
      approval: read('0'),
      reload: () => {},
    };
    await act(async () =>
      root.render(
        <DeskViewProvider value={{ hideBalances }}>
          {/* The desk shows ETH: the BTC row still takes BTC's digits. */}
          <Blotter
            status={status}
            market={ETH}
            perps={[ETH, BTC]}
            owner={owner}
            account={account}
            run={() => Promise.resolve({ kind: 'rejected' })}
            onBreakeven={() => {}}
            breakevenBusy={false}
            desk={desk}
          />
        </DeskViewProvider>,
      ),
    );
    return (name: string) => host.querySelector(`tr[data-symbol="BTC-PERP"] [data-cell="${name}"]`)!;
  };

  it.each([
    ['the blotter', undefined],
    ['the new perp desk', { onTrade: () => {} }],
  ])("%s shows each price at its market's digits, the venue's exact figure in the title", async (_, desk) => {
    const cell = await draw(false, desk);
    expect(cell('liquidation').textContent).toBe('42428.3');
    expect(cell('liquidation').querySelector('[title]')?.getAttribute('title')).toBe('42428.2818565401');
    expect(cell('entry').textContent).toBe('52343.1');
    expect(cell('mark').textContent).toBe('52446');
  });

  it('keeps the exact price out of the markup while balances are hidden', async () => {
    const cell = await draw(true);
    expect(cell('liquidation').textContent).toBe(HIDDEN_MASK);
    expect(host.innerHTML).not.toContain('42428');
    expect(host.innerHTML).not.toContain('52343');
  });
});

describe('Calculator', () => {
  const calculate = async (fields: Record<string, string>) => {
    await act(async () => root.render(<VenueCalculator market={ETH} venueName="TEST venue" builderFeeBps={null} test />));
    for (const [label, value] of Object.entries(fields)) {
      const input = [...host.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))!.control as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const rows = [...host.querySelectorAll('[data-slot="key-value-row"]')];
    return (label: string) => rows.find((r) => r.querySelector('dt')?.textContent === label)?.querySelector('dd')?.textContent;
  };

  it("shows the liquidation price at the market's digits", async () => {
    // 3899.5 at 17x is a long fraction: 3670.117647058823529411.
    const value = await calculate({ Size: '0.1', 'Entry price': '3899.5', Leverage: '17' });
    expect(value('Liquidation price')).toBe('3,670.12 USDC');
  });

  it('shows the return on margin at two decimals', async () => {
    // 40 on a margin of 156: 25.641025641025641025%.
    const value = await calculate({ Size: '0.1', 'Entry price': '1560', 'Exit price': '1600', Leverage: '10' });
    expect(value('Return on margin')).toBe('25.64%');
  });
});
