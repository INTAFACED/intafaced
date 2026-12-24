import { describe, expect, it } from 'vitest';
import { backFrom, drawn, drawnAt, hrefOf, inviteIn, otherDoor, visitAt } from './places';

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

describe('the addresses of the account', () => {
  const at = (href: string) => visitAt(new URL(href, origin));
  // Catches: a reload, a mail's link or Back inside the account that opens Home or today's page instead.
  it('open the account, and the way out of trouble its own form', () => {
    expect(at('/uc/account')).toEqual({ room: 'account' });
    expect(at('/uc/safe/')).toEqual({ room: 'account', part: 'security' });
    for (const href of ['/uc/safe/compromised', '/uc/safe?at=compromised'])
      expect(at(href)).toEqual({ room: 'account', part: 'compromised' });
    for (const part of [undefined, 'security', 'compromised'] as const) {
      const to = { room: 'account' as const, ...(part ? { part } : {}) };
      expect(at(hrefOf(to))).toEqual(to);
      expect(drawn(to)).toBe(true);
    }
  });
  // Catches: the new front taking the one page with sub-accounts, which nobody it is open for could reach then.
  it('leave the page with sub-accounts to today’s app', () => {
    expect(drawnAt('/uc/sub-accounts#subaccount-list-heading')).toBe(false);
  });
});
