// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDENTITY_ACCOUNT_STATUS_MINE } from '@intafaced/contracts/identity-account-status-procedures';
import { IDENTITY_AUTH_OUTER_LOGIN } from '@intafaced/contracts/identity-auth-procedures';
import {
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
  PROTOCOL_VENUE_WALLET_STATUS,
} from '@intafaced/contracts/protocol-wallet-procedures';
import { FRONT_MEMORY } from '../../../app/front';
import { closeWayIn, openWayIn, useWayIn } from '../../../app/way-in';
import { TestSessionProvider, type Session } from '../../session';
import WayInSheet from './WayInSheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ADDRESS = '0x7a3e00000000000000000000000000000000c91e';
const USER = '11111111-1111-4111-8111-111111111111';
const at = '2099-01-01T00:00:00.000Z';
const WALLET = {
  address: ADDRESS,
  provider: 'test',
  providerWalletId: 'w-1',
  idempotencyKey: `wallet:embedded:${USER}`,
  createdAt: '2026-12-24T00:00:00.000Z',
  test: true,
  holdsKey: false,
  signerTicket: 'TEST-ticket',
};
const PROVIDER = {
  id: 'test',
  displayName: 'TEST wallet provider',
  test: true,
  noPasskey: true,
  capabilities: { export: true, recovery: true },
};
const REAL = { id: 'turnkey', displayName: 'Turnkey', test: false, capabilities: { export: false, recovery: false } };

/** `missed`: calls that get no answer first, as while the beta takes a new version. */
type World = { missed: string[]; login: unknown; provider: unknown; wallet: unknown; live: boolean };
let world: World;
let calls: string[];
let host: HTMLDivElement;
let root: Root;
const NOT_NOW = { ok: false, reason: 'error', status: 503, code: 'edge.not_sent', message: 'TEST: a new version is starting' };
const ok = (data: unknown) => ({ ok: true, data });
const api = {
  call: async (record: { name: string }) => {
    calls.push(record.name);
    const at = world.missed.indexOf(record.name);
    if (at >= 0) {
      world.missed.splice(at, 1);
      return NOT_NOW;
    }
    switch (record.name) {
      case IDENTITY_AUTH_OUTER_LOGIN.name:
        return world.login;
      case IDENTITY_ACCOUNT_STATUS_MINE.name:
        return ok({ restrictions: [] });
      case PROTOCOL_EMBEDDED_WALLET_STATUS.name:
        return ok({ provider: world.provider, wallet: world.wallet, gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' } });
      case PROTOCOL_EMBEDDED_WALLET_CREATE.name:
        world.wallet = WALLET;
        world.live = true;
        return ok({ wallet: WALLET, created: true });
      case PROTOCOL_VENUE_WALLET_STATUS.name: {
        const connection = { address: ADDRESS, chainId: 998, connectedAt: at, expiresAt: at, status: 'live', holdsKey: false };
        return ok({ connections: world.live ? [connection] : [], made: null });
      }
      default:
        return { ok: false, reason: 'error', message: `TEST: ${record.name} is not answered here` };
    }
  },
  rest: async () => ({ ok: false, reason: 'error', message: 'TEST: not answered here' }),
};

function Harness() {
  const [session, setSession] = useState<Session | null>(null);
  const way = useWayIn();
  return (
    <TestSessionProvider value={{ api, session, userId: session?.userId ?? null, commit: setSession }}>
      <output>{session?.userId ?? 'signed out'}</output>
      {way ? <WayInSheet way={way} /> : null}
    </TestSessionProvider>
  );
}

beforeEach(async () => {
  calls = [];
  history.replaceState(null, '', '/');
  const session = { accessToken: 'tok', expiresAt: at, userId: USER };
  world = { missed: [], login: ok({ ...session, opened: false }), provider: PROVIDER, wallet: WALLET, live: true };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const setTimeoutFor = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) =>
    setTimeoutFor(run, ms === 3_000 ? 0 : ms)) as typeof setTimeout);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root.unmount());
  closeWayIn();
  host.remove();
});

const open = async () => {
  await act(async () => root.render(<Harness />));
  await act(async () => openWayIn({ step: 'start' }));
  for (let i = 0; i < 12; i += 1) await act(async () => {});
};
const who = () => host.querySelector('output')!.textContent;
const asksForMail = () => document.body.querySelector('input[name="identifier"]') !== null;

