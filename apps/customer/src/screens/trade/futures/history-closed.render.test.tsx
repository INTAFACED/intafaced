// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueFill, VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import type { VenueAccount } from '../../../features/trade/venue/VenueKit';
import { Blotter } from './VenueBlotter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    useVenueApi: () => ({ settlements: () => Promise.resolve({ ok: true, data: { asOf: '2026-12-01T00:00:00.000Z', value: [] } }) }),
  };
});

const OWNER = '0x1111111111111111111111111111111111111111';
const market = { symbol: 'ETH-PERP', tickSize: '0.1', lotSize: '0.001', baseAsset: 'ETH' } as VenueMarket;
const status = { venue: { displayName: 'TEST venue' }, test: true } as VenueUp;

let n = 0;
const fill = (over: Partial<VenueFill>): VenueFill => ({
  fillId: `f-${++n}`,
  venueClientOrderId: null,
  symbol: 'ETH-PERP',
  side: 'buy',
  price: '3000',
  amount: '0.053',
  role: 'taker',
  venueFee: '0.0715',
  builderFee: '0.0079',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: '2026-11-30T10:00:00.000Z',
  ...over,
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

async function openHistory(fills: VenueFill[], desk?: { onTrade: () => void }) {
  const account: VenueAccount = {
    balances: read([]),
    openOrders: read([]),
    fills: read(fills),
    positions: read([]),
    approval: read('0'),
    reload: () => {},
  };
  await act(async () =>
    root.render(
      <Blotter
        status={status}
        market={market}
        perps={[market]}
        owner={OWNER}
        account={account}
        run={() => Promise.resolve({ kind: 'rejected' })}
        onBreakeven={() => {}}
        breakevenBusy={false}
        breakevenNote={() => null}
        desk={desk}
      />,
    ),
  );
  const history = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'History')!;
  await act(async () => void history.click());
}

describe('History on the perp desk (J-derivatives-01 #11)', () => {
  it.each([
    ['the blotter', undefined],
    ['the new perp desk', { onTrade: () => {} }],
  ])('%s keeps the closed position at its own fees while a new position on the same market is open', async (_, desk) => {
    // Open 0.053 long, close 40% and then the rest, then open a new 0.053 long, as the desk walk did.
    const fills = [
      fill({ side: 'buy', venueFee: '0.0715', builderFee: '0.0079', filledAt: '2026-11-30T10:00:00.000Z' }),
      fill({
        side: 'sell',
        amount: '0.021',
        venueFee: '0.0286',
        builderFee: '0.0032',
        realisedPnl: '-0.042',
        filledAt: '2026-11-30T10:01:00.000Z',
      }),
      fill({
        side: 'sell',
        amount: '0.032',
        venueFee: '0.043',
        builderFee: '0.0048',
        realisedPnl: '-0.064',
        filledAt: '2026-11-30T10:02:00.000Z',
      }),
      fill({ side: 'buy', venueFee: '0.07157385', builderFee: '0.00795265', filledAt: '2026-11-30T10:05:00.000Z' }),
    ].reverse();
    await openHistory(fills, desk);

    const rows = [...document.body.querySelectorAll('[data-testid="venue-history"] tr[data-closed="ETH-PERP"]')];
    expect(rows).toHaveLength(1);
    const cell = (name: string) => rows[0]!.querySelector(`[data-cell="${name}"]`)!.textContent;
    expect(cell('realised')).toBe('-0.106');
    expect(cell('venue-fees')).toBe('0.1431');
    expect(cell('builder-fees')).toBe('0.0159');
  });

  it('lists the newest trade first, a dash for a trade that only opens a position, and each trade’s plain time (#13539)', async () => {
    // As the venue answers: oldest first, two of them in the same moment.
    await openHistory(
      [
        fill({ fillId: 'open' }),
        fill({ fillId: 'close-1', side: 'sell', realisedPnl: '-0.042', filledAt: '2026-11-30T10:01:00.000Z' }),
        fill({ fillId: 'close-2', side: 'sell', realisedPnl: '0', filledAt: '2026-11-30T10:01:00.000Z' }),
      ],
      { onTrade: () => {} },
    );
    const rows = [...document.body.querySelectorAll('[data-testid="venue-fills"] tr[data-fill]')];
    expect(rows.map((r) => [r.getAttribute('data-fill'), r.querySelector('[data-cell="realised"]')!.textContent])).toEqual([
      ['close-2', '0'],
      ['close-1', '-0.042'],
      ['open', '—'],
    ]);
    for (const row of rows) expect(row.textContent).toMatch(/30 Nov 2026, \d{2}:\d{2}:\d{2}/);
    for (const row of rows) expect(row.textContent).not.toContain('As of');
  });
});
