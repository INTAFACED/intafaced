import { describe, expect, it } from 'vitest';
import { sourceEntries } from './activity-entries';
import { activityPageCopy } from './activity-page-copy';
import { fillParts, venueLines, walletLines, type SourceLine, type VenueOrderRead } from './activity-sources';
import { moneyCopy } from './copy';

// Catches: ETH that left in the same transaction as a deposit of USDC hidden behind that deposit's one line, or taken for
// where the deposit went (#16783). Both lines have one type.
it('ETH that left with a deposit keeps its own line, and the deposit still says where it went', () => {
  const [me, bridge, relayer] = ['aa', 'b1', 'c1'].map((end) => `0x${end.padStart(40, '0')}`) as [string, string, string];
  const at = '2026-12-22T12:00:00.000Z';
  const usdc = { address: `0x${'d1'.padStart(40, '0')}`, symbol: 'USDC', decimals: 6 };
  const wallet = walletLines(
    [
      {
        hash: '0xD1',
        timestamp: Date.parse(at) / 1000,
        from: me,
        to: bridge,
        status: 'success',
        transfers: [{ token: usdc, from: me, to: bridge, amount: '25000000', direction: 'out' }],
        native: [{ from: me, to: relayer, amount: '1000000000000000', direction: 'out' }],
      },
    ],
    'TEST network',
    { symbol: 'ETH', decimals: 18 },
  );
  const entries = (asset: string) =>
    sourceEntries(
      [
        ...venueLines(
          [],
          [{ depositRef: 'd1', txHash: '0xd1', asset, amount: '25', status: 'credited', confirmations: 1, required: 1, seenAt: at }],
          'TEST venue',
        ),
        ...wallet,
      ],
      { owner: me, orders: [], notes: new Map(), t: activityPageCopy.forLocale('en').t, bank: moneyCopy.forLocale('en').t },
    ).map((entry) => [entry.title, entry.money.amount, entry.money.asset, entry.address]);
  expect(entries('USDC')).toEqual([
    ['Deposit to trading account', '25', 'USDC', bridge],
    ['Sent ETH', '0.001', 'ETH', relayer],
  ]);
  // A deposit of ETH itself is one move, so it stays one line.
  expect(entries('ETH')).toHaveLength(1);
});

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
  const parts = (lines: SourceLine[], o: VenueOrderRead | null) =>
    fillParts(lines, o).map((p) => [p.part, p.up, p.amount, p.asset, p.fill, ...(p.fromHold ? ['from hold'] : [])]);

  it('J-portfolio-03 #1: a perp opening fill is no spot buy: it pays its fee, buys no coin and spends no notional (#15941)', () => {
    const lines = venueLines(
      [{ ...fill('sim-fill-2', 'buy', '1', '0.05'), venueClientOrderId: null, symbol: 'XJRN-PERP', price: '100', positionBefore: '0' }],
      [],
      'TEST venue',
    );
    expect(parts(lines, null)).toEqual([
      ['perp-buy', true, '1', 'XJRN-PERP', 'sim-fill-2'],
      ['fee', false, '0.05', 'USDC', 'sim-fill-2'],
    ]);
  });

  // Catches: a closing perp fill drawn as coin sold and notional got; only this pure read of the parts checks a contract sale moves no coin.
  it('a perp closing fill sells a contract: no coin leaves and no notional comes in (#15941)', () => {
    const lines = venueLines(
      [
        {
          ...fill('c1', 'sell', '1', '0.05'),
          venueClientOrderId: null,
          symbol: 'XJRN-PERP',
          price: '104',
          positionBefore: '1',
          realisedPnl: '4',
        },
      ],
      [],
      'TEST venue',
    );
    expect(parts(lines, null)).toEqual([
      ['perp-sell', false, '1', 'XJRN-PERP', 'c1'],
      ['fee', false, '0.05', 'USDC', 'c1'],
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
      reduceOnly: boolean;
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
      reduceOnly: patch.reduceOnly ?? false,
    },
    placedAt: patch.placedAt ?? '2026-11-24T09:50:00.000Z',
  });

  it('J-portfolio-03 #3: a cancelled perp shows its USDC value; a resting one only what the venue locked; a stop and a target, nothing (#13877, #15333)', () => {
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
        perp(
          orderEntry({
            venueClientOrderId: '0xrest',
            side: 'sell',
            locked: '14.43392',
            lockedAsset: 'USDC-PERP',
            price: '37984',
            amount: '0.0019',
          }),
        ),
        ...['49848', '36844'].map((price) =>
          perp(
            orderEntry({
              venueClientOrderId: `0xexit${price}`,
              side: 'sell',
              locked: '0',
              lockedAsset: 'USDC-PERP',
              price,
              reduceOnly: true,
            }),
          ),
        ),
        perp(orderEntry({ venueClientOrderId: '0xexitgone', side: 'sell', status: 'canceled', locked: '0', reduceOnly: true })),
      ],
      { includeOrders: true },
    );
    expect(lines.map((l) => [l.ref, l.kind, l.amount, l.asset])).toEqual([
      ['0xsell', 'order_cancelled', '43.605', 'USDC'],
      ['0xbuy', 'order_cancelled', '10.3617', 'USDC'],
      ['0xrest', 'order_hold', '14.43392', 'USDC'],
    ]);
  });

  it('never duplicates a partially filled or cancelled-after-fill order as a resting or cancelled-nothing-spent row', () => {
    const lines = venueLines(
      [fill('f1', '0xpart', '0.001')],
      [],
      'TEST venue',
      [],
      [
        orderEntry({ venueClientOrderId: '0xpart', status: 'partially_filled', filled: '0.001', remaining: '0.001', locked: '60' }),
        orderEntry({ venueClientOrderId: '0xpart', status: 'canceled', filled: '0.001', remaining: '0.001', locked: '0' }),
      ],
      { includeOrders: true },
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: 'trade', state: 'completed', ref: 'f1' });
  });
});
