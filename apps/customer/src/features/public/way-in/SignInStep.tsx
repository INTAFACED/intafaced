import { useId, useRef, useState, type FormEvent } from 'react';
import { CardNote, CodeField, Door, Icon, Key, Lines, Row, Rows, TextField, type Line } from '@intafaced/ui/app';
import {
  IDENTITY_AUTH_LOGIN_CODE_REQUEST,
  IDENTITY_AUTH_LOGIN_CODE_RESEND,
  IDENTITY_AUTH_LOGIN_SECOND_STEP_PASSKEY,
  IDENTITY_AUTH_LOGIN_WITH_CODE,
  IDENTITY_AUTH_WALLET_CHALLENGE,
  IDENTITY_AUTH_WALLET_SIGN_IN,
} from '@intafaced/contracts/identity-auth-procedures';
import { callAs, type ApiResult, type DeviceAuthorisation, type SecondStep } from '../../../shared/api';
import { RefusalReference } from '../../../shared/refusal-reference';
import { useVenueMarketStatesIf } from '../../../data/venue-market-states';
import { useFocusStep } from '../../../shared/focus-step';
import { useLeave } from '../../../shared/leave';
import { useMounted, useTimeout, useWhenSet } from '../../../shared/outside';
import { singleFlight } from '../../../shared/password';
import { usePractice } from '../../../shared/practice';
import { usePreferences } from '../../../shared/preferences';
import { clockTime } from '../../../shared/time';
import { betaRooms } from '../../../app/beta-volt';
import type { SignUpTicket } from '../../../app/way-in';
import { deviceName } from '../../account';
import { sessionSchema, signAssertion, signInWithPasskey, signWithBrowserWallet, useSession, walletChallengeSchema } from '../../session';
import { codeSignInCode } from '../code-sign-in';
import { codeSignInCopy } from '../code-sign-in-copy';
import { DeviceApproval } from '../DeviceApproval';
import { MfaReset } from '../MfaReset';
import { mfaResetCopy } from '../mfa-reset-copy';
import { validAuthSession } from '../public-auth-guards';
import { signInAnswerSchema, type SignInAnswer } from '../RecoveryCodeUsed';
import { secondsLeft } from '../sign-up';
import { wayInCopy } from './way-in-copy';
import { RefusalWords, SoFar, WayInFailure, WayInFoot, WayInLede, WayInRefusal } from './WayInFrame';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
export type SignInCard = 'start' | 'code' | 'second' | 'device';
type Way = 'code' | 'passkey' | 'wallet';
type Sent = { flowId: string; name: string; sentAt: number; resendAt: number; expiresAt: string };
const kindOf = (name: string) => (name.includes('@') ? 'email' : /^\+?[\d\s()-]+$/.test(name) ? 'phone' : 'handle');
type Second = { way: Way; code: string; options: SecondStep | undefined };

