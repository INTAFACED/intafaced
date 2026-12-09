import { describe, expect, it } from 'vitest';
import { fillParts, venueLines, type SourceLine, type VenueOrderRead } from './activity-sources';

describe('fillParts', () => {
  const fill = (fillId: string, side: 'buy' | 'sell', amount: string, venueFee = '0') => ({
    fillId,
    venueClientOrderId: '0xorder',
    symbol: 'BTC-USDC',
    side,
    price: '60000',
    amount,
    venueFee,
    builderFee: '0',
    feeAsset: 'USDC',
    filledAt: '2026-11-14T00:00:00.000Z',
  });
  const order = (patch: Partial<VenueOrderRead>): VenueOrderRead => ({
    side: 'buy',
    price: '60000',
    amount: '0.002',
    remaining: '0.001',
    status: 'partially_filled',
    locked: '60',
    lockedAsset: 'USDC',
    ...patch,
  });
  const parts = (lines: SourceLine[], o: VenueOrderRead | null) =>
    fillParts(lines, o).map((p) => [p.part, p.up, p.amount, p.asset, p.fill, ...(p.fromHold ? ['from hold'] : [])]);

  it('J-portfolio-03 #3: a perp sell holds USDC collateral, so its hold and release are its value in USDC, never its BTC size (#13877)', () => {
    const lines = venueLines([{ ...fill('f1', 'sell', '0.001'), symbol: 'BTC-PERP' }], [], 'TEST venue');
    expect(parts(lines, order({ side: 'sell', status: 'canceled', locked: '0', lockedAsset: 'USDC' }))).toEqual([
      ['sold', false, '0.001', 'BTC', 'f1'],
      ['got', true, '60', 'USDC', 'f1'],
      ['held', false, '120', 'USDC', null],
      ['released', true, '60', 'USDC', null],
    ]);
  });
});

describe('venueLines with includeOrders (J-portfolio-03 #3)', () => {
  const fill = (
    fillId: string,
    venueClientOrderId: string | null,
    amount: string,
    price = '60000',
    filledAt = '2026-11-24T10:00:00.000Z',
  ) => ({
    fillId,
    venueClientOrderId,
    symbol: 'BTC-USDC',
    side: 'buy' as const,
    price,
    amount,
    venueFee: '0.03',
    builderFee: '0.01',
    feeAsset: 'USDC',
    filledAt,
  });

  const orderEntry = (
    patch: Partial<{
      venueClientOrderId: string | null;
      side: 'buy' | 'sell';
      price: string;
      amount: string;
      filled: string;
      remaining: string;
      status: string;
      locked: string;
      lockedAsset: string;
      placedAt: string;
    }> = {},
  ) => ({
    order: {
      venueClientOrderId: patch.venueClientOrderId ?? '0xopen',
      symbol: 'BTC-USDC',
      side: patch.side ?? 'buy',
      price: patch.price ?? '59000',
      amount: patch.amount ?? '0.001',
      filled: patch.filled ?? '0',
      remaining: patch.remaining ?? '0.001',
      status: patch.status ?? 'open',
      locked: patch.locked ?? '59',
      lockedAsset: patch.lockedAsset ?? 'USDC',
    },
    placedAt: patch.placedAt ?? '2026-11-24T09:50:00.000Z',
  });

  it('J-portfolio-03 #3: a cancelled or resting perp sell shows its USDC value in USDC, never its BTC size labelled USDC (#13877)', () => {
    const perp = (entry: ReturnType<typeof orderEntry>) => ({ ...entry, order: { ...entry.order, symbol: 'BTC-PERP' } });
    const lines = venueLines(
      [],
      [],
      'TEST venue',
      [],
      [
        perp(
          orderEntry({ venueClientOrderId: '0xsell', side: 'sell', status: 'canceled', locked: '0', price: '38250', amount: '0.00114' }),
        ),
        perp(orderEntry({ venueClientOrderId: '0xbuy', side: 'buy', status: 'canceled', locked: '0', price: '34539', amount: '0.0003' })),
        perp(orderEntry({ venueClientOrderId: '0xrest', side: 'sell', status: 'open', locked: '0', price: '37984', amount: '0.0019' })),
      ],
      { includeOrders: true },
    );
    expect(lines.map((l) => [l.ref, l.kind, l.amount, l.asset])).toEqual([
      ['0xsell', 'order_cancelled', '43.605', 'USDC'],
      ['0xbuy', 'order_cancelled', '10.3617', 'USDC'],
      ['0xrest', 'order_hold', '72.1696', 'USDC'],
    ]);
  });

  it('a cancelled spot sell still shows the BTC it held, in BTC', () => {
    const [line] = venueLines(
      [],
      [],
      'TEST venue',
      [],
      [orderEntry({ venueClientOrderId: '0xspot', side: 'sell', status: 'canceled', locked: '0', lockedAsset: 'BTC', amount: '0.002' })],
      { includeOrders: true },
    );
    expect([line?.amount, line?.asset]).toEqual(['0.002', 'BTC']);
  });
});
