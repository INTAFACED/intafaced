import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { takeFromMail } from './live/door/from-mail';
import { PLACES, type Room } from './base/house';
import { feesPlace, nowhereOf } from './base/nowhere';
import {
  ROOM_AUTH,
  backFrom,
  behind,
  doorBefore,
  hrefOf,
  joinIn,
  inviteIn,
  isOwn,
  isPrivateRoom,
  otherDoor,
  signInAt,
  visitAt,
  whereIs,
} from './places';
import { houseRoom } from './ui/columns/trail';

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
    expect(otherDoor('new', { pathname: '/login', search })).toBe(`/register${search}`);
    expect(otherDoor(undefined, { pathname: '/invite', search })).toBe(`/login${search}`);
    expect(otherDoor(undefined, { pathname: '/register', search: `?token=${invite}` })).toBe(`/login?invite=${invite}`);
  });
});

describe('getting back in', () => {
  // Catches: a link in an old mail, or a page of today's app, that leads to another page than it says.
  it('stands at the addresses that today’s app has', () => {
    for (const [href, part] of [
      ['/findPwd', 'password'],
      ['/findPwd?at=handle', 'handle'],
      ['/findPwd?at=second-step', 'second step'],
      ['/findPwd?at=locked-out', 'write'],
      ['/findPwd?at=appeal', 'frozen'],
      ['/appeal', 'frozen'],
      ['/cannot-sign-in', 'help'],
      ['/completePasswordReset?code=abc', 'password'],
      ['/recover-account?token=abc', 'help'],
    ] as const) {
      const [pathname, search = ''] = href.split('?');
      expect(visitAt({ pathname: pathname!, search: `?${search}` })).toEqual({ room: 'door', part });
      if (!/code|token|at=appeal/.test(search)) expect(otherDoor(part, { pathname: '/login', search: '' })).toBe(href);
    }
  });

  // Catches: a code from a mail that stays in the address, where the browser's history and every later page can read it.
  it('takes what a mail’s link brings out of the address', () => {
    const leave = vi.fn();
    const take = (pathname: string, search: string) => takeFromMail({ pathname, search }, leave);
    expect(take('/completePasswordReset', '?code=abc')).toEqual({ for: 'new password', token: 'abc' });
    expect(take('/findPwd', '?code=abc')).toEqual({ for: 'new password', token: 'abc' });
    expect(take('/recover-account', '?token=abc')).toEqual({ for: 'get back in', token: 'abc' });
    expect(leave.mock.calls).toEqual([['/findPwd'], ['/findPwd'], ['/cannot-sign-in']]);
    expect(take('/completePasswordReset', '')).toEqual({ for: 'new password', token: '' });
    expect(take('/findPwd', '')).toBeNull();
  });
});

// Catches: somebody who signs in while they look at a coin, and stands on Home afterwards, or a stranger who sees an account's empty page behind the door.
describe('the room behind the door', () => {
  it('is the one they pressed "Sign in" in, or one that holds something without an account', () => {
    const coin = hrefOf({ room: 'coin', part: 'BTC' });
    expect(behind(coin, false)).toEqual({ room: 'coin', part: 'BTC' });
    expect(behind(hrefOf({ room: 'money' }), true)).toEqual({ room: 'money' });
    expect(behind(hrefOf({ room: 'money' }), false)).toEqual({ room: 'home' });
    expect(behind('/trade/futures?symbol=ETH-PERP', true)).toEqual({ room: 'desk', market: 'ETH-PERP' });
    expect(behind(hrefOf({ room: 'desk' }), false)).toEqual({ room: 'desk' });
    expect(behind(null, false)).toEqual({ room: 'home' });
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
    }
  });
  // Catches: "Unauthorized access?" on the sign-in page, or a mail's link to the security page, that ends at "Sign in first" with no way to do it.
  it('open the door first for somebody who isn’t signed in, and lead back there', () => {
    const asks = (href: string, signedIn = false) => doorBefore(new URL(href, origin), signedIn);
    for (const href of ['/uc/account', '/uc/safe', '/uc/safe/compromised', '/money', '/money/move?do=deposit', '/money/activity']) {
      const door = new URL(asks(href)!, origin);
      expect(visitAt(door)).toEqual({ room: 'door' });
      expect(backFrom(door)).toBe(href);
      expect(asks(href, true)).toBeNull();
    }
    for (const href of ['/home', '/trade', '/trade/futures', '/coin/BTC', '/replay', '/login', '/findPwd']) expect(asks(href)).toBeNull();
    const helped = new URL(
      otherDoor(undefined, { pathname: '/cannot-sign-in', search: '?redirect=%2Fmoney' }, '/uc/safe/compromised'),
      origin,
    );
    expect([visitAt(helped), backFrom(helped)]).toEqual([{ room: 'door' }, '/uc/safe/compromised']);
  });
});

