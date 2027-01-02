import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../shared/api';
import type { Notification } from '../../../features/notifications/screen/notify-api';
import type { Answer as Said } from '../../plug/person';
import { lockEnds } from '../../base/sign-in-lock';
import { devices, reach, security, type Facts } from './facts';
import { standing } from './standing';
import { messageOf } from './inbox';
import { createOrders, type OrdersDeps } from './orders';
import { safeOf } from '../../ui/you/words';
import { createReads, type Reads } from './reads';
import { alertWaysOf, type Told } from './telling';
import { tellingOf } from './telling-words';

/** The passkey itself is the browser's: here it always signs. */
vi.mock('../../../features/session/plain', async (real) => ({
  ...(await real<typeof import('../../../features/session/plain')>()),
  signAssertion: async () => ({ ok: true, data: { id: 'signed' } }),
}));

type Some<T> = T extends readonly (infer U)[] ? readonly Some<U>[] : T extends object ? { [K in keyof T]?: Some<T[K]> } : T;
/** As much of an answer as the code under test reads, and each field of it checked. */
function partial<T>(one: Some<T>): T;
function partial(one: unknown): unknown {
  return one;
}
const ME = '018f3b7a-0000-7000-8000-000000000001';
type Safe = Pick<Facts, 'factors' | 'methods' | 'passkeys' | 'totp' | 'idle' | 'trusted' | 'reset'>;
function facts(passkeys = 0, asks = false, authenticator = false): Safe {
  return partial<Safe>({
    factors: {
      password: true,
      passkeys: { count: passkeys },
      authenticator: { on: authenticator },
      recoveryCodesLeft: authenticator ? 8 : 0,
    },
    methods: { password: true, emailCode: { on: true, address: 'somebody@example.com', proved: true }, wallets: [] },
    passkeys: {
      secondStep: asks,
      passkeys: Array.from({ length: passkeys }, (_, at) => ({
        credentialId: `key-${at}`,
        label: `Laptop ${at}`,
        createdAt: '2026-12-01T00:00:00Z',
      })),
    },
    totp: { enabled: authenticator, label: null, enrolledAt: null, recoveryCodesLeft: authenticator ? 8 : 0 },
    idle: { own: { idleSeconds: null }, range: { minSeconds: 900, maxSeconds: 7_776_000 } },
    trusted: { check: 'off', devices: [], waiting: [] },
    reset: { waiting: null },
  });
}
function orders(
  now: Partial<Facts>,
  answer: (path: string, input: unknown) => unknown = () => ({ ok: true, data: {} }),
  stopsToo?: OrdersDeps['stopsToo'],
) {
  const sent: { path: string; input: Record<string, unknown> }[] = [],
    reread: string[] = [],
    here: boolean[] = [];
  const call = async (record: { path?: string }, input: Record<string, unknown>) => {
    const path = String(record.path);
    sent.push({ path, input });
    return answer(path, input);
  };
  const api = partial<ApiClient>({ call: call as ApiClient['call'] });
  const reads = new Proxy({} as Reads, {
    get: (_, name: keyof Facts) => ({
      now: { read: () => (name in now ? { value: now[name] } : { missing: 'unread', why: 'Not read.' }) },
      again: () => void reread.push(name),
    }),
  });
  return {
    sent,
    reread,
    here,
    ...createOrders({
      api: () => api,
      userId: () => ME,
      reads,
      standing: () => null,
      settings: () => ({ result: 'done', words: '' }),
      changed: () => void sent.push({ path: 'read again', input: {} }),
      freezesHere: (is) => void here.push(is),
      ...(stopsToo ? { stopsToo } : {}),
    }),
  };
}
const asked = (answer: Said) => {
  if (answer.result !== 'asks') throw new Error(`it answered ${JSON.stringify(answer)}`);
  return answer.ask;
};
afterEach(() => vi.useRealTimers());

describe('how safe an account is', () => {
  // Catches: "only you get in" told to somebody whose mailed code or password alone still opens the account.
  it('is held by a passkey only once every sign-in asks for it', () => {
    const open = (f: Safe) =>
      reach(f)
        .filter(({ gets, of }) => of !== 'device' && gets.length > 0)
        .map(({ of }) => of);
    expect(open(facts())).toEqual(['mail', 'password']);
    expect(open(facts(1))).toEqual(['mail', 'password']);
    expect(open(facts(1, true))).toEqual([]);
    expect(open(facts(0, false, true))).toEqual([]);
    // the service's own switch counts for nothing without a passkey behind it
    expect(open(facts(0, true))).toEqual(['mail', 'password']);
    expect(security(facts(0, true), { is: 'open' }).asksForPasskey).toBe(false);
    // A freeze ends every trade and keeps the unlocked device from changing a lock. A new password still goes over the mail: that is the owner's way back.
    const frozen = reach(facts(), true);
    expect(frozen.flatMap(({ gets }) => gets)).not.toContain('trade');
    expect(frozen.find(({ of }) => of === 'device')).toMatchObject({ gets: ['see'], stops: 'The freeze' });
    expect(frozen.find(({ of }) => of === 'mail')).toMatchObject({ gets: ['see', 'change sign-in'], stops: null });
    // with a second step the mail opens nothing, frozen or not
    expect(reach(facts(1, true), true).find(({ of }) => of === 'mail')).toMatchObject({ gets: [], stops: 'Your passkey' });
  });

  // Catches: the whole mail address on a screen that somebody shares or films.
  it('shows only a part of the mail address', () => {
    expect(security(facts(), { is: 'open' }).ways.find(({ kind }) => kind === 'mailed code')?.words).toBe('so•••@example.com');
  });

  // Catches: the device in the person's hand offered as one to sign out, or a stranger's new sign-in told as theirs.
  it('knows this device from the others, and a sign-in nobody has answered for', () => {
    const session = (id: string, isCurrent: boolean) => ({
      familyId: id,
      isCurrent,
      userAgent: null,
      device: null,
      lastUsedAt: '2026-12-24T10:00:00Z',
      country: 'XX',
    });
    const { list } = devices(
      partial<Facts['sessions']>({ sessions: [session('a', true), session('b', false)] }),
      partial<Facts['trusted']>({
        check: 'on',
        waiting: [],
        devices: [{ id: 'd', label: 'Firefox', current: false, newSignIn: true, trustedUntil: null, lastSeenAt: '2026-12-24T10:00:00Z' }],
      }),
    );
    expect(list.filter(({ here }) => here).map(({ id }) => id)).toEqual(['a']);
    expect(list.filter(({ unseen }) => unseen).map(({ id }) => id)).toEqual(['known:d']);
    expect(list.every(({ country }) => country === null)).toBe(true);
  });
});

