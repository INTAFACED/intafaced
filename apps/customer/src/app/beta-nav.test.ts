// The beta's moves in code: with the beta switch on, no button or code-driven move lands on a room the beta hides; it lands
// on the nearest room the beta shows (beta-volt.ts betaShownHref). Links are beta-links.test.ts's.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { betaHides, betaRoomList, betaShownHref, setBetaAccess, type BetaAccess, type BetaRooms } from './beta-volt';
import { leaveTo, navigate } from './location';
import { MOBILE_DOOR_ORDER, tabSpecs, type TabSpec } from './menus';
import { findRoom, rooms } from './navigation';
import betaScreens from './beta-screens.json';
import { visibleSections, type Tile } from '../features/more/screen/tiles';
import { moreCopy } from '../features/more/screen/copy';
import { betaAddressRedirect } from './feature-registry';

const list: BetaRooms = betaRoomList(betaScreens.rooms, rooms);
const root = join(__dirname, '..');
const files = (readdirSync(root, { recursive: true }) as string[])
  .filter((file) => /\.tsx?$/.test(file) && !/\.(test|spec|compare)\.tsx?$/.test(file) && !file.includes('harness'))
  .map((file) => join(root, file));
const at = (file: string, index: number) => `${file.slice(file.indexOf('/src/') + 1)}:${index + 1}`;

/**
 * Every app path written at the start of a navigate() or leaveTo() call: a quoted string, or a template literal's text up
 * to its first `${…}`, which counts as one path segment when it follows a `/` and as the end of the path otherwise.
 */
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
    // A Web3 Back button goes to /dex, a room the beta can hide.
    expect(targets.some(({ href }) => href === '/dex')).toBe(true);
  });

  it('lands every navigate() and leaveTo() target found in the sources on a room the beta shows', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    const hidden = targets.filter(({ href }) => betaHides(roomOf(href), list));
    expect(hidden.length, 'the beta hides some targets, so this test exercises the fallback').toBeGreaterThan(0);
    const dead: string[] = [];
    for (const { at, href } of targets) {
      navigate(href);
      if (betaHides(roomOf(path), list) || !findRoom(roomOf(path))) dead.push(`${at} navigate(${href}) -> ${path}`);
      leaveTo(href);
      if (betaHides(roomOf(loaded!), list)) dead.push(`${at} leaveTo(${href}) -> ${loaded}`);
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
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          if (/(?:\bhistory\.pushState|\blocation\.(?:assign|replace))\(|\blocation\.href\s*=(?!=)/.test(line)) found.push(at(file, index));
        });
    }
    expect(found, 'move with navigate() or leaveTo() (src/app/location.ts), so the beta can turn a hidden room aside').toEqual([]);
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

/** Desktop menu hrefs (door links and dropdown rows) missing from the phone bottom bar and More tiles at the exact same path. */
function desktopOnlyHrefs(
  tabs: readonly TabSpec[],
  tiles: readonly Pick<Tile, 'href'>[] = visibleSections().flatMap((group) => group.tiles),
): string[] {
  const phoneHrefs = new Set([
    ...MOBILE_DOOR_ORDER.flatMap((door) => {
      const tab = tabs.find((candidate) => candidate.door === door);
      return tab ? [tab.href] : [];
    }),
    ...tiles.map((tile) => tile.href),
  ]);
  const desktopHrefs = [...new Set(tabs.flatMap((tab) => [tab.href, ...tab.items.map((item) => item.href)]))];
  return desktopHrefs.filter((href) => !phoneHrefs.has(href));
}

describe("More on the beta: the redesign's Learn and account pages (#14543, #14542)", () => {
  it('offers Learn and the account overview as the first tiles a person looking for them meets, and opens both', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    setBetaAccess({});
    const tiles = visibleSections().flatMap((group) => group.tiles);
    // A tile's link is named by its title and its line, as a person and the desk walk read it.
    const named = (tile: Tile) => `${moreCopy.t(tile.title)} ${tile.line ? moreCopy.t(tile.line) : ''}`;
    const first = (words: RegExp) => tiles.find((tile) => words.test(named(tile)))?.href;
    expect(first(/Learn|Academy/)).toBe('/learn');
    expect(first(/^Account$|Your account|Investing/)).toBe('/account/investing');
    // Each opens on the beta, and so does the lesson a Learn card opens.
    for (const href of ['/learn', '/academy/some-lesson', '/account/investing']) expect(betaAddressRedirect(href), href).toBeUndefined();
  });
});

describe('desktop menus vs phone navigation on the beta (#12372)', () => {
  const ACCESS_PROFILES: ReadonlyArray<readonly [string, Partial<BetaAccess>]> = [
    ['personal', {}],
    ['venue', { venue: true }],
    ['all access', { business: true, venue: true, staking: true, vaults: true }],
  ];

  it('reaches every desktop tabSpecs href (simple and pro) from the phone bottom bar or More tiles at the same path', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    for (const [label, access] of ACCESS_PROFILES) {
      setBetaAccess(access);
      for (const mode of ['simple', 'pro'] as const) {
        for (const signedIn of [true, false]) {
          const tabs = tabSpecs(mode, signedIn);
          expect(tabs.length, `${label} ${mode} signedIn=${signedIn}`).toBeGreaterThan(0);
          expect(desktopOnlyHrefs(tabs), `${label} ${mode} signedIn=${signedIn}`).toEqual([]);
        }
      }
    }
  });

  it('fails on a planted desktop-only item, a desktop/phone path mismatch, or a dropped More tile', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    const tabs = tabSpecs('simple', true);
    const tiles = visibleSections().flatMap((group) => group.tiles);

    const withDesktopOnly = tabs.map((tab) =>
      tab.door === 'Trade' ? { ...tab, items: [...tab.items, { id: 'planted', href: '/trade/planted', icon: 'markets' as const }] } : tab,
    );
    expect(desktopOnlyHrefs(withDesktopOnly, tiles)).toEqual(['/trade/planted']);

    const withPathMismatch = tabs.map((tab) =>
      tab.door === 'Trade'
        ? { ...tab, items: tab.items.map((item) => (item.id === 'orders' ? { ...item, href: '/money/activity?tab=orders' } : item)) }
        : tab,
    );
    expect(desktopOnlyHrefs(withPathMismatch, tiles)).toEqual(['/money/activity?tab=orders']);

    const withoutPnl = tiles.filter((tile) => tile.href !== '/money/pnl');
    expect(desktopOnlyHrefs(tabs, withoutPnl)).toEqual(['/money/pnl']);
  });
});
