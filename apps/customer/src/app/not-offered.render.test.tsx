// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../shared/lazy-room', async (real) => ({
  ...(await real<typeof import('../shared/lazy-room')>()),
  lazyRoom: () =>
    function StubRoutes({ path }: { path?: string }) {
      return <p data-testid="room">{path}</p>;
    },
}));

import { App } from './App';
import { betaRoomList } from './beta-volt';
import betaScreens from './beta-screens.json';
import { betaHidden } from './feature-registry';
import { findRoom, roomAtAddress, rooms } from './navigation';
import { goneRooms } from './gone-rooms';
import { TestSessionProvider } from '../features/session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open(path: string) {
  history.replaceState(null, '', path);
  await act(async () =>
    root.render(
      <TestSessionProvider
        value={{
          api: {
            query: () => new Promise(() => undefined),
            mutate: () => new Promise(() => undefined),
            call: () => new Promise(() => undefined),
            rest: () => new Promise(() => undefined),
            canWrite: () => false,
          },
        }}
      >
        <App />
      </TestSessionProvider>,
    ),
  );
  await act(async () => undefined);
  return host.querySelector('[data-not-offered]');
}

describe('an address the beta does not offer says so (#15209)', () => {
  // Catches: a hidden address on the beta landing on another page with no word; App's redirect and the note are separate and no type ties them.
  it('the repeat-buy address names its page and that the beta does not offer it, instead of landing on Home with no word', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    const note = await open('/portfolio/BTC/repeat-buy');
    expect(location.pathname).not.toBe('/portfolio/BTC/repeat-buy');
    expect(note?.textContent).toBe('Repeat buy is not offered in this beta, so this page opened instead.');
  });

  // Catches: the not-offered note showing on a page the beta does offer, telling a trader a room is missing when it is not.
  it('an address the beta offers opens with no such note', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(await open('/more')).toBeNull();
    expect(location.pathname).toBe('/more');
  });

  // Catches: the beta's redirect leaking into every other build, so the full app sends the repeat-buy address away too.
  it('outside the beta the address keeps its room and no note shows', async () => {
    expect(await open('/portfolio/BTC/repeat-buy')).toBeNull();
    expect(location.pathname).toBe('/portfolio/BTC/repeat-buy');
  });

  // Catches: an old link or notification to a room that left the app ending on "Not found", or on the lesson that shares its shape (/academy/:slug); the rows are data and no type ties them to the room table.
  const LEFT = [
    ['/trade/copy?tab=follows', '/trade', 'Copy'],
    ['/academy/rooms', '/home', 'Academy rooms'],
    ['/agents/runs/42', '/agents', 'Agent run'],
    ['/chain/tx/0xabc', '/home', 'Chain'],
    ['/wallet/receive', '/wallet', 'Wallet'],
  ] as const;
  it.each(LEFT)('%s, whose room left the app, opens %s on the beta and names the room', async (from, to, title) => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    const note = await open(from);
    expect(location.pathname).toBe(to);
    expect(note?.textContent).toBe(`${title} is not offered in this beta, so this page opened instead.`);
  });
  it.each(LEFT)('%s, whose room left the app, opens %s in every other build and names the room', async (from, to, title) => {
    const note = await open(from);
    expect(location.pathname).toBe(to);
    expect(note?.textContent).toBe(`${title} is no longer in the app, so this page opened instead.`);
  });

  // Catches: a row that sends an old address to a page the beta does not show, or that a room in the table quietly answers before it.
  it('every address of a room that left opens a page the app has, and one the beta shows', () => {
    for (const { path, gone } of goneRooms) expect(roomAtAddress(path.replace(/:\w+|\*/g, 'x1'))?.gone, path).toBe(gone);
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    for (const { path, gone } of goneRooms) {
      const old = path.replace(/:\w+|\*/g, 'x1');
      expect(findRoom(old)?.gone, old).toBe(gone);
      expect(betaHidden(old), old).toBe(true);
      expect(rooms.find((room) => room.path === gone)?.path, old).toBe(gone);
      expect(betaHidden(gone!), old).toBe(false);
    }
  });
});
