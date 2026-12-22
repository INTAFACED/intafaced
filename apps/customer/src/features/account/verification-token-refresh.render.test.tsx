// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionReactContext, type SessionContext } from '../session';
import { createApiClient } from '../../shared/api';
import { Verification } from './Verification';

const USER = '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f';
const OTHER = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const NEVER = '2099-01-01T00:00:00.000Z';
type Api = ReturnType<typeof makeApi>;
function makeApi() {
  let can = true;
  const sent: string[] = [];
  const client = createApiClient({ token: () => undefined, canWrite: () => can, onUnauthorized: () => undefined });
  return Object.assign(client, {
    sent,
    setWritable(next: boolean) {
      can = next;
    },
    call: (record: { kind: string; path: string }) => {
      if (record.kind !== 'query') sent.push(record.path);
      return Promise.resolve(
        record.path === 'kyc.status'
          ? { ok: true as const, data: { tier: 'none', records: [] } }
          : { ok: false as const, reason: 'error' as const, message: 'TEST not answered here' },
      );
    },
  });
}
const sessionState: {
  userId: string | null;
  api: Api;
  session: SessionContext['session'];
  subAccountWaiting: boolean;
} = { userId: null, api: makeApi(), session: null, subAccountWaiting: false };
function value(): SessionContext {
  return {
    session: sessionState.session,
    api: sessionState.api,
    commit: () => undefined,
    clear: () => undefined,
    logout: async () => ({ ok: true, data: { ok: true } }),
    renew: async () => undefined,
    restoring: false,
    restoreFailed: false,
    retryRestore: () => undefined,
    notice: null,
    retryLogout: async () => ({ ok: true, data: { ok: true } }),
    subAccountWaiting: sessionState.subAccountWaiting,
    enterSubAccount: async () => ({ ok: false, reason: 'unreachable', message: 'TEST' }),
    leaveSubAccount: async () => ({ kind: 'unavailable' }),
    mode: 'Personal',
    profiles: {
      status: 'ready',
      businesses: [],
      active: 'personal',
      unproved: false,
      business: null,
      notice: null,
      reload: () => undefined,
    },
    userId: sessionState.userId,
  };
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
  });
const button = (name: string) => [...document.querySelectorAll('button')].find((each) => each.textContent?.trim() === name) ?? null;
const countryField = () => document.querySelector<HTMLInputElement>('input[name="kyc-country"]');
function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const render = () =>
  act(async () =>
    root!.render(
      <SessionReactContext.Provider value={value()}>
        <Verification />
      </SessionReactContext.Provider>,
    ),
  );
let turns = 0;
async function refresh(change: Partial<typeof sessionState> = {}) {
  const before = sessionState.api;
  sessionState.api = makeApi();
  before.setWritable(false);
  sessionState.session = { ...sessionState.session!, accessToken: `TEST-token-${++turns}` };
  Object.assign(sessionState, change);
  await render();
  await settle();
}
async function fillCountry() {
  await act(async () => type(countryField()!, 'DE'));
}
async function pressReview() {
  await act(async () => button('Review request')!.click());
  await settle();
}

beforeEach(async () => {
  sessionState.userId = USER;
  sessionState.api = makeApi();
  sessionState.session = { userId: USER, accessToken: 'TEST-token-first', expiresAt: NEVER };
  sessionState.subAccountWaiting = false;
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: (_name: string, _opts: unknown, run: (lock: object) => unknown) => Promise.resolve(run({})) },
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-12T09:00:00.000Z'));
  localStorage.clear();
  window.history.replaceState(null, '', '/verification#request');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await render();
  await settle();
});
afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('Verification: a same-person token refresh (#13030)', () => {
  // Catches: the form keyed on the api object again, so a same-person token refresh empties the country and Review opens nothing; only a render across a refresh shows it, types and lint cannot.
  it('keeps the typed country, so Review opens the review sheet', async () => {
    await fillCountry();
    await refresh();
    expect(countryField()!.value).toBe('DE');
    await pressReview();
    expect(button('Submit this request')).not.toBeNull();
  });

  // Catches: the review tied to the api or token captured at Review, so a refresh hides the sheet or Submit writes with the stale client; no type or schema sees object identity.
  it('keeps an open review sheet, and Submit sends through the refreshed api, not the stale one', async () => {
    await fillCountry();
    await pressReview();
    const stale = sessionState.api;
    await refresh();
    const submit = button('Submit this request');
    expect(submit).not.toBeNull();
    await act(async () => submit!.click());
    await settle();
    expect(stale.sent).toEqual([]);
    expect(sessionState.api.sent).toEqual(['kyc.submit']);
  });

  // Catches: the same-person relaxation widened so a review survives a real change of person or sub-account and submits for the wrong actor.
  it.each([
    ['another person signs in', { userId: OTHER, session: { userId: OTHER, accessToken: 'TEST-token-other', expiresAt: NEVER } }],
    ['a sub-account is entered', { session: { userId: USER, accessToken: 'TEST-token-sub', expiresAt: NEVER, subAccountId: 'TEST-sub' } }],
    ['a sub-account switch is waiting', { subAccountWaiting: true }],
  ])('still closes the review sheet when %s', async (_name, change) => {
    await fillCountry();
    await pressReview();
    expect(button('Submit this request')).not.toBeNull();
    await refresh(change as Partial<typeof sessionState>);
    expect(button('Submit this request')).toBeNull();
  });
});
