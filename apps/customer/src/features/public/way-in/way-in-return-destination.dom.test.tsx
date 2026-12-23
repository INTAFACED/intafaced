// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { IDENTITY_AUTH_SIGN_UP_FINISH, IDENTITY_AUTH_SIGN_UP_PASSWORD_SCREENING } from '@intafaced/contracts/identity-auth-procedures';
import { PROTOCOL_EMBEDDED_WALLET_STATUS, PROTOCOL_VENUE_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { betaRoomList, type BetaRooms } from '../../../app/beta-volt';
import betaScreens from '../../../app/beta-screens.json';
import { rooms } from '../../../app/navigation';
import { type WayIn } from '../../../app/way-in';
import { TestSessionProvider, type Session } from '../../session';
import WayInSheet from './WayInSheet';

const ADDRESS = '0x7a3e00000000000000000000000000000000c91e';
const SIGN_UP = { email: 'tester@example.test', flowId: '22222222-2222-4222-8222-222222222222', ticket: 'TEST-ticket' };
const INVITE = '33333333-3333-4333-8333-333333333333';
const BETA: BetaRooms = betaRoomList(betaScreens.rooms, rooms);
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; __BETA_VOLT_ROOMS__?: BetaRooms };
g.IS_REACT_ACT_ENVIRONMENT = true;

function makeApi(userId: string, signUps: unknown[]) {
  return {
    call: async (record: { name: string }, input?: unknown) => {
      switch (record.name) {
        case IDENTITY_AUTH_SIGN_UP_PASSWORD_SCREENING.name:
          return { ok: true, data: { breachedList: 'set' } };
        case IDENTITY_AUTH_SIGN_UP_FINISH.name:
          signUps.push(input);
          return {
            ok: true,
            data: { accessToken: 'tok', expiresAt: '2027-01-01T00:00:00.000Z', userId, trading: { state: 'cleared' } },
          };
        case PROTOCOL_EMBEDDED_WALLET_STATUS.name:
          return {
            ok: true,
            data: {
              provider: { id: 'test', displayName: 'TEST wallet provider', test: true, capabilities: { export: true, recovery: true } },
              wallet: { address: ADDRESS, provider: 'test', providerWalletId: 'w-1', createdAt: '2026-12-16T00:00:00.000Z' },
              gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
            },
          };
        case PROTOCOL_VENUE_WALLET_STATUS.name:
          return {
            ok: true,
            data: {
              connections: [
                {
                  address: ADDRESS,
                  chainId: 998,
                  connectedAt: '2026-12-16T00:00:00.000Z',
                  expiresAt: '2027-01-01T00:00:00.000Z',
                  status: 'live',
                  holdsKey: false,
                },
              ],
              made: null,
            },
          };
        case 'protocol.testGift.status':
          return { ok: true, data: { gift: null } };
        default:
          throw new Error(`unexpected call ${record.name}`);
      }
    },
    rest: async (path: string) => {
      if (path === '/venue/status')
        return {
          ok: true,
          data: {
            enabled: true,
            available: true,
            venue: { id: 'hyperliquid', displayName: 'Hyperliquid', proofLevel: 'partner-sandbox' },
            test: true,
            label: 'TEST',
            chainId: 998,
          },
        };
      if (path === '/venue/arrivals') return { ok: true, data: { venueId: 'hyperliquid', asOf: '2026-12-16T00:00:00.000Z', value: [] } };
      throw new Error(`unexpected rest ${path}`);
    },
  };
}

let seq = 0;
async function reachYouAreIn({
  at,
  way,
  beta,
  clickLabel,
}: {
  at: string;
  way: Omit<Extract<WayIn, { step: 'about' }>, 'step' | 'signUp'>;
  beta: boolean;
  clickLabel?: string;
}) {
  if (beta) g.__BETA_VOLT_ROOMS__ = BETA;
  else delete g.__BETA_VOLT_ROOMS__;
  history.replaceState(null, '', at);
  const userId = `11111111-1111-4111-8111-1111111111${String(++seq).padStart(2, '0')}`;
  const signUps: unknown[] = [];
  const api = makeApi(userId, signUps);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function Harness() {
    const [session, setSession] = useState<Session | null>(null);
    return (
      <TestSessionProvider value={{ api, session, userId: session?.userId ?? null, commit: setSession }}>
        <WayInSheet way={{ step: 'about', signUp: SIGN_UP, ...way }} />
      </TestSessionProvider>
    );
  }
  await act(async () => root.render(<Harness />));
  const form = host.querySelector('form')!;
  (form.elements.namedItem('legalName') as HTMLInputElement).value = 'TEST Person';
  (form.elements.namedItem('dateOfBirth') as HTMLInputElement).value = '1990-01-01';
  (form.elements.namedItem('password') as HTMLInputElement).value = 'test-password-123';
  const select = (name: string, value: string) => {
    const el = form.elements.namedItem(name) as HTMLSelectElement;
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  await act(async () => {
    select('country', 'GB');
    select('nationality', 'GB');
    (form.querySelector('input[name="usPerson"][value="no"]') as HTMLInputElement).click();
  });
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  for (let i = 0; i < 6; i += 1) await act(async () => {});
  const done = host.querySelector('[data-testid="way-in-done"]')!;
  const buttons = [...done.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '');
  const target = clickLabel
    ? [...done.querySelectorAll('button')].find((b) => b.textContent?.trim() === clickLabel)
    : done.querySelector('button');
  await act(async () => target?.click());
  const landed = location.pathname + location.search + location.hash;
  await act(async () => root.unmount());
  host.remove();
  expect(signUps).toHaveLength(1);
  expect((signUps[0] as { inviteToken?: string }).inviteToken, 'the invitation the sign-up sends').toBe(way.invite);
  return { buttons, landed };
}

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-12-16T12:00:00.000Z') });
});

