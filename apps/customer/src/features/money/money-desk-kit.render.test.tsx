// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The rooms themselves are not under test here: only the frame each is drawn in.
const drawRoom = vi.hoisted(() => ({ path }: { path: string }) => <p data-testid="room-drawn">{path}</p>);
vi.mock('./MoneyRoutes', () => ({ MoneyRoutes: drawRoom }));

import { LegacyRoom } from '../../app/LegacyRoom';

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
});

const OLD_WRAPPER = '.legacy-room, .if-business';

async function drawn(): Promise<HTMLElement> {
  for (let i = 0; i < 20; i += 1) {
    const room = host.querySelector<HTMLElement>('[data-testid="room-drawn"]');
    if (room) return room;
    await act(async () => {
      await Promise.resolve();
    });
  }
  throw new Error('the room never drew');
}

// Issue 13987: the look gate's kit check found these routes in the older wrapper (app/LegacyRoom.tsx's `.legacy-room`).
describe('money in and out (ramps, deposit and withdraw) sits on the desk kit, outside the older wrapper (#13987)', () => {
  it.each([
    '/bank/ramps',
    '/bank/ramps/accounts',
    '/bank/ramps/cash-out',
    '/bank/ramps/new',
    '/uc/recharge',
    '/uc/recharge?coin=USDT',
    '/uc/withdraw',
    '/uc/withdraw/address',
    '/uc/withdraw/allowlist',
    '/uc/withdraw/approvals',
  ])('%s draws with no old wrapper around it', async (path) => {
    act(() => root.render(<LegacyRoom area="money" path={path} />));
    const room = await drawn();
    expect(room.textContent).toBe(path);
    expect(room.closest('.money-room')).not.toBeNull();
    expect(room.closest(OLD_WRAPPER)).toBeNull();
  });

  it('another money room never takes the money in and out wrapper', async () => {
    act(() => root.render(<LegacyRoom area="money" path="/bank/transfers" />));
    const room = await drawn();
    expect(room.closest('.money-room')).toBeNull();
    expect(room.closest('.bank-room')).not.toBeNull();
  });
});
