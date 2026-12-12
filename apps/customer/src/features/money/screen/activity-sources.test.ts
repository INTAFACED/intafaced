import { describe, expect, it } from 'vitest';
import { fillParts, typeOf, venueActivityRead, venueLines, type SourceLine, type VenueOrderRead } from './activity-sources';

describe('venueLines', () => {
  it('a fill is one trade line with what was paid and the fee, as the venue records them', () => {
    const [line] = venueLines(
      [
        {
          fillId: 'f1',
          symbol: 'BTC-USDC',
          side: 'buy',
          price: '60000',
          amount: '0.001',
          venueFee: '0.03',
          builderFee: '0.012',
          feeAsset: 'USDC',
          filledAt: '2026-11-14T00:00:00.000Z',
        },
      ],
      [],
      'TEST venue',
    );
    expect(line).toMatchObject({
      source: 'venue',
      kind: 'trade',
      direction: 'in',
      asset: 'BTC',
      amount: '0.001',
      ref: 'f1',
      state: 'completed',
    });
    expect(line!.detail).toEqual({
      kind: 'trade',
      side: 'buy',
      order: null,
      convert: null,
      quote: { asset: 'USDC', amount: '60' },
      fee: { asset: 'USDC', amount: '0.042', rebate: false },
      records: [
        {
          fillId: 'f1',
          at: '2026-11-14T00:00:00.000Z',
          market: 'BTC-USDC',
          side: 'buy',
          price: '60000',
          size: '0.001',
          venueFee: '0.03',
          builderFee: '0.012',
          feeAsset: 'USDC',
          realisedPnl: null,
        },
      ],
    });
  });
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
  const order = (patch: Partial<VenueOrderRead>): VenueOrderRead => ({
    side: 'buy',
    price: '60000',
    amount: '0.002',
    remaining: '0.001',
    status: 'partially_filled',
    locked: '60',
    lockedAsset: 'USDC',
    symbol: 'BTC-USDC',
    reduceOnly: false,
    ...patch,
  });
  const parts = (lines: SourceLine[], o: VenueOrderRead | null) =>
    fillParts(lines, o).map((p) => [p.part, p.up, p.amount, p.asset, p.fill, ...(p.fromHold ? ['from hold'] : [])]);

  it('J-portfolio-03 #3: a perp order locks margin only the venue knows, so its parts name no hold or release (#15333)', () => {
    const lines = venueLines([{ ...fill('f1', 'sell', '0.001'), symbol: 'BTC-PERP' }], [], 'TEST venue');
    expect(parts(lines, order({ symbol: 'BTC-PERP', side: 'sell', status: 'canceled', locked: '0', lockedAsset: 'USDC' }))).toEqual([
      ['sold', false, '0.001', 'BTC', 'f1'],
      ['got', true, '60', 'USDC', 'f1'],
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

  it('groups multiple fills of one order into one row, shows a resting order as set_aside, and a cancelled order as one row', () => {
    const lines = venueLines(
      [
        fill('f1', '0xmulti', '0.001', '60000', '2026-11-24T10:00:00.000Z'),
        fill('f2', '0xmulti', '0.002', '60000', '2026-11-24T10:01:00.000Z'),
      ],
      [],
      'TEST venue',
      [],
      [
        orderEntry({ venueClientOrderId: '0xmulti', filled: '0.003', remaining: '0', status: 'filled', locked: '0' }),
        orderEntry({ venueClientOrderId: '0xopen', status: 'open', locked: '59', lockedAsset: 'USDC' }),
        orderEntry({
          venueClientOrderId: '0xcancel',
          status: 'canceled',
          locked: '0',
          lockedAsset: 'USDC',
          price: '58000',
          amount: '0.002',
        }),
        orderEntry({ venueClientOrderId: '0xreject', status: 'rejected', locked: '0', lockedAsset: 'USDC' }),
      ],
      { includeOrders: true },
    );

    expect(lines.map((l) => [l.kind, l.state, l.ref, l.amount, l.asset, typeOf(l.kind)])).toEqual([
      ['trade', 'completed', '0xmulti', '0.003', 'BTC', 'trade'],
      ['order_hold', 'set_aside', '0xopen', '59', 'USDC', 'trade'],
      ['order_cancelled', 'cancelled', '0xcancel', '116', 'USDC', 'trade'],
    ]);
    const multi = lines[0]!;
    expect(multi.detail).toMatchObject({
      kind: 'trade',
      order: '0xmulti',
      quote: { asset: 'USDC', amount: '180' },
      fee: { asset: 'USDC', amount: '0.08', rebate: false },
    });
    expect(fillParts([multi], null).map((p) => [p.part, p.fill, p.amount, p.asset])).toEqual([
      ['received', 'f2', '0.002', 'BTC'],
      ['paid', 'f2', '120', 'USDC'],
      ['fee', 'f2', '0.04', 'USDC'],
      ['received', 'f1', '0.001', 'BTC'],
      ['paid', 'f1', '60', 'USDC'],
      ['fee', 'f1', '0.04', 'USDC'],
    ]);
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

describe("venueActivityRead (#15390: Money's Activity was empty after a deposit and a trade)", () => {
  const fill = { fillId: 'f1', filledAt: '2026-12-12T09:05:00.000Z' };
  const ok = <T>(data: T) => ({ ok: true as const, data });
  const down = { ok: false as const, reason: 'error' as const, message: 'Service unavailable', code: 'venue.unavailable' };

  it('a deposit list or conversion history that does not answer keeps the fills, and marks what was not read', () => {
    const read = venueActivityRead(
      ok({ value: [fill], asOf: '2026-12-12T10:00:00.000Z' }),
      down,
      ok({ value: [] }),
      ok({ value: [] }),
      down,
      ok([]),
    );
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.data.fills).toEqual([fill]);
    expect(read.data.depositsUnread).toBe(true);
    expect(read.data.conversionsUnread).toBe(true);
    expect(read.data.deposits).toEqual([]);
  });

  it('a venue that offers no deposit list is not called unread; a failed fills read still fails the whole read', () => {
    const offered = { ok: false as const, reason: 'error' as const, message: 'no list', code: 'protocol.venue_deposits_not_offered' };
    const read = venueActivityRead(
      ok({ value: [], asOf: '2026-12-12T10:00:00.000Z' }),
      offered,
      ok({ value: [] }),
      ok({ value: [] }),
      ok({ conversions: [] }),
      ok([]),
    );
    expect(read.ok && read.data.depositsUnread).toBe(false);
    expect(read.ok && read.data.depositsOffered).toBe(false);
    expect(venueActivityRead(down, ok({ value: [] }), ok({ value: [] }), ok({ value: [] }), ok({ conversions: [] }), ok([])).ok).toBe(
      false,
    );
  });
});
