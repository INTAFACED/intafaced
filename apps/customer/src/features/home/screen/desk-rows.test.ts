import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { describe, expect, it } from 'vitest';
import { allocation, countedPositions, deskRows, deskTotals, heldState, signedSize, unrealised, type DeskHolding } from './desk-rows';

const position = (
  symbol: string,
  side: 'long' | 'short',
  size: string,
  mark: string,
  extra: Partial<VenuePosition> = {},
): VenuePosition => ({
  symbol,
  side,
  size,
  entryPrice: mark,
  markPrice: mark,
  unrealisedPnl: '10',
  marginMode: 'cross',
  margin: '100',
  leverageBps: 30_000,
  liquidationPrice: { known: false },
  ...extra,
});

const holding = (asset: string, usdValue: string | null, extra: Partial<DeskHolding> = {}): DeskHolding => ({
  asset,
  class: asset === 'USDC' ? 'cash' : 'crypto',
  amount: usdValue === null ? null : '1',
  usdValue,
  usdChange24h: '1',
  share: null,
  ...extra,
});

describe('the exposure table: spot, leveraged and net for every asset you hold or trade', () => {
  // Catches: an unread balance shown as zero in the exposure table. Both are plain decimals, so types miss it.
  it('says a figure is unknown rather than zero while the holdings are partial', () => {
    const rows = deskRows([holding('BTC', '1000')], [position('BTC-PERP', 'short', '0.5', '1000')], false);
    expect(rows[0]?.risk).toMatchObject({ spot: null, leveraged: '-500', net: null });
    const only = deskRows([], [position('ETH-PERP', 'long', '1', '2000')], false);
    expect(only[0]).toMatchObject({ amount: null, usdValue: null, risk: { spot: null, net: null } });
    expect(deskTotals(only)).toMatchObject({ spot: null, net: null, impact: null });
  });

  // Catches: net exposure shown as if there were no positions while they are still unread. Both are plain decimals, so types miss it.
  it('leaves leveraged and net unknown while positions are unread', () => {
    const rows = deskRows([holding('BTC', '1000')], null, true);
    expect(rows[0]?.risk).toMatchObject({ spot: '1000', leveraged: null, net: null });
    expect(deskTotals(rows)).toMatchObject({ spot: '1000', leveraged: null, net: null });
  });

  // Catches: Home saying a person has no positions, and a net exposure without them, when the positions it read belong to
  // trading accounts whose holdings it can't show, or when no trading account was read at all. All are plain lists, so types miss it.
  it('counts positions as none only when no trading account exists and the holdings are ours', () => {
    const mine = [position('BTC-PERP', 'long', '0.1', '60000')];
    const read = (wallets: number, active: VenuePosition[] | null = null) => ({ positions: wallets > 0 ? mine : [], wallets, active });
    expect(countedPositions(null, { owner: false, launch: false })).toBeNull();
    expect(countedPositions(read(1), { owner: false, launch: false })).toBeNull();
    expect(countedPositions(read(0), { owner: false, launch: false })).toEqual([]);
    expect(countedPositions(read(0), { owner: false, launch: true })).toBeNull();
    expect(countedPositions(read(1), { owner: false, launch: true })).toEqual(mine);
    expect(countedPositions(read(1), { owner: true, launch: true })).toBeNull();
    expect(countedPositions(read(1, []), { owner: true, launch: true })).toEqual([]);
  });

  // Catches: a total that leaves out a coin without a price and still looks complete. Both are plain decimals, so types miss it.
  it('totals a column only when every row in it is known', () => {
    const rows = deskRows([holding('USDC', '100'), holding('BTC', '200')], [position('BTC-PERP', 'long', '1', '50')], true);
    expect(deskTotals(rows)).toEqual({ spot: '300', leveraged: '50', net: '350', impact: '2' });
    const unpriced = [...rows, ...deskRows([holding('EUR', null)], [], true)];
    expect(unpriced[2]?.risk).toMatchObject({ spot: null, net: null });
    expect(deskTotals(unpriced).spot).toBeNull();
    expect(deskTotals(unpriced, ['EUR'])).toMatchObject({ spot: '300', net: '350' });
  });

  // Catches: a Total of $0.00 while no holding has a price, or a net that drops an unpriced coin's position. A sum of nothing is a valid 0, so types miss it.
  it('never totals nothing to zero: with every price missing the total is unknown, and the positions still add up', () => {
    const rows = deskRows(
      [holding('BTC', null)],
      [position('BTC-PERP', 'long', '1', '50'), position('ETH-PERP', 'short', '1', '20')],
      false,
    );
    expect(deskTotals(rows, ['BTC', 'ETH'])).toEqual({ spot: null, leveraged: '30', net: null, impact: null });
    expect(deskTotals([], [])).toMatchObject({ spot: '0', net: '0' });
  });
});

