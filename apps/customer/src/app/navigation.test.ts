import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  opensInPlace,
  coinHref,
  customerRoomHref,
  inboxRoomHref,
  deskPairLabel,
  findRoom,
  resolveAlias,
  rooms,
  safeReturnTo,
  searchRooms,
} from './navigation';
import { screens } from './screens';
import { isHiddenPath } from './feature-registry';

it('returns a signed-in customer to a requested room, but refuses external and team redirects', () => {
  expect(safeReturnTo('/bank/spaces')).toBe('/bank/spaces');
  expect(safeReturnTo('//example.com')).toBe('/home');
  expect(safeReturnTo('/ops')).toBe('/home');
  expect(safeReturnTo('/helpdetail?id=kb-signed-in-only')).toBe('/helpdetail?id=kb-signed-in-only');
  expect(safeReturnTo('/help/section/withdrawals')).toBe('/help/section/withdrawals');
  expect(safeReturnTo('/login')).toBe('/home');
  expect(safeReturnTo('/register')).toBe('/home');
});

it('preserves the validated authenticated destination query and fragment, including fragment-only links', () => {
  for (const destination of [
    '/blueprint?section=owner#identity-profile',
    '/blueprint#identity-profile',
    '/bank/transfers?tab=history#original',
  ])
    expect(safeReturnTo(destination)).toBe(destination);
});

it('never attaches a refused destination fragment to the fallback or accepts external authority', () => {
  for (const destination of [
    'https://outside.invalid/blueprint#private',
    '//outside.invalid/blueprint#private',
    '/\t/outside.invalid/blueprint#private',
    '/\\outside.invalid/blueprint#private',
    'javascript:alert(1)#private',
    '/login?redirect=%2Fblueprint#private',
    '/register#private',
    '/ops#private',
    '/platform#private',
    '/chain#private',
    '/money/../ops#private',
    '/unknown-room#private',
  ])
    expect(safeReturnTo(destination)).toBe('/home');
});

it('keeps notification href shape and auth return room validation separate', () => {
  expect(customerRoomHref('/blueprint?section=owner#identity-profile')).toBe('/blueprint?section=owner');
  expect(customerRoomHref('/blueprint#identity-profile')).toBe('/blueprint');
  const destination = '/blueprint?next=https%3A%2F%2Foutside.invalid%2F#identity-profile';
  expect(safeReturnTo(destination)).toBe(destination);
});

it('keeps legitimate Money notification links and refuses non-customer destinations', () => {
  expect(customerRoomHref('/money')).toBe('/money');
  expect(customerRoomHref('/portfolio/BTC/repeat-buy')).toBe('/portfolio/BTC/repeat-buy');
  expect(customerRoomHref('/help')).toBe('/help');
  expect(customerRoomHref('/ops')).toBeUndefined();
  expect(customerRoomHref('//external.invalid')).toBeUndefined();
});

it('finds the Merchant home and the parked Protocol rooms in Personal search, but never the Team desk or Business-only rooms', () => {
  const personal = searchRooms('', 'Personal').map((room) => room.path);
  expect(personal).toContain('/pay/merchant');
  expect(personal).not.toContain('/pay/payouts');
  expect(searchRooms('chain', 'Personal').map((room) => room.path)).toEqual(['/chain']);
  for (const path of ['/dex', '/protocol']) expect(searchRooms(path.slice(1), 'Personal').map((room) => room.path)).toContain(path);
  expect(searchRooms('operator', 'Personal')).toHaveLength(0);
  expect(searchRooms('payouts', 'Business').map((room) => room.path)).toContain('/pay/payouts');
});

it('lists a room searched by its own title before any room that only mentions it, so a short list keeps it', () => {
  for (const mode of ['Personal', 'Business'] as const)
    for (const room of searchRooms('', mode)) {
      const found = searchRooms(room.title, mode);
      const named = found.filter((other) => other.title.toLowerCase() === room.title.toLowerCase());
      expect(found.slice(0, named.length), `${mode}: ${room.title}`).toContain(room);
    }
  expect(searchRooms('payments', 'Business')[0]?.path).toBe('/pay/payments');
});

