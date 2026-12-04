import { useId, useRef, useState, type FormEvent } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import {
  IDENTITY_AUTH_LOGIN_CODE_REQUEST,
  IDENTITY_AUTH_LOGIN_CODE_RESEND,
  IDENTITY_AUTH_LOGIN_SECOND_STEP_PASSKEY,
  IDENTITY_AUTH_LOGIN_WITH_CODE,
  IDENTITY_AUTH_WALLET_CHALLENGE,
  IDENTITY_AUTH_WALLET_SIGN_IN,
} from '@intafaced/contracts/identity-auth-procedures';
import { callAs, type ApiResult, type DeviceAuthorisation, type SecondStep } from '../../../shared/api';
import { FailureNote } from '../../../shared/failure-note';
import { useFocusStep } from '../../../shared/focus-step';
import { useLeave } from '../../../shared/leave';
import { useMounted, useTimeout } from '../../../shared/outside';
import { singleFlight } from '../../../shared/password';
import type { SignUpTicket } from '../../../app/way-in';
import { sessionSchema, signAssertion, signInWithPasskey, signWithBrowserWallet, useSession, walletChallengeSchema } from '../../session';
import { codeSignInCode } from '../code-sign-in';
import { codeSignInCopy } from '../code-sign-in-copy';
import { DeviceApproval } from '../DeviceApproval';
import { validAuthSession } from '../public-auth-guards';
import { signInAnswerSchema, type SignInAnswer } from '../RecoveryCodeUsed';
import { secondsLeft } from '../sign-up';
import { wayInCopy } from './way-in-copy';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Way = 'code' | 'passkey' | 'wallet';
type Sent = { flowId: string; name: string; resendAt: number };
/** The second step the last way asked for (J-identity-02 #6): a typed code goes back with that way, a passkey on its own. */
type Second = { way: Way; code: string; options: SecondStep | undefined };

/**
 * The sheet's first two screens (J-identity-01 #3 to #5): an email or phone number and its code, a passkey, or a wallet.
 * One answer handler serves all three, so the device check and the second step of J-identity-02 follow each of them. Codes
 * are read from the form when it is sent and never kept in storage or logs.
 */
