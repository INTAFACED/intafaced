import { describe, expect, it } from 'vitest';
import { backFrom } from './places';

const origin = 'https://app.example';
const back = (to: string) => backFrom({ origin, search: `?${new URLSearchParams({ redirect: to })}` });

describe('the way back from the door', () => {
  it('leads to a page of this app, with what stood in its address', () => {
    expect(back('/trade/futures?symbol=ETH-PERP#book')).toBe('/trade/futures?symbol=ETH-PERP#book');
    expect(back('/uc/safe')).toBe('/uc/safe');
    expect(backFrom({ origin, search: '' })).toBeNull();
  });

  // Catches: a link to our own sign-in page that hands whoever signs in to somebody else's site, where a copy of the page asks again.
  it.each([
    'https://evil.example/',
    '//evil.example',
    '/\\evil.example',
    '/.//evil.example',
    '/..//evil.example',
    '/x/..//evil.example',
    '/%2e//evil.example',
    '/\t/evil.example',
    'javascript:alert(1)',
  ])('never leads out of the app: %j', (to) => {
    const way = back(to);
    expect(way === null || new URL(way, origin).origin === origin).toBe(true);
    expect(way ?? '').not.toMatch(/^\/[\\/]/);
  });

  it('never leads back to a way in', () => {
    for (const to of ['/login', '/login?redirect=/login', '/register', '/findPwd']) expect(back(to)).toBeNull();
  });
});
