import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { customerRoomHref, inboxRoomHref, roomAtAddress, safeReturnTo } from './navigation';

it('returns a signed-in customer to a requested room, but refuses external and team redirects', () => {
  expect(safeReturnTo('/bank/spaces')).toBe('/bank/spaces');
  expect(safeReturnTo('//example.com')).toBe('/home');
  expect(safeReturnTo('/ops')).toBe('/home');
  expect(safeReturnTo('/helpdetail?id=kb-signed-in-only')).toBe('/helpdetail?id=kb-signed-in-only');
  expect(safeReturnTo('/help/section/withdrawals')).toBe('/help/section/withdrawals');
  expect(safeReturnTo('/login')).toBe('/home');
  expect(safeReturnTo('/register')).toBe('/home');
});

it('never attaches a refused destination fragment to the fallback or accepts external authority', () => {
  for (const destination of [
    'https://outside.invalid/bank/spaces#private',
    '//outside.invalid/bank/spaces#private',
    '/\t/outside.invalid/bank/spaces#private',
    '/\\outside.invalid/bank/spaces#private',
    'javascript:alert(1)#private',
    '/login?redirect=%2Fbank%2Fspaces#private',
    '/register#private',
    '/ops#private',
    '/platform#private',
    '/wallet/venue#private',
    '/money/../ops#private',
    '/unknown-room#private',
  ])
    expect(safeReturnTo(destination)).toBe('/home');
});

it('lets a message lead to a Web3 room, but never to the Team desk, and never makes either a sign-in return target', () => {
  expect(inboxRoomHref('/wallet/venue')).toBe('/wallet/venue');
  expect(customerRoomHref('/wallet/venue')).toBeUndefined();
  expect(safeReturnTo('/wallet/venue')).toBe('/home');
  expect(inboxRoomHref('/money')).toBe('/money');
  for (const path of ['/ops', '/platform', '//external.invalid', '/nowhere-at-all']) expect(inboxRoomHref(path), path).toBeUndefined();
});

// Catches: a notice, push or email that leads to a page that left the app or was never in it, to the Team desk, the sign-in page or another website, or to the wrong tab; svc-notify writes its links as text, so no type ties them to the room table.
it('every link svc-notify writes opens a page the app has', () => {
  const asking = new Set<string>();
  for (const file of ['events.ts', 'market-halt-notice.ts', 'alerts/service.ts', 'alerts/waits.ts']) {
    const source = readFileSync(new URL(`../../../../services/svc-notify/src/${file}`, import.meta.url), 'utf8');
    const links = [...source.matchAll(/\bhref: (?:'([^'\n]*)'|`([^`\n]*)`)|'(\/[^'\n]*)'|`(\/[^`\n]*)`/g)].map((found) =>
      found
        .slice(1)
        .find((link) => link !== undefined)!
        .replace(/\$\{[^}]*\}/g, 'x1'),
    );
    expect(links, file).not.toEqual([]);
    for (const link of links) {
      const room = roomAtAddress(link.split('?')[0]!);
      expect(room && !room.gone && !room.publicFrame && inboxRoomHref(link), `${file}: ${link}`).toBe(link);
      if (link.includes('?')) asking.add(link);
    }
  }
  expect([...asking].sort()).toEqual([
    '/money/activity?tab=transfers',
    '/p2p?makerId=x1',
    '/trade/futures?symbol=x1&wait=x1',
    '/trade/perps?symbol=x1',
  ]);
});
