import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../../../features/session/plain';
import type { ApiClient } from '../../../shared/api';
import type { Door } from '../../plug/person';
import { createDoor } from '.';
import type { FromMail } from './from-mail';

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
function door(says: Record<string, Said>, outer: Said = () => yes({ next: 'sign_in' }), mail: FromMail | null = null, frozen = false) {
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
    endedByFreeze: () => frozen,
    leads: async (code) => (code === 'F3VgSKeCTZf1anc5' ? '@nightdesk invites you to Night desk. You join after this.' : null),
    look,
    wallet,
    fromMail: () => {
      const one = mail;
      mail = null;
      return one;
    },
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
    freezes: () => ((frozen = true), (who = null), hear.forEach((tell) => tell())),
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
  // Catches: a device that a freeze signed out, and that lets whoever holds it back in by itself, or doesn't say why it asks.
  it('says that a freeze signed this device out, and lets nobody in by themselves', async () => {
    const one = door({}, () => yes(session()), null, true);
    await one.enter({ do: 'open', back: '/pay' });
    expect(one.at()).toEqual({ at: 'name', invite: null, back: '/pay', ended: 'freeze' });
    expect(one.sent).toEqual([]);
    expect(one.who()).toBeNull();
    const two = door({});
    two.comesIn();
    await two.enter({ do: 'open' });
    expect(two.at()).toMatchObject({ at: 'in' });
    two.freezes();
    expect(two.at()).toMatchObject({ at: 'name', ended: 'freeze' });
  });
  // Catches: somebody who froze their account and is sent to a passkey they don't have, with Support not named.
  it.each([
    [
      'neither',
      () => yes({ passkeys: { count: 0 }, authenticator: { on: false } }),
      'us',
      /^You have no passkey.* only Support can unfreeze/,
    ],
    ['a passkey', () => yes({ passkeys: { count: 1 }, authenticator: { on: false } }), 'you', /^You can unfreeze it with your passkey/],
    [
      'an authenticator',
      () => yes({ passkeys: { count: 0 }, authenticator: { on: true } }),
      'you',
      /^You can unfreeze it with your passkey/,
    ],
    ['nobody knows', () => no('no.answer'), 'you', /^Unfreezing needs a passkey or an authenticator\. Without one, only Support/],
  ] as const)('names the way out of a freeze that they have: %s', async (_, factorStatus, by, words) => {
    const one = door({ 'auth.selfFreezeStatus': () => yes({ frozen: true, reason: 'temporary', since: null }), factorStatus });
    one.comesIn();
    await one.enter({ do: 'open' });
    expect(one.at()).toMatchObject({ at: 'in', limits: [{ out: { by, words: expect.stringMatching(words) as string } }] });
  });
  // Catches: somebody who makes their account for a leader's group and reads nothing of it there, or reads it at a door they came to for something else.
  it('says which leader invited them, for as long as they go back to that link', async () => {
    const one = door({});
    await one.enter({ do: 'open', back: '/join/F3VgSKeCTZf1anc5', fresh: true });
    await vi.waitFor(() =>
      expect(one.at()).toMatchObject({
        at: 'name',
        invite: { state: 'good', words: '@nightdesk invites you to Night desk. You join after this.' },
      }),
    );
    const other = door({});
    await other.enter({ do: 'open', back: '/join/leads-nowhere' });
    await Promise.resolve();
    expect(other.at()).toMatchObject({ at: 'name', invite: null });
  });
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
    expect(one.at()).toMatchObject({ at: 'name', said: expect.stringContaining('Timed out') });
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

  // Catches: a Spanish mail for somebody whose page is in English, or the other way round.
  it('asks for the mail in the language the page speaks, whatever the browser prefers', async () => {
    vi.stubGlobal('navigator', { languages: ['es-AR', 'en'] });
    for (const [lang, asks] of [
      ['en', {}],
      ['es', { lang: 'es' }],
    ] as const) {
      vi.stubGlobal('document', { documentElement: { lang } });
      const one = door({ loginCodeRequest: CODE_SENT });
      await one.enter({ do: 'open' });
      await one.enter({ do: 'send a code', to: 'me@example.com' });
      expect(one.sent.find(({ path }) => path === 'loginCodeRequest')?.input).toEqual({ identifier: 'me@example.com', ...asks });
    }
    vi.unstubAllGlobals();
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

  // Catches: "If sell everything has an account, we sent a code to it", said on the page for a new account.
  it('sends no code to what can’t be an address, and takes a name only from whoever has an account', async () => {
    const one = door({ loginCodeRequest: CODE_SENT });
    await one.enter({ do: 'open', fresh: true });
    for (const to of ['sell everything', 'me', 'me@example', 'me @example.com'])
      expect(await one.enter({ do: 'send a code', to, fresh: true })).toMatchObject({
        result: 'refused',
        code: 'next.no_email',
        field: 'name',
      });
    expect(await one.enter({ do: 'send a code', to: 'sell everything' })).toMatchObject({ result: 'refused', code: 'next.no_email' });
    expect(one.at().at).toBe('name');
    expect(one.sent.filter(({ path }) => path.toLowerCase().includes('code'))).toEqual([]);
    await one.enter({ do: 'send a code', to: 'some_name' });
    expect(one.at()).toMatchObject({ at: 'code', sentTo: 'some_name' });
  });

  // Catches: /register that shows "Type the code" for a sign-in given up before, in place of the form for a new account.
  it('keeps a code for the page it was asked for on', async () => {
    const asked = door({ loginCodeRequest: CODE_SENT });
    await asked.enter({ do: 'open' });
    await asked.enter({ do: 'send a code', to: 'me@example.com' });
    const fresh = door({ loginCodeRequest: CODE_SENT });
    await fresh.enter({ do: 'open', fresh: true });
    expect(fresh.at().at).toBe('name');
    await fresh.enter({ do: 'send a code', to: 'new@example.com', fresh: true });
    // Loaded again, that page still waits for its own code. Signing in doesn't.
    const again = door({});
    await again.enter({ do: 'open', fresh: true });
    expect(again.at()).toMatchObject({ at: 'code', sentTo: 'new@example.com' });
    await again.enter({ do: 'open' });
    expect(again.at().at).toBe('name');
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
    async function proved(finish: Said, short: Said, invite?: string) {
      const one = door({
        loginCodeRequest: CODE_SENT,
        loginWithCode: () => yes({ next: 'about_you', flowId: FLOW, ticket: TICKET }),
        signUpPasswordScreening: () => yes({ breachedList: 'on' }),
        signUpFinish: finish,
        signUpShort: short,
      });
      await one.enter({ do: 'open', back: '/money', ...(invite ? { invite } : {}) });
      await one.enter({ do: 'send a code', to: 'new@example.com' });
      await one.enter({ do: 'enter the code', code: '123456' });
      return one;
    }
    async function fresh(finish: Said, invite?: string) {
      const one = await proved(finish, () => yes({ next: 'about_you' }), invite);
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

    it('is in with the code alone where the login in front of the beta answers for them', async () => {
      const one = await proved(signedUp, () => yes(session()), FLOW);
      expect(one.at()).toEqual({ at: 'in', new: true, back: '/money' });
      expect(one.sent.at(-1)).not.toMatchObject({ path: 'signUpFinish' });
      expect(one.sent.find(({ path }) => path === 'signUpShort')?.input).toEqual({
        email: 'new@example.com',
        flowId: FLOW,
        ticket: TICKET,
        inviteToken: FLOW,
      });
      expect(one.wallet).toHaveBeenCalledTimes(1);
    });
    // Catches: somebody asked about themselves for an account that is open already, or locked out by a service that can't do it.
    it('looks who this is when that answer was lost, and asks about them when it was a no', async () => {
      const lost = await proved(signedUp, () => LOST);
      expect(lost.look).toHaveBeenCalled();
      expect(lost.at()).toMatchObject({ at: 'name', said: expect.stringContaining('Try signing in with your email') });
      const refused = await proved(signedUp, () => no('identity.age_rule_unset'));
      expect(refused.at()).toMatchObject({ at: 'about you', email: 'new@example.com' });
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

    it('sends no password where somebody chose none', async () => {
      const one = await fresh(signedUp);
      const { password: _, ...without } = ME_NEW;
      await one.enter(without);
      expect(one.finished()).toHaveLength(1);
      expect(JSON.stringify(one.finished()[0])).not.toContain('password');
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
      expect(two.at()).toMatchObject({ at: 'name', said: expect.stringContaining('Try signing in with your email') });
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

  describe('getting back in', () => {
    const RESET = { requestPasswordReset: () => yes({ accepted: true }), passwordResetLimits: () => yes(null) };
    const saved = () => yes({ ok: true, sessionsEnded: 2, noticeTo: null, changedAt: new Date().toISOString() });
    const NEW = 'a wholly new password';

    it('sets a new password with the mailed code and signs in with it, past every check', async () => {
      const one = door({
        ...RESET,
        completePasswordReset: saved,
        'auth.login': () => no('auth.mfa_required', { secondStep: { totp: true, passkey: null } }),
      });
      await one.enter({ do: 'open', help: true });
      await one.enter({ do: 'forgot password', email: 'me@example.com' });
      expect(one.at()).toMatchObject({ at: 'new password', sentTo: 'me@example.com' });
      expect(await one.enter({ do: 'set a new password', code: 'from the mail', password: 'short' })).toMatchObject({ field: 'password' });
      await one.enter({ do: 'set a new password', code: ' from the mail ', password: NEW });
      expect(one.sent.find(({ path }) => path === 'completePasswordReset')?.input).toEqual({
        email: 'me@example.com',
        code: 'from the mail',
        newPassword: NEW,
      });
      // Catches: a new password that opens an account without its second step.
      expect(one.at().at).toBe('second step');
      expect(one.who()).toBeNull();
    });

    // Catches: a page that tells a stranger which addresses have an account.
    it('says the same whether or not an address has an account', async () => {
      const said = new Set<string>();
      for (const answer of [() => yes({ accepted: true }), () => no('auth.not_found'), () => no('auth.account_frozen')]) {
        const one = door({ ...RESET, requestPasswordReset: answer, requestHandleRecovery: answer });
        await one.enter({ do: 'open', help: true });
        said.add(JSON.stringify(await one.enter({ do: 'forgot handle', email: 'me@example.com' })));
        said.add(`then ${JSON.stringify(await one.enter({ do: 'forgot password', email: 'me@example.com' }))}`);
        expect(one.at()).toMatchObject({ at: 'new password' });
      }
      expect(said.size).toBe(2);
    });

    // Catches: a link that acts because a mail program opened it, and its code on a screen.
    it('does nothing with a link before the press, and shows its code to no screen', async () => {
      const mail = { for: 'new password', token: 'only in the link' } as const;
      const one = door({ completePasswordReset: saved }, undefined, mail);
      one.comesIn();
      await one.enter({ do: 'open', help: true });
      expect(one.at()).toMatchObject({ at: 'link', for: 'new password', dead: null });
      expect(one.sent).toHaveLength(0);
      expect(JSON.stringify(one.door.read())).not.toContain('only in the link');
      await one.enter({ do: 'use the link', password: NEW });
      expect(one.sent[0]?.input).toEqual({ code: 'only in the link', newPassword: NEW });
      expect(one.at()).toMatchObject({ at: 'name', good: true, said: expect.stringContaining('new password is set') });
    });

    it('says that a link is over', async () => {
      const mail = { for: 'new password', token: 'an old one' } as const;
      const one = door({ completePasswordReset: () => no('auth.reset_proof_invalid') }, undefined, mail);
      await one.enter({ do: 'open', help: true });
      await one.enter({ do: 'use the link', password: NEW });
      expect(one.at()).toMatchObject({
        at: 'link',
        dead: expect.stringContaining('has expired, was already used or was replaced by a newer link'),
      });
      const cut = door({}, undefined, { for: 'get back in', token: '' });
      await cut.enter({ do: 'open', help: true });
      expect(cut.at()).toMatchObject({ at: 'link', dead: expect.any(String) });
    });

    // Catches: a second step that goes away without its code, or without saying who heard of it.
    it('lets a second step go only after a code and a wait', async () => {
      const until = inAnHour();
      const one = door({
        passwordResetLimits: () => yes({ requestMax: 3, windowSeconds: 3600, codeSeconds: 600, secondStepWaitSeconds: 259_200 }),
        'mfaReset.start': () => yes({ state: 'code_sent', resetId: FLOW, email: 'm***@example.com', codeExpiresAt: until }),
        'mfaReset.confirm': ({ code }) =>
          code === '123456'
            ? yes({
                state: 'waiting',
                resetId: FLOW,
                completesAt: until,
                told: { email: 'm***@example.com', also: ['x***@example.com'], sms: null },
              })
            : no('auth.code_invalid'),
      });
      await one.enter({ do: 'open', help: true });
      expect(await one.enter({ do: 'lost my second step', name: 'me@example.com', password: '' })).toMatchObject({ field: 'password' });
      await one.enter({ do: 'lost my second step', name: 'me@example.com', password: NEW });
      expect(one.at()).toMatchObject({ at: 'second step reset', waits: '3 days' });
      expect(await one.enter({ do: 'enter the code', code: '000000' })).toMatchObject({ field: 'code' });
      await one.enter({ do: 'enter the code', code: '123 456' });
      expect(one.at()).toMatchObject({ at: 'second step waits', told: ['m***@example.com', 'x***@example.com'] });
      expect(one.who()).toBeNull();
    });

    // Catches: a card about losing a safeguard that makes up how long the wait is, or says nothing when our service has set none.
    it('says how long the wait is before anybody begins it', async () => {
      const limits = { requestMax: 3, windowSeconds: 3600, codeSeconds: 600 };
      for (const [says, stands] of [
        [() => yes({ ...limits, secondStepWaitSeconds: 259_200 }), { is: 'known', value: '3 days' }],
        [() => yes({ ...limits, secondStepWaitSeconds: null }), { is: 'known', value: null }],
        [() => LOST, { is: 'unknown' }],
      ] as const) {
        const one = door({ passwordResetLimits: says });
        expect(one.removal.read()).toEqual({ is: 'loading' });
        const over = one.removal.watch(() => undefined);
        await vi.waitFor(() => expect(one.removal.read()).toMatchObject(stands));
        over();
      }
    });

    // Catches: two letters to our support after an answer that was lost on the way.
    it('sends the same letter under the same key', async () => {
      const one = door({ guestCreate: () => LOST });
      await one.enter({ do: 'open', help: true });
      const letter = { do: 'write to us', email: 'me@example.com', words: 'My phone is gone.' } as const;
      await one.enter(letter);
      await one.enter(letter);
      await one.enter({ ...letter, words: 'My phone is gone, and my mail.' });
      const [first, second, third] = one.sent.map(({ input }) => input['clientRequestId']);
      expect(first).toBe(second);
      expect(third).not.toBe(first);
    });

    // Catches: "None of them at hand?" leading back to a code that was used already.
    it('leaves the whole sign-in behind for whoever has lost the second step', async () => {
      const one = door({
        loginCodeRequest: CODE_SENT,
        loginWithCode: () => no('auth.mfa_required', { secondStep: { totp: true, passkey: null } }),
      });
      await one.enter({ do: 'open' });
      await one.enter({ do: 'send a code', to: 'me@example.com' });
      await one.enter({ do: 'enter the code', code: '123456' });
      expect(one.at().at).toBe('second step');
      await one.enter({ do: 'step back', out: true });
      await one.enter({ do: 'open', help: true });
      expect(one.at().at).toBe('name');
    });

    // Catches: a message at the door that sends whoever presses "Can't get in?" straight back to it.
    it('takes what was said away for whoever goes on to a page that helps', async () => {
      const mail = { for: 'new password', token: 'only in the link' } as const;
      const one = door({ completePasswordReset: saved }, undefined, mail);
      await one.enter({ do: 'open', help: true });
      await one.enter({ do: 'use the link', password: NEW });
      expect(one.at()).toHaveProperty('said');
      await one.enter({ do: 'open' });
      expect(one.at()).toHaveProperty('said');
      await one.enter({ do: 'open', help: true });
      expect(one.at()).toMatchObject({ at: 'name' });
      expect(one.at()).not.toHaveProperty('said');
    });

    // Catches: somebody who came to get help taken in by one click, or sent home because they are signed in already.
    it('signs nobody in by itself on a page that helps', async () => {
      const one = door({}, () => yes({ ...session(), opened: false }));
      await one.enter({ do: 'open', help: true });
      expect(one.sent).toHaveLength(0);
      expect(one.at().at).toBe('name');
    });
  });
});
