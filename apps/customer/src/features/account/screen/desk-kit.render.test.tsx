// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const drawRoom = vi.hoisted(() => ({ path }: { path: string }) => <p data-testid="room-drawn">{path}</p>);
vi.mock('../AccountRoutes', () => ({ AccountRoutes: drawRoom }));
vi.mock('../../money/MoneyRoutes', () => ({ MoneyRoutes: drawRoom }));
vi.mock('../../more/MoreRoutes', () => ({ MoreRoutes: drawRoom }));

import { LegacyRoom } from '../../../app/LegacyRoom';
import { TestSessionProvider } from '../../session';
import AccountScreen from './index';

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

describe('account, security, verification and order-record rooms sit on the desk kit, outside the older wrapper (#13996)', () => {
  // Catches: a security or verification room falling back inside the older wrapper, which types and lint can't see.
  it.each(['/uc/account', '/uc/safe', '/uc/safe/api-keys/new', '/verification', '/view'])(
    'the settings panel draws %s with no old wrapper around it',
    async (path) => {
      act(() =>
        root.render(
          <TestSessionProvider>
            <AccountScreen path={path} search="" params={{}} />
          </TestSessionProvider>,
        ),
      );
      const room = await drawn();
      expect(room.textContent).toBe(path);
      expect(room.closest(OLD_WRAPPER)).toBeNull();
      expect(host.querySelector(OLD_WRAPPER)).toBeNull();
    },
  );

  it.each(['/uc/promotion', '/uc/promotion/points', '/uc/promotion/perks'])(
    'the rewards room %s draws with no old wrapper around it',
    async (path) => {
      act(() => root.render(<LegacyRoom area="person" path={path} />));
      const room = await drawn();
      expect(room.textContent).toBe(path);
      expect(room.closest(OLD_WRAPPER)).toBeNull();
    },
  );

  it('the money room /approveAddress draws with no old wrapper around it', async () => {
    act(() => root.render(<LegacyRoom area="money" path="/approveAddress" />));
    const room = await drawn();
    expect(room.closest('.desk-room')).not.toBeNull();
    expect(room.closest(OLD_WRAPPER)).toBeNull();
  });
});