it('lets a message lead to a Web3 room, but never to the Team desk, and never makes either a sign-in return target', () => {
  expect(inboxRoomHref('/wallet/venue')).toBe('/wallet/venue');
  expect(customerRoomHref('/wallet/venue')).toBeUndefined();
  expect(safeReturnTo('/wallet/venue')).toBe('/home');
  expect(inboxRoomHref('/money')).toBe('/money');
  for (const path of ['/ops', '/platform', '//external.invalid', '/nowhere-at-all']) expect(inboxRoomHref(path), path).toBeUndefined();
});

it('keeps parked and team rooms out of sign-in return targets even though parked rooms are searchable', () => {
  for (const path of ['/chain', '/dex', '/protocol', '/ops', '/platform']) {
    expect(customerRoomHref(path), path).toBeUndefined();
    expect(safeReturnTo(path), path).toBe('/home');
  }
});

it('finds translated and canonical room labels while preserving customer scope', () => {
  expect(searchRooms('seguridad', 'Personal', 'es').map((room) => room.path)).toContain('/uc/safe');
  expect(searchRooms('security', 'Personal', 'es').map((room) => room.path)).toContain('/uc/safe');
  expect(searchRooms('sécurité', 'Personal', 'fr').map((room) => room.path)).toContain('/uc/safe');
  expect(searchRooms('paiements entreprise', 'Personal', 'fr').map((room) => room.path)).toEqual(['/pay/merchant']);
  expect(searchRooms('operador', 'Personal', 'es')).toHaveLength(0);
});

it('signed-in sign-in and fallbacks land on /home', () => {
  expect(safeReturnTo(undefined)).toBe('/home');
  expect(safeReturnTo('/')).toBe('/home');
  expect(safeReturnTo('/home')).toBe('/home');
  expect(findRoom('/home')?.screen).toBe('home');
});

it('offers every room in search, and only the detail pages, aliases and Team desk stay out', () => {
  for (const query of ['deposit', 'withdraw', 'bank', 'margin', 'futures', 'person-to-person', 'academy', 'bill pay', 'notices', ''])
    for (const room of searchRooms(query, 'Personal')) expect(isHiddenPath(room.path), `${query}: ${room.path}`).toBe(false);
  const paths = (query: string) => searchRooms(query, 'Personal').map((room) => room.path);
  expect(paths('deposit')).toContain('/uc/recharge');
  expect(paths('withdraw')).toContain('/uc/withdraw');
  expect(paths('academy')).toContain('/academy');
  expect(paths('academy')).not.toContain('/academy/:slug');
  expect(paths('bank')).toContain('/bank');
  expect(paths('')).toEqual(
    expect.arrayContaining([
      '/bank/spaces',
      '/bank/transfers',
      '/bank/earn',
      '/bank/loans',
      '/bank/cards',
      '/bank/ramps',
      '/bank/analytics',
    ]),
  );
  expect(paths('margin')).toContain('/trade/margin');
  expect(paths('notices')).toContain('/notice');
  expect(paths('partners')).toContain('/partner');
  expect(paths('activity')).toContain('/money/activity');
  expect(paths('markets')).toContain('/trade');
  const everything = paths('');
  expect(everything).toContain('/help');
  expect(everything).toContain('/p2p');
  expect(everything).toContain('/predict');
  expect(everything).not.toContain('/bank/business');
  expect(everything).not.toContain('/notice/:id');
  expect(everything).not.toContain('/ops');
  expect(everything).not.toContain('/about-us');
  expect(everything).not.toContain('/invite');
});