describe('a change to the account', () => {
  // Catches: everything frozen, or a way in taken away, by whoever holds the open page, without any proof that it is them.
  it('sends nothing before the proof, and takes one proof for one change', async () => {
    const { sent, do: run, prove } = orders(facts(1));
    for (const order of [
      { do: 'freeze', why: 'my own reasons' },
      { do: 'someone got in' },
      { do: 'remove way in', id: 'key-0' },
      { do: 'ask for my passkey', on: false },
      { do: 'rename passkey', id: 'key-0', label: 'Phone' },
    ] as const)
      asked(await run(order));
    expect(sent).toEqual([]);

    const ask = asked(await run({ do: 'freeze', why: 'someone got in' }));
    expect(await prove(ask, { with: 'mailed code', code: '123456' })).toMatchObject({ result: 'refused' });
    expect(await prove(ask, { with: 'password', code: '' })).toMatchObject({ result: 'refused' });
    expect(sent).toEqual([]);
    expect(await prove(ask, { with: 'password', code: 'a long password' })).toMatchObject({ result: 'done' });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.input).toEqual({ reason: 'compromise', password: 'a long password' });
    expect(await prove(ask, { with: 'password', code: 'a long password' })).toMatchObject({ result: 'refused' });
    expect(sent).toHaveLength(1);
  });

  // Catches: somebody who signs in by a mailed code and is asked for a password they never had, because the page hadn't read their ways in yet.
  it('freezes with a mailed code where there is no password, also before the ways in are read', async () => {
    const service = (known: Partial<Facts>, reachable = true) =>
      orders(known, (path) => {
        if (path === 'auth.loginCodeRequest') return { ok: true, data: { flowId: 'flow-1', method: 'email' } };
        if (!reachable) return { ok: false, reason: 'offline' };
        return {
          ok: true,
          data: path === 'factorStatus' ? { ...facts().factors, password: false } : path === 'signinMethods' ? facts().methods : {},
        };
      });
    for (const known of [{}, { ...facts(), factors: { ...facts().factors, password: false } }] as Partial<Facts>[]) {
      const { sent, do: run, prove } = service(known);
      const ask = asked(await run({ do: 'freeze', why: 'my own reasons' }));
      expect(ask).toMatchObject({ good: ['mailed code'], sentTo: 'so•••@example.com' });
      // as long as the code itself counts
      expect(ask.until - Date.now()).toBeGreaterThan(25 * 60_000);
      expect(await prove(ask, { with: 'mailed code', code: '123456' })).toMatchObject({ result: 'done' });
      expect(sent.at(-1)!.input).toEqual({ reason: 'personal', flowId: 'flow-1', code: '123456' });
    }
    // What can't be read never keeps somebody with a password from freezing.
    expect(asked(await service({}, false).do({ do: 'freeze', why: 'my own reasons' })).good).toEqual(['password']);
  });

  // Catches: an account closed or kept by whoever holds the open page, or with a proof that was given for the other of the two.
  it('closes the account and keeps it only with a proof for exactly that', async () => {
    const base = { expiresAt: '2026-12-24T12:00:00Z', scope: 's', purpose: 'p', amount: null, target: null },
      proof = '018f3b7a-0000-7000-8000-000000000002',
      request = '018f3b7a-0000-7000-8000-000000000003',
      open = { status: 'requested' as const, clientRequestId: request, effectiveAt: '2027-01-01T12:00:00Z' };
    const {
      sent,
      do: run,
      prove,
    } = orders({ ...facts(0, false, true), closing: partial<Facts['closing']>({ closure: open }) }, (path) => {
      if (path === 'stepUp.begin') return { ok: true, data: { ...base, challengeId: proof, totp: true, webauthn: null } };
      if (path === 'stepUp.complete') return { ok: true, data: { ...base, stepUpApprovalId: proof } };
      return { ok: true, data: { ...open, status: path === 'accountClosure.cancel' ? 'cancelled' : 'requested' } };
    });
    const close = asked(await run({ do: 'close account' })),
      keep = asked(await run({ do: 'keep account' }));
    // the service takes a recovery code only where a phone is gone
    expect([close.good, keep.good]).toEqual([['authenticator'], ['authenticator']]);
    expect(sent).toEqual([]);
    const closed = await prove(close, { with: 'authenticator', code: '111111' });
    expect(closed).toMatchObject({ result: 'done', words: expect.stringContaining('1 January') });
    expect(await prove(keep, { with: 'authenticator', code: '222222' })).toMatchObject({
      result: 'done',
      words: 'Your account stays open.',
    });
    const begun = sent.find(({ path }) => path === 'stepUp.begin');
    expect(begun!.input).toMatchObject({ scope: 'identity.step_up.close_account', fields: { intent: 'request' } });
    const requests = sent.filter(({ path }) => path === 'accountClosure.request' || path === 'accountClosure.cancel');
    expect(requests.map(({ path }) => path)).toEqual(['accountClosure.request', 'accountClosure.cancel']);
    expect(requests[0]!.input).toEqual({ stepUpApprovalId: proof, clientRequestId: begun!.input['target'] });
    expect(sent.filter(({ path }) => path === 'stepUp.begin')[1]!.input).toMatchObject({
      target: request,
      fields: { intent: 'cancel', clientRequestId: request },
    });
  });

  // Catches: an unlock sent without the proof or for a lock that isn't theirs, and a wait told as over before the service says so.
  it('asks to unlock only their own lock, with a proof for exactly that, and tells when the service ends it', async () => {
    const until = '2027-01-04T06:05:00.000Z',
      approved = '018f3b7a-0000-7000-8000-000000000004',
      base = { expiresAt: until, scope: 's', purpose: 'p', amount: null, target: null },
      locked = {
        userId: ME,
        locked: true,
        lockedAt: '2027-01-01T00:00:00Z',
        setBy: 'self',
        unlockRequestedAt: null,
        unlocksAt: null,
      } as const,
      mine = { ...facts(0, false, true), lock: locked, freeze: partial<Facts['freeze']>({ frozen: false }) };
    const answers = (path: string) => {
      if (path === 'stepUp.begin') return { ok: true, data: { ...base, challengeId: approved, totp: true, webauthn: null } };
      if (path === 'stepUp.complete') return { ok: true, data: { ...base, stepUpApprovalId: approved } };
      return { ok: true, data: { ...locked, unlocksAt: until, changed: true } };
    };
    const own = orders(mine, answers),
      ask = asked(await own.do({ do: 'ask to unlock' }));
    expect(ask.good).toEqual(['authenticator']);
    expect(own.sent).toEqual([]);
    const said = await own.prove(ask, { with: 'authenticator', code: '111111' });
    expect(said).toEqual({ result: 'done', words: `The waiting period has started. The lock ends ${lockEnds(Date.parse(until))}.` });
    const [begun, , sent] = own.sent,
      { clientRequestId } = sent!.input;
    expect(begun!.input).toMatchObject({
      scope: 'identity.step_up.security_lock_unlock',
      purpose: 'account.securityLock.unlock',
      target: clientRequestId,
      fields: { clientRequestId },
    });
    expect(sent).toEqual({ path: 'securityLock.requestUnlock', input: { clientRequestId, stepUpApprovalId: approved } });
    expect(own.reread).toContain('lock');

    const { lock: _, ...unread } = mine,
      { freeze: __, ...freezeUnread } = mine;
    for (const now of [
      { ...mine, lock: { ...locked, setBy: 'support' as const } },
      { ...mine, lock: { ...locked, setBy: null } },
      { ...mine, lock: { ...locked, unlocksAt: until } },
      { ...mine, lock: { ...locked, locked: false, setBy: null } },
      { ...mine, freeze: partial<Facts['freeze']>({ frozen: true }) },
      { ...mine, ...facts() },
      unread,
      freezeUnread,
    ]) {
      const other = orders(now, answers);
      expect(other.before({ do: 'ask to unlock' }).refused).toBeTruthy();
      expect(await other.do({ do: 'ask to unlock' })).toMatchObject({ result: 'refused' });
      expect(other.sent).toEqual([]);
    }
  });

  // Catches: one wrong digit that ends the whole change, because the service had already taken the proof with it; and a second try sent with that used proof.
  it('asks for the proof again after a wrong code, and then for the same code', async () => {
    const base = { expiresAt: '2026-12-24T12:00:00Z', scope: 's', purpose: 'p', amount: null, target: null };
    const guid = (n: number) => `018f3b7a-0000-7000-8000-00000000000${n}`;
    let takes = 0;
    const {
      sent,
      do: run,
      prove,
    } = orders(facts(0, false, true), (path) => {
      if (path === 'stepUp.begin') return { ok: true, data: { ...base, challengeId: guid(++takes), totp: true, webauthn: null } };
      if (path === 'stepUp.complete') return { ok: true, data: { ...base, stepUpApprovalId: guid(takes) } };
      if (path === 'totpManage.disable')
        return takes === 1
          ? { ok: false, reason: 'refused', code: 'auth.mfa_invalid', message: 'no' }
          : { ok: true, data: { disabled: true } };
      return { ok: true, data: {} };
    });
    const first = asked(await run({ do: 'remove way in', id: 'authenticator' })),
      code = asked(await prove(first, { with: 'authenticator', code: '111111' })),
      again = asked(await prove(code, { with: 'authenticator', code: '222222' }));
    expect(first.next).toBeUndefined();
    // Catches: the same empty field after a right code, without a word, as if that code had failed (25 Dec 2026).
    expect(code.next).toContain('Code accepted');
    expect(again.because).toBeTruthy();
    const second = asked(await prove(again, { with: 'authenticator', code: '333333' }));
    expect(await prove(second, { with: 'authenticator', code: '444444' })).toMatchObject({ result: 'done' });
    const tries = sent.filter(({ path }) => path === 'totpManage.disable').map(({ input }) => input);
    expect(tries.map(({ stepUpApprovalId }) => stepUpApprovalId)).toEqual([guid(1), guid(2)]);
    expect(new Set(tries.map(({ clientRequestId }) => clientRequestId)).size).toBe(2);
  });

  // Catches: "one thing left to look at" still standing after somebody whose account was broken into has done that very thing.
  it('looks again at the steps after "somebody got in" once the authenticator has a new key', async () => {
    const guid = '018f3b7a-0000-7000-8000-000000000001',
      base = { expiresAt: '2026-12-24T12:00:00Z', scope: 's', purpose: 'p', amount: null, target: null };
    const {
      reread,
      do: run,
      prove,
    } = orders(facts(0, false, true), (path) => {
      if (path === 'stepUp.begin') return { ok: true, data: { ...base, challengeId: guid, totp: true, webauthn: null } };
      if (path === 'stepUp.complete') return { ok: true, data: { ...base, stepUpApprovalId: guid } };
      if (path === 'totpManage.replaceStart') return { ok: true, data: { uri: 'otpauth://totp/x', secret: 'ABCDEFGH' } };
      return { ok: true, data: { replaced: true, recoveryCodeSpent: false, recoveryCodes: ['one'], sessionsEnded: 1 } };
    });
    const first = asked(await run({ do: 'replace authenticator' })),
      both = asked(await prove(first, { with: 'authenticator', code: '111111' }));
    expect(reread).not.toContain('broken');
    expect(await prove(both, { with: 'new authenticator', code: '222222', also: '333333' })).toMatchObject({ result: 'done' });
    expect(reread).toContain('broken');
  });

  // Catches: somebody left without a word, holding codes that died, because the answer with the new ones got lost.
  it('shows new recovery codes once, and says so when they were made and never arrived', async () => {
    const guid = '018f3b7a-0000-7000-8000-000000000001',
      base = { expiresAt: '2026-12-24T12:00:00Z', scope: 's', purpose: 'p', amount: null, target: null };
    let lost = true;
    const {
      sent,
      reread,
      do: run,
      prove,
    } = orders(facts(0, false, true), (path) => {
      if (path === 'stepUp.begin') return { ok: true, data: { ...base, challengeId: guid, totp: true, webauthn: null } };
      if (path === 'stepUp.complete') return { ok: true, data: { ...base, stepUpApprovalId: guid } };
      return lost ? { ok: false, reason: 'uncertain', message: '' } : { ok: true, data: { recoveryCodes: ['one', 'two'] } };
    });
    const make = async () => prove(asked(await run({ do: 'new recovery codes' })), { with: 'authenticator', code: '111111' });
    const nothing = await make();
    expect(nothing).toMatchObject({ result: 'unanswered', words: expect.stringContaining('may no longer work') });
    lost = false;
    const made = await make();
    expect(made).toMatchObject({ result: 'done', once: [{ name: 'Recovery codes' }] });
    expect(sent.filter(({ path }) => path === 'totpManage.newRecoveryCodes')).toHaveLength(2);
    expect(reread).toContain('factors');
  });

  // Catches: "Sign in yourself" told to somebody who did, with a passkey on the account and nothing that asks for it (#22114).
  it('asks for the passkey where the password changes, and only when the service wants it', async () => {
    const order = { do: 'change password', now: 'the old one here', next: 'a brand new passphrase' } as const;
    const base = { expiresAt: '2026-12-24T12:00:00Z', scope: 's', purpose: 'p', amount: null, target: null },
      guid = '018f3b7a-0000-7000-8000-000000000001';
    let wants = true,
      old = true;
    const {
      sent,
      do: run,
      prove,
    } = orders(facts(0, false, true), (path, input) => {
      if (path === 'stepUp.begin') return { ok: true, data: { ...base, challengeId: guid, totp: true, webauthn: null } };
      if (path === 'stepUp.complete') return { ok: true, data: { ...base, stepUpApprovalId: guid } };
      if (path !== 'auth.changePassword') return { ok: true, data: {} };
      if (wants && !(input as { stepUpApprovalId?: string }).stepUpApprovalId)
        return { ok: false, code: 'identity.step_up_required', message: '', reason: 'http' };
      return old ? { ok: true, data: { ok: true } } : { ok: false, code: 'auth.invalid_credentials', message: '', reason: 'http' };
    });
    const changes = () => sent.filter(({ path }) => path === 'auth.changePassword').map(({ input }) => input);
    const ask = asked(await run(order));
    expect(ask).toMatchObject({ good: ['authenticator'] });
    expect(changes()).toEqual([{ currentPassword: order.now, newPassword: order.next }]);
    expect(await prove(ask, { with: 'authenticator', code: '123456' })).toMatchObject({ result: 'done' });
    const begun = sent.find(({ path }) => path === 'stepUp.begin')!.input;
    expect(begun).toMatchObject({ scope: 'identity.step_up.password_change_with_second_factor', purpose: 'account.password.change' });
    expect(changes()[1]).toEqual({
      currentPassword: order.now,
      newPassword: order.next,
      clientRequestId: begun['target'],
      stepUpApprovalId: guid,
    });
    old = false;
    expect(await prove(asked(await run(order)), { with: 'authenticator', code: '123456' })).toMatchObject({
      result: 'refused',
      field: 'now',
      words: 'Wrong password.',
    });
    wants = false;
    old = true;
    expect(await run(order)).toMatchObject({ result: 'done' });
  });

  // Catches: the ordinary change after "somebody got in", which leaves the account frozen for good; and a mail sent again by closing the form.
  it('renews the password over the mail, and sends a code only when it is asked for', async () => {
    const { sent, do: run, prove, again, over } = orders(facts(0, false, true));
    const ask = asked(await run({ do: 'renew password', next: 'a long new password' }));
    expect(ask).toMatchObject({ good: ['mailed code'], sentTo: 'so•••@example.com' });
    await again(ask);
    const mails = () => sent.filter(({ path }) => path === 'auth.requestPasswordReset');
    expect(mails()).toHaveLength(2);
    expect(await prove(ask, { with: 'mailed code', code: '123456' })).toMatchObject({ result: 'done' });
    expect(sent.at(-1)!.input).toEqual({ email: 'somebody@example.com', code: '123456', newPassword: 'a long new password' });
    over(asked(await run({ do: 'renew password', next: 'a long new password' })));
    expect(mails()).toHaveLength(3);
  });

  // Catches: somebody who can't trade because their address isn't confirmed, and who finds no way to do it, or stays blocked after they did.
  it('confirms the mail address with the code from the mail', async () => {
    const mail = { ...facts(), methods: { ...facts().methods, emailCode: { on: true, address: 'somebody@example.com', proved: false } } };
    const no = (code: string) => ({ ok: false, reason: 'refused', code, message: code });
    const answers: Record<string, unknown[]> = {
      // A code that went out a moment ago can still be typed.
      'auth.requestEmailConfirmation': [no('auth.email_confirm_resend_too_soon')],
      'auth.confirmEmailCode': [no('auth.email_confirm_code_invalid')],
    };
    const { sent, do: run, prove } = orders(mail, (path) => answers[path]?.shift() ?? { ok: true, data: {} });
    const ask = asked(await run({ do: 'prove email' }));
    expect(ask).toMatchObject({ good: ['mailed code'], sentTo: 'so•••@example.com' });
    expect(await prove(ask, { with: 'mailed code', code: '12345' })).toMatchObject({ result: 'refused' });
    expect(sent.map(({ path }) => path)).toEqual(['auth.requestEmailConfirmation']);
    expect(await prove(ask, { with: 'mailed code', code: '111111' })).toMatchObject({ result: 'refused', field: 'code' });
    expect(await prove(ask, { with: 'mailed code', code: '123 456' })).toMatchObject({ result: 'done' });
    expect(sent.slice(-2)).toEqual([
      { path: 'auth.confirmEmailCode', input: { code: '123456' } },
      { path: 'read again', input: {} },
    ]);
    const off = orders(mail, () => no('auth.email_confirm_unwired'));
    expect(await off.do({ do: 'prove email' })).toMatchObject({ result: 'refused', code: 'auth.email_confirm_unwired' });
  });

  // Catches: a thief with the password and the mail who has the second step taken away, while its owner is told that all is well or can't stop it.
  it('tells that the second step is being taken away, and stops it', async () => {
    const until = '2026-12-27T10:00:00Z';
    const mine = {
      ...facts(0, false, true),
      reset: { waiting: { resetId: ME, waitingSince: '2026-12-24T10:00:00Z', completesAt: until } },
    };
    expect(safeOf(security(mine, { is: 'open' }), null, null)).toMatchObject({ is: 'now', act: { to: { do: 'stop the reset' } } });
    expect(safeOf(security(facts(0, false, true), { is: 'open' }), null, null).is).toBe('shut');
    const { sent, do: run } = orders(mine, () => ({ ok: true, data: { cancelled: true } }));
    expect(await run({ do: 'stop the reset' })).toMatchObject({ result: 'done' });
    expect(sent.map(({ path }) => path)).toEqual(['mfaReset.cancel']);
  });

  // Catches: a password the service refuses, with no way left but to ask for another mail: the code still counts, so only the password is asked for.
  it('asks for another password when the first one isn’t good enough, and keeps the code', async () => {
    const answers: unknown[] = [
      { ok: true, data: {} },
      { ok: false, reason: 'error', code: 'auth.password_unchanged', message: 'auth.password_unchanged' },
    ];
    const { sent, do: run, prove } = orders(facts(0, false, true), () => answers.shift() ?? { ok: true, data: {} });
    const first = asked(await run({ do: 'renew password', next: 'the one I have already' }));
    const other = asked(await prove(first, { with: 'mailed code', code: '123456' }));
    expect(other).toMatchObject({ good: ['new password'], because: 'That is already your password.' });
    expect(await prove(other, { with: 'new password', code: 'short' })).toMatchObject({ result: 'refused', code: 'next.password' });
    expect(await prove(other, { with: 'new password', code: 'another long password' })).toMatchObject({ result: 'done' });
    expect(sent.map(({ path }) => path)).toEqual(['auth.requestPasswordReset', 'auth.completePasswordReset', 'auth.completePasswordReset']);
    expect(sent.at(-1)!.input).toEqual({ email: 'somebody@example.com', code: '123456', newPassword: 'another long password' });
  });

  // Catches: a key made here that can trade or never ends, a second one out of a passkey that was asked twice, and one whose answer got lost told as "nothing happened".
  it('makes a key that only reads, once, and says so when it can’t be shown', async () => {
    const service = (...answers: unknown[]) =>
      orders(facts(1), (path) => (path === 'developerKeys.create' ? answers.shift() : { ok: true, data: {} }));
    const well = service(
      { ok: false, reason: 'error', code: 'auth.webauthn_invalid', message: 'x' },
      { ok: true, data: { key: 'ifc_TEST' } },
    );
    const from = Date.now();
    const ask = asked(await well.do({ do: 'make key', name: '  My spreadsheet ' }));
    expect(ask.good).toEqual(['passkey']);
    expect(well.sent).toEqual([]);
    expect(await well.prove(ask, { with: 'passkey' })).toMatchObject({ result: 'refused', code: 'auth.webauthn_invalid' });
    const made = await well.prove(ask, { with: 'passkey' });
    if (made.result !== 'done') throw new Error(JSON.stringify(made));
    expect(made.once?.[0]?.show()).toEqual(['ifc_TEST']);
    expect(JSON.stringify(made)).not.toContain('ifc_TEST');
    const [first, second] = well.sent.filter(({ path }) => path === 'developerKeys.create').map(({ input }) => input);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ name: 'My spreadsheet', scopes: ['trade:read'], factorProof: { webauthn: { id: 'signed' } } });
    const days = (Date.parse(String(first!['expiresAt'])) - from) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(90);
    expect(days).toBeLessThan(90.01);

    for (const lost of [
      { ok: false, reason: 'unreachable', message: '' },
      { ok: true, data: { key: null, replayed: true } },
    ]) {
      const silent = service(lost);
      const answer = await silent.prove(asked(await silent.do({ do: 'make key', name: 'Journal' })), { with: 'passkey' });
      expect(answer).toMatchObject({ result: 'unanswered', words: expect.stringContaining('end it and make another') });
      expect(silent.reread).toContain('keys');
    }
    expect(await orders(facts(0)).do({ do: 'make key', name: 'Journal' })).toMatchObject({ result: 'refused', code: 'next.no_factor' });
    expect(await orders({}).do({ do: 'make key', name: 'Journal' })).toMatchObject({ result: 'refused', code: 'next.unread' });
  });

  // Catches: "No key works any more" told to somebody whose thief still holds one: nobody had read the list, one wasn't ended, or its answer got lost.
  it('says that no key works only when the service says so', async () => {
    const key = (id: string, revoked = false) => ({ id, name: id, prefix: 'ik', revoked, revokedAt: null, expiresAt: null });
    const service = (stubborn: string[] = [], silent = false) => {
      const keys = [key('one'), key('two'), key('old', true)];
      return (path: string, input: unknown) => {
        if (silent) return { ok: false, reason: 'unreachable', message: '' };
        if (path === 'developerKeys.list')
          return { ok: true, data: { keys: structuredClone(keys), cap: { limit: 5, live: keys.filter((one) => !one.revoked).length } } };
        const mine = keys.find((one) => one.id === (input as { keyId: string }).keyId)!;
        if (stubborn.includes(mine.id)) return { ok: false, reason: 'error', code: 'x', message: 'x' };
        mine.revoked = true;
        return { ok: true, data: {} };
      };
    };
    const all = orders({}, service());
    expect(await all.do({ do: 'end all keys' })).toEqual({ result: 'done', words: 'All keys ended.' });
    expect(all.sent.filter(({ path }) => path === 'developerKeys.revoke').map(({ input }) => input['keyId'])).toEqual(['one', 'two']);
    expect(await orders({}, service(['two'])).do({ do: 'end all keys' })).toMatchObject({ result: 'refused', code: 'next.some_left' });
    expect(await orders({}, service([], true)).do({ do: 'end all keys' })).toMatchObject({ result: 'refused', code: 'next.unread' });
  });

  // Catches: a proof that lies open on a screen for an hour and still freezes or opens something.
  it('takes no proof that came too late', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-24T10:00:00Z') });
    const { sent, do: run, prove } = orders(facts(1));
    const ask = asked(await run({ do: 'freeze', why: 'a break' }));
    vi.advanceTimersByTime(6 * 60_000);
    expect(await prove(ask, { with: 'password', code: 'a long password' })).toMatchObject({ result: 'refused' });
    expect(sent).toEqual([]);
  });

  // Catches: "nothing changed" told about a freeze whose answer was lost on the way: it may stand.
  it('says that a lost answer may have happened', async () => {
    const { do: run, prove } = orders(facts(), () => ({ ok: false, reason: 'unreachable', message: '' }));
    const ask = asked(await run({ do: 'freeze', why: 'my own reasons' }));
    expect(await prove(ask, { with: 'password', code: 'a long password' })).toMatchObject({ result: 'unanswered' });
  });

  // Catches: the page that froze the account, thrown to "You’re signed out here" before it has said what comes next.
  it('keeps the page on which the account was frozen, and only that one', async () => {
    for (const [answer, stays] of [
      [{ ok: true, data: {} }, true],
      [{ ok: false, reason: 'unreachable', message: '' }, true],
      [{ ok: false, reason: 'forbidden', message: '', code: 'auth.invalid_credentials' }, false],
    ] as const)
      for (const order of [{ do: 'freeze', why: 'my own reasons' }, { do: 'someone got in' }] as const) {
        const { here, do: run, prove } = orders(facts(), () => answer);
        await prove(asked(await run(order)), { with: 'password', code: 'a long password' });
        expect(here.at(-1)).toBe(stays);
      }
  });

  // Catches: a freeze that signs this device out before it could stop protected money on the network, and one that never goes because of it.
  it('stops on the network what it can before it goes, and goes whatever comes of that', async () => {
    const freeze = { do: 'freeze', why: 'my own reasons' } as const;
    for (const order of [freeze, { do: 'someone got in' }] as const) {
      const seen: number[] = [],
        one = orders(facts(), undefined, {
          says: () => ['TEST says'],
          run: async () => (seen.push(one.sent.length), 'TEST ran.'),
        });
      expect(one.before(order).takes).toContain('TEST says');
      const ask = asked(await one.do(order));
      expect(await one.prove(ask, { with: 'password', code: 'a long password' })).toMatchObject({
        result: 'done',
        words: expect.stringContaining('TEST ran.'),
      });
      expect([seen, one.sent.length]).toEqual([[0], 1]);
    }
    const fails = orders(facts(), undefined, { says: () => [], run: async () => Promise.reject(new Error('TEST')) });
    expect(await fails.prove(asked(await fails.do(freeze)), { with: 'password', code: 'a long password' })).toMatchObject({
      result: 'done',
    });
    // A break from trading is no alarm: what pays for the shopping goes on.
    const run = vi.fn(async () => null),
      rest = orders(facts(), undefined, { says: () => ['TEST says'], run });
    expect(rest.before({ do: 'freeze', why: 'a break' }).takes).not.toContain('TEST says');
    await rest.prove(asked(await rest.do({ do: 'freeze', why: 'a break' })), { with: 'password', code: 'a long password' });
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: somebody without a second factor who freezes and only then learns that they can't open it again.
  // Catches: after a reload the form to close it again, beside "it closes on Friday". It took "not read yet" for "it doesn't close".
  it('tells an account that does not close from one where nobody has read that yet', () => {
    const [free, whole] = [partial<Facts['freeze']>({ frozen: false }), partial<Facts['broken']>({ case: null })];
    expect(standing(free, whole, null, null).closing).toBeUndefined();
    expect(standing(free, whole, null, partial<Facts['closing']>({ closure: null })).closing).toBeNull();
    const asked = partial<Facts['closing']>({ closure: { status: 'requested', effectiveAt: '2027-01-01T00:00:00Z' } });
    expect(standing(free, whole, null, asked)).toMatchObject({ is: 'closing', closing: { on: Date.parse('2027-01-01T00:00:00Z') } });
  });

  // Catches: the one thing they can't take back told last of six, told to somebody who has a passkey, or told before anybody read whether they have one.
  it.each([{ do: 'freeze', why: 'a break' }, { do: 'freeze', why: 'my own reasons' }, { do: 'someone got in' }] as const)(
    'says apart from the rest that nobody without a passkey or an authenticator can end a freeze: %o',
    (order) => {
      const words = expect.stringContaining('only Support can unfreeze your account'),
        none = orders(facts()).before(order);
      expect(none).toMatchObject({ refused: null, warns: { words, first: 'add passkey' } });
      expect(none.takes).not.toContainEqual(words);
      expect(none.takes.join(' ')).toContain('set or moved more than a day ago stays active');
      for (const now of [facts(1), facts(0, false, true), {}]) expect(orders(now).before(order).warns).toBeUndefined();
      // Adding one would be refused, so it isn't offered. The warning stays.
      for (const shut of [{ lock: partial<Facts['lock']>({ locked: true }) }, { freeze: partial<Facts['freeze']>({ frozen: true }) }])
        expect(orders({ ...facts(), ...shut }).before(order).warns).toEqual({ words });
    },
  );
});

