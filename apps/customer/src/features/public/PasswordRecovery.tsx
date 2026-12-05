// volt-room: /findPwd
// volt-room: /completePasswordReset
import { useId, useReducer, useRef, type FormEvent } from 'react';
import { useMounted } from '../../shared/outside';
import { useLeave } from '../../shared/leave';
import { useFocusStep } from '../../shared/focus-step';
import { useKept } from '../../shared/kept';
import { useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { Button, Field } from '@intafaced/ui/lit';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { useSession } from '../session';
import { navigate } from '../../app/location';
import { MAX_INPUT_LENGTH, passwordIssue, passwordProblem, singleFlight } from '../../shared/password';
import { passwordCopy } from '../../shared/password-copy';
import { ContactSupport } from './help/ContactSupport';
import { HandleRecovery } from './HandleRecovery';
import {
  RECOVERY_STEPS,
  clearsCode,
  initialRecovery,
  linkRecovery,
  recoveryReducer,
  stepStates,
  validEmail,
  windowWords,
  type RecoveryStep,
  type ResetLimits,
} from './password-recovery';
import { recoveryCopy } from './password-recovery-copy';
import {
  IDENTITY_AUTH_PASSWORD_RESET_LIMITS,
  IDENTITY_AUTH_REQUEST_PASSWORD_RESET,
  IDENTITY_AUTH_COMPLETE_PASSWORD_RESET,
} from '@intafaced/contracts/identity-auth-procedures';
import { RefusalReference } from '../../shared/refusal-reference';

const TITLE = { request: 'step1', reset: 'step2', done: 'step3' } as const;
const BODY = { request: 'step1Body', reset: 'step2Body', done: 'step3Body' } as const;

/**
 * /findPwd. Ask for a code, enter it with a new password, then sign in. The page asks the identity service
 * (`auth.requestPasswordReset`, `auth.completePasswordReset`) and shows exactly what it answers: when reset is
 * switched off on the server the page says so and sends nothing further. Passwords and codes are read from the
 * form when it is sent and cleared; they are never kept in state, storage or logs.
 *
 * /completePasswordReset?code=… is the mailed link (J-identity-03 #2): the page opens on the code step with the code in
 * its field and asks only for the new password; the service finds the reset from the code alone.
 * The owner's request cap (`auth.passwordResetLimits`) is named on the page before it is reached, and a request past it
 * is refused with the cap named. With mail switched off the page names it (`vendor.email`) and opens no code step.
 */
export function PasswordRecovery({ linkCode }: { linkCode?: string } = {}) {
  const copy = recoveryCopy.useCopy();
  const { t: pw } = passwordCopy.useCopy();
  const { api } = useSession();
  const [state, dispatch] = useReducer(recoveryReducer, linkCode ? linkRecovery : initialRecovery);
  const limitsRead = useResource(
    (signal) => api.call(IDENTITY_AUTH_PASSWORD_RESET_LIMITS, undefined, { signal }),
    `password-reset-limits:${keyOf(api)}`,
  ).resource;
  const limits: ResetLimits = useKept(limitsRead.status === 'ready' ? limitsRead.data : null);
  const limitLine = limits ? copy.t('limitLine', { n: limits.requestMax, window: windowWords(limits.windowSeconds) }) : null;
  const flight = useRef(singleFlight()).current;
  const form = useRef<HTMLFormElement | null>(null);
  const mounted = useMounted();
  const abort = useRef<AbortController | null>(null);
  const states = stepStates(state.step);
  const problemId = useId();

  useLeave(() => abort.current?.abort());
  // Move focus to the first field of whichever step just opened.
  useFocusStep([state.step], () => form.current?.querySelector<HTMLInputElement>('input'));

  function wipe(...names: string[]) {
    for (const name of names) {
      const input = form.current?.elements.namedItem(name);
      if (input instanceof HTMLInputElement) input.value = '';
    }
  }

  async function askCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    if (flight.busy) return;
    if (!validEmail(email)) {
      dispatch({ type: 'askCode', email });
      return;
    }
    await flight.run(async () => {
      dispatch({ type: 'askCode', email });
      const controller = new AbortController();
      abort.current = controller;
      const result = await api.call(IDENTITY_AUTH_REQUEST_PASSWORD_RESET, { email }, { signal: controller.signal });
      if (mounted.current) dispatch({ type: 'codeAnswered', result });
    });
  }

  async function finish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Read once, here. These strings are never put in state.
    const data = new FormData(event.currentTarget);
    const code = String(data.get('code') ?? '').trim();
    const password = String(data.get('new-password') ?? '');
    const confirm = String(data.get('confirm-password') ?? '');
    if (flight.busy) return;
    const issue = !code ? 'codeMissing' : passwordIssue(password, confirm);
    if (issue) {
      dispatch({ type: 'reset', issue });
      if (issue !== 'codeMissing') wipe('confirm-password');
      return;
    }
    const answered = await flight.run(async () => {
      dispatch({ type: 'reset', issue: null });
      const controller = new AbortController();
      abort.current = controller;
      const result = await api.call(
        IDENTITY_AUTH_COMPLETE_PASSWORD_RESET,
        state.fromLink ? { code, newPassword: password } : { email: state.email, code, newPassword: password },
        { signal: controller.signal },
      );
      return result;
    });
    if (!answered || !mounted.current) return;
    wipe('new-password', 'confirm-password');
    if (!answered.ok && clearsCode(passwordProblem(answered))) wipe('code');
    dispatch({ type: 'resetAnswered', result: answered });
  }

  const problem = state.problem;
  const problemText = problem
    ? problem === 'invalidEmail' || problem === 'codeMissing' || problem === 'mailOff'
      ? copy.t(problem)
      : problem === 'resetLimit'
        ? limits
          ? copy.t('resetLimit', { n: limits.requestMax, window: windowWords(limits.windowSeconds) })
          : copy.t('resetLimitUnnamed')
        : pw(problem)
    : null;
  return (
    <FlowTemplate
      title={copy.t('title')}
      description={copy.t('intro')}
      state={{ kind: 'ready' }}
      roomAction={
        <a className="lt-link" href="/login">
          <span className="lt-arrow lt-arrow-back" aria-hidden="true" /> {copy.t('backToSignIn')}
        </a>
      }
      step={
        <div className="lt-stack">
          <ol className="lt-list lt-stack" aria-label={copy.t('stepsLabel')}>
            {RECOVERY_STEPS.map((step, index) => (
              <li key={step} className="lt-stack" data-step={states[step]} aria-current={states[step] === 'current' ? 'step' : undefined}>
                <span className="lt-hint">{copy.t('stepNumber', { number: index + 1 })}</span>
                <h2>{copy.t(TITLE[step])}</h2>
                <p className="lt-muted">{copy.t(BODY[step])}</p>
                {step === state.step && (
                  <StepBody
                    step={step}
                    formRef={form}
                    busy={state.busy}
                    email={state.email}
                    codeAsked={state.codeAsked}
                    linkCode={state.fromLink ? linkCode : undefined}
                    limitLine={limitLine}
                    onAsk={askCode}
                    onFinish={finish}
                    describedBy={problemText ? problemId : undefined}
                    onRestart={() => dispatch({ type: 'restart' })}
                  />
                )}
              </li>
            ))}
          </ol>
          {problemText && (
            <p id={problemId} className="lt-refusal" role="alert">
              {problemText}
              {problem === 'mailOff' ? (
                <>
                  {' '}
                  <RefusalReference code="vendor.email" />
                </>
              ) : null}
            </p>
          )}
          <HandleRecovery />
        </div>
      }
      help={
        <div className="lt-stack">
          <ContactSupport context="recovery" />
          <p>
            <a className="lt-link" href="/help">
              {copy.t('help')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
            </a>
          </p>
        </div>
      }
    />
  );
}

