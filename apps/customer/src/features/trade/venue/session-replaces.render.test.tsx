// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stamp } from '../../../shared/time';

// A phone and a laptop each run their own trading session, so a start on one ends nothing on the other. Only
// when the person's venue account holds every session it allows does a start end another one, and the desk says which
// before anything is signed: the line sits beside Start, from svc-trade's own session record, before any press. The
// panel, its session read and its words are the real ones; only the app's REST client answers, as svc-trade would.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = 'u-13371';
const OWNER = '0x1111111111111111111111111111111111111111';

const world = vi.hoisted(() => ({ next: undefined as unknown, calls: [] as string[] }));
const walletSign = vi.fn();

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => ({ ...real.currentPreferences(), timeZone: 'UTC' }) };
});
vi.mock('../../../data/hooks', () => ({ useDataEnv: () => ({ poller: { recordExternalRequest: () => undefined } }) }));
vi.mock('../../protocol', async (original) => {
  const real = await original<typeof import('../../protocol')>();
  return {
    ...real,
    useWallet: () => ({ status: 'connected', address: OWNER, guard: null, sign: walletSign }),
    useConnectWallet: () => () => Promise.resolve({ ok: true }),
  };
});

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
vi.mock('../../session/session', () => ({ useSession: () => ({ userId: USER, api: { rest, call: () => Promise.resolve(refused) } }) }));

import { forgetDeviceSessionKeys } from '../../../shared/device-session-key';
import { DeskSessionLine, DeskSessionProvider } from './VenueSession';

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
});

async function show() {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <DeskSessionProvider owner={OWNER} status={STATUS as never}>
        <DeskSessionLine />
      </DeskSessionProvider>,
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
