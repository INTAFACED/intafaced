// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { betaRoomList, setBetaAccess } from './beta-volt';
import betaScreens from './beta-screens.json';
import { rooms } from './navigation';
import { TestSessionProvider } from '../features/session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEST_VENUE_STATUS = { enabled: true, available: false, refusal: { code: 'TEST', detail: 'TEST venue status' } } as const;

let host: HTMLDivElement;
let root: Root;
let answerVenueStatus: (() => void) | undefined;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  answerVenueStatus = undefined;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  setBetaAccess({});
});

const unanswered = () => new Promise<never>(() => undefined);
const rest = (path: string) =>
  path === '/venue/status'
    ? new Promise((answer) => {
        answerVenueStatus = () => answer({ ok: true, data: TEST_VENUE_STATUS });
      })
    : unanswered();
const tile = (href: string) => host.querySelector(`main a[href="${href}"]`);

describe("More follows the beta's venue answer", () => {
  // Catches: More drawing its tiles before the venue answers and never again, so Positions and Trading account stay
  // missing on that page load while the venue is on.
  it('a venue answer that lands after More has drawn adds the venue tiles to that same page', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    history.replaceState(null, '', '/more');
    await act(async () =>
      root.render(
        <TestSessionProvider
          value={{
            session: { userId: '00000000-0000-4000-8000-000000000001' },
            api: { query: unanswered, mutate: unanswered, call: unanswered, rest, plain: unanswered, canWrite: () => false },
          }}
        >
          <App />
        </TestSessionProvider>,
      ),
    );
    await vi.waitFor(() => expect(host.querySelector('main h1')?.textContent).toBe('More'), { timeout: 10_000 });
    await vi.waitFor(() => expect(answerVenueStatus).toBeDefined(), { timeout: 10_000 });
    expect(tile('/trade/futures')).not.toBeNull();
    expect(tile('/trade/positions')).toBeNull();
    expect(tile('/trade/futures?open=account')).toBeNull();

    await act(async () => answerVenueStatus!());
    await vi.waitFor(() => expect(tile('/trade/positions')).not.toBeNull());
    expect(tile('/trade/futures?open=account')).not.toBeNull();
  });
});