export function SignInStep({
  email,
  onCodeStep,
  onNew,
  onSignedIn,
  onPassword,
}: {
  email: string | undefined;
  /** The sheet's title follows the step. */
  onCodeStep: (open: boolean) => void;
  onNew: (signUp: SignUpTicket) => void;
  /** `left`: recovery codes left, when this sign-in spent one. */
  onSignedIn: (left: number | undefined) => void;
  onPassword: () => void;
}) {
  const { t } = wayInCopy.useCopy();
  const codeWords = codeSignInCopy.useCopy();
  const { api, commit, restoring } = useSession();
  const [sent, setSent] = useState<Sent | null>(null);
  const [second, setSecond] = useState<Second | null>(null);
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
  useFocusStep([sent?.flowId, second?.way], () => form.current?.querySelector('input'));
  useTimeout(() => setNow(Date.now()), sent && secondsLeft(sent.resendAt, now) !== 0 ? 1000 : null, now);

  const read = (name: string) => {
    const input = form.current?.elements.namedItem(name);
    return input instanceof HTMLInputElement ? input.value.trim() : '';
  };

  /** One request at a time; what it left on the page is cleared first. */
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

  /** Every way in ends here: signed in, one more step, or refused. */
  function take(answer: ApiResult<SignInAnswer>, way: Way, code = '') {
    if (!mounted.current) return;
    if (answer.ok) {
      if (!validAuthSession(answer.data)) return refuse({ ok: false, reason: 'uncertain', message: codeWords.t('auth.code_invalid') });
      const { recoveryCodesLeft, ...session } = answer.data;
      commit(session);
      return onSignedIn(recoveryCodesLeft);
    }
    if (answer.code === 'auth.device_authorisation_required' && answer.deviceAuthorisation) return setDevice(answer.deviceAuthorisation);
    if (answer.code === 'auth.mfa_required') return setSecond({ way, code, options: answer.secondStep });
    if (answer.code === 'auth.second_step_expired') {
      setSecond(null);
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
      setSent({ flowId: answer.data.flowId, name, resendAt: Date.now() + answer.data.resendAfterSeconds * 1000 });
      onCodeStep(true);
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
      setSent({ ...sent, resendAt: Date.now() + answer.data.resendAfterSeconds * 1000 });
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
    return (
      <DeviceApproval
        waiting={device}
        onSignedIn={() => onSignedIn(device.recoveryCodesLeft)}
        onCancel={() => {
          setDevice(null);
          setSecond(null);
          setSent(null);
          onCodeStep(false);
        }}
      />
    );

  return (
    <div className="lt-stack">
      {second ? (
        <form ref={form} method="post" className="lt-stack" onSubmit={answerSecond} aria-label={t('secondTitle')}>
          <p className="lt-muted">{t('secondBody')}</p>
          {second.options?.totp !== false && (
            <>
              <Field label={t('secondCode')} name="secondCode" autoComplete="one-time-code" maxLength={64} required disabled={busy} />
              <Button tone="primary" block type="submit" disabled={busy}>
                {busy ? t('checking') : t('continue')}
              </Button>
            </>
          )}
          {second.options?.passkey && (
            <Button tone="secondary" block disabled={busy} onClick={() => secondPasskey(second.options!.passkey!)}>
              {t('secondPasskey')}
            </Button>
          )}
        </form>
      ) : sent ? (
        <form
          ref={form}
          method="post"
          className="lt-stack"
          aria-label={t('codeTitle')}
          onSubmit={(event) => {
            event.preventDefault();
            const typed = read('code');
            if (typed) void once(() => withCode(typed, ''));
          }}
        >
          <p role="status">{t('codeSent', { name: sent.name })}</p>
          {resent && <p className="lt-muted">{codeWords.t('resent')}</p>}
          <Field
            key={sent.flowId}
            label={t('code')}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={12}
            required
            disabled={busy}
            aria-describedby={problem ? problemId : undefined}
          />
          <Button tone="primary" size="lg" block type="submit" disabled={busy}>
            {busy ? t('checking') : t('continue')}
          </Button>
          <div className="lt-actions">
            <Button tone="secondary" disabled={busy || wait > 0} onClick={resend}>
              {codeWords.t('resend')}
            </Button>
            <Button
              tone="quiet"
              disabled={busy}
              onClick={() => {
                setSent(null);
                setRefusal(null);
                onCodeStep(false);
              }}
            >
              {codeWords.t('differentName')}
            </Button>
          </div>
          {wait > 0 && <small className="lt-muted">{codeWords.t('resendIn', { seconds: wait })}</small>}
        </form>
      ) : (
        <form ref={form} method="post" className="lt-stack" onSubmit={sendCode} aria-label={t('startTitle')}>
          <Field
            label={t('identifier')}
            name="identifier"
            autoComplete="username"
            maxLength={320}
            required
            disabled={busy}
            defaultValue={email}
            aria-describedby={problem ? problemId : undefined}
          />
          <Button tone="primary" size="lg" block type="submit" disabled={busy || restoring}>
            {busy ? t('sending') : t('continue')}
          </Button>
          <Button tone="secondary" block disabled={busy || restoring} onClick={passkey}>
            {t('passkey')}
          </Button>
          <Button tone="secondary" block disabled={busy || restoring} onClick={() => void once((signal) => withWallet(signal, ''))}>
            {t('wallet')}
          </Button>
          <Button tone="quiet" block disabled={busy} onClick={onPassword}>
            {t('password')}
          </Button>
        </form>
      )}
      {notice && (
        <p className="lt-refusal" role="alert">
          {notice}
        </p>
      )}
      {problem ? (
        <div id={problemId} className="lt-refusal" role="alert">
          <p className="lt-refusal-body">{problem}</p>
          {code === 'auth.account_frozen' && (
            <a className="lt-link" href="/help">
              {codeWords.t('stateHelp')}
            </a>
          )}
          {refusal?.code && (
            <small className="lt-ref" lang="zxx">
              {refusal.code}
            </small>
          )}
        </div>
      ) : (
        refusal && (
          <div id={problemId}>
            <FailureNote result={refusal} />
          </div>
        )
      )}
    </div>
  );
}