describe('resolveAlias (UI-SPEC 3.2)', () => {
  const resolve = (path: string, search = '') => {
    const room = findRoom(path);
    return room ? resolveAlias(room, path, search) : undefined;
  };
  it('fills :param names from the old path and keeps the query', () => {
    expect(resolve('/portfolio/BTC')).toBe('/coin/BTC');
    expect(resolve('/portfolio/BTC', '?from=home')).toBe('/coin/BTC?from=home');
    expect(resolve('/money/asset/ETH', '?a=1&b=2')).toBe('/coin/ETH?a=1&b=2');
  });
  it('normalises the market pair to BASE-QUOTE upper case', () => {
    expect(resolve('/exchange/btc-usdt')).toBe('/trade/spot/BTC-USDT');
    expect(resolve('/exchange/eth_usdc')).toBe('/trade/spot/ETH-USDC');
    expect(resolve('/exchange/BTC%2FUSDT')).toBe('/trade/spot/BTC-USDT');
    expect(resolve('/exchange/btc%2fusdt', '?x=1')).toBe('/trade/spot/BTC-USDT?x=1');
  });
  it('opens the futures desk on the contract its address names', () => {
    expect(resolve('/trade/futures/BTC-PERP')).toBe('/trade/futures?symbol=BTC-PERP');
    expect(resolve('/trade/futures/eth-perp', '?from=markets')).toBe('/trade/futures?from=markets&symbol=ETH-PERP');
    expect(resolve('/trade/futures')).toBeUndefined();
  });
  it("forwards the desk's old address to it, on the market its link names", () => {
    expect(resolve('/trade/perps')).toBe('/trade/futures');
    expect(resolve('/trade/perps', '?symbol=ETH-PERP')).toBe('/trade/futures?symbol=ETH-PERP');
  });
  it('opens the old Data downloads address under Trade at its part of Developers, in place (issues 14349, 15059)', () => {
    expect(opensInPlace('/trade/markets/downloads')).toBe('/developers?at=downloads');
    expect(opensInPlace('/trade/markets/downloads?kind=trades')).toBe('/developers?kind=trades&at=downloads');
    expect(opensInPlace('/developers/downloads')).toBe('/developers?at=downloads');
  });
  it('maps the old order and record pages onto Activity tabs', () => {
    expect(resolve('/uc/record')).toBe('/money/activity');
    expect(resolve('/uc/record', '?tab=trades')).toBe('/money/activity?tab=trades');
    expect(resolve('/uc/entrust/current')).toBe('/money/activity?tab=orders');
    expect(resolve('/uc/entrust/history')).toBe('/money/activity?tab=orders&status=closed');
  });
  it('lets the alias own its query keys and keeps the rest', () => {
    expect(resolve('/uc/entrust/current', '?tab=trades&page=2')).toBe('/money/activity?tab=orders&page=2');
  });
  it('keeps a plain alias a plain redirect and ignores rooms that are not aliases', () => {
    expect(resolve('/exchange')).toBe('/trade');
    expect(resolve('/exchange', '?simulated=true')).toBe('/trade?simulated=true');
    expect(resolve('/portfolio')).toBe('/money');
    expect(resolve('/bank')).toBeUndefined();
    expect(resolve('/uc/money')).toBe('/money');
    expect(resolve('/money')).toBeUndefined();
    expect(resolve('/coin/BTC')).toBeUndefined();
  });
});