describe('the address of one trade', () => {
  it('comes back as it was written, also for a market with a colon, and without its order', () => {
    for (const to of [
      { room: 'deal', market: 'ETH-PERP', part: '0xab' },
      { room: 'deal', market: 'xyz:GOLD-PERP' },
      { room: 'desk', market: 'BTC-PERP', part: 'stop' },
    ] as const) {
      const href = hrefOf(to);
      const parsed = new URL(href, origin);
      expect(visitAt({ pathname: parsed.pathname, search: parsed.search })).toEqual(to);
    }
    expect(hrefOf({ room: 'desk', market: 'BTC-PERP', part: 'stop' })).toBe('/trade/futures?symbol=BTC-PERP&stop=1');
    expect(visitAt({ pathname: '/deal/%E0%A4%A/x', search: '' })).toEqual({ room: 'home' });
  });
});

describe('an address from before', () => {
  const at = (href: string) => visitAt(new URL(href, origin));
  // Catches: a notice, a push, a mail or a bookmark that opens Home, or nothing, where this app has the very thing it is about.
  it.each([
    ['/trade/futures?symbol=BTC-PERP', { room: 'desk', market: 'BTC-PERP' }],
    ['/trade/futures?symbol=BTC-PERP&stop=1', { room: 'desk', market: 'BTC-PERP', part: 'stop' }],
    ['/trade/perps?symbol=xyz%3AGOLD-PERP', { room: 'desk', market: 'xyz:GOLD-PERP' }],
    ['/trade/futures/btc-perp', { room: 'desk', market: 'BTC-PERP' }],
    ['/trade/spot/BTC-USDT', { room: 'coin', part: 'BTC' }],
    ['/trade/spot/PURR%2FUSDC', { room: 'coin', part: 'PURR' }],
    ['/charts/ETHUSDT', { room: 'coin', part: 'ETH' }],
    ['/charts/%E0%A4%A', { room: 'markets' }],
    ['/money/balance/ETH', { room: 'coin', part: 'ETH' }],
    ['/trade/spot', { room: 'markets' }],
    ['/trade/positions', { room: 'home' }],
    ['/login/returnUrl/x', { room: 'door' }],
    ['/trade/orders/0198-abc', { room: 'activity' }],
    ['/trade/journal', { room: 'activity' }],
    ['/money/pnl', { room: 'activity' }],
    ['/money/activity?tab=transfers', { room: 'activity' }],
    ['/wallet/venue', { room: 'money' }],
    ['/bank/cards', { room: 'money' }],
    ['/uc/withdraw/address', { room: 'money', part: 'withdraw' }],
    ['/notifications', { room: 'account' }],
    ['/uc/safe?at=codes', { room: 'account', part: 'codes' }],
    ['/uc/safe/all', { room: 'account', part: 'security' }],
    ['/uc/safe/api-keys/new', { room: 'account', part: 'keys' }],
    ['/developers/permissions', { room: 'account', part: 'keys' }],
    ['/support/requests/0198', { room: 'account', part: 'support' }],
    ['/help', { room: 'account', part: 'support' }],
  ])('%s opens the same thing here', (href, to) => expect(at(href)).toEqual(to));

  it.each([
    ['/agents/0198', 'gone'],
    ['/p2p/orders/0198', 'gone'],
    ['/uc/order?tradeId=1', 'gone'],
    ['/uc/sub-accounts#subaccount-list-heading', 'gone'],
    ['/verification', 'gone'],
    ['/status', 'gone'],
    ['/no/such/page', 'nothing'],
  ])('%s says that nothing is here', (href, part) => {
    expect(at(href)).toEqual({ room: 'home', part });
    expect(nowhereOf(part)?.title).toBe('Nothing is here');
  });
  // Catches: "Sub-accounts · not here yet" in the account and in the search line. What the app doesn't hold is offered nowhere.
  it('promises nothing that isn’t in the app', () => {
    for (const part of ['gone', 'nothing', 'fees']) expect(nowhereOf(part)!.words).not.toMatch(/\byet\b|soon|later/i);
    expect(feesPlace(() => undefined)).toMatchObject({ title: 'Fees', kind: 'help' });
  });

  // Catches: a room in the search line or in the code that nothing draws, so that a press on it does nothing or opens an empty page.
  it('leaves no room of the house without a place', () => {
    for (const room of PLACES)
      expect(['desk', 'home', 'markets', 'coin', 'money', 'activity', 'account', 'door', 'replay', 'lab', 'follow', 'more']).toContain(
        whereIs({ room }).room,
      );
    expect(visitAt({ pathname: '/replay', search: '' })).toEqual({ room: 'replay' });
    expect(hrefOf({ room: 'replay' })).toBe('/replay');
    expect(visitAt({ pathname: '/follow', search: '' })).toEqual({ room: 'follow' });
    expect(hrefOf({ room: 'follow' })).toBe('/follow');
    // The address a notice carries: the answer it tells of, not only the room.
    expect(at('/follow?look=l1')).toEqual({ room: 'follow', part: 'l1' });
    expect(hrefOf({ room: 'follow', part: 'l1' })).toBe('/follow?look=l1');
    // A message about a copy names the copy, and not the answer that it rests on.
    const copy = '0d8d6c1e-1111-4111-8111-111111111111';
    expect(at(`/follow?copy=${copy}`)).toEqual({ room: 'follow', part: `copy:${copy}` });
    expect(hrefOf({ room: 'follow', part: `copy:${copy}` })).toBe(`/follow?copy=${copy}`);
    expect(at('/follow?copy=x')).toEqual({ room: 'follow' });
    expect(visitAt({ pathname: '/lab', search: '?symbol=ETH-PERP&run=1' })).toEqual({ room: 'lab', market: 'ETH-PERP' });
    expect(hrefOf({ room: 'lab', market: 'ETH-PERP' })).toBe('/lab?symbol=ETH-PERP');
    expect(hrefOf({ room: 'lab' })).toBe('/lab');
    // The address of a message about one idea at work.
    const run = '0d8d6c1e-1111-4111-8111-111111111111';
    expect(at(`/lab?run=${run}`)).toEqual({ room: 'lab', part: run });
    expect(hrefOf({ room: 'lab', part: run })).toBe(`/lab?run=${run}`);
    // A room that came later stands at its own name, and each part of it is an address to come back to.
    for (const [href, part] of [['/my'], ['/my/card', 'card'], ['/my/card/limits%20of', 'card/limits%20of']] as const) {
      expect(at(href)).toEqual({ room: 'more', ...(part ? { part } : {}) });
      expect(hrefOf(at(href))).toBe(href);
    }
    expect(at('/my/')).toEqual({ room: 'more' });
    expect(at('/mystery')).toEqual({ room: 'home', part: 'nothing' });
    expect(whereIs({ room: 'account', part: 'telling' })).toEqual({ room: 'account', part: 'telling' });
    expect(whereIs({ room: 'alerts' })).toEqual({ room: 'account' });
    expect(whereIs({ room: 'agents', part: 'new' })).toEqual({ room: 'home', part: 'gone' });
  });
  it('is Home without a word at the front door', () => {
    for (const href of ['/', '/home', '/home/']) expect(at(href)).toEqual({ room: 'home' });
  });
});

