import { afterEach, describe, expect, it, vi } from 'vitest';
import { linkFor, type NotifyMarket } from './notify-view';

const BTC_ID = '0f7bf12e-3e49-4ad6-920f-25dc5c39e860';
const markets = new Map<string, NotifyMarket>([[BTC_ID, { id: BTC_ID, base: 'BTC', quote: 'USDT' }]]);

afterEach(() => void vi.unstubAllGlobals());

describe('linkFor', () => {
  it('gives no link to an unknown or outside address', () => {
    expect(linkFor({ kind: 'x', href: null })).toBeNull();
    expect(linkFor({ kind: 'x', href: '//evil.example/path' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/p2p/trades/a\\b' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/nowhere/at/all' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/markets/not-a-market' }, markets)).toBeNull();
    expect(linkFor({ kind: 'x', href: '/p2p/trades/..' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/p2p/orders/%2E%2E' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/uc/./safe' })).toBeNull();
    expect(linkFor({ kind: 'x', href: '/money/activity?tab=transfers&q=a/..' })).toBe('/money/activity?tab=transfers&q=a/..');
  });
});
