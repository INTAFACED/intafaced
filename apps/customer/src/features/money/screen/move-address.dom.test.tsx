// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { betaHides, betaRoomList } from '../../../app/beta-volt';
import betaScreens from '../../../app/beta-screens.json';
import { findRoom, rooms, safeReturnTo } from '../../../app/navigation';

const venue = vi.hoisted(() => ({ on: true, owner: null as string | null, route: null as object | null }));
vi.mock('../../session/session', async (original) => {
  const real = await original<object>();
  const unanswered = () => new Promise(() => undefined);
  const api = { query: unanswered, mutate: unanswered, call: unanswered, canWrite: () => false };
  const session = { session: null, userId: null, api };
  return { ...real, useSession: () => session as never, useApi: () => api as never };
});
vi.mock('../../trade', async (original) => {
  const real = await original<typeof import('../../trade')>();
  const status = { available: true, test: true, chainId: 421614, venue: { id: 'test-venue', displayName: 'TEST venue' } };
  return {
    ...real,
    useOwner: () => venue.owner,
    useVenueMode: () => (venue.on ? { mode: 'on', status, reload: () => undefined } : { mode: 'off' }),
  };
});
vi.mock('../../protocol', async (original) => ({
  ...(await original<typeof import('../../protocol')>()),
  useVenueDepositRoute: () => venue.route,
}));

import MoneyScreen from './index';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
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
    await act(async () => root!.render(<MoneyScreen path="/money/move" search="" params={{}} />));
    const sheet = document.querySelector('.app-sheet[role="dialog"]');
    expect(sheet?.querySelector('h2')?.textContent, `venue on: ${on}`).toBe('Move money');
    expect(host.querySelector('[data-testid="assets-by-source"]') !== null).toBe(on);
    await act(async () => sheet!.querySelector<HTMLElement>('button[aria-label="Close"]')!.click());
    expect(location.pathname).toBe('/money');
    await act(async () => root!.render(<MoneyScreen path="/money" search="" params={{}} />));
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
    await act(async () => root!.render(<MoneyScreen path="/money/move" search="" params={{}} />));
    await press('Your wallet');
    await press('Another wallet');
    expect(document.querySelector('[data-testid="move-deposit-address"]')?.textContent, `credits: ${credits}`).toBe(shown);
    expect(document.querySelector('.app-sheet')!.textContent!.includes(bridge)).toBe(shown === bridge);
    act(() => root!.unmount());
    document.body.replaceChildren();
  }
});
