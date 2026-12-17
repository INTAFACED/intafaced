// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider, TestSessionProvider } from '../features/session';
import { PublicRoutes } from '../features/public/PublicRoutes';
import { inExchangeFrame } from '../features/protocol/shell-state';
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
  // Catches: an inner page on the phone showing the avatar and search field, or the wrong lit tab, because it has no PageHead or its route sits outside the tab's door; no type ties a route to its bar title or tab, and the room tests render without the shell.
  it("names an inner page on the phone's bar with Back and its title, from its route, with no page asking", async () => {
    expect(await phone('/fees')).toEqual({ title: 'Fees', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/developers')).toEqual({ title: 'Developers', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/help')).toEqual({ title: 'Help', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/helpdetail')).toEqual({ title: 'Help', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/status')).toEqual({ title: 'Status', back: 'Back to Account', lit: 'Account' });
    expect(await phone('/notifications')).toEqual({ title: 'Notifications', back: 'Back to Home', lit: null });
  });

  // Catches: Home taking a route title, or the coin page lighting Trade from its door; the door is typed but says nothing of the drawn tab.
  it('leaves Home untitled, and lights Home on the coin page', async () => {
    expect((await phone('/home')).title).toBeNull();
    expect(appTab(findRoom('/coin/BTC')?.door, '/coin/BTC')).toBe('home');
  });

  // Catches: the public footer coming back on the app's framed pages or Get back in, or vanishing from the public site; PublicRoutes draws it for every route and no other test looks.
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

  // Catches: beta wallet routes falling back to Web3Shell (wrong nav, solid white silhouette avatar), support ticket sub-screen showing avatar + open search instead of Back + title + search + bell, or legacy public-footer leaking onto beta routes; no type ties shell routing, phone bar, or footer omission together.
  it('unifies consumer AppShell across beta wallet, support ticket, and public beta routes (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    for (const walletPath of ['/wallet', '/wallet/venue', '/wallet/embedded', '/wallet/send']) {
      expect(inExchangeFrame(walletPath)).toBe(true);
      expect(await phone(walletPath)).toEqual({ title: 'Wallet', back: 'Back to Money', lit: 'Money' });
    }
    expect(inExchangeFrame('/wallet/activity')).toBe(false);
    expect(inExchangeFrame('/dex')).toBe(false);

    const api = {
      query: () => new Promise(() => undefined),
      call: async () => ({ ok: true as const, data: { userId: 'u-1', handle: 'trader' } }),
    };
    const signedInBar = async (path: string, wide: boolean) => {
      vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: wide }));
      await act(async () =>
        root.render(
          <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api }}>
            <Shell door={findRoom(path)?.door} path={path}>
              room
            </Shell>
          </TestSessionProvider>,
        ),
      );
      await act(async () => undefined);
    };

    await signedInBar('/support/tickets/7a2e4821-0000-4000-8000-000000000001', false);
    const ticketPhoneBar = host.querySelector('.app-topbar-p')!;
    expect(ticketPhoneBar.querySelector('a.app-iconkey')?.getAttribute('aria-label')).toBe('Back to Help');
    expect(ticketPhoneBar.querySelector('.app-title')?.textContent).toBe('Support request');
    expect(ticketPhoneBar.querySelector('button.app-avatar')).toBeNull();
    expect(ticketPhoneBar.querySelector('button.tb-search')?.getAttribute('aria-label')).toBe('Search');
    expect(ticketPhoneBar.querySelector('[data-testid="tb-bell"]')?.getAttribute('aria-label')).toBe('Notifications');
    expect(host.querySelector('.app-tabbar a[aria-current="page"]')?.textContent).toBe('Account');

    await signedInBar('/wallet/embedded', true);
    const desktopBar = host.querySelector('.app-topbar-l')!;
    expect(host.querySelector('[data-shell="web3"]')).toBeNull();
    expect(desktopBar.querySelector('nav a[aria-current="page"]')?.textContent).toBe('Money');
    const avatar = desktopBar.querySelector('button.app-avatar');
    expect(avatar?.textContent).toBe('TR');
    expect(desktopBar.querySelector('.tb-account > .tb-icon-button')).toBeNull();

    for (const betaPublicPath of ['/fees', '/developers', '/status', '/help', '/support/guest/verify', '/support/guest/request']) {
      await act(async () =>
        root.render(
          <SessionProvider>
            <PublicRoutes path={betaPublicPath} SharedResult={() => null} framed={false} />
          </SessionProvider>,
        ),
      );
      expect(host.querySelector('footer.public-footer'), betaPublicPath).toBeNull();
    }
  });
});
