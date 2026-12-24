import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../../../features/session/plain';
import type { ApiClient } from '../../../shared/api';
import type { Door } from '../../plug/person';
import { createDoor } from '.';

const ME = '018f3b7a-0000-7000-8000-000000000001';
const FLOW = '018f3b7a-0000-7000-8000-000000000002';
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();
const session = () => ({ accessToken: 'signed-in', expiresAt: inAnHour(), userId: ME });
const no = (code: string, more: object = {}) => ({ ok: false, reason: 'refused', message: code, code, ...more });
const yes = (data: unknown) => ({ ok: true, data });
const LOST = { ok: false, reason: 'uncertain', message: 'No answer.' };
const CODE_SENT = () => yes({ flowId: FLOW, resendAfterSeconds: 30, expiresAt: inAnHour() });

/** As much of an answer as the code under test reads, and each field of it checked. */
function partial<T>(one: Partial<T>): T;
function partial(one: unknown): unknown {
  return one;
}
type Said = (input: Record<string, unknown>, nth: number) => unknown;
/** A door in front of a service that answers as told. What isn't told is refused, so a call nobody expected shows. */
function door(says: Record<string, Said>, outer: Said = () => yes({ next: 'sign_in' })) {
  const sent: { path: string; input: Record<string, unknown> }[] = [];
  let who: Session | null = null;
  const hear = new Set<() => void>();
  const all: Record<string, Said> = {
    'auth.outerLogin': outer,
    'auth.selfFreezeStatus': () => yes({ frozen: false }),
    ...says,
  };
  const call = async (record: { path?: string }, input: Record<string, unknown>) => {
    const path = Object.keys(all).find((one) => String(record.path).toLowerCase().includes(one.toLowerCase())) ?? String(record.path);
    sent.push({ path, input });
    return all[path]?.(input, sent.filter((one) => one.path === path).length) ?? no('nobody.told');
  };
  const api = partial<ApiClient>({ call: call as ApiClient['call'] });
  const look = vi.fn(async () => undefined);
  const wallet = vi.fn(async () => undefined);
  const made = createDoor({
    api: () => api,
    signedIn: () => who !== null,
    watch: (tell) => (hear.add(tell), () => void hear.delete(tell)),
    arrive: (one) => {
      who = one;
    },
    look,
    wallet,
  });
  const at = (): Door => {
    const one = made.door.read();
    if (!('value' in one)) throw new Error('nothing stands at the door');
    return one.value;
  };
  return {
    ...made,
    at,
    sent,
    look,
    wallet,
    who: () => who,
    comesIn: () => (who = session() as Session),
    goesOut: () => ((who = null), hear.forEach((tell) => tell())),
  };
}

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the door', () => {
  it('signs in with a mailed code and leads back to where they were', async () => {
    const one = door({ loginCodeRequest: CODE_SENT, loginWithCode: () => yes(session()) });
    await one.enter({ do: 'open', back: '/money' });
    expect(one.at()).toMatchObject({ at: 'name', back: '/money' });
    await one.enter({ do: 'send a code', to: ' me@example.com ' });
    expect(one.at()).toMatchObject({ at: 'code', sentTo: 'me@example.com' });
    await one.enter({ do: 'enter the code', code: '123 456' });
    expect(one.sent.at(-2)?.input).toEqual({ flowId: FLOW, code: '123456' });
    expect(one.who()?.userId).toBe(ME);
    expect(one.at()).toEqual({ at: 'in', new: false, back: '/money' });
  });

  // Catches: a door that tells a stranger which addresses have an account.
  it('says the same for a name nobody has, a wrong password and a passkey that isn’t there', async () => {
    const said = [];
    for (const code of ['auth.invalid_credentials', 'auth.not_found', 'auth.webauthn_not_enrolled']) {
      const one = door({ 'auth.login': () => no(code) });
      await one.enter({ do: 'open' });
      const answer = await one.enter({ do: 'use a password', name: 'me@example.com', password: 'not the right one' });
      said.push(answer.result === 'refused' ? answer.words : answer.result);
      expect(one.at().at).toBe('name');
    }
    expect(new Set(said).size).toBe(1);
  });

  // Catches: a password that stands in what a screen can read, or in the tab's storage.
  it('asks for the second step without showing what was typed', async () => {
    const one = door({
      'auth.login': ({ totpCode }) =>
        totpCode === '654321' ? yes(session()) : no('auth.mfa_required', { secondStep: { totp: true, passkey: null } }),
    });
    await one.enter({ do: 'open' });
    await one.enter({ do: 'use a password', name: 'me@example.com', password: 'correct horse battery' });
    expect(one.at()).toMatchObject({ at: 'second step', good: ['authenticator', 'recovery code'] });
    expect(JSON.stringify(one.door.read())).not.toContain('horse');
    expect(one.who()).toBeNull();
    await one.enter({ do: 'second step', with: 'authenticator', code: '654 321' });
    expect(one.at().at).toBe('in');
  });

  // Catches: a password that waits for ever in a tab somebody walked away from.
  it('forgets the password when nobody finishes the second step', async () => {
    vi.useFakeTimers();
    const one = door({ 'auth.login': () => no('auth.mfa_required', { secondStep: { totp: true, passkey: null } }) });
    await one.enter({ do: 'open' });
    await one.enter({ do: 'use a password', name: 'me@example.com', password: 'correct horse battery' });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(one.at()).toMatchObject({ at: 'name', said: expect.stringContaining('too long') });
    const asked = one.sent.length;
    expect(await one.enter({ do: 'second step', with: 'authenticator', code: '654321' })).toMatchObject({ result: 'refused' });
    expect(one.sent).toHaveLength(asked);
  });

  // Catches: a new browser let in before its owner said yes, and one that waits for ever after they did.
  it('keeps a new browser out until another device says yes', async () => {
    vi.useFakeTimers();
    const deviceAuthorisation = { flowId: FLOW, secret: 'of this browser', expiresAt: inAnHour(), mailed: true };
    const one = door({
      'auth.login': () => no('auth.device_authorisation_required', { deviceAuthorisation }),
      deviceComplete: (_, nth) => (nth < 3 ? no('auth.device_authorisation_pending') : yes(session())),
    });
    await one.enter({ do: 'open' });
    await one.enter({ do: 'use a password', name: 'me@example.com', password: 'correct horse battery' });
    expect(one.at()).toMatchObject({ at: 'new device', sentTo: 'me@example.com' });
    expect(JSON.stringify(one.door.read())).not.toContain('of this browser');
    await vi.advanceTimersByTimeAsync(9_000);
    expect(one.who()).toBeNull();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(one.at().at).toBe('in');
  });

  // Catches: "try again" to somebody whose sign-in went through while its answer was lost, and "you are in" to somebody whose didn't.
  it('looks who this is when an answer was lost', async () => {
    const one = door({ 'auth.login': () => LOST });
    await one.enter({ do: 'open' });
    const order = { do: 'use a password', name: 'me@example.com', password: 'correct horse battery' } as const;
    expect(await one.enter(order)).toMatchObject({ result: 'refused' });
    expect(one.at().at).toBe('name');
    one.look.mockImplementation(async () => void one.comesIn());
    await one.enter(order);
    expect(one.at().at).toBe('in');
  });

  // Catches: two codes in the mail after a double press, of which the first no longer works.
  it('sends one code for two presses', async () => {
    const one = door({ loginCodeRequest: CODE_SENT });
    await one.enter({ do: 'open' });
    await Promise.all([one.enter({ do: 'send a code', to: 'me@example.com' }), one.enter({ do: 'send a code', to: 'me@example.com' })]);
    expect(one.sent.filter(({ path }) => path === 'loginCodeRequest')).toHaveLength(1);
  });

  // Catches: a phone that comes back from its mail app, loads the page anew and has lost the code it waited for.
  it('still waits for the code after the page was loaded again', async () => {
    const first = door({ loginCodeRequest: CODE_SENT });
    await first.enter({ do: 'open' });
    await first.enter({ do: 'send a code', to: 'me@example.com' });
    const second = door({ loginWithCode: () => yes(session()) });
    await second.enter({ do: 'open' });
    expect(second.at()).toMatchObject({ at: 'code', sentTo: 'me@example.com' });
    await second.enter({ do: 'enter the code', code: '123456' });
    expect(second.at().at).toBe('in');
    const third = door({});
    await third.enter({ do: 'open' });
    expect(third.at().at).toBe('name');
  });

  // Catches: somebody who already passed the login in front of the beta, asked who they are; and one who pressed "another way" taken in anyway.
  it('lets whoever passed the outer login in at once, unless they chose another way', async () => {
    const at = { ...session(), opened: true };
    const one = door({}, () => yes(at));
    await one.enter({ do: 'open' });
    expect(one.at()).toEqual({ at: 'in', new: true, back: null });
    expect(one.wallet).toHaveBeenCalledTimes(1);

    let answer: (said: unknown) => void = () => undefined;
    const two = door({}, () => new Promise((go) => (answer = go)));
    const opening = two.enter({ do: 'open' });
    await two.enter({ do: 'step back' });
    answer(yes(at));
    await opening;
    expect(two.who()).toBeNull();
    expect(two.at().at).toBe('name');
  });

  // Catches: a person who signed out and presses Sign in, sent back at once by the door that still says "in".
  it('is a door again after they signed out', async () => {
    const one = door({ loginCodeRequest: CODE_SENT, loginWithCode: () => yes(session()) });
    await one.enter({ do: 'open' });
    await one.enter({ do: 'send a code', to: 'me@example.com' });
    await one.enter({ do: 'enter the code', code: '123456' });
    expect(one.at().at).toBe('in');
    one.goesOut();
    expect(one.at().at).toBe('outside');
    await one.enter({ do: 'open' });
    expect(one.at().at).toBe('name');
  });

  describe('for somebody new', () => {
    const TICKET = 'proves the address';
    const ME_NEW = {
      do: 'tell about you',
      legalName: ' Ada Lovelace ',
      born: '10 12 1990',
      country: 'GB',
      nationality: 'GB',
      usPerson: false,
      password: 'correct horse battery',
    } as const;
    const signedUp = () => yes({ ...session(), accountType: 'individual', trading: { state: 'open' } });
    /** Somebody whose address is new, with the code already right. */
    async function fresh(finish: Said, invite?: string) {
      const one = door({
        loginCodeRequest: CODE_SENT,
        loginWithCode: () => yes({ next: 'sign_up', flowId: FLOW, ticket: TICKET }),
        signUpPasswordScreening: () => yes({ breachedList: 'on' }),
        signUpFinish: finish,
      });
      await one.enter({ do: 'open', back: '/money', ...(invite ? { invite } : {}) });
      await one.enter({ do: 'send a code', to: 'new@example.com' });
      await one.enter({ do: 'enter the code', code: '123456' });
      expect(one.at()).toMatchObject({ at: 'about you', email: 'new@example.com' });
      return { ...one, finished: () => one.sent.filter(({ path }) => path === 'signUpFinish') };
    }

    it('makes the account with what they said, and says that it is new', async () => {
      const one = await fresh(signedUp, FLOW);
      expect(JSON.stringify(one.door.read())).not.toContain(TICKET);
      await one.enter(ME_NEW);
      expect(one.finished()).toHaveLength(1);
      expect(one.finished()[0]!.input).toMatchObject({
        email: 'new@example.com',
        flowId: FLOW,
        ticket: TICKET,
        legalName: 'Ada Lovelace',
        dateOfBirth: '1990-12-10',
        usPerson: false,
        inviteToken: FLOW,
      });
      expect(one.at()).toEqual({ at: 'in', new: true, back: '/money' });
      expect(one.wallet).toHaveBeenCalledTimes(1);
    });

    // Catches: an answer that nobody gave sent as one, above all "not a US person".
    it.each([
      ['legal name', { legalName: ' ' }],
      ['born', { born: '31 02 1990' }],
      ['nationality', { nationality: '' }],
      ['country', { country: '' }],
      ['province', { country: 'CA' }],
      ['us person', { usPerson: null }],
      ['password', { password: 'too short' }],
    ])('asks for the %s before anything is sent', async (field, left) => {
      const one = await fresh(signedUp);
      expect(await one.enter({ ...ME_NEW, ...left })).toMatchObject({ result: 'refused', field });
      expect(one.finished()).toHaveLength(0);
      expect(one.at().at).toBe('about you');
    });

    it('says at the field what our service refuses, and keeps the card', async () => {
      const one = await fresh(() => no('auth.password_breached'));
      expect(await one.enter(ME_NEW)).toMatchObject({ result: 'refused', field: 'password' });
      expect(one.at().at).toBe('about you');
      expect(one.who()).toBeNull();
    });

    // Catches: a second account, or a person told to start again, after an answer that was lost although the account was made.
    it('looks who this is when the answer was lost, and never sends it twice', async () => {
      const one = await fresh(() => LOST);
      one.look.mockImplementation(async () => void one.comesIn());
      await one.enter(ME_NEW);
      expect(one.at()).toMatchObject({ at: 'in', new: true });
      const two = await fresh(() => LOST);
      await two.enter(ME_NEW);
      expect(two.at()).toMatchObject({ at: 'name', said: expect.stringContaining('Sign in with your address') });
      expect(two.finished()).toHaveLength(1);
    });
  });

  it('says why an account that we stopped doesn’t open, only to whoever proved it is theirs', async () => {
    const one = door({ 'auth.login': () => no('auth.account_frozen', { accountState: 'frozen' }) });
    await one.enter({ do: 'open' });
    await one.enter({ do: 'use a password', name: 'me@example.com', password: 'correct horse battery' });
    expect(one.at()).toMatchObject({ at: 'stopped' });
    expect(one.who()).toBeNull();
  });
});
