/**
 * The door: every way into an account, one step at a time, with the same calls and the same checks as the pages it follows. What was typed goes out
 * with its order. Where a second step needs it once more, it waits in this closure for five minutes at most, and no screen can read it.
 */
import {
  IDENTITY_AUTH_DEVICE_APPROVE,
  IDENTITY_AUTH_DEVICE_COMPLETE,
  IDENTITY_AUTH_LOGIN,
  IDENTITY_AUTH_LOGIN_CODE_REQUEST,
  IDENTITY_AUTH_LOGIN_CODE_RESEND,
  IDENTITY_AUTH_LOGIN_SECOND_STEP_PASSKEY,
  IDENTITY_AUTH_LOGIN_WITH_CODE,
  IDENTITY_AUTH_OUTER_LOGIN,
  IDENTITY_AUTH_SELF_FREEZE_STATUS,
  IDENTITY_AUTH_SIGN_UP_FINISH,
  IDENTITY_AUTH_SIGN_UP_SHORT,
  IDENTITY_AUTH_SIGN_UP_PASSWORD_SCREENING,
  IDENTITY_AUTH_WALLET_CHALLENGE,
  IDENTITY_AUTH_WALLET_SIGN_IN,
} from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_FACTOR_STATUS } from '@intafaced/contracts/identity-factor-status-procedures';
import {
  birthDateIso,
  fetchSignInChallenge,
  signInAnswerSchema,
  solveSignInChallenge,
  validAuthSession,
  type SignInAnswer,
} from '../../../features/public/plain';
import {
  sessionSchema,
  signAssertion,
  signInWithPasskey,
  signWithBrowserWallet,
  walletChallengeSchema,
  type Session,
} from '../../../features/session/plain';
import { callAs, type ApiClient, type ApiResult, type DeviceAuthorisation, type SecondStep } from '../../../shared/api';
import type { Answer, Door, DoorOrder, Invite, Limit, Person, Proof } from '../../plug/person';
import { cell } from '../cell';
import { NEXT_JOIN } from '../../../app/next-paths';
import { standing } from '../you/standing';
import { done, failed, mayHaveHappened, refused } from '../you/parts';
import { createBackIn } from './back-in';
import { countries, homeOf } from './countries';
import type { FromMail } from './from-mail';
import { keep, keptCode, type Waiting } from './kept';
import { CLOSED, FROZEN, no, noAccount, RULE, US_REQUIRED, TOOK_TOO_LONG, WALLET_NOT_LINKED } from './words';

export interface DoorDeps {
  api(): ApiClient;
  signedIn(): boolean;
  /** Tells when somebody signs in or out, wherever that was. */
  watch(onChange: () => void): () => void;
  /** Takes the sign-in that our service just gave. */
  arrive(session: Session): void;
  /** Asks once more who this is, for a sign-in whose answer was lost on the way. */
  look(): Promise<void>;
  /** The wallet of whoever came in with one click. `made`: the account is new, so it waits a little for its wallet. */
  wallet(): Promise<void>;
  /** Whether a freeze signed this device out, just now or before this page started again. */
  endedByFreeze(): boolean;
  /** What the link that opened this page brought along. Asking takes it out of the address. */
  fromMail(): FromMail | null;
  /** Who invites to the group behind a leader's link, in a sentence. Null: it leads to none, or nobody can say. */
  leads(code: string): Promise<string | null>;
}
export type AtDoor = Pick<Person, 'door' | 'enter' | 'removal'>;

type Field = Extract<Answer, { result: 'refused' }>['field'];
type In = ApiResult<SignInAnswer>;

/** Only what can't be an address at all is stopped here. The rest our service judges. */
const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAUSE_MS = 3_000;
const LISTEN_MS = 60_000;
const LOOK_MS = 4_000;
/** So long what was typed waits for the second step. */
const HOLD_MS = 5 * 60_000;
const FREEZE_MS = 4_000;
const NEW_WALLET_MS = 8_000;
/** After these the request is over, and only a new sign-in helps. */
const OVER = new Set([
  'auth.code_expired',
  'auth.too_many_attempts',
  'auth.device_authorisation_invalid',
  'auth.device_authorisation_used',
]);
/** After these, only signing in or a new code helps. */
const AGAIN = new Set(['identity.signup_expired', 'identity.signup_code_used', 'auth.email_taken']);
/** The mail with the code speaks the language of the page it was asked for on. */
const mailed = (): { lang?: 'es' } => (globalThis.document?.documentElement.lang === 'es' ? { lang: 'es' } : {});
const pause = (ms: number) => new Promise<void>((go) => setTimeout(go, ms));
const NONE_DUE = refused('nothing_waits', 'That step is over. Start again.');

