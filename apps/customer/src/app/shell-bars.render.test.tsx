// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider } from '../features/session/session';
import { PublicRoutes } from '../features/public/PublicRoutes';
import { Shell } from './Shell';
import { appTab } from './app-links';
import { findRoom } from './navigation';

let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 503 })),
  );
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function phone(path: string) {
  await act(async () =>
    root.render(
      <SessionProvider>
        <Shell door={findRoom(path)?.door} path={path}>
          room
        </Shell>
      </SessionProvider>,
    ),
  );
  const bar = host.querySelector('.app-topbar-p')!;
  return {
    title: bar.querySelector('.app-title')?.textContent ?? null,
    back: bar.querySelector('a.app-iconkey')?.getAttribute('aria-label') ?? null,
    lit: host.querySelector('.app-tabbar a[aria-current="page"]')?.textContent ?? null,
  };
}

describe("the shared bars are the drawing's (#15490)", () => {
  // Catches: an inner page on the phone showing the avatar and search field, or the wrong lit tab, because it has no PageHead or its route sits outside the tab's door (#15490); no type ties a route to its bar title or tab, and the room tests render without the shell.
  it("names an inner page on the phone's bar with Back and its title, from its route, with no page asking", async () => {
    expect(await phone('/fees')).toEqual({ title: 'Fees', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/developers')).toEqual({ title: 'Developers', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/help')).toEqual({ title: 'Help', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/helpdetail')).toEqual({ title: 'Help', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/status')).toEqual({ title: 'Status', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/notifications')).toEqual({ title: 'Notifications', back: 'Back to Home', lit: null });
  });

  // Catches: Home taking a route title, or the coin page lighting Trade from its door (#15490); the door is typed but says nothing of the drawn tab.
  it('leaves Home untitled, and lights Home on the coin page', async () => {
    expect((await phone('/home')).title).toBeNull();
    expect(appTab(findRoom('/coin/BTC')?.door, '/coin/BTC')).toBe('home');
  });

  // Catches: the public footer coming back on the app's framed pages or Get back in, or vanishing from the public site (#15490); PublicRoutes draws it for every route and no other test looks.
  it("draws no footer on the app's own pages or Get back in; the public site keeps its own", async () => {
    const footer = async (path: string, framed: boolean) => {
      await act(async () =>
        root.render(
          <SessionProvider>
            <PublicRoutes path={path} SharedResult={() => null} framed={framed} />
          </SessionProvider>,
        ),
      );
      return host.querySelector('footer.public-footer') !== null;
    };
    expect(await footer('/fees', true)).toBe(false);
    expect(await footer('/findPwd', false)).toBe(false);
    expect(await footer('/about-us', false)).toBe(true);
  });
});
