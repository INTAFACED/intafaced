import * as react from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BetaDroppedLink, betaDropsLink, betaRuntime, type JsxRuntime } from './beta-links';
import { betaRoomList, setBetaAccess, type BetaRooms } from './beta-volt';
import { isHiddenPath } from './feature-registry';
import { navigate } from './location';
import { rooms } from './navigation';
import betaScreens from './beta-screens.json';
import { betaJsxSource, betaVolt } from '../../vite.config';

const list: BetaRooms = betaRoomList(betaScreens.rooms, rooms);
const hidden = list.find(([route, on]) => !on && !route.includes(':'))![0];
const shown = list.find(([route, on]) => on && !route.includes(':'))![0];
const everyRoom: BetaRooms = betaRoomList(
  rooms.map((room) => room.path),
  rooms,
);
const runtime = betaRuntime<JsxRuntime>(react);
const jsx = runtime.jsx! as typeof react.jsx;

afterEach(() => {
  vi.unstubAllGlobals();
  setBetaAccess({ business: false, venue: false });
});

describe("the beta's JSX runtime", () => {
  it('draws no link to a room the beta hides, with its query or hash, and keeps every other link', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
    const page = jsx('p', {
      children: [
        jsx('a', { href: `${hidden}?from=home#top`, children: 'gone' }, 'a'),
        jsx('a', { href: shown, children: 'kept' }, 'b'),
        jsx('a', { href: 'https://example.com/trade', children: 'site' }, 'c'),
        jsx('a', { href: '#part', children: 'here' }, 'd'),
      ],
    });
    expect(renderToStaticMarkup(page)).toBe(
      `<p><a href="${shown}">kept</a><a href="https://example.com/trade">site</a><a href="#part">here</a></p>`,
    );
  });
});

describe("the beta's parked rooms", () => {
  it("leave out the desk's account sheet (/trade/futures?open=account) without the venue door, and keep the desk (#13203)", () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', everyRoom);
    let at = '';
    vi.stubGlobal('history', { pushState: (_s: unknown, _t: string, to: string) => void (at = to) });
    vi.stubGlobal('window', { dispatchEvent: () => true, scrollTo: () => undefined });
    vi.stubGlobal('PopStateEvent', class {});
    const sheet = '/trade/futures?open=account';
    expect([sheet, `${sheet}#funds`, '/trade/futures?from=more&open=account'].filter((href) => !isHiddenPath(href))).toEqual([]);
    expect([sheet, '/trade/futures?from=more&open=account'].filter((href) => !betaDropsLink(href))).toEqual([]);
    expect(jsx('a', { href: sheet }).type).toBe(BetaDroppedLink);
    expect(
      ['/trade/futures', '/trade/futures?open=alerts', '/trade/futures?symbol=ETH-PERP'].filter(
        (href) => isHiddenPath(href) || betaDropsLink(href),
      ),
    ).toEqual([]);
    navigate(`${sheet}#funds`);
    expect(at).toBe('/trade/futures');
    navigate('/trade/futures?symbol=ETH-PERP&open=account');
    expect(at).toBe('/trade/futures?symbol=ETH-PERP');
    setBetaAccess({ business: false, venue: true });
    expect(isHiddenPath(sheet)).toBe(false);
    navigate(sheet);
    expect(at).toBe(sheet);
  });
});

describe("the beta's build", () => {
  const plugin = (on: boolean) => betaVolt(on ? { INTAFACED_BETA_VOLT_ONLY: '1' } : {});
  const resolve = (on: boolean, source: string, importer = '/app/src/Room.tsx') =>
    (plugin(on).resolveId as (source: string, importer?: string) => string | null)(source, importer);

  it("gives every module the beta's runtime with the switch on, and React's own with it off", () => {
    for (const source of ['react/jsx-runtime', 'react/jsx-dev-runtime']) {
      const swapped = resolve(true, source);
      expect(swapped).toMatch(/^\0intafaced-beta:/);
      expect(resolve(true, source, swapped!)).toBeNull();
      expect(resolve(false, source)).toBeNull();
    }
    expect(resolve(true, 'react')).toBeNull();
    expect(betaJsxSource('react/jsx-runtime')).toContain('export const jsxs = runtime.jsxs;');
  });
});
