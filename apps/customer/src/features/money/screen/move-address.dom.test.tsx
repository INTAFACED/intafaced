// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { savePreferences } from '../../../shared/preferences';
import { betaHides, betaRoomList } from '../../../app/beta-volt';
import betaScreens from '../../../app/beta-screens.json';
import { findRoom, rooms, safeReturnTo } from '../../../app/navigation';

const venue = { on: true, owner: null as string | null, route: null as object | null };
const unanswered = () => new Promise(() => undefined);
const venueStatus = () =>
  venue.on
    ? { enabled: true, available: true, test: true, chainId: 421614, venue: { id: 'test-venue', displayName: 'TEST venue' } }
    : { enabled: false };
const sessionApi = {
  query: unanswered,
  mutate: unanswered,
  call: unanswered,
  rest: (path: string) => (path === '/venue/status' ? Promise.resolve({ ok: true, data: venueStatus() }) : unanswered()),
  canWrite: () => false,
};

import { TestResourceProvider } from '../../../shared/resource';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import MoneyScreen from './index';
const screen = (path: string) => (
  <TestResourceProvider
    value={(_load, key) =>
      key.startsWith('venue-deposit-panel:')
        ? {
            resource: { status: 'ready', data: { enabled: true, available: true, deposit: venue.route } as never },
            reload: () => undefined,
          }
        : { resource: { status: 'loading' }, reload: () => undefined }
    }
  >
    <TestWalletProvider
      value={
        venue.owner
          ? { status: 'connected', address: venue.owner, chainId: 421614, guard: null, wallets: [] }
          : { status: 'disconnected', address: null, wallets: [] }
      }
    >
      <TestSessionProvider value={{ session: null, userId: 'TEST-user', api: sessionApi }}>
        <MoneyScreen path={path} search="" params={{}} />
      </TestSessionProvider>
    </TestWalletProvider>
  </TestResourceProvider>
);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-12T00:00:00Z'));
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
});

// Catches: /money/move opening Money without the Move money sheet, or closing it leaving the address behind; no type ties an address to a sheet.
it('/money/move opens Money with the Move money sheet, through sign-in and on the beta, and closing it leaves /money', async () => {
  expect(findRoom('/money/move')?.screen).toBe('money');
  expect(safeReturnTo('/money/move')).toBe('/money/move');
  expect(betaHides('/money/move', betaRoomList(betaScreens.rooms, rooms))).toBe(false);
  for (const on of [true, false]) {
    venue.on = on;
    history.replaceState(null, '', '/money/move');
    const host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => root!.render(screen('/money/move')));
    const sheet = document.querySelector('.app-sheet[role="dialog"]');
    expect(sheet?.querySelector('h2')?.textContent, `venue on: ${on}`).toBe('Move money');
    expect(host.querySelector('[data-testid="assets-by-source"]') !== null).toBe(on);
    await act(async () => sheet!.querySelector<HTMLElement>('button[aria-label="Close"]')!.click());
    expect(location.pathname).toBe('/money');
    await act(async () => root!.render(screen('/money')));
    expect(document.querySelector('.app-sheet')).toBeNull();
    act(() => root!.unmount());
  }
});

// Catches: "Another wallet" naming the venue's bridge, which credits the wallet that sends and not this person; both are valid addresses, so no type tells them apart.
it('a deposit from another wallet names the person’s own wallet, unless the venue says its address credits their account', async () => {
  const owner = `0x${'1'.repeat(40)}`;
  const bridge = `0x${'b'.repeat(40)}`;
  const route = { chainId: 421614, token: `0x${'c'.repeat(40)}`, tokenDecimals: 6, address: bridge, asset: 'USDC' };
  venue.on = true;
  venue.owner = owner;
  const press = async (name: string) => {
    const key = [...document.querySelectorAll<HTMLElement>('.app-sheet button')].find((b) => b.textContent?.includes(name));
    await act(async () => key!.click());
  };
  for (const [credits, shown] of [
    ['sender', owner],
    [undefined, owner],
    ['account', bridge],
  ] as const) {
    venue.route = { ...route, credits };
    history.replaceState(null, '', '/money/move');
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => root!.render(screen('/money/move')));
    await press('Your wallet');
    await press('Another wallet');
    expect(document.querySelector('[data-testid="move-deposit-address"]')?.textContent, `credits: ${credits}`).toBe(shown);
    expect(document.querySelector('.app-sheet')!.textContent!.includes(bridge)).toBe(shown === bridge);
    try {
      await act(async () => {
        savePreferences({ hideBalances: true });
      });
      const sheet = () => document.querySelector('.app-sheet')!;
      expect(sheet().innerHTML).not.toContain(shown);
      expect(sheet().textContent).not.toContain('Copy address');
      await press('Show address');
      expect(sheet().textContent).toContain(shown);
      expect(sheet().textContent).toContain('Copy address');
      await press('Hide address');
      expect(sheet().innerHTML).not.toContain(shown);
    } finally {
      await act(async () => {
        savePreferences({ hideBalances: false });
      });
    }
    act(() => root!.unmount());
    document.body.replaceChildren();
  }
});