describe('route table', () => {
  const follow = (start: string) => {
    let [path = '/', search = ''] = start.split(/(?=\?)/);
    for (let hop = 0; hop < 4; hop += 1) {
      const room = findRoom(path);
      const next = room ? resolveAlias(room, path, search) : undefined;
      if (!next) return `${path}${search}`;
      [path = '/', search = ''] = next.split(/(?=\?)/);
    }
    throw new Error(`alias chain too long from ${start}`);
  };
  it('keeps every old link working: each one ends on its new place', () => {
    const expected: Array<[string, string]> = [
      ['/index', '/'],
      ['/uc/money', '/money'],
      ['/portfolio', '/money'],
      ['/bank', '/bank'],
      ['/portfolio/BTC', '/coin/BTC'],
      ['/money/asset/BTC', '/coin/BTC'],
      ['/uc/record', '/money/activity'],
      ['/uc/entrust/current', '/money/activity?tab=orders'],
      ['/uc/entrust/history', '/money/activity?tab=orders&status=closed'],
      ['/exchange', '/trade'],
      ['/exchange/BTC-USDT', '/trade/spot/BTC-USDT'],
      ['/uc', '/uc/account'],
      ['/account', '/uc/account'],
      ['/uc/trade', '/view'],
      ['/helplist', '/help'],
      ['/reg', '/register'],
    ];
    for (const [from, to] of expected) expect(follow(from), from).toBe(to);
  });
  // Catches: an in-place room losing its alias target or resolving to the wrong room, so a deleted address draws nothing or the old page; the room table is plain data and no type ties inPlace to a reachable alias.
  it("opens a deleted address's target in place, keeping its own address (beta blueprint, issue 15059)", () => {
    expect(opensInPlace('/platform')).toBe('/home');
    expect(opensInPlace('/uc/trade')).toBe('/view');
    expect(opensInPlace('/uc/trade?tab=display')).toBe('/view?tab=display');
    expect(opensInPlace('/cannot-sign-in')).toBe('/findPwd?at=locked-out');
    expect(opensInPlace('/recover-account?token=abc')).toBe('/findPwd?token=abc&at=recovery-link');
    expect(opensInPlace('/appeal')).toBe('/findPwd?at=appeal');
    expect(opensInPlace('/completePasswordReset?code=abc')).toBe('/findPwd?code=abc');
    expect(opensInPlace('/status/confirm?token=abc')).toBe('/status?token=abc&at=confirm');
    expect(opensInPlace('/status/manage?token=abc')).toBe('/status?token=abc&at=manage');
    expect(opensInPlace('/status/unsubscribe?token=abc')).toBe('/status?token=abc&at=unsubscribe');
    expect(opensInPlace('/help/mule-policy')).toBe('/help?at=mule-policy');
    expect(opensInPlace('/help/official-channels')).toBe('/help?at=official-channels');
    expect(opensInPlace('/learn')).toBe('/help?at=learn');
    expect(opensInPlace('/app')).toBe('/help?at=app');
    expect(opensInPlace('/developers/hosts')).toBe('/developers?at=hosts');
    expect(opensInPlace('/developers/downloads?kind=trades')).toBe('/developers?kind=trades&at=downloads');
    expect(opensInPlace('/developers/permissions')).toBe('/developers?at=permissions');
    expect(opensInPlace('/developers/idempotency')).toBe('/developers?at=idempotency');
    expect(opensInPlace('/developers/changelog')).toBe('/developers?at=changelog');
    expect(opensInPlace('/developers/changelog/upcoming')).toBe('/developers?at=upcoming');
    expect(opensInPlace('/developers/errors/auth')).toBe('/developers?at=errors-auth');
    expect(opensInPlace('/fees/my-tier')).toBe('/fees?at=my-tier');
    expect(opensInPlace('/uc/safe/staff-access')).toBe('/uc/safe?at=staff-access');
    expect(opensInPlace('/uc/safe/compromised')).toBe('/uc/safe?at=compromised');
    expect(opensInPlace('/account/investing')).toBe('/money?at=trading');
    expect(opensInPlace('/uc/assets')).toBe('/money/move?at=assets');
    expect(opensInPlace('/bank/ramps/new')).toBe('/money/move?at=partner');
    expect(opensInPlace('/bank/ramps/new?request=r-1')).toBe('/money/move?request=r-1&at=partner');
    expect(opensInPlace('/developers/status')).toBe('/status?at=api');
    expect(opensInPlace('/announcement')).toBe('/notice');
    expect(opensInPlace('/announcement/n-1')).toBe('/notice/n-1');
    expect(opensInPlace('/ops')).toBeUndefined();
    expect(opensInPlace('/view')).toBeUndefined();
    for (const room of rooms.filter((candidate) => candidate.inPlace)) expect(room.alias, room.path).toBeDefined();
  });
  it('points every alias at a real, non-alias room and only uses :param names its own path has', () => {
    for (const room of rooms.filter((candidate) => candidate.alias)) {
      const target = (room.alias ?? '').split('?')[0] ?? '';
      const destination = findRoom(target.replace(/:[A-Za-z]+/g, 'x'));
      expect(destination, `${room.path} -> ${room.alias}`).toBeDefined();
      expect(destination?.alias, `${room.path} chains through ${destination?.path}`).toBeUndefined();
      const own = new Set((room.path.match(/:[A-Za-z]+/g) ?? []).map((name) => name));
      for (const name of room.alias?.match(/:[A-Za-z]+/g) ?? []) expect(own.has(name), `${room.path} lacks ${name}`).toBe(true);
    }
  });
  it("gives every redesigned screen a registered, existing screen folder (Home is B4's and may not exist yet)", () => {
    const ids = new Set(rooms.flatMap((room) => (room.screen ? [room.screen] : [])));
    expect([...ids].sort()).toEqual(Object.keys(screens).sort());
    for (const id of ids) {
      if (id === 'home') continue;
      const at = (folder: string) => existsSync(fileURLToPath(new URL(`${folder}/index.tsx`, import.meta.url)));
      const [feature, ...rest] = id.split('/');
      expect(at(['../features', feature, 'screen', ...rest].join('/')), id).toBe(true);
    }
  });
});