// Catches: somebody who freezes and learns only afterwards that a copied trade is still open.
it.each([{ do: 'freeze', why: 'a break' }, { do: 'freeze', why: 'my own reasons' }, { do: 'someone got in' }] as const)(
  'says before a freeze that copies and ideas stop, and what they hold stays open: %o',
  (order) => {
    const { takes } = orders(facts()).before(order);
    expect(takes).toContain('Copies and ideas that trade for you stop for good. What they hold stays open, with the stop loss it has.');
  },
);

describe('what happened while somebody was away', () => {
  const fill = (params: Record<string, unknown>) =>
    messageOf(
      partial<Notification>({
        id: 'n',
        kind: 'trade.fill',
        title: 'Practice · Order filled',
        body: 'the service’s own words.',
        severity: 'info',
        readAt: null,
        createdAt: '2026-12-24T10:00:00Z',
        params,
      }),
    );
  // Catches: "Tell us how it went" under which nothing can be told.
  it('opens the letter that it asks about', () => {
    const asks = partial<Notification>({
      id: 'n',
      kind: 'support.rate_request',
      title: 'How did we do?',
      body: 'Your support request was resolved. Tell us how it went.',
      severity: 'info',
      readAt: null,
      createdAt: '2026-12-24T10:00:00Z',
      params: { ticketId: 'the-letter' },
    });
    expect(messageOf(asks)).toMatchObject({ about: 'support', letter: 'the-letter' });
  });
  // Catches: a stop told as an ordinary order, or an amount that isn't the one that was filled.
  it('tells a fill with its own figures, and a stop as a stop', () => {
    expect(fill({ symbol: 'BTC-PERP', side: 'buy', qty: '0.00125', price: '96250.5' })).toMatchObject({
      title: 'Bought 0.00125 BTC',
      words: 'Filled at 96,250.5.',
      about: 'order',
      market: 'BTC-PERP',
    });
    expect(fill({ symbol: 'BTC-PERP', side: 'sell', qty: '1', price: '90000', exit: 'stop_loss' })).toMatchObject({
      title: 'BTC: stop loss hit',
      words: 'Sold 1 BTC at 90,000.',
    });
    expect(fill({ symbol: 'ETH-PERP', side: 'buy', qty: '1', price: '3200', exit: 'stop_loss' })).toMatchObject({
      title: 'ETH: stop loss hit',
      words: 'Bought 1 ETH at 3,200.',
    });
    // The figure of the exchange leaves the fee out: a close that lost by its fee would read as won.
    const sale = {
      symbol: 'SOL-PERP',
      side: 'sell',
      qty: '1.64',
      price: '60.1',
      result: '0.02',
      fee: '0.05',
      asset: 'USDC',
      stillOpen: '0',
    };
    expect(fill(sale)).toMatchObject({
      words: 'Filled at 60.1. Realized PnL −0.03 USDC after closing fees. Position closed.',
      closes: { side: 'sell', size: '1.64', net: '-0.03', open: '0', said: 'Filled at 60.1.' },
    });
    const other = fill({ ...sale, asset: 'HYPE', stillOpen: '2' });
    expect(other.words).toBe('Filled at 60.1. Realized PnL +0.02 before fees. Fee 0.05 HYPE. Open after fill: 2 SOL.');
    expect(other.closes).toBeUndefined();
    // without its figures the service's own words stand
    expect(fill({ symbol: 'BTC-PERP' })).toMatchObject({ title: 'Order filled', words: 'The service’s own words.' });
  });

  // Catches: three purchases told in twenty-nine lines, and an order told with a sum, a price or a rest that its fills don't add up to.
  it('tells one order once, with the sum of its fills and what was left after each', () => {
    const one = (n: number, qty: string, price: string, stillOpen: string) => ({
      id: `f${n}`,
      at: n,
      qty,
      price,
      result: '-0.1',
      fee: '0.02',
      stillOpen,
    });
    const told = fill({
      symbol: 'ANT-PERP',
      side: 'buy',
      // what the last message alone brought
      qty: '0.3',
      price: '3.03',
      stillOpen: '2.65458',
      asset: 'USDC',
      order: 'o',
      fills: [one(1, '0.1', '3.02', '2.95458'), one(2, '0.3', '3.03', '2.65458')],
    });
    expect(told).toMatchObject({
      title: 'Bought 0.4 ANT',
      words: 'Filled at 3.028 on average. Realized PnL −0.24 USDC after closing fees. Open after fill: 2.65458 ANT.',
      closes: { side: 'buy', size: '0.4', net: '-0.24', open: '2.65458' },
    });
    expect(told.fills).toEqual([
      { id: 'f1', at: 1, size: '0.1', price: '3.02', left: '2.95458' },
      { id: 'f2', at: 2, size: '0.3', price: '3.03', left: '2.65458' },
    ]);
    // It closed a short and went on to a long: its sum is of what it closed, and nothing "was left".
    const turned = { symbol: 'ANT-PERP', side: 'buy', qty: '1', price: '3', asset: 'USDC', order: 'o' },
      opens = { id: 'f2', at: 2, qty: '0.9', price: '3.02' };
    expect(fill({ ...turned, fills: [one(1, '0.1', '3.02', '0'), opens] }).words).toBe(
      'Filled at 3.02. Realized PnL −0.12 USDC after closing fees.',
    );
    // One fill that can't be read: nobody adds up the rest as if it were all.
    const broken = fill({ symbol: 'ANT-PERP', side: 'buy', qty: '0.4', price: '3.03', fills: [one(1, '0.1', '3.02', '1'), { id: 'f2' }] });
    expect([broken.title, broken.fills]).toEqual(['Bought 0.4 ANT', undefined]);
  });

  // Catches: "your position has no stop loss" and "your account uses 80 %" of a trade that ended days ago.
  it('tells a warning as what was so when it was given', () => {
    const warn = (kind: string, params: Record<string, string>) =>
      messageOf(
        partial<Notification>({
          id: 'n',
          kind,
          title: 't',
          body: 'b',
          severity: 'action',
          readAt: null,
          createdAt: '2026-12-24T10:00:00Z',
          params,
        }),
      );
    expect(warn('trade.margin_use', { level: '80', use: '80.51', used: '805.1', value: '1000', asset: 'USDC-PERP' })).toMatchObject({
      title: 'Margin use reached 80.51%',
      words: expect.stringContaining('Margin used then: $805.10 of $1,000.00.'),
    });
    expect(warn('trade.exit_failed.stop_loss', { symbol: 'SOL-PERP', price: '64', amount: '1.2' }).words).toBe(
      '1.2 SOL is no longer covered by the stop loss at 64. Check your exit orders.',
    );
    // Catches: somebody told to act while our own stop still sells, who then sells twice.
    expect(warn('trade.exit_failed.stop_loss', { symbol: 'SOL-PERP', price: '64', amount: '1.2', trying: 'to_close' })).toMatchObject({
      title: 'SOL: stop loss still closing',
      words: '1.2 SOL is not closed yet after the stop loss at 64. We keep trying. Don’t place a second order.',
    });
    expect(warn('trade.exit_failed.stop_loss', { symbol: 'SOL-PERP', price: '64', amount: '1.2', trying: 'to_set' })).toMatchObject({
      title: 'SOL: stop loss not set yet',
      words: '1.2 SOL has no stop loss at 64 yet. We keep trying to set it.',
    });
    expect(warn('trade.exit_failed.stop_loss', { symbol: 'SOL-PERP' })).toMatchObject({ title: 'T', words: 'B' });
  });
});

