// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../data/poll';
import { savePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import { forgetDeviceSessionKeys } from '../../../shared/device-session-key';
import { TestWalletProvider } from '../../protocol';
import { DeskSessionLine, DeskSessionProvider } from './VenueSession';
import { TestSessionProvider } from '../../session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = 'u-13371';
const OWNER = '0x1111111111111111111111111111111111111111';

const world = { next: undefined as unknown, calls: [] as string[] };
const walletSign = vi.fn();
const LOADING = { status: 'loading' as const };
const testPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const testWallet = {
  status: 'connected' as const,
  address: OWNER,
  chainId: 421614,
  guard: null,
  connected: null,
  wallets: [],
  problem: null,
  connect: async () => undefined,
  disconnect: () => undefined,
  switchNetwork: async () => undefined,
  sign: walletSign,
};

const refused = { ok: false, reason: 'refused', code: 'test.not_answered', message: 'TEST: not answered here' };
function rest(path: string): Promise<unknown> {
  world.calls.push(path);
  if (path === '/venue/session') {
    return Promise.resolve({
      ok: true,
      data: {
        venueId: 'test-hl',
        owner: OWNER,
        current: null,
        ...(world.next === undefined ? {} : { next: world.next }),
        asOf: '2026-12-04T16:00:00.000Z',
      },
    });
  }
  return Promise.resolve(refused);
}

const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'testnet' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: null,
  cancelsPerAction: 10,
  tradesSignedBy: 'session_key',
} as const;

let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  setDefaultPoller(testPoller);
  localStorage.clear();
  savePreferences({ timeZone: 'UTC' });
  forgetDeviceSessionKeys();
  world.next = undefined;
  world.calls = [];
  walletSign.mockReset();
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  setDefaultPoller(null);
});

async function show() {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestWalletProvider value={testWallet}>
        <TestSessionProvider value={{ userId: USER, api: { rest, call: () => Promise.resolve(refused) } }}>
          <DeskSessionProvider owner={OWNER} status={STATUS as never}>
            <DeskSessionLine />
          </DeskSessionProvider>
        </TestSessionProvider>
      </TestWalletProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.querySelector('[data-testid="venue-session-start"]')).not.toBeNull());
}
const replacesLine = () => host.querySelector('[data-testid="venue-session-replaces"]');

describe('#13371: the desk says which session a start ends, before anything is signed', () => {
  it('with a free place on the venue account, Start ends nothing, and the desk says nothing of the kind', async () => {
    world.next = { replaces: null };
    await show();
    expect(replacesLine()).toBeNull();
    expect(host.textContent).toContain('No trading session is on, so no order can be sent.');
  });

  it('with every place taken, the line beside Start names the other device’s session and when it started, with no press and no prompt', async () => {
    world.next = {
      replaces: {
        sessionId: 'fam-b.1',
        startedAt: '2026-12-04T15:38:00.000Z',
        validUntil: '2026-12-04T23:38:00.000Z',
        startedIn: 'another_sign_in',
      },
    };
    await show();
    await vi.waitFor(() => expect(replacesLine()).not.toBeNull());
    expect(replacesLine()!.textContent).toBe(
      `Your venue account already holds as many trading sessions as it allows. Starting one here ends the session started ${stamp('2026-12-04T15:38:00.000Z', 'UTC')} on another device or browser, which then has to start again to trade.`,
    );
    expect(replacesLine()!.getAttribute('data-started-in')).toBe('another_sign_in');
    expect(walletSign).not.toHaveBeenCalled();
    expect(world.calls.filter((p) => p !== '/venue/session')).toEqual([]);
  });

  it('an earlier session of this same browser is named as such', async () => {
    world.next = {
      replaces: { sessionId: 'fam-a.1', startedAt: '2026-12-04T09:05:00.000Z', validUntil: null, startedIn: 'this_sign_in' },
    };
    await show();
    await vi.waitFor(() => expect(replacesLine()).not.toBeNull());
    expect(replacesLine()!.textContent).toBe(
      `Your venue account already holds as many trading sessions as it allows. Starting one here ends your earlier session in this browser, started ${stamp('2026-12-04T09:05:00.000Z', 'UTC')}.`,
    );
  });

  it('an older svc-trade that says nothing of the next start: the desk says nothing either', async () => {
    await show();
    expect(replacesLine()).toBeNull();
  });
});
