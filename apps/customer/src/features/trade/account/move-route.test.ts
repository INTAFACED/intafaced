import { describe, expect, it } from 'vitest';
import { depositRoute, moveInRefusal, partnerFreeOf, routeOf } from './move-route';

const route = {
  chainId: 84532,
  token: '0x1111111111111111111111111111111111111111',
  tokenDecimals: 6,
  address: '0x2222222222222222222222222222222222222222',
  asset: 'USDC',
};
const up = { enabled: true, available: true, deposit: route };
const down = { enabled: true, available: false };

describe('the deposit route a move sends to', () => {
  it('is the status route only when the door is on and the venue is up', () => {
    expect(routeOf(up)).toEqual(route);
    expect(routeOf(down)).toBeNull();
    expect(routeOf({ enabled: false })).toBeNull();
    expect(routeOf({ enabled: true, available: true, deposit: null })).toBeNull();
    expect(routeOf(null)).toBeNull();
  });

  // J-derivatives-25 #2 on main (run 44987186342): the room's first status read came while the venue was not up yet,
  // so the polled route was null when the partner leg finished, and the move was refused "publishes no deposit address".
  it('reads the venue again when the deposit starts, so a stale polled read never refuses a move the venue takes', async () => {
    expect(await depositRoute(null, async () => ({ ok: true, data: up }))).toEqual(route);
  });

  it('refuses when the fresh read names no route, whatever the polled read said', async () => {
    expect(await depositRoute(route, async () => ({ ok: true, data: down }))).toBeNull();
  });

  it('keeps the polled route when the fresh read fails or throws', async () => {
    expect(await depositRoute(route, async () => ({ ok: false }))).toEqual(route);
    expect(await depositRoute(route, () => Promise.reject(new Error('offline')))).toEqual(route);
    expect(await depositRoute(null, async () => ({ ok: false }))).toBeNull();
  });
});

describe('a move in above what the partner reports free (J-derivatives-25 #3, #13864)', () => {
  const held = (kind: string, assetId: string, balance: string, state: 'known' | 'stale' = 'known') => ({
    kind,
    assetId,
    balance,
    heldAt: { label: 'TEST partner bank', figure: { state } },
  });
  it('reads the partner’s own figure for the move’s asset, and none when it holds the person’s money in another asset only', () => {
    expect(partnerFreeOf([held('primary', 'USDC', '1000')], 'USDC')).toEqual({ partner: 'TEST partner bank', free: '1000', others: [] });
    expect(partnerFreeOf([held('primary', 'USDT', '1000')], 'USDC')).toEqual({
      partner: 'TEST partner bank',
      free: null,
      others: ['USDT'],
    });
  });
  it('leaves the bank to decide when the read is not in, the money is not at a partner, or the figure is stale', () => {
    expect(partnerFreeOf(undefined, 'USDC')).toBeNull();
    expect(partnerFreeOf([{ kind: 'primary', assetId: 'USDC', balance: '5', heldAt: null }], 'USDC')).toBeNull();
    expect(partnerFreeOf([held('primary', 'USDC', '1000', 'stale')], 'USDC')).toBeNull();
  });
  it('takes exactly the free figure and refuses the smallest amount above it, or any amount with no figure', () => {
    expect(moveInRefusal('1000', { free: '1000' })).toBeNull();
    expect(moveInRefusal('1000.000001', { free: '1000' })).toBe('above');
    expect(moveInRefusal('5000', { free: '1000' })).toBe('above');
    expect(moveInRefusal('1', { free: null })).toBe('unreported');
    expect(moveInRefusal('1', { free: null, others: [] })).toBe('unreported');
    // #14284: the partner holds the money in another asset, so the refusal says which and what to do.
    expect(moveInRefusal('100', { free: null, others: ['USDT'] })).toBe('other_asset');
    expect(moveInRefusal('5000', null)).toBeNull();
  });
});