// Catches: somebody leaves a trade open because the app says that Telegram or a mail will tell them, on a place that can't send either.
describe('what reaches somebody', () => {
  const row = (category: string, channel: string, more: object = {}) =>
    ({
      category,
      channel,
      enabled: true,
      locked: category === 'security',
      configured: channel === 'in_app',
      notConnected: null,
      ...more,
    }) as const;
  const told = partial<Told>({
    channels: {
      email: { facts: { ready: false, muted: false, target: { verified: true } }, address: 'n•••@example.com' },
      push: { facts: { ready: false, muted: false, target: null }, address: null },
      sms: { facts: { ready: false, muted: false, target: null }, address: null },
    },
    telegram: { state: 'linked', bot: 'test', test: true, linkedAt: '2026-12-01T00:00:00Z', handle: 'someone', profitTarget: null },
    rows: ['security', 'orders'].flatMap((id) => ['in_app', 'email', 'push', 'sms'].map((way) => row(id, way))) as Told['rows'],
  });

  it('is only the app, while no mail, message or Telegram can be sent', () => {
    const { ways, about } = tellingOf(told);
    expect(ways.filter((w) => w.state === 'on').map((w) => w.way)).toEqual(['app']);
    expect(about.map(({ id, can, on, always }) => ({ id, can, on, always }))).toEqual([
      { id: 'security', can: ['app'], on: ['app'], always: true },
      { id: 'orders', can: ['app'], on: ['app'], always: false },
    ]);
  });

  it('is Telegram too once a chat is linked, and not while Telegram refuses us there', () => {
    const chat = {
      state: 'linked',
      bot: null,
      test: false,
      linkedAt: '2026-12-01T00:00:00Z',
      handle: '@someone',
      profitTarget: null,
    } as const;
    const way = (telegram: Told['telegram']) => tellingOf({ ...told, telegram }).ways.find((w) => w.way === 'telegram');
    expect(way(chat)).toMatchObject({ state: 'on', to: '@someone' });
    expect(way({ ...chat, lost: true })).toMatchObject({ state: 'not set up', step: expect.stringContaining('Unblock') });
    expect(way({ state: 'unlinked', bot: null, test: false, profitTarget: null })).toMatchObject({ state: 'not set up', to: null });
  });

  it('derives alert ways from the shared notify channels read without a second set of notify calls', () => {
    const withPriceAlerts: Told = {
      ...told,
      rows: [
        ...told.rows,
        row('price_alerts', 'email', { enabled: true }),
        row('price_alerts', 'push', { enabled: false }),
      ] as Told['rows'],
    };
    expect(alertWaysOf(withPriceAlerts)).toEqual([
      { channel: 'email', facts: told.channels.email.facts, wanted: true },
      { channel: 'push', facts: told.channels.push.facts, wanted: false },
      { channel: 'sms', facts: told.channels.sms.facts, wanted: false },
    ]);
    const names: string[] = [];
    const fakeOwn = (name: string) => {
      names.push(name);
      return { now: { read: () => ({ missing: 'loading' as const }), watch: () => () => {} }, again: () => {} };
    };
    createReads(
      fakeOwn as never,
      () => partial<ApiClient>({}),
      () => ME,
    );
    expect(names).toContain('alert-ways');
    expect(names).toContain('telegram');
    expect(names).not.toContain('told');
  });
});

