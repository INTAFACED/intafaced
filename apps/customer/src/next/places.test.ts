import { describe, expect, it } from 'vitest';
import { backFrom, inviteIn, otherDoor, visitAt } from './places';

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

describe('the door for somebody new', () => {
  const invite = '018f3b7a-0000-7000-8000-000000000002';

  it('stands at the addresses that were sent out, and takes the invitation along', () => {
    for (const pathname of ['/register', '/reg', '/invite']) {
      expect(visitAt({ pathname, search: '' })).toEqual({ room: 'door', part: 'new' });
      expect(inviteIn({ pathname, search: `?invite=${invite}` })).toBe(invite);
    }
    expect(inviteIn({ pathname: '/register', search: `?token=${invite}` })).toBe(invite);
    expect(inviteIn({ pathname: '/login', search: `?token=${invite}` })).toBeNull();
    expect(inviteIn({ pathname: '/register', search: '?invite=<b>hello</b>' })).toBeNull();
  });

  it('leads to signing in and back without losing where they were going', () => {
    const search = `?redirect=%2Fmoney&invite=${invite}`;
    expect(otherDoor({ pathname: '/login', search })).toBe(`/register${search}`);
    expect(otherDoor({ pathname: '/invite', search })).toBe(`/login${search}`);
  });
});