describe('one press, for whoever passed the login in front of the beta', () => {
  it('somebody who was here before lands on the desk, with nothing asked', async () => {
    await open();
    expect(who()).toBe(USER);
    expect(location.pathname).toBe('/trade/futures');
    expect(asksForMail()).toBe(false);
    expect(calls.filter((name) => name === IDENTITY_AUTH_OUTER_LOGIN.name)).toHaveLength(1);
    expect(calls).not.toContain(PROTOCOL_EMBEDDED_WALLET_CREATE.name);
  });

  // Catches: somebody who has the new front and signs in over the desk being left standing at the old one (Nino, 24 December).
  it('somebody who has the new front is led into it, and sees nothing of the page behind the sheet', async () => {
    const load = vi.spyOn(location, 'reload').mockImplementation(() => undefined);
    history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP');
    localStorage.setItem(FRONT_MEMORY, 'next');
    await open();
    localStorage.removeItem(FRONT_MEMORY);
    expect(who()).toBe(USER);
    expect(load).toHaveBeenCalledOnce();
    expect(location.search).toBe('?symbol=ETH-PERP');
    expect(document.body.querySelector('[data-testid="way-in"]')).not.toBeNull();
  });

  it('somebody new gets a wallet made without a question, then the desk', async () => {
    world.login = ok({ accessToken: 'tok', expiresAt: at, userId: USER, opened: true });
    world.wallet = null;
    world.live = false;
    await open();
    expect(calls.filter((name) => name === PROTOCOL_EMBEDDED_WALLET_CREATE.name)).toHaveLength(1);
    expect(who()).toBe(USER);
  });

  // Catches: somebody who comes in while the beta takes a new version is asked for an e-mail address, or for a passkey.
  it('a missed answer is asked for again, and nobody is asked anything', async () => {
    world.login = ok({ accessToken: 'tok', expiresAt: at, userId: USER, opened: true });
    world.wallet = null;
    world.live = false;
    const [login, status, create] = [
      IDENTITY_AUTH_OUTER_LOGIN.name,
      PROTOCOL_EMBEDDED_WALLET_STATUS.name,
      PROTOCOL_EMBEDDED_WALLET_CREATE.name,
    ];
    world.missed = [login, login, status, create];
    await open();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(location.pathname).toBe('/trade/futures');
    });
    expect(who()).toBe(USER);
    expect(calls.filter((name) => name === login)).toHaveLength(3);
    expect(calls.filter((name) => name === create)).toHaveLength(2);
  });

  // Catches: a phone that showed another app for a while, or a laptop that slept, comes back to a question instead of the desk.
  it('a page that stood still for minutes still asks again', async () => {
    world.login = ok({ accessToken: 'tok', expiresAt: at, userId: USER, opened: true });
    world.wallet = null;
    world.live = false;
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 120_000));
    world.missed = [IDENTITY_AUTH_OUTER_LOGIN.name, IDENTITY_AUTH_OUTER_LOGIN.name, PROTOCOL_EMBEDDED_WALLET_STATUS.name];
    await open();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(location.pathname).toBe('/trade/futures');
    });
    expect(who()).toBe(USER);
    expect(calls.filter((name) => name === PROTOCOL_EMBEDDED_WALLET_CREATE.name)).toHaveLength(1);
  });

  it('after a minute without an answer the ordinary card comes', async () => {
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 25_000));
    world.missed = Array.from({ length: 50 }, () => IDENTITY_AUTH_OUTER_LOGIN.name);
    await open();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(asksForMail()).toBe(true);
    });
    expect(who()).toBe('signed out');
  });

  it('a wallet that asks its passkey is left alone, and the desk opens', async () => {
    world.provider = REAL;
    world.wallet = { ...WALLET, provider: 'turnkey', test: false, signerTicket: undefined };
    world.live = false;
    await open();
    expect(location.pathname).toBe('/trade/futures');
    expect(calls).not.toContain(PROTOCOL_EMBEDDED_WALLET_CREATE.name);
  });

  it.each([
    ['nobody passed that login', ok({ next: 'sign_in' })],
    ['the service says no', { ok: false, reason: 'error', message: 'TEST: no' }],
    [
      'the answer is a session that is over',
      ok({ accessToken: 'tok', expiresAt: '2020-01-01T00:00:00.000Z', userId: USER, opened: false }),
    ],
  ])('%s: the ordinary card asks who it is', async (_why, login) => {
    world.login = login;
    await open();
    expect(who()).toBe('signed out');
    expect(asksForMail()).toBe(true);
  });
});