describe('a warning about protected money', () => {
  const words = '1 January 2027 at 11:24 UTC';
  const told = (params: Notification['params']) =>
    messageOf(
      partial<Notification>({
        id: 'n',
        kind: 'protocol.protected_account.own.payment_asked',
        title: 'A payment is waiting',
        body: `It can go out from ${words}. Stop it before then.`,
        severity: 'critical',
        readAt: null,
        createdAt: '2027-01-01T11:23:00Z',
        params,
      }),
    ).words;
  // Catches: a time in UTC that somebody elsewhere reads as their own, and so as hours away.
  it('names the time where the person is, with the day when it isn’t today', () => {
    const today = new Date(new Date().setHours(12, 4, 0, 0));
    expect(told({ from: words, fromAt: today.toISOString() })).toBe('It can go out from 12:04. Stop it before then.');
    expect(told({ from: words, fromAt: new Date(2026, 11, 24, 9, 5).toISOString() })).toContain('from 24 Dec, 09:05.');
    // One that was written before it carried the moment.
    expect(told({ from: words })).toContain(words);
  });
});

describe('a notice about money', () => {
  const told = (kind: string) =>
    messageOf(
      partial<Notification>({
        id: 'n',
        kind,
        title: '$50.00 waits for your yes',
        body: 'Somebody wants to pay.',
        severity: 'action',
        readAt: null,
        createdAt: '2027-01-02T10:00:00Z',
        params: { amount: '50.00' },
      }),
    );
  // Catches: one that stands under "Money" for nobody, and a question about a card that leads nowhere.
  it('opens the sale that a cashier asks about, in the right shop', () => {
    const of = (dollars: string) =>
      messageOf({
        ...partial<Notification>({
          id: 'n',
          kind: 'bank.shop.refund_asked',
          title: 'A refund waits for an answer',
          body: '',
          createdAt: '2027-01-02T10:00:00Z',
        }),
        readAt: null,
        severity: 'action',
        params: { saleId: 'a-sale', dollars },
      });
    expect([of('no').place, of('yes').place, of('no').about, of('no').weight]).toEqual(['shop/a-sale', 'till/a-sale', 'money', 'act']);
  });
  it('stands under Money, one about its guard under Account, and a question about a card leads to the card', () => {
    expect(['money.card_asks', 'money.got', 'money.guard.higher_limit'].map((kind) => [told(kind).about, told(kind).place])).toEqual([
      ['money', 'card'],
      ['money', undefined],
      ['security', 'limits'],
    ]);
  });
  // Catches: the owner of a bill they never set up, who hears of it and has to look for where to stop it, or reads a time that isn't theirs.
  it('about a bill to somebody new leads to that bill, in the time of this device', () => {
    const at = new Date(2027, 0, 3, 10, 5),
      from = `${at.toISOString().slice(0, 16).replace('T', ' ')} (UTC)`;
    const message = messageOf(
      partial<Notification>({
        id: 'n',
        kind: 'bank.bill.new_payee',
        title: 'New bill of 5,000.00 USDC',
        body: `The money leaves on ${from} at the earliest.`,
        severity: 'action',
        readAt: null,
        createdAt: '2027-01-02T10:00:00Z',
        params: { billId: 'a-bill', from, fromAt: at.toISOString() },
      }),
    );
    expect([message.about, message.weight, message.place]).toEqual(['money', 'act', 'pay/stop/a-bill']);
    expect(message.words).toBe('The money leaves on 3 Jan, 10:05 at the earliest.');
  });
  // Catches: a seller who hears that their sales go elsewhere and has to look for where to stop it, or reads a time that isn't theirs.
  it('about another wallet for what they sell leads to where one press stops it, in the time of this device', () => {
    const at = new Date(2027, 0, 3, 10, 5),
      from = at.toISOString().slice(0, 16).replace('T', ' ');
    const message = messageOf(
      partial<Notification>({
        id: 'n',
        kind: 'money.guard.paid_into_asked',
        title: `Your sales go to another wallet from ${from} (UTC)`,
        body: 'If this wasn’t you, press Stop.',
        severity: 'action',
        readAt: null,
        createdAt: '2027-01-02T10:00:00Z',
        params: { holdsFrom: from },
      }),
    );
    expect(message).toMatchObject({
      place: 'get-paid/into',
      about: 'security',
      weight: 'act',
      title: 'Your sales go to another wallet from 3 Jan, 10:05',
    });
  });
});

