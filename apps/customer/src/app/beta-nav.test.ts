import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { betaHides, betaRoomList, betaShownHref, setBetaAccess, type BetaAccess, type BetaRooms } from './beta-volt';
import { APP_LINKS, appMenuLinks } from './app-links';
import { leaveTo, navigate } from './location';
import { findRoom, opensInPlace, resolveAlias, rooms } from './navigation';
import betaScreens from './beta-screens.json';
import { visibleSections, type Tile } from '../features/more/screen/tiles';
import { moreCopy } from '../features/more/screen/copy';
import { betaAddressRedirect } from './feature-registry';

const list: BetaRooms = betaRoomList(betaScreens.rooms, rooms);
const root = join(__dirname, '..');
const files = (readdirSync(root, { recursive: true }) as string[])
  .filter((file) => /\.tsx?$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file) && !file.includes('harness'))
  .map((file) => join(root, file));
const at = (file: string, index: number) => `${file.slice(file.indexOf('/src/') + 1)}:${index + 1}`;

const targets = files.flatMap((file) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((line, index) =>
      [...line.matchAll(/\b(?:navigate|leaveTo)\(\s*(?:(['"])(\/[^'"]*)\1|`(\/[^`$]*)(\$\{)?)/g)].map((match) => ({
        at: at(file, index),
        href: match[2] ?? (match[4] && match[3]!.endsWith('/') ? `${match[3]}x` : match[3]!),
      })),
    ),
);

let path = '/';
let loaded: string | undefined;
beforeEach(() => {
  path = '/';
  loaded = undefined;
  const move = (_state: unknown, _title: string, to: string) => void (path = to);
  vi.stubGlobal('history', { pushState: move, replaceState: move });
  vi.stubGlobal('window', { dispatchEvent: () => true, scrollTo: () => undefined });
  vi.stubGlobal('PopStateEvent', class {});
  vi.stubGlobal('location', { assign: (to: string) => void (loaded = to) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  setBetaAccess({});
});
const roomOf = (href: string) => href.split(/[?#]/)[0]!;

describe("the beta's moves in code", () => {
  it('reads the navigate() targets', () => {
    expect(targets.length).toBeGreaterThan(40);
    expect(targets.some(({ href }) => href === '/uc/safe')).toBe(true);
  });

  it('lands every navigate() and leaveTo() target found in the sources on a room the beta shows', () => {
    // No move in the code leads to a hidden room any more, so the second list hides Security, which several moves open.
    const noSecurity = betaRoomList(
      betaScreens.rooms.filter((room) => !room.startsWith('/uc/safe')),
      rooms,
    );
    const hidden = targets.filter(({ href }) => betaHides(roomOf(href), noSecurity));
    expect(hidden.length, 'the beta hides some targets, so this test exercises the fallback').toBeGreaterThan(0);
    const dead: string[] = [];
    for (const shown of [list, noSecurity]) {
      vi.stubGlobal('__BETA_VOLT_ROOMS__', shown);
      for (const { at, href } of targets) {
        navigate(href);
        if (betaHides(roomOf(path), shown) || !findRoom(roomOf(path))) dead.push(`${at} navigate(${href}) -> ${path}`);
        leaveTo(href);
        if (betaHides(roomOf(loaded!), shown)) dead.push(`${at} leaveTo(${href}) -> ${loaded}`);
      }
    }
    expect(dead).toEqual([]);
  });

  it('goes to the nearest parent the beta shows, else Home, and keeps a shown target whole', () => {
    const made: BetaRooms = [
      ['/home', true],
      ['/dex', true],
      ['/dex/pools', false],
      ['/dex/pools/:id', false],
      ['/wallet', false],
      ['/wallet/send', false],
    ];
    expect(betaShownHref('/dex/pools/7?tab=a#b', made)).toBe('/dex');
    expect(betaShownHref('/wallet/send', made)).toBe('/home');
    expect(betaShownHref('/dex?x=1#y', made)).toBe('/dex?x=1#y');
    expect(betaShownHref('https://example.com/wallet', made)).toBe('https://example.com/wallet');
    expect(
      betaShownHref('/wallet', [
        ['/home', false],
        ['/wallet', false],
      ]),
    ).toBe('/');
  });

  it('changes nothing with the switch off', () => {
    for (const { href } of targets) {
      expect(betaShownHref(href)).toBe(href);
      navigate(href);
      expect(path).toBe(href);
      leaveTo(href);
      expect(loaded).toBe(href);
    }
  });

  it('moves only through navigate() or leaveTo(), never history.pushState or location.assign directly', () => {
    const found: string[] = [];
    for (const file of files) {
      if (file.endsWith('/app/location.ts') || file.endsWith('/shared/route-watch.ts')) continue;
      // A page of its own (walk-away.html), built without the app: it has no rooms to hide, and may load nothing of ours that could.
      if (file.includes('/next/public/')) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          if (/(?:\bhistory\.pushState|\blocation\.(?:assign|replace))\(|\blocation\.href\s*=(?!=)/.test(line)) found.push(at(file, index));
        });
    }
    expect(found, 'move with navigate() or leaveTo() (src/app/location.ts), so the beta can turn a hidden room aside').toEqual([]);
  });
});

describe("a move before this person's venue and business answers are in (#16649)", () => {
  // Catches: "no answer yet" read as "no", which takes the Trading account off the phone's /trade/account at a cold start.
  it('opens every old address of ours whole, the Trading account on a phone among them', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    setBetaAccess({ business: null, venue: null });
    const aliases = rooms.flatMap((room) =>
      [room.alias, room.phoneAlias].flatMap((alias) =>
        alias ? [resolveAlias(room, room.path.replace(/:\w+/g, 'BTC-USDT'), '', alias)!] : [],
      ),
    );
    expect(aliases).toContain('/trade/futures?open=account');
    const landings = () =>
      aliases.map((href) => {
        navigate(href);
        return `${href} -> ${path}`;
      });
    const waiting = landings();
    expect(waiting).toContain('/trade/futures?open=account -> /trade/futures?open=account');
    setBetaAccess({ business: true, venue: true });
    expect(waiting).toEqual(landings());
  });

  it('keeps the address of a room that waits on the answer, and drops it once the answer is no', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    const waiting = ['/trade/futures?symbol=ETH-PERP&open=account', '/trade/positions', '/fees?at=my-tier'];
    const land = (href: string) => {
      navigate(href);
      return path;
    };
    setBetaAccess({ business: null, venue: null });
    expect(waiting.map(land)).toEqual(waiting);
    setBetaAccess({ business: false, venue: false });
    expect(waiting.map(land)).toEqual(['/trade/futures?symbol=ETH-PERP', '/trade', '/home']);
  });
});

describe('the wallet section tabs, which move in code', () => {
  it('in the beta, list no section whose room it hides, and with the switch off list every section', async () => {
    const { WALLET_SECTIONS, walletSections } = await import('../features/protocol/routes');
    const shown = walletSections(list);
    for (const id of shown) expect(betaHides(WALLET_SECTIONS[id], list), `${id} (${WALLET_SECTIONS[id]})`).toBe(false);
    for (const id of Object.keys(WALLET_SECTIONS) as (keyof typeof WALLET_SECTIONS)[])
      if (!shown.includes(id)) expect(betaHides(WALLET_SECTIONS[id], list), id).toBe(true);
    expect(walletSections(undefined)).toEqual(Object.keys(WALLET_SECTIONS));
  });
});

describe("More on the beta: the redesign's account page (#14542); Learn is a part of Help (issue 15059)", () => {
  it('offers the account overview as the first tile a person looking for it meets, and opens it and the Learn address', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    setBetaAccess({});
    const tiles = visibleSections().flatMap((group) => group.tiles);
    const named = (tile: Tile) => `${moreCopy.t(tile.title)} ${tile.line ? moreCopy.t(tile.line) : ''}`;
    const first = (words: RegExp) => tiles.find((tile) => words.test(named(tile)))?.href;
    expect(opensInPlace('/learn')).toBe('/help?at=learn');
    expect(first(/^Account$|Your account|Investing/)).toBe('/money?at=trading');
    for (const href of ['/learn', '/academy/some-lesson', '/account/investing']) expect(betaAddressRedirect(href), href).toBeUndefined();
  });
});

describe("the app's four places on the beta, the same on the laptop bar and the phone tab bar (#12372)", () => {
  const ACCESS_PROFILES: ReadonlyArray<readonly [string, Partial<BetaAccess>]> = [
    ['personal', {}],
    ['venue', { venue: true }],
    ['all access', { business: true, venue: true }],
  ];

  it('opens a room the beta shows from each of the four places and Help, for every account', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    for (const [label, access] of ACCESS_PROFILES) {
      setBetaAccess(access);
      expect(
        appMenuLinks().filter((href) => betaHides(href, list)),
        label,
      ).toEqual([]);
    }
    expect(betaHides(APP_LINKS.home, list)).toBe(false);
    expect(betaHides(APP_LINKS.trade, list)).toBe(false);
    expect(betaHides(APP_LINKS.money, list)).toBe(false);
    expect(betaHides(APP_LINKS.account, list)).toBe(false);
  });

  it('fails on a planted place the beta hides', () => {
    const made: BetaRooms = [
      ['/home', true],
      ['/trade/futures', true],
      ['/money', false],
      ['/uc/account', true],
      ['/help', true],
    ];
    expect(appMenuLinks().filter((href) => betaHides(href, made))).toEqual(['/money']);
  });
});