it('titles each desk market by its pair, so desk tabs can be told apart', () => {
  expect(deskPairLabel('/trade/spot/ETH-USDT')).toBe('ETH/USDT');
  expect(deskPairLabel('/exchange/eth_usdc')).toBe('ETH/USDC');
  expect(deskPairLabel('/trade/spot/BTC%2FUSDT')).toBe('BTC/USDT');
  expect(deskPairLabel('/trade')).toBeNull();
  expect(deskPairLabel('/trade/spot/BTC-USDT/extra')).toBeNull();
});

it('a coin link needs a session for the coin page, so a signed-out visitor gets the public Buy card instead', () => {
  expect(coinHref('BTC')).toBe('/coin/BTC');
  expect(coinHref('BTC', false)).toBe('/trade/buy?asset=BTC');
  expect(coinHref('A/B&C', false)).toBe('/trade/buy?asset=A%2FB%26C');
});

it('resolves each reserved Academy segment to its own row before the reader pattern (AC-order-01)', () => {
  const table: [string, string][] = [
    ['/academy', '/academy'],
    ['/academy/learning', '/academy/learning'],
    ['/academy/certificates', '/academy/certificates'],
    ['/academy/rooms', '/academy/rooms'],
    ['/academy/videos', '/academy/videos'],
    ['/academy/programmes', '/academy/programmes'],
    ['/academy/progress', '/academy/progress'],
    ['/academy/some-lesson', '/academy/:slug'],
    ['/academy/learning/course/markets', '/academy/learning/course/:slug'],
    [
      '/academy/learning/course/markets/assignment/0f8fad5b-d9cb-469f-a165-70867728950e',
      '/academy/learning/course/:slug/assignment/:itemId',
    ],
  ];
  for (const [path, row] of table) expect(findRoom(path)?.path, path).toBe(row);
  const exact = rooms.findIndex((room) => room.path === '/academy/rooms');
  expect(exact).toBeGreaterThan(-1);
  expect(exact).toBeLessThan(rooms.findIndex((room) => room.path === '/academy/:slug'));
});