describe('the allocation strip: cash, spot and the margin behind positions', () => {
  const valuation = { totalUsd: '1000', cashUsd: '400', cryptoUsd: '600' };

  // Catches: margin counted twice, as cash and as margin, so the parts add up to more than the account. The sums are plain decimals, so types miss it.
  it('takes position margin out of cash, and the parts add up to the whole', () => {
    const shares = allocation(valuation, [position('BTC-PERP', 'long', '1', '1', { margin: '150' })]);
    expect(shares).toMatchObject({ cash: '250', spot: '600', margin: '150' });
    expect(shares?.parts.map((p) => [p.id, p.value, p.basis])).toEqual([
      ['cash', '250', 2500n],
      ['spot', '600', 6000n],
      ['margin', '150', 1500n],
    ]);
  });

  // Catches: cash drawn too small or below zero when the margin is unknown or larger than the cash. Both are plain decimals, so types miss it.
  it('keeps cash whole when margin is unknown or larger than cash', () => {
    expect(allocation(valuation, [position('BTC-PERP', 'long', '1', '1', { margin: '' })])?.parts.map((p) => p.id)).toEqual([
      'cash',
      'spot',
    ]);
    expect(allocation(valuation, [position('BTC-PERP', 'long', '1', '1', { margin: '900' })])?.margin).toBeNull();
    expect(allocation(valuation, null)?.cash).toBe('400');
  });
});

describe('the chosen asset: what all your positions in it add up to', () => {
  // Catches: longs and shorts of one coin added up instead of netted. Both are plain decimals, so types miss it.
  it('nets longs against shorts and sums open results', () => {
    const both = [
      position('BTC-PERP', 'long', '3', '1', { unrealisedPnl: '12.5' }),
      position('BTC-PERP', 'short', '1', '1', { unrealisedPnl: '-2.5' }),
    ];
    expect(signedSize(both)).toBe('2');
    expect(unrealised(both)).toBe('10');
    expect(unrealised([])).toBeNull();
    expect(unrealised([position('BTC-PERP', 'long', '1', '1', { unrealisedPnl: '' })])).toBeNull();
  });
});

describe('what the side pane may say about a coin', () => {
  const whole = { wallet: false, complete: true, reading: false };

  // Catches: "No BTC held" beside a balance that is still loading or could not be read. Every state is a plain word, so types miss it.
  it('says none only when every balance was read', () => {
    expect(heldState(null, whole)).toBe('none');
    expect(heldState({ amount: '0', positions: [] }, whole)).toBe('none');
    expect(heldState(null, { ...whole, complete: false, reading: true })).toBe('reading');
    expect(heldState(null, { ...whole, complete: false })).toBe('unread');
    expect(heldState({ amount: '0', positions: [] }, { ...whole, complete: false })).toBe('unread');
    expect(heldState({ amount: null, positions: [] }, whole)).toBe('unread');
    expect(heldState(null, { wallet: true, complete: false, reading: false })).toBe('wallet');
  });
});