export function SignInStep({
  email,
  back,
  onCard,
  onNew,
  onSignedIn,
  onPassword,
}: {
  email: string | undefined;
  back: number;
  onCard: (card: SignInCard) => void;
  onNew: (signUp: SignUpTicket) => void;
  onSignedIn: (left: number | undefined) => void;
  onPassword: () => void;
}) {
  const { t } = wayInCopy.useCopy();
  const practice = usePractice();
  // Until the market list has said which exchange the beta trades on, the card names none.
  const venueAsked = useVenueMarketStatesIf(betaRooms() !== undefined).status === 'loading';
  const codeWords = codeSignInCopy.useCopy();
  const reset = mfaResetCopy.useCopy();
  const { timeZone } = usePreferences();
  const { api, commit, restoring } = useSession();
  const [sent, setSent] = useState<Sent | null>(null);
  const [second, setSecond] = useState<Second | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [lost, setLost] = useState(false);
  const [device, setDevice] = useState<DeviceAuthorisation | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const flight = useRef(singleFlight()).current;
  const form = useRef<HTMLFormElement>(null);
  const abort = useRef<AbortController | null>(null);
  const mounted = useMounted();
  const problemId = useId();
  useLeave(() => abort.current?.abort());
  useFocusStep([sent?.flowId, second?.way, recovery, lost], () => form.current?.querySelector('input'));
  useTimeout(() => setNow(Date.now()), sent && secondsLeft(sent.resendAt, now) !== 0 ? 1000 : null, now);

  const read = (name: string) => {
    const input = form.current?.elements.namedItem(name);
    return input instanceof HTMLInputElement ? input.value.trim() : '';
  };

  const once = (work: (signal: AbortSignal) => Promise<void>) =>
    flight.run(async () => {
      const controller = new AbortController();
      abort.current = controller;
      setBusy(true);
      setRefusal(null);
      setNotice(null);
      try {
        await work(controller.signal);
      } finally {
        if (mounted.current) setBusy(false);
      }
    });

  function refuse(answer: Refusal) {
    if (mounted.current) setRefusal(answer);
  }

  function take(answer: ApiResult<SignInAnswer>, way: Way, code = '') {
    if (!mounted.current) return;
    if (answer.ok) {
      if (!validAuthSession(answer.data)) return refuse({ ok: false, reason: 'uncertain', message: codeWords.t('auth.code_invalid') });
      const { recoveryCodesLeft, ...session } = answer.data;
      commit(session);
      return onSignedIn(recoveryCodesLeft);
    }
    if (answer.code === 'auth.device_authorisation_required' && answer.deviceAuthorisation) {
      setDevice(answer.deviceAuthorisation);
      return onCard('device');
    }
    if (answer.code === 'auth.mfa_required') {
      setRecovery(false);
      setSecond({ way, code, options: answer.secondStep });
      return onCard('second');
    }
    if (answer.code === 'auth.second_step_expired') {
      setSecond(null);
      onCard(sent ? 'code' : 'start');
      return setNotice(t('expired'));
    }
    refuse(answer);
  }

  const sendCode = (event: FormEvent) => {
    event.preventDefault();
    const name = read('identifier');
    if (!name || restoring) return;
    void once(async () => {
      const answer = await api.call(IDENTITY_AUTH_LOGIN_CODE_REQUEST, { identifier: name });
      if (!mounted.current) return;
      if (!answer.ok) return refuse(answer);
      setResent(false);
      setNow(Date.now());
      setSent({
        flowId: answer.data.flowId,
        name,
        sentAt: Date.now(),
        resendAt: Date.now() + answer.data.resendAfterSeconds * 1000,
        expiresAt: answer.data.expiresAt,
      });
      onCard('code');
    });
  };

  async function withCode(code: string, totpCode: string) {
    if (!sent) return;
    const answer = await api.call(IDENTITY_AUTH_LOGIN_WITH_CODE, { flowId: sent.flowId, code, ...(totpCode ? { totpCode } : {}) });
    if (!mounted.current) return;
    if (answer.ok && 'next' in answer.data) return onNew({ email: sent.name, flowId: answer.data.flowId, ticket: answer.data.ticket });
    take(answer as ApiResult<SignInAnswer>, 'code', code);
  }

  const withWallet = async (signal: AbortSignal, totpCode: string) => {
    const signed = await signWithBrowserWallet((address, chainId) =>
      callAs(api, IDENTITY_AUTH_WALLET_CHALLENGE, { address, chainId, origin: location.origin }, walletChallengeSchema, { signal }),
    );
    if (!mounted.current) return;
    if (signed.status === 'refused') return refuse(signed.result);
    if (signed.status === 'none') return refuse({ ok: false, reason: 'error', message: t('walletNone'), code: 'wallet.none_in_browser' });
    if (signed.status !== 'signed') return setNotice(t(signed.status === 'rejected' ? 'walletRejected' : 'walletFailed'));
    const { flowId, message, signature } = signed.answer;
    const answer = await callAs(
      api,
      IDENTITY_AUTH_WALLET_SIGN_IN,
      { flowId, message, signature, ...(totpCode ? { totpCode } : {}) },
      signInAnswerSchema,
      { signal },
    );
    if (!answer.ok && answer.code === 'auth.invalid_credentials')
      return refuse({ ok: false, reason: 'error', message: t('walletNotLinked'), code: 'auth.invalid_credentials' });
    take(answer, 'wallet');
  };

  const passkey = () => {
    const name = read('identifier');
    if (!name) return setNotice(t('passkeyNeedsName'));
    void once(async (signal) =>
      take(
        await signInWithPasskey(api, name, {
          signal,
          current: () => mounted.current,
          beforeOptions: () => true,
          optionsReceived: () => undefined,
          beforeVerify: () => true,
        }),
        'passkey',
      ),
    );
  };

  const secondPasskey = (options: NonNullable<SecondStep['passkey']>) =>
    void once(async (signal) => {
      const assertion = await signAssertion(options, signal);
      if (!mounted.current) return;
      if (!assertion.ok) return setNotice(t('secondStopped'));
      take(
        await callAs(api, IDENTITY_AUTH_LOGIN_SECOND_STEP_PASSKEY, { credential: assertion.data }, sessionSchema, { signal }),
        second?.way ?? 'code',
        second?.code,
      );
    });

  const answerSecond = (event: FormEvent) => {
    event.preventDefault();
    const totp = read('secondCode');
    if (!totp || !second) return;
    void once((signal) => (second.way === 'wallet' ? withWallet(signal, totp) : withCode(second.code, totp)));
  };

  const resend = () =>
    void once(async () => {
      if (!sent) return;
      const answer = await api.call(IDENTITY_AUTH_LOGIN_CODE_RESEND, { flowId: sent.flowId });
      if (!mounted.current) return;
      if (!answer.ok) return refuse(answer);
      setResent(true);
      setNow(Date.now());
      setSent({
        ...sent,
        sentAt: Date.now(),
        resendAt: Date.now() + answer.data.resendAfterSeconds * 1000,
        expiresAt: answer.data.expiresAt,
      });
    });

  const startOver = () => {
    setDevice(null);
    setSecond(null);
    setSent(null);
    setRefusal(null);
    onCard('start');
  };
  useWhenSet(back || null, () => {
    if (busy) return;
    if (lost) return setLost(false);
    setNotice(null);
    if (device || !second || !sent) return startOver();
    setSecond(null);
    setRefusal(null);
    onCard('code');
  });

  const wait = sent ? secondsLeft(sent.resendAt, now) : 0;
  const code = refusal ? codeSignInCode(refusal) : undefined;
  const own = refusal?.code === 'wallet.none_in_browser' || refusal?.code === 'auth.invalid_credentials' ? refusal.message : null;
  const problem =
    own ??
    (code === 'auth.too_many_attempts'
      ? codeWords.t(code, { minutes: Math.max(1, Math.ceil((refusal?.retryAfterSeconds ?? 60) / 60)) })
      : code === 'identity.resend_too_soon' && wait > 0
        ? codeWords.t('resendIn', { seconds: wait })
        : code === 'auth.account_frozen' && refusal?.accountState === 'closed'
          ? codeWords.t('closed')
          : code
            ? codeWords.t(code)
            : null);

  if (device)
    return <DeviceApproval titled waiting={device} onSignedIn={() => onSignedIn(device.recoveryCodesLeft)} onCancel={startOver} />;

  if (lost && sent) return <MfaReset identifier={sent.name} onBack={() => setLost(false)} />;

  const held = busy || restoring;
  const secondFacts: Line[] = [];
  if (second) {
    if (sent && second.way === 'code') secondFacts.push({ label: t('signingInAs'), value: sent.name });
    const here = deviceName({ userAgent: navigator.userAgent, device: null });
    if (here) secondFacts.push({ label: t('thisDevice'), value: here });
  }
  const said = (
    <>
      {notice && <WayInRefusal>{notice}</WayInRefusal>}
      {problem ? (
        <WayInRefusal id={problemId}>
          <RefusalWords text={problem} />
          {code === 'auth.account_frozen' && <Door href="/help">{codeWords.t('stateHelp')}</Door>}
          {refusal?.code && <RefusalReference code={refusal.code} />}
        </WayInRefusal>
      ) : (
        refusal && (
          <div id={problemId}>
            <WayInFailure result={refusal} />
          </div>
        )
      )}
    </>
  );
  return second ? (
    <form ref={form} method="post" className="app-wi__form" onSubmit={answerSecond} aria-label={t('secondTitle')}>
      <WayInLede>{t('secondBody')}</WayInLede>
      {second.options?.totp !== false && (
        <CodeField
          label={t('secondCode')}
          formName="secondCode"
          autoComplete="one-time-code"
          maxLength={64}
          required
          plain={recovery}
          bad={code === 'auth.mfa_invalid'}
          disabled={busy}
          aria-describedby={problem ? problemId : undefined}
        />
      )}
      {said}
      {secondFacts.length > 0 && (
        <div className="app-box">
          <Lines lines={secondFacts} />
        </div>
      )}
      {(second.options?.passkey || second.options?.totp !== false) && (
        <div className="app-box">
          <Rows>
            {second.options?.passkey && (
              <li>
                <Row
                  subApart
                  lead={<Icon name="passkey" small />}
                  name={t('secondPasskey')}
                  sub={t('passkeySub')}
                  chevron
                  onPress={() => {
                    if (!busy) secondPasskey(second.options!.passkey!);
                  }}
                />
              </li>
            )}
            {second.options?.totp !== false && (
              <li>
                <Row
                  subApart
                  lead={<Icon name="key" small />}
                  name={t(recovery ? 'authenticator' : 'recovery')}
                  sub={t(recovery ? 'authenticatorSub' : 'recoverySub')}
                  chevron
                  onPress={() => !busy && setRecovery(!recovery)}
                />
              </li>
            )}
            {second.options?.totp !== false && sent && second.way === 'code' && (
              <li>
                <Row
                  subApart
                  lead={<Icon name="alert" small />}
                  name={reset.t('lost')}
                  sub={t('lostSub')}
                  chevron
                  onPress={() => !busy && setLost(true)}
                />
              </li>
            )}
          </Rows>
        </div>
      )}
      {second.options?.totp !== false && (
        <WayInFoot label={t('secondFoot')}>
          <Key variant="lime" type="submit" aria-disabled={busy || undefined}>
            {busy ? t('checking') : t('continue')}
          </Key>
        </WayInFoot>
      )}
    </form>
  ) : sent ? (
    <form
      ref={form}
      method="post"
      className="app-wi__form"
      aria-label={t('codeTitle')}
      onSubmit={(event) => {
        event.preventDefault();
        const typed = read('code');
        if (typed) void once(() => withCode(typed, ''));
      }}
    >
      <WayInLede role="status">{t('codeSent', { name: sent.name })}</WayInLede>
      {resent && <p className="app-wi__lede">{codeWords.t('resent')}</p>}
      <CodeField
        key={sent.flowId}
        label={t('code')}
        formName="code"
        autoComplete="one-time-code"
        maxLength={12}
        required
        bad={code === 'auth.code_invalid'}
        disabled={busy}
        aria-describedby={problem ? problemId : undefined}
      />
      {said}
      <div className="app-wi__doors">
        <Door disabled={busy} waiting={wait > 0 ? codeWords.t('resendIn', { seconds: wait }) : undefined} onPress={resend}>
          {codeWords.t('resend')}
        </Door>
        <Door disabled={busy} onPress={startOver}>
          {codeWords.t('differentName')}
        </Door>
      </div>
      <div className="app-box">
        <Lines
          lines={[
            { label: t('sentTo'), value: sent.name },
            { label: t('sentAt'), value: clockTime(sent.sentAt, timeZone) },
            { label: t('worksUntil'), value: t('worksUntilOnce', { time: clockTime(Date.parse(sent.expiresAt), timeZone) }) },
          ]}
        />
      </div>
      {kindOf(sent.name) === 'email' && !refusal && <CardNote quiet icon="mail" name={t('checkSpam')} />}
      <SoFar title={t('soFar')} steps={[{ label: t(kindOf(sent.name)), done: t('codeSentShort') }]} />
      <WayInFoot label={t('cardOf', { n: 2, of: 4 })}>
        <Key variant="lime" type="submit" aria-disabled={busy || undefined}>
          {busy ? t('checking') : t('continue')}
        </Key>
      </WayInFoot>
    </form>
  ) : (
    <form ref={form} method="post" className="app-wi__form" onSubmit={sendCode} aria-label={t('startTitle')}>
      <TextField
        label={t('identifier')}
        formName="identifier"
        autoComplete="username"
        maxLength={320}
        required
        disabled={busy}
        defaultValue={email}
        aria-describedby={problem ? problemId : undefined}
      />
      <WayInFoot label={t('cardOf', { n: 1, of: 4 })}>
        <Key variant="lime" type="submit" aria-disabled={held || undefined}>
          {busy ? t('sending') : t('continue')}
        </Key>
      </WayInFoot>
      {said}
      <div className="app-box">
        <Rows label={t('otherWays')}>
          <li>
            <Row size="one" lead={<Icon name="passkey" small />} name={t('passkey')} chevron onPress={() => !held && passkey()} />
          </li>
          <li>
            <Row
              size="one"
              lead={<Icon name="wallet" small />}
              name={t('wallet')}
              chevron
              onPress={() => !held && void once((signal) => withWallet(signal, ''))}
            />
          </li>
          <li>
            <Row
              subApart
              lead={<Icon name="lock" small />}
              name={t('password')}
              sub={t('passwordSub')}
              chevron
              onPress={() => !busy && onPassword()}
            />
          </li>
        </Rows>
      </div>
      <div className="app-box">
        <Lines
          lines={
            practice
              ? [
                  { label: t('practiceTrading'), value: t('practicePrices') },
                  { label: t('practiceStart'), value: t('practiceAmount') },
                ]
              : [
                  ...(betaRooms() && !venueAsked
                    ? [
                        { label: t('network'), value: t('networkBeta') },
                        { label: t('testMoney'), value: t('testMoneyAfter') },
                      ]
                    : []),
                  { label: t('yourMoney'), value: t('yourMoneyKept') },
                ]
          }
        />
      </div>
    </form>
  );
}