describe('an answer about a trader', () => {
  const told = (params: Notification['params']) =>
    messageOf(
      partial<Notification>({
        id: 'n',
        kind: 'follow.look.answered',
        title: 'Your answer about a trader is ready',
        body: 'Open it.',
        severity: 'info',
        readAt: null,
        createdAt: '2026-12-24T10:00:00Z',
        params,
      }),
    );
  // Catches: a notice that leads to the room and leaves them to search which of three answers it meant.
  it('leads to that one, and says when it was asked for', () => {
    const askedAt = new Date(2026, 11, 24, 9, 5).toISOString();
    expect(told({ lookId: 'l1', askedAt })).toMatchObject({ look: 'l1', words: 'You asked at 09:05. Open it.', about: 'news' });
  });
  it('stands in the service’s words when it carries less', () => {
    const plain = told({});
    expect([plain.words, 'look' in plain]).toEqual(['Open it.', false]);
  });
});

describe('a message about an idea at work', () => {
  // Catches: one that names only the coin, so that a press opens BTC and not the idea that stopped.
  it.each(['trade.strategy_run.ended', 'trade.strategy_run.permission_ends'])('says which idea it is: %s', (kind) => {
    const one = messageOf(
      partial<Notification>({
        id: 'n',
        kind,
        title: 'Dip buyer has stopped trading',
        body: 'Nothing of it is open.',
        severity: 'action',
        readAt: null,
        createdAt: '2026-12-31T06:00:00Z',
        params: { name: 'Dip buyer', runId: 'r1', symbol: 'BTC-PERP' },
      }),
    );
    expect(one).toMatchObject({ idea: 'r1', market: 'BTC-PERP', about: 'order' });
    // Catches: one about a copied trader that leads to the lab, which says "It isn’t there any more." of a copy that still holds their money.
    const copy = messageOf(
      partial<Notification>({
        id: 'n',
        kind,
        title: 'Follows 0xabab…abab waits for you',
        body: 'One signature and it goes on.',
        severity: 'action',
        readAt: null,
        createdAt: '2026-12-31T06:00:00Z',
        params: { name: 'Follows 0xabab…abab', runId: 'r1', symbol: '*' },
      }),
    );
    expect(copy).toMatchObject({ copy: 'r1', market: null, about: 'order' });
    expect(copy).not.toHaveProperty('idea');
  });
});
