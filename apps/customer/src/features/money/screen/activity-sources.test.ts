import { describe, expect, it } from 'vitest';
import type { ActivityItem } from '../../../data/activity';
import { NO_FILTERS } from './activity-filter';
import { fillParts, keepLine, partnerLines, typeOf, VENUE_ACCOUNT, WALLET_ACCOUNT, partnerAccount, venueLines, walletLines, type SourceLine, type VenueOrderRead } from './activity-sources';

const ME = '0x00000000000000000000000000000000000000aa';
const OTHER = '0x00000000000000000000000000000000000000bb';
const USD = { address: '0x000000000000000000000000000000000000d011', symbol: 'USD', decimals: 6 };



describe('partnerLines', () => {
  const item = (over: Partial<ActivityItem>): ActivityItem => ({
    id: 'm1.in',
    kind: 'deposit',
    direction: 'in',
    asset: 'USDT',
    amount: '20',
    postedAt: '2026-11-14T00:00:00.000Z',
    txId: 'm1',
    counterparty: null,
    spaceName: null,
    ...over,
  });
  it('names the bank line behind each partner line, and whether the person noted it', () => {
    const held = { heldAt: { label: 'TEST partner' } };
    const lines = partnerLines([
      item(held),
      item({ ...held, id: 'm2.in', privateNote: 'mine' }),
      item({ ...held, id: 'm3.in', reportDescription: 'for tax' }),
    ]);
    expect(lines.map((l) => l.entry)).toEqual([
      { id: 'm1.in', noted: false },
      { id: 'm2.in', noted: true },
      { id: 'm3.in', noted: true },
    ]);
    const onlyNoted = { ...NO_FILTERS, hasNote: true };
    expect(lines.map((l) => keepLine(l, onlyNoted, 'UTC', null, 'Deposit'))).toEqual([false, true, true]);
  });
});

describe('oneList and filters', () => {
  const wallet = walletLines(
    [
      {
        hash: '0xC1',
        timestamp: 1_700_000_000,
        from: OTHER,
        to: ME,
        status: 'success',
        transfers: [{ token: USD, from: OTHER, to: ME, amount: '1000000', direction: 'in' }],
      },
    ],
    'n',
  );
  const venue = venueLines(
    [
      {
        fillId: 'f',
        symbol: 'BTC-USDC',
        side: 'buy',
        price: '2',
        amount: '3',
        venueFee: '0',
        builderFee: '0',
        feeAsset: 'USDC',
        filledAt: '2023-11-14T22:20:00.000Z',
      },
    ],
    [],
    'v',
  );
  it('narrows by type, by the account that holds the money, and asks the bank only for an account at the partner', () => {
    expect(keepLine(venue[0]!, { ...NO_FILTERS, type: 'trade' }, 'UTC', null, '')).toBe(true);
    expect(keepLine(wallet[0]!, { ...NO_FILTERS, type: 'trade' }, 'UTC', null, '')).toBe(false);
    expect(keepLine(wallet[0]!, { ...NO_FILTERS, type: 'transfer' }, 'UTC', null, '')).toBe(true);
    expect(keepLine(wallet[0]!, { ...NO_FILTERS, accountId: WALLET_ACCOUNT }, 'UTC', null, '')).toBe(true);
    expect(keepLine(venue[0]!, { ...NO_FILTERS, accountId: WALLET_ACCOUNT }, 'UTC', null, '')).toBe(false);
    expect(keepLine(venue[0]!, { ...NO_FILTERS, accountId: VENUE_ACCOUNT }, 'UTC', null, '')).toBe(true);
    expect(keepLine(venue[0]!, { ...NO_FILTERS, accountId: 'main' }, 'UTC', null, '')).toBe(false);
    expect([WALLET_ACCOUNT, VENUE_ACCOUNT, 'main', 'space-1', ''].map(partnerAccount)).toEqual([
      undefined,
      undefined,
      'main',
      'space-1',
      undefined,
    ]);
  });
  it('keeps a UTC calendar year to its UTC edges, whatever the viewer’s clock', () => {
    const at = (iso: string) => ({ ...venue[0]!, at: iso });
    const year = { ...NO_FILTERS, year: '2026' };
    expect(keepLine(at('2025-12-31T23:59:59.999Z'), year, 'UTC+8', null, '')).toBe(false);
    expect(keepLine(at('2026-01-01T00:00:00.000Z'), year, 'UTC+8', null, '')).toBe(true);
    expect(keepLine(at('2026-12-31T23:59:59.999Z'), year, 'device', null, '')).toBe(true);
    expect(keepLine(at('2027-01-01T00:00:00.000Z'), year, 'UTC', null, '')).toBe(false);
  });
  it('keeps by part of the address a wallet transfer went out to, ignoring case, from the bank’s minimum length', () => {
    const [sent] = walletLines(
      [
        {
          hash: '0xD1',
          timestamp: 1,
          from: ME,
          to: OTHER,
          status: 'success',
          transfers: [{ token: USD, from: ME, to: OTHER, amount: '1', direction: 'out' }],
        },
      ],
      'n',
    );
    expect(sent!.counterparty).toBe(OTHER);
    expect(keepLine(sent!, { ...NO_FILTERS, address: OTHER.slice(30).toUpperCase() }, 'UTC', null, '')).toBe(true);
    expect(keepLine(sent!, { ...NO_FILTERS, address: '0xdead' }, 'UTC', null, '')).toBe(false);
    expect(wallet[0]!.counterparty).toBe(OTHER);
    expect(keepLine(wallet[0]!, { ...NO_FILTERS, address: OTHER.slice(30) }, 'UTC', null, '')).toBe(false);
    expect(keepLine(venue[0]!, { ...NO_FILTERS, address: OTHER.slice(30) }, 'UTC', null, '')).toBe(false);
    expect(keepLine(venue[0]!, { ...NO_FILTERS, address: '0xd' }, 'UTC', null, '')).toBe(true);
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