describe('room auth policy', () => {
  const allRooms: readonly Room[] = [...PLACES, 'deal'];

  // Catches: a new room added to PLACES or Room without an explicit public/private classification, or an alias disagreeing with its canonical room.
  it('classifies every Room in ROOM_AUTH consistently with its canonical room', () => {
    expect(Object.keys(ROOM_AUTH).sort()).toEqual([...allRooms].sort());
    for (const room of allRooms) {
      expect(['public', 'private']).toContain(ROOM_AUTH[room]);
      expect(ROOM_AUTH[room], room).toBe(ROOM_AUTH[whereIs({ room }).room]);
      expect(isPrivateRoom(room), room).toBe(ROOM_AUTH[room] === 'private');
      expect(isOwn({ room }), room).toBe(isPrivateRoom(whereIs({ room }).room));
    }
  });

  // Catches: alias rooms (results, journal, alerts, developers, help) bypassing the auth gate when checked before whereIs(), letting a visitor enter private rooms.
  it('gates alias rooms identically to their canonical rooms through isOwn and doorBefore', () => {
    for (const alias of ['results', 'journal', 'alerts', 'developers', 'help'] as const) {
      const canonical = whereIs({ room: alias });
      expect(isOwn({ room: alias }), alias).toBe(true);
      expect(isOwn({ room: alias }), alias).toBe(isOwn(canonical));
      const href = hrefOf({ room: alias });
      const door = new URL(doorBefore(new URL(href, origin), false)!, origin);
      expect(visitAt(door), alias).toEqual({ room: 'door' });
      expect(backFrom(door), alias).toBe(href);
      expect(doorBefore(new URL(href, origin), true), alias).toBeNull();
    }
    expect(isOwn({ room: 'agents' })).toBe(false);
    expect(doorBefore(new URL('/agents', origin), false)).toBeNull();
    expect(isOwn({ room: 'deal', market: 'ETH-PERP', part: '0xab' })).toBe(true);
    const dealDoor = new URL(doorBefore(new URL('/deal/ETH-PERP/0xab', origin), false)!, origin);
    expect([visitAt(dealDoor), backFrom(dealDoor)]).toEqual([{ room: 'door' }, '/deal/ETH-PERP/0xab']);
    expect(doorBefore(new URL('/deal/ETH-PERP/0xab', origin), true)).toBeNull();
    // The lab is open to everybody, and one idea at work in it is somebody's own: whoever signs in first still comes to it.
    const idea = '/lab?run=0d8d6c1e-1111-4111-8111-111111111111',
      ideaDoor = new URL(doorBefore(new URL(idea, origin), false)!, origin);
    expect([visitAt(ideaDoor), backFrom(ideaDoor)]).toEqual([{ room: 'door' }, idea]);
    expect(doorBefore(new URL('/lab', origin), false)).toBeNull();
  });

  // Catches: private pages (account, worth, next, trades, month, away, line, order, share, deal, money forms) missing from houseRoom(), allowing visitors to open them from ⌘K without hitting the sign-in door.
  it('maps private trail pages to private house rooms and leaves public browsing pages open', () => {
    for (const [page, expected] of [
      [{ k: 'account' }, { room: 'account' }],
      [{ k: 'activity' }, { room: 'activity' }],
      [{ k: 'next' }, { room: 'activity' }],
      [{ k: 'trades' }, { room: 'activity' }],
      [{ k: 'month' }, { room: 'activity' }],
      [{ k: 'away' }, { room: 'activity' }],
      [{ k: 'line', id: 'l1' }, { room: 'activity' }],
      [{ k: 'order', id: 'o1' }, { room: 'activity' }],
      [{ k: 'share', market: 'BTC-PERP' }, { room: 'activity' }],
      [
        { k: 'deal', market: 'ETH-PERP', id: '0xab' },
        { room: 'deal', market: 'ETH-PERP', part: '0xab' },
      ],
      [
        { k: 'deal', market: 'ETH-PERP', id: null },
        { room: 'deal', market: 'ETH-PERP' },
      ],
      [{ k: 'money' }, { room: 'money' }],
      [{ k: 'worth' }, { room: 'money' }],
      [{ k: 'place' }, { room: 'money' }],
      [{ k: 'move', id: 'm1' }, { room: 'money' }],
      [{ k: 'add' }, { room: 'money', part: 'add' }],
      [{ k: 'people' }, { room: 'money', part: 'send' }],
      [{ k: 'send' }, { room: 'money', part: 'send' }],
      [
        { k: 'shift', from: 'trading' },
        { room: 'money', part: 'withdraw' },
      ],
      [
        { k: 'shift', from: 'wallet' },
        { room: 'money', part: 'add' },
      ],
      [{ k: 'suremoney' }, { room: 'money', part: 'move' }],
      [{ k: 'suresell' }, { room: 'money', part: 'move' }],
    ] as const) {
      const visit = houseRoom(page);
      expect(visit, page.k).toEqual(expected);
      expect(isPrivateRoom(visit!.room), page.k).toBe(true);
      expect(isOwn(visit!), page.k).toBe(true);
    }
    for (const k of ['home', 'markets', 'find', 'coin', 'told', 'taken', 'swap', 'trade', 'alert'] as const)
      expect(houseRoom({ k }), k).toBeNull();
  });
});