afterAll(() => {
  vi.useRealTimers();
});

afterEach(() => {
  delete g.__BETA_VOLT_ROOMS__;
  history.replaceState(null, '', '/');
});

describe('WayInSheet YouAreIn return destination', () => {
  // Catches: YouAreIn hard-coding /trade/futures and "Open the desk" on first signup from /home, /money?...#..., or /register?redirect=...; typecheck and existing /register tests miss explicit return destinations.
  it('keeps /home and /money query+hash destinations with Continue in beta', async () => {
    expect(await reachYouAreIn({ at: '/home', way: { returnTo: '/home' }, beta: true })).toEqual({
      buttons: ['Continue'],
      landed: '/home',
    });
    const money = '/money?tab=activity#usdc';
    expect(await reachYouAreIn({ at: money, way: { returnTo: money }, beta: true })).toEqual({
      buttons: ['Continue'],
      landed: money,
    });
    expect(await reachYouAreIn({ at: '/trade/futures', way: { returnTo: money }, beta: true })).toEqual({
      buttons: ['Continue'],
      landed: money,
    });
  });

  // Catches: a sign-up from an invitation that leaves the invitation out (reachYouAreIn checks what every sign-up sends)
  // or ends anywhere but the desk, or unsafe returnTo bypassing safeReturnTo on first signup; existing login-only tests do not cover WayInSheet YouAreIn.
  it('ends a sign-up from an invitation on the desk and sanitizes unsafe returnTo via safeReturnTo', async () => {
    expect(await reachYouAreIn({ at: '/trade/futures', way: { invite: INVITE }, beta: true })).toEqual({
      buttons: ['Open the desk'],
      landed: '/trade/futures',
    });
    for (const unsafe of ['//evil.example/phish#x', '/wallet#secret', '/login?redirect=%2Fhome']) {
      expect(await reachYouAreIn({ at: '/trade/futures', way: { returnTo: unsafe }, beta: true }), unsafe).toEqual({
        buttons: ['Continue'],
        landed: '/home',
      });
    }
  });

  // Catches: ordinary /register, trading desk order context, or non-beta Add funds / Look around first regressing when respecting returnTo.
  it('preserves ordinary /register to desk, trading desk context, and non-beta actions', async () => {
    expect(await reachYouAreIn({ at: '/help', way: {}, beta: true })).toEqual({
      buttons: ['Open the desk'],
      landed: '/trade/futures',
    });
    expect(await reachYouAreIn({ at: '/trade/futures?symbol=ETH-PERP', way: {}, beta: true })).toEqual({
      buttons: ['Open the desk'],
      landed: '/trade/futures?symbol=ETH-PERP',
    });
    // The desk's own "Sign in to trade" on a laptop names the desk as the place to come back to (#16713).
    const market = '/trade/futures?symbol=ETH-PERP';
    expect(await reachYouAreIn({ at: market, way: { returnTo: market }, beta: true })).toEqual({
      buttons: ['Open the desk'],
      landed: market,
    });
    expect(await reachYouAreIn({ at: '/trade/futures', way: {}, beta: false, clickLabel: 'Add funds' })).toEqual({
      buttons: ['Look around first', 'Add funds'],
      landed: '/wallet/embedded',
    });
    expect(await reachYouAreIn({ at: '/trade/futures', way: {}, beta: false, clickLabel: 'Look around first' })).toEqual({
      buttons: ['Look around first', 'Add funds'],
      landed: '/trade/futures',
    });
    expect(
      await reachYouAreIn({
        at: '/money?tab=activity#usdc',
        way: { returnTo: '/money?tab=activity#usdc' },
        beta: false,
        clickLabel: 'Look around first',
      }),
    ).toEqual({
      buttons: ['Look around first', 'Add funds'],
      landed: '/money?tab=activity#usdc',
    });
  });
});
