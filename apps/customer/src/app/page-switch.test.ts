import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList, setBetaAccess } from './beta-volt';
import { betaAddressRedirect, betaHidden, features, type FeatureStatus } from './feature-registry';
import { APP_LINKS, appMenuLinks } from './app-links';
import { rooms, searchRooms } from './navigation';
import betaScreens from './beta-screens.json';
import { allServices, visibleSections } from '../features/more/screen/tiles';

const AGENTS = ['/agents', '/agents/new', '/agents/connect'];
const row = features.find((feature) => feature.id === 'agents')!;
const setSwitch = (status: FeatureStatus) => void ((row as { status: FeatureStatus }).status = status);
const pathOf = (href: string) => href.split(/[?#]/)[0]!;

function placesShowing(path: string): string[] {
  const menus = appMenuLinks().map((href) => `menus ${href}`);
  const more = visibleSections().flatMap(({ tiles }) => tiles.map((tile) => `More ${tile.href}`));
  const services = allServices().flatMap((group) => group.rooms.map((room) => `All services ${room.path}`));
  const search = searchRooms('agents', 'Personal', 'en').map((room) => `search ${room.path}`);
  return [...menus, ...more, ...services, ...search].filter((place) => {
    const href = place.split(' ').at(-1)!;
    return pathOf(href) === path || pathOf(href).startsWith(`${path}/`);
  });
}

afterEach(() => {
  setSwitch('live');
  vi.unstubAllGlobals();
  setBetaAccess({});
});

describe("a page's switch on the beta (#13217)", () => {
  it('off: the beta leaves Agents out of every menu, More, search and link, and its address goes Home', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    setSwitch('blocked');
    for (const path of AGENTS) expect(betaScreens.rooms, path).toContain(path);
    for (const path of AGENTS) {
      expect(betaHidden(path), path).toBe(true);
      expect(betaAddressRedirect(path), path).toBe('/home');
    }
    expect(placesShowing('/agents')).toEqual([]);
    expect(betaAddressRedirect('/home')).toBeUndefined();
    expect(betaAddressRedirect('/more')).toBeUndefined();
  });

  it('on: the same switch brings Agents back to More, search and its address', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    setSwitch('live');
    for (const path of AGENTS) {
      expect(betaHidden(path), path).toBe(false);
      expect(betaAddressRedirect(path), path).toBeUndefined();
    }
    expect(placesShowing('/agents')).toEqual(expect.arrayContaining(['More /agents', 'All services /agents', 'search /agents']));
    setSwitch('blocked');
    expect(placesShowing('/agents')).toEqual([]);
  });

  it('every build but the beta shows Agents and redirects nothing, switch on or off', () => {
    for (const status of ['blocked', 'live'] as const) {
      setSwitch(status);
      for (const path of AGENTS) {
        expect(betaHidden(path), path).toBe(false);
        expect(betaAddressRedirect(path), path).toBeUndefined();
      }
      expect(placesShowing('/agents')).toContain('More /agents');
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