export function createDoor(deps: DoorDeps): AtDoor {
  const now = cell<Door>({ is: 'known', value: { at: 'outside', invite: null }, at: 0 });
  const stand = (at: Door): void => now.set({ is: 'known', value: at, at: Date.now() });
  const here = (): Door => {
    const one = now.read();
    return 'value' in one ? one.value : { at: 'outside', invite: null };
  };
  let back: string | null = null;
  let inviteToken: string | null = null;
  /** The leader's link they go back to, and who stands behind it. */
  let leader: { readonly code: string; readonly words: string } | null = null;
  const codeIn = (to: string | null): string | null => (to?.startsWith(NEXT_JOIN) ? to.slice(NEXT_JOIN.length).split(/[?#]/)[0]! : null);
  /** Of other invitations our service says who sent them only once somebody has joined. */
  const invite = (): Invite | null => {
    const code = codeIn(back);
    if (code !== null && leader?.code === code) return { from: null, state: 'good', words: leader.words };
    return inviteToken ? { from: null, state: 'unread', words: 'Your invitation will be applied.' } : null;
  };
  async function readLeader(): Promise<void> {
    const code = codeIn(back);
    if (code === null || leader?.code === code) return;
    const words = await deps.leads(code);
    if (words === null || codeIn(back) !== code) return;
    leader = { code, words };
    const now = here();
    if (now.at === 'name' && !now.ended) stand({ ...now, invite: invite() });
  }
  /** Counts the steps: an answer to a step that somebody has left is none. */
  let turn = 0;
  let stop: AbortController | null = null;
  let sent: Waiting | null = null;
  let second: {
    options: SecondStep | undefined;
    again: ((code: string) => Promise<In>) | null;
    from: 'code' | 'name';
    ends: ReturnType<typeof setTimeout>;
  } | null = null;
  /** The address somebody proved, with what our service gave for making its account. */
  let fresh: { email: string; flowId: string; ticket: string } | null = null;
  let device: { of: DeviceAuthorisation; asking: Promise<void> | null } | null = null;

  /** Everything that was typed or handed over is gone. */
  function forget(): void {
    turn += 1;
    stop?.abort();
    stop = null;
    if (second) clearTimeout(second.ends);
    second = null;
    fresh = null;
    device = null;
    backIn.forget();
  }
  const toName = (said?: string, good?: boolean): void => {
    forget();
    sent = null;
    keep(null);
    stand({ at: 'name', invite: invite(), back, ...(said ? { said } : {}), ...(good ? { good } : {}) });
  };
  /** Nobody is let in by themselves here: whoever holds the device now has to show who they are. */
  const toNameAfterFreeze = (): void => {
    toName();
    stand({ at: 'name', invite: invite(), back, ended: 'freeze' });
  };
  const toCode = (one: Waiting): void => {
    sent = one;
    keep(one);
    stand({ at: 'code', sentTo: one.name, againAt: one.againAt, until: one.until });
  };

  // ---------------------------------------------------------------- they are in

  async function frozenByThem(): Promise<readonly Limit[]> {
    const inTime = async <T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T> => {
      const limit = new AbortController(),
        late = setTimeout(() => limit.abort(), FREEZE_MS);
      return ask(limit.signal).finally(() => clearTimeout(late));
    };
    const answer = await inTime((signal) => deps.api().call(IDENTITY_AUTH_SELF_FREEZE_STATUS, undefined, { signal }));
    if (!answer.ok || !answer.data.frozen) return [];
    // Which way back they have. Without an answer it names both.
    const has = await inTime((signal) => deps.api().call(IDENTITY_FACTOR_STATUS, undefined, { signal }));
    return standing(answer.data, { case: null }, has.ok ? has.data : null).limits;
  }
  async function isIn(more: { new?: boolean; codesLeft?: number | undefined } = {}): Promise<Answer> {
    forget();
    sent = null;
    keep(null);
    // An account that was opened a moment ago was never frozen.
    const limits = more.new ? [] : await frozenByThem();
    stand({
      at: 'in',
      new: more.new ?? false,
      back,
      ...(more.codesLeft === undefined ? {} : { codesLeft: more.codesLeft }),
      ...(limits.length > 0 ? { limits } : {}),
    });
    return done('You are in.');
  }
  async function came(answer: SignInAnswer, more?: { new: boolean }): Promise<Answer> {
    const { recoveryCodesLeft, ...session } = answer;
    if (!validAuthSession(session)) return lost();
    deps.arrive(session);
    return isIn({ ...more, codesLeft: recoveryCodesLeft });
  }
  /** Nobody knows what became of it. If it went through, this browser is signed in, and our service says so. */
  async function lost(): Promise<Answer> {
    await deps.look();
    return deps.signedIn() ? isIn() : refused('no_answer', 'No response. You aren’t signed in. Try again.');
  }

  // ---------------------------------------------------------------- what our service said

  interface Way {
    name: string;
    field: Field;
    from: 'code' | 'name';
    /** The same way in once more, now with the code of the second step. */
    again: ((code: string) => Promise<In>) | null;
  }
  async function take(answer: In, way: Way): Promise<Answer> {
    if (answer.ok) return came(answer.data);
    if (mayHaveHappened(answer)) return lost();
    if (answer.code === 'auth.device_authorisation_required' && answer.deviceAuthorisation) {
      waitFor(answer.deviceAuthorisation, way.name);
      return done('This browser is new to your account.');
    }
    if (answer.code === 'auth.mfa_required') {
      const { secondStep: options } = answer;
      const good: Proof[] = [
        ...(options?.passkey ? (['passkey'] as const) : []),
        ...(options?.totp !== false && way.again ? (['authenticator', 'recovery code'] as const) : []),
      ];
      if (good.length === 0)
        return refused('no_second_step', 'This account needs a second step that this sign-in method doesn’t support. Use an email code.');
      if (second) clearTimeout(second.ends);
      second = { options, again: way.again, from: way.from, ends: setTimeout(() => toName(TOOK_TOO_LONG), HOLD_MS) };
      stand({ at: 'second step', good, until: Date.now() + HOLD_MS });
      return done('One more step.');
    }
    if (answer.code === 'auth.second_step_expired') {
      toName(TOOK_TOO_LONG);
      return refused('second_step_expired', TOOK_TOO_LONG);
    }
    if (answer.code === 'auth.account_frozen') {
      const words = answer.accountState === 'closed' ? CLOSED : FROZEN;
      forget();
      stand({ at: 'stopped', words, limits: [] });
      return refused('account_stopped', words);
    }
    return no(answer, way.field);
  }

  // ---------------------------------------------------------------- the ways

  const signal = (): AbortSignal => (stop ??= new AbortController()).signal;

  async function sendCode(to: string, fresh: boolean): Promise<Answer> {
    const name = to.trim();
    if (!name) return refused('no_name', fresh ? 'Enter your email.' : 'Enter your email, phone or handle.', { field: 'name' });
    // Else a mail that can reach nobody is said to be on its way. Whoever has an account may type their name instead, and that has no space.
    if (fresh ? !MAIL.test(name) : /\s/.test(name))
      return refused('no_email', 'Enter a valid email, like you@example.com.', { field: 'name' });
    const mine = turn;
    const answer = await deps.api().call(IDENTITY_AUTH_LOGIN_CODE_REQUEST, { identifier: name, ...mailed() }, { signal: signal() });
    if (mine !== turn) return NONE_DUE;
    if (!answer.ok) return no(answer, 'name');
    toCode({
      flowId: answer.data.flowId,
      name,
      againAt: Date.now() + answer.data.resendAfterSeconds * 1000,
      until: Date.parse(answer.data.expiresAt),
      ...(fresh ? { fresh } : {}),
    });
    return done('A code is on its way.');
  }
  async function sendAgain(): Promise<Answer> {
    const was = sent,
      mine = turn;
    if (!was) return NONE_DUE;
    const answer = await deps.api().call(IDENTITY_AUTH_LOGIN_CODE_RESEND, { flowId: was.flowId, ...mailed() }, { signal: signal() });
    if (mine !== turn) return NONE_DUE;
    if (!answer.ok) return no(answer, 'code');
    toCode({ ...was, againAt: Date.now() + answer.data.resendAfterSeconds * 1000, until: Date.parse(answer.data.expiresAt) });
    return done('A new code is on its way. Only the newest one works.');
  }
  async function withCode(typed: string): Promise<Answer> {
    const was = sent,
      code = typed.replace(/\s/g, '');
    if (!was) return NONE_DUE;
    if (!code) return refused('no_code', 'Type the 6 digits from the mail.', { field: 'code' });
    const ask = (totpCode?: string) =>
      deps.api().call(IDENTITY_AUTH_LOGIN_WITH_CODE, { flowId: was.flowId, code, ...(totpCode ? { totpCode } : {}) }, { signal: signal() });
    const mine = turn,
      answer = await ask();
    if (mine !== turn) return NONE_DUE;
    if (answer.ok && 'next' in answer.data) {
      const who = { email: was.name, flowId: answer.data.flowId, ticket: answer.data.ticket };
      // Behind the beta's login that code was all we need. Anywhere else they tell us about themselves first.
      const at = await deps.api().call(IDENTITY_AUTH_SIGN_UP_SHORT, { ...who, ...(inviteToken ? { inviteToken } : {}) });
      const open = at.ok && 'next' in at.data ? null : await opened(at as In, mine);
      if (open) return open;
      if (mine !== turn) return NONE_DUE;
      isNew(who);
      return done('This address is new here.');
    }
    return take(answer as In, { name: was.name, field: 'code', from: 'code', again: (totp) => ask(totp) as Promise<In> });
  }

  // ---------------------------------------------------------------- a new person

  function isNew(who: NonNullable<typeof fresh>): void {
    forget();
    sent = null;
    keep(null);
    fresh = who;
    const mine = turn,
      list = countries(),
      rules = (password: string): void =>
        stand({ at: 'about you', email: who.email, countries: list, here: homeOf(list), password, minAge: null, invite: invite() });
    rules(RULE);
    void deps
      .api()
      .call(IDENTITY_AUTH_SIGN_UP_PASSWORD_SCREENING, undefined, { signal: signal() })
      .then((answer) => {
        if (mine === turn && answer.ok && answer.data.breachedList === 'unset')
          rules(`${RULE} We can’t check for stolen passwords right now.`);
      });
  }
  /** What became of asking for an account. Null: there is none, and the answer says why. */
  async function opened(answer: ApiResult<Session & { accountType?: unknown; trading?: unknown }>, mine: number): Promise<Answer | null> {
    if (answer.ok) {
      const { accountType: _type, trading: _trading, ...session } = answer.data;
      if (validAuthSession(session)) {
        deps.arrive(session);
        await Promise.race([deps.wallet(), pause(NEW_WALLET_MS)]);
        return isIn({ new: true });
      }
    }
    if (!answer.ok && !mayHaveHappened(answer)) return null;
    await deps.look();
    if (deps.signedIn()) return isIn({ new: true });
    if (mine === turn) toName('Account creation unconfirmed. Try signing in with your email.');
    return NONE_DUE;
  }
  async function tellAbout(it: Extract<DoorOrder, { do: 'tell about you' }>): Promise<Answer> {
    const who = fresh,
      mine = turn;
    if (!who) return NONE_DUE;
    const born = birthDateIso(it.born),
      legalName = it.legalName.trim(),
      provinces = countries().find(({ code }) => code === it.country)?.provinces;
    if (legalName.length < 2) return refused('no_name', 'Enter your full legal name.', { field: 'legal name' });
    if (!born) return refused('no_date', 'Enter your birth date as DD MM YYYY, for example 05 03 1994.', { field: 'born' });
    if (!it.nationality) return refused('no_nationality', 'Choose your nationality.', { field: 'nationality' });
    if (!it.country) return refused('no_country', 'Choose the country you live in.', { field: 'country' });
    if (provinces && !it.province) return refused('no_province', 'Choose the province you live in.', { field: 'province' });
    if (it.usPerson === null) return refused('not_said', US_REQUIRED, { field: 'us person' });
    if (it.password.length < 12) return refused('short_password', RULE, { field: 'password' });
    // Never cut off halfway: whoever goes back meanwhile may have an account already.
    const answer = await deps.api().call(IDENTITY_AUTH_SIGN_UP_FINISH, {
      ...who,
      legalName,
      password: it.password,
      country: it.country,
      ...(it.province ? { subdivision: it.province } : {}),
      nationality: it.nationality,
      usPerson: it.usPerson,
      dateOfBirth: born,
      accountType: 'individual',
      ...(inviteToken ? { inviteToken } : {}),
    });
    const open = await opened(answer, mine);
    if (open) return open;
    if (mine !== turn || answer.ok) return NONE_DUE;
    const said = noAccount(answer);
    if (AGAIN.has(answer.code ?? '')) toName(said.result === 'refused' ? said.words : undefined);
    return said;
  }

  async function withPassword(typed: string, password: string): Promise<Answer> {
    const identifier = typed.trim();
    if (!identifier) return refused('no_name', 'Enter your email, phone or handle.', { field: 'name' });
    if (!password) return refused('no_password', 'Enter your password.', { field: 'password' });
    const ask = async (totpCode?: string): Promise<In> => {
      const input = { identifier, password, ...(totpCode ? { totpCode } : {}) },
        to = { signal: signal() };
      const first: In = await deps.api().call(IDENTITY_AUTH_LOGIN, input, to);
      if (first.ok || first.code !== 'auth.challenge_required') return first;
      // Too many tries from around here: this browser first does a little work, which costs a person seconds and a machine that guesses its night.
      const challenge = await fetchSignInChallenge(deps.api(), to.signal);
      if (!challenge.ok) return challenge;
      const proof = await solveSignInChallenge(challenge.data, to.signal, () => undefined).catch(() => null);
      return proof ? deps.api().call(IDENTITY_AUTH_LOGIN, { ...input, challenge: proof }, to) : first;
    };
    const mine = turn,
      answer = await ask();
    return mine === turn ? take(answer, { name: identifier, field: 'password', from: 'name', again: ask }) : NONE_DUE;
  }

  async function withPasskey(typed: string): Promise<Answer> {
    const name = typed.trim();
    if (!name) return refused('no_name', 'Enter your email, phone or handle, then select Passkey.', { field: 'name' });
    const mine = turn;
    const answer = await signInWithPasskey(deps.api(), name, {
      signal: signal(),
      current: () => mine === turn,
      beforeOptions: () => true,
      optionsReceived: () => undefined,
      beforeVerify: () => true,
    });
    return mine === turn ? take(answer, { name, field: 'name', from: 'name', again: null }) : NONE_DUE;
  }

  async function withWallet(): Promise<Answer> {
    const mine = turn,
      api = deps.api();
    type Ended = { done: In } | { said: Answer };
    const ask = async (totpCode?: string): Promise<Ended> => {
      const signed = await signWithBrowserWallet((address, chainId) =>
        callAs(api, IDENTITY_AUTH_WALLET_CHALLENGE, { address, chainId, origin: location.origin }, walletChallengeSchema, {
          signal: signal(),
        }),
      );
      if (signed.status === 'none')
        return {
          said: refused(
            'no_wallet',
            'No wallet found in this browser. Go on with your email: we make you a wallet, and you can connect your own later.',
          ),
        };
      if (signed.status === 'rejected') return { said: refused('wallet_rejected', 'Rejected in your wallet. You aren’t signed in.') };
      if (signed.status === 'failed') return { said: refused('wallet_failed', 'Your wallet couldn’t sign. You aren’t signed in.') };
      if (signed.status === 'refused') return { done: signed.result };
      const { flowId, message, signature } = signed.answer;
      const input = { flowId, message, signature, ...(totpCode ? { totpCode } : {}) };
      return { done: await callAs(api, IDENTITY_AUTH_WALLET_SIGN_IN, input, signInAnswerSchema, { signal: signal() }) };
    };
    const answer = await ask();
    if (mine !== turn) return NONE_DUE;
    if ('said' in answer) return answer.said;
    const { done: signedIn } = answer;
    if (!signedIn.ok && signedIn.code === 'auth.invalid_credentials') return refused('wallet_not_linked', WALLET_NOT_LINKED);
    return take(signedIn, {
      name: '',
      field: undefined,
      from: 'name',
      async again(code) {
        const once = await ask(code);
        if ('done' in once) return once.done;
        const { said } = once;
        return { ok: false, reason: 'error', message: said.result === 'refused' ? said.words : '', code: 'next.wallet_stopped' };
      },
    });
  }

  async function withSecond(proof: Proof, typed: string): Promise<Answer> {
    const was = second,
      mine = turn;
    if (!was) return NONE_DUE;
    if (proof === 'passkey') {
      if (!was.options?.passkey) return NONE_DUE;
      const assertion = await signAssertion(was.options.passkey, signal());
      if (mine !== turn) return NONE_DUE;
      if (!assertion.ok) return failed(assertion);
      const answer = await callAs(deps.api(), IDENTITY_AUTH_LOGIN_SECOND_STEP_PASSKEY, { credential: assertion.data }, sessionSchema, {
        signal: signal(),
      });
      return mine === turn ? take(answer, { name: sent?.name ?? '', field: undefined, from: was.from, again: was.again }) : NONE_DUE;
    }
    const code = proof === 'authenticator' ? typed.replace(/\s/g, '') : typed.trim();
    if (!code || !was.again) return refused('no_code', 'Enter the code first.', { field: 'code' });
    const answer = await was.again(code);
    return mine === turn ? take(answer, { name: sent?.name ?? '', field: 'code', from: was.from, again: was.again }) : NONE_DUE;
  }

  // ---------------------------------------------------------------- a browser that was never here

  function waitFor(of: DeviceAuthorisation, name: string): void {
    if (second) clearTimeout(second.ends);
    second = null;
    const mine = (device = { of, asking: null });
    stand({
      at: 'new device',
      sentTo: of.mailed ? (name.includes('@') ? name : 'the address on your account') : null,
      until: Date.parse(of.expiresAt),
    });
    void (async () => {
      for (await pause(LOOK_MS); device === mine; await pause(LOOK_MS)) {
        if (mine.asking) continue;
        await letIn(mine, () => deps.api().call(IDENTITY_AUTH_DEVICE_COMPLETE, { flowId: of.flowId, secret: of.secret }));
      }
    })();
  }
  /** One question at a time: two at once could spend the same request twice. */
  async function letIn(mine: NonNullable<typeof device>, ask: () => Promise<ApiResult<Session>>): Promise<Answer> {
    while (mine.asking) await mine.asking;
    if (device !== mine) return done('');
    let free = (): void => undefined;
    mine.asking = new Promise((go) => (free = go));
    try {
      const answer = await ask();
      if (device !== mine) return NONE_DUE;
      if (answer.ok)
        return await came({
          ...answer.data,
          ...(mine.of.recoveryCodesLeft === undefined ? {} : { recoveryCodesLeft: mine.of.recoveryCodesLeft }),
        });
      const said = no(answer, 'code');
      if (OVER.has(answer.code ?? '')) toName(said.result === 'refused' ? said.words : undefined);
      return said;
    } finally {
      mine.asking = null;
      free();
    }
  }
  async function approve(typed: string): Promise<Answer> {
    const mine = device,
      code = typed.replace(/\s/g, '');
    if (!mine) return NONE_DUE;
    if (!code) return refused('no_code', 'Type the 6 digits from the mail.', { field: 'code' });
    return letIn(mine, () => deps.api().call(IDENTITY_AUTH_DEVICE_APPROVE, { flowId: mine.of.flowId, secret: mine.of.secret, code }));
  }

  const backIn = createBackIn({
    api: deps.api,
    signal: () => signal(),
    watch() {
      const mine = turn;
      return () => mine === turn;
    },
    stand,
    toName,
    signIn: withPassword,
  });

  // ---------------------------------------------------------------- one click

  /** Whoever passed the login in front of the beta is in without another word. False: it knows nobody, so the person says who they are. */
  async function byTheOuterLogin(): Promise<boolean> {
    const mine = turn;
    for (const until = Date.now() + LISTEN_MS; mine === turn; await pause(PAUSE_MS)) {
      const answer = await deps.api().call(IDENTITY_AUTH_OUTER_LOGIN, {}, { signal: signal() });
      if (mine !== turn) return true;
      if (!answer.ok && mayHaveHappened(answer) && Date.now() < until) continue;
      if (!answer.ok || 'next' in answer.data) return false;
      const { opened, ...session } = answer.data;
      if (!validAuthSession(session)) return false;
      deps.arrive(session);
      const wallet = deps.wallet();
      if (opened) stand({ at: 'outside', invite: null, said: 'Account created. Setting up its wallet.' });
      if (opened) await Promise.race([wallet, pause(NEW_WALLET_MS)]);
      await isIn({ new: opened });
      return true;
    }
    return true;
  }
  async function open({ back: to, invite: asked, help, fresh = false }: Extract<DoorOrder, { do: 'open' }>): Promise<Answer> {
    back = to ?? null;
    inviteToken = asked ?? inviteToken;
    void readLeader();
    const { at } = here();
    const mail = deps.fromMail();
    if (mail) {
      forget();
      backIn.standAtLink(mail);
      return done('');
    }
    if (at === 'link') return done('');
    if (help) {
      // What was said at the door has been read by whoever goes on from it.
      const stands = here();
      if (at === 'outside' || at === 'in' || (stands.at === 'name' && stands.said)) toName();
      return done('');
    }
    if (deps.signedIn()) return at === 'in' ? done('You are in.') : isIn();
    if ((at === 'outside' || at === 'in') && deps.endedByFreeze()) {
      toNameAfterFreeze();
      return done('');
    }
    if (at === 'code' && sent && (sent.fresh ?? false) !== fresh) toName();
    if (here().at !== 'outside' && here().at !== 'in') return done('');
    forget();
    const kept = keptCode();
    if (kept && (kept.fresh ?? false) === fresh) toCode(kept);
    else {
      stand({ at: 'outside', invite: null });
      if (!(await byTheOuterLogin())) toName();
    }
    return done('');
  }

  // ---------------------------------------------------------------- one order at a time

  function give(order: DoorOrder): Promise<Answer> {
    switch (order.do) {
      case 'open':
        return open(order);
      case 'send a code':
        return sendCode(order.to, order.fresh ?? false);
      case 'send it again':
        return here().at === 'new password' ? backIn.again() : sendAgain();
      case 'enter the code':
        return here().at === 'new device'
          ? approve(order.code)
          : here().at === 'second step reset'
            ? backIn.resetCode(order.code)
            : withCode(order.code);
      case 'use a password':
        return withPassword(order.name, order.password);
      case 'use a passkey':
        return withPasskey(order.name);
      case 'use a wallet':
        return withWallet();
      case 'second step':
        return withSecond(order.with, order.code ?? '');
      case 'tell about you':
        return tellAbout(order);
      case 'forgot password':
        return backIn.forgot(order.email);
      case 'set a new password':
        return backIn.newPassword(order.code, order.password);
      case 'forgot handle':
        return backIn.handle(order.email);
      case 'lost my second step':
        return backIn.lostSecond(order.name, order.password);
      case 'appeal':
        return backIn.appeal(order.name, order.password, order.words);
      case 'write to us':
        return backIn.write(order.email, order.words);
      case 'use the link':
        return backIn.useLink(order.password);
      default:
        return Promise.resolve(refused('not_here', 'Not available here.'));
    }
  }
  let running: Promise<Answer> | null = null;
  // Who was let in and is out again finds the door as it was at first, never still "in".
  deps.watch(() => {
    if (deps.signedIn()) return;
    const { at } = here();
    if ((at === 'in' || at === 'outside' || at === 'name') && deps.endedByFreeze()) toNameAfterFreeze();
    else if (at === 'in') stand({ at: 'outside', invite: null });
  });
  const removal = cell<string | null>();
  return {
    door: now,
    removal: {
      read: removal.read,
      watch(onChange) {
        if (!('value' in removal.read()))
          void backIn
            .removal()
            .then((takes) => removal.set(takes === undefined ? { is: 'unknown', why: '' } : { is: 'known', value: takes, at: Date.now() }));
        return removal.watch(onChange);
      },
    },
    enter(order) {
      if (order.do === 'leave') {
        forget();
        running = null;
        stand({ at: 'outside', invite: null });
        return Promise.resolve(done(''));
      }
      if (order.do === 'step back') {
        const again = !order.out && second?.from === 'code' ? sent : null;
        running = null;
        if (again) {
          forget();
          toCode(again);
        } else toName();
        return Promise.resolve(done(''));
      }
      // A second press while the first is on its way sends nothing: it gets the same answer.
      if (running) return running;
      const mine: Promise<Answer> = give(order).finally(() => {
        if (running === mine) running = null;
      });
      return (running = mine);
    },
  };
}
