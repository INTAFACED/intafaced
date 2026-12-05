// A page that can't do anything yet is hidden from the beta until it works, by one switch: its feature row's `status`
// (intafaced#13217; Mining is the first). Off, the beta's build leaves it out of the top bar, the menus, the phone dock,
// More, search and in-app links, and its address sends the person to the nearest room the beta shows; on, every one of
// those brings it back. Every other build shows it either way.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList, setBetaAccess } from './beta-volt';
import { betaAddressRedirect, betaHidden, features, type FeatureStatus } from './feature-registry';
import { MOBILE_DOOR_ORDER, tabSpecs } from './menus';
import { rooms, searchRooms } from './navigation';
import betaScreens from './beta-screens.json';
import { allServices, visibleSections } from '../features/more/screen/tiles';

const MINING = ['/mining', '/mining/workers', '/mining/shares', '/mining/rewards', '/mining/status', '/mining/workers/w-1'];
const row = features.find((feature) => feature.id === 'mining')!;
const setSwitch = (status: FeatureStatus) => void ((row as { status: FeatureStatus }).status = status);
const pathOf = (href: string) => href.split(/[?#]/)[0]!;

/** Every place a person finds a page: the top bar's doors and rows and the phone's dock, both modes; More; search. */
function placesShowing(path: string): string[] {
  const menus = (['simple', 'pro'] as const).flatMap((mode) =>
    tabSpecs(mode, true).flatMap((tab) => [tab.href, ...tab.items.map((item) => item.href)].map((href) => `${mode} menus ${href}`)),
  );
  const more = visibleSections().flatMap(({ tiles }) => tiles.map((tile) => `More ${tile.href}`));
  const services = allServices().flatMap((group) => group.rooms.map((room) => `All services ${room.path}`));
  const search = searchRooms('mining', 'Personal', 'en').map((room) => `search ${room.path}`);
  return [...menus, ...more, ...services, ...search].filter((place) => {
    const href = place.split(' ').at(-1)!;
    return pathOf(href) === path || pathOf(href).startsWith(`${path}/`);
  });
}

afterEach(() => {
  setSwitch('blocked');
  vi.unstubAllGlobals();
  setBetaAccess({});
});

describe("a page's switch on the beta (#13217)", () => {
  it('Mining has its own row, switched off, naming why its main action cannot finish', () => {
    expect(row).toMatchObject({ id: 'mining', status: 'blocked', tab: 'more' });
    expect(row.reason).toMatch(/connecting a rig to the pool/);
    for (const path of MINING)
      expect(
        features.filter((feature) => feature.paths.some((p) => p === path || p === '/mining/*')).map((f) => f.id),
        path,
      ).toEqual(['mining']);
    // The phone dock holds the doors, never Mining itself.
    expect(MOBILE_DOOR_ORDER.join(' ')).not.toMatch(/mining/i);
  });

  it('off: the beta leaves Mining out of every menu, More, search and link, and its address goes Home', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    // Mining's rooms are on the beta's own list (an Order 1 step showed them), so only the switch keeps them off.
    for (const path of ['/mining', '/mining/workers', '/mining/status']) expect(betaScreens.rooms, path).toContain(path);
    for (const path of MINING) {
      expect(betaHidden(path), path).toBe(true);
      expect(betaAddressRedirect(path), path).toBe('/home');
    }
    expect(placesShowing('/mining')).toEqual([]);
    // A room the beta shows keeps its address, and so does a public page, which the beta never hides.
    expect(betaAddressRedirect('/home')).toBeUndefined();
    expect(betaAddressRedirect('/more')).toBeUndefined();
    expect(betaAddressRedirect('/rulebook')).toBeUndefined();
  });

  it('on: the same switch brings Mining back to More, search and its address', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    setSwitch('live');
    for (const path of ['/mining', '/mining/workers', '/mining/status']) {
      expect(betaHidden(path), path).toBe(false);
      expect(betaAddressRedirect(path), path).toBeUndefined();
    }
    expect(placesShowing('/mining')).toEqual(expect.arrayContaining(['More /mining', 'All services /mining', 'search /mining']));
    setSwitch('blocked');
    expect(placesShowing('/mining')).toEqual([]);
  });

  it('every build but the beta shows Mining and redirects nothing, switch on or off', () => {
    for (const status of ['blocked', 'live'] as const) {
      setSwitch(status);
      for (const path of MINING) {
        expect(betaHidden(path), path).toBe(false);
        expect(betaAddressRedirect(path), path).toBeUndefined();
      }
      expect(placesShowing('/mining')).toContain('More /mining');
    }
  });

  it("never sends away a deep link to a room the account may hold before the account's answer comes", () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    setBetaAccess({});
    const needing = features.filter((feature) => feature.status === 'live' && feature.needs).flatMap((feature) => feature.paths);
    const shownOnBeta = needing.filter((path) => betaScreens.rooms.includes(path));
    expect(shownOnBeta.length, 'the beta shows rooms that wait on the account').toBeGreaterThan(0);
    for (const path of shownOnBeta) {
      expect(betaHidden(path), `${path} is off the menus until the answer`).toBe(true);
      expect(betaAddressRedirect(path), `${path} keeps its address`).toBeUndefined();
    }
  });
});
