import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList, setBetaAccess, type BetaRooms } from './beta-volt';
import { navigate } from './location';
import { resolveAlias, rooms } from './navigation';
import betaScreens from './beta-screens.json';

const list: BetaRooms = betaRoomList(betaScreens.rooms, rooms);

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