function StepBody({
  step,
  formRef,
  busy,
  email,
  codeAsked,
  linkCode,
  limitLine,
  onAsk,
  onFinish,
  onRestart,
  describedBy,
}: {
  step: RecoveryStep;
  formRef: React.RefObject<HTMLFormElement | null>;
  busy: boolean;
  email: string;
  codeAsked: boolean;
  /** The code the mailed link carried, put in its field. */
  linkCode: string | undefined;
  /** The owner's request cap in words, or null when none is published. */
  limitLine: string | null;
  onAsk: (event: FormEvent<HTMLFormElement>) => void;
  onFinish: (event: FormEvent<HTMLFormElement>) => void;
  onRestart: () => void;
  describedBy: string | undefined;
}) {
  const copy = recoveryCopy.useCopy();
  const { t: pw } = passwordCopy.useCopy();
  if (step === 'done') {
    return (
      <div className="lt-stack">
        <p role="status">{copy.t('doneBody')}</p>
        <div className="lt-actions">
          <Button tone="primary" onClick={() => navigate('/login')}>
            {copy.t('signIn')}
          </Button>
        </div>
      </div>
    );
  }
  if (step === 'request') {
    return (
      <form ref={formRef} method="post" className="lt-stack" onSubmit={onAsk} noValidate>
        <Field
          label={copy.t('emailField')}
          name="email"
          type="email"
          autoComplete="email"
          defaultValue={email}
          maxLength={320}
          required
          disabled={busy}
          aria-describedby={describedBy}
        />
        <div className="lt-actions">
          <Button tone="primary" type="submit" disabled={busy}>
            {busy ? copy.t('sending') : copy.t('sendCode')}
          </Button>
        </div>
        {limitLine ? <p className="lt-muted">{limitLine}</p> : null}
      </form>
    );
  }
  return (
    <form ref={formRef} method="post" className="lt-stack" onSubmit={onFinish} noValidate>
      {codeAsked && (
        <p role="status" className="lt-muted">
          {copy.t('codeOnItsWay')}
        </p>
      )}
      {limitLine ? (
        <p className="lt-muted" data-testid="reset-limit">
          {limitLine}
        </p>
      ) : null}
      <Field
        label={copy.t('codeField')}
        name="code"
        defaultValue={linkCode}
        autoComplete="one-time-code"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={MAX_INPUT_LENGTH}
        required
        disabled={busy}
      />
      <Field
        label={copy.t('newPasswordField')}
        name="new-password"
        type="password"
        autoComplete="new-password"
        hint={pw('hint')}
        maxLength={MAX_INPUT_LENGTH}
        required
        disabled={busy}
        aria-describedby={describedBy}
      />
      <Field
        label={copy.t('confirmField')}
        name="confirm-password"
        type="password"
        autoComplete="new-password"
        maxLength={MAX_INPUT_LENGTH}
        required
        disabled={busy}
      />
      <div className="lt-actions">
        <Button tone="primary" type="submit" disabled={busy}>
          {busy ? copy.t('saving') : copy.t('saveNewPassword')}
        </Button>
        <Button tone="quiet" disabled={busy} onClick={onRestart}>
          {copy.t('askAgain')}
        </Button>
      </div>
    </form>
  );
}