// Catches: a notice, push or mail that leads to a page the app doesn't have, to the door or to another website; svc-notify writes its links as text, so no type ties them to the addresses here.
describe('the links svc-notify writes', () => {
  const links = ['events.ts', 'market-halt-notice.ts', 'alerts/service.ts', 'alerts/waits.ts'].flatMap((file) => {
    const source = readFileSync(new URL(`../../../../services/svc-notify/src/${file}`, import.meta.url), 'utf8');
    const found = [...source.matchAll(/\bhref: (?:'([^'\n]*)'|`([^`\n]*)`)|'(\/[^'\n]*)'|`(\/[^`\n]*)`/g)].map((hit) =>
      hit
        .slice(1)
        .find((link) => link !== undefined)!
        .replace(/\$\{[^}]*\}/g, 'x1'),
    );
    expect(found, file).not.toEqual([]);
    return found;
  });

  it('open a page of this app', () => {
    for (const link of links) {
      const to = new URL(link, origin);
      expect(to.origin, link).toBe(origin);
      expect(visitAt(to).room, link).not.toBe('door');
      expect(visitAt(to), link).not.toEqual({ room: 'home', part: 'nothing' });
    }
    // These say in one sentence that their page isn't in the app. Anything else has a page of its own.
    const waiting = links.filter((link) => nowhereOf(visitAt(new URL(link, origin)).part));
    expect([...new Set(waiting)].sort()).toEqual(['/agents', '/agents/x1', '/p2p', '/p2p/orders/x1', '/p2p?makerId=x1', '/verification']);
  });
});

// Catches: a link to one part of the account that opens the whole account instead.
it('who may act for somebody has an address that leads there', () => {
  const href = hrefOf({ room: 'account', part: 'keys' });
  expect(visitAt(new URL(href, 'https://here.invalid'))).toEqual({ room: 'account', part: 'keys' });
});

// Catches: a leader's link that leads nowhere because it was written another way, or loses its group on the way through the door.
describe('a leader’s link', () => {
  const CODE = 'F3VgSKeCTZf1anc5',
    at = (link: string) => new URL(link, 'https://here.invalid');
  it('leads into the group however it was written, and the door brings them back to it', () => {
    for (const link of [`/#invite=${CODE}`, `/?invite=${CODE}`, `/#invite=${CODE}&post=aBcD`, `/register?invite=${CODE}`])
      expect(joinIn(at(link)), link).toBe(`/join/${CODE}`);
    const visit = visitAt(at(`/join/${CODE}`));
    expect(visit).toEqual({ room: 'more', part: `group/${CODE}` });
    expect(hrefOf(visit)).toBe(`/join/${CODE}`);
    expect(isOwn(visit)).toBe(false);
    expect(new URL(signInAt(at(`/join/${CODE}`), 'new'), 'https://here.invalid').searchParams.get('redirect')).toBe(`/join/${CODE}`);
  });
  it('is never mistaken for an invitation to the app, nor for anything that isn’t a code', () => {
    const referral = '/?invite=0b0f7e8e-3c59-4f0e-9f5e-6a1f5b0c9d11';
    expect(joinIn(at(referral))).toBeNull();
    expect(inviteIn(at(referral))).not.toBeNull();
    for (const link of ['/?invite=abc', '/#invite=..%2F..%2Fdesk', '/?invite=https://evil.test', `/join/${CODE}#invite=another_code1`])
      expect(joinIn(at(link)), link).toBeNull();
  });
});
