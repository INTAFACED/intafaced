import { useId, useReducer, useRef, type FormEvent, type ReactNode } from 'react';
import { useMounted } from '../../shared/outside';
import { useLeave } from '../../shared/leave';
import { useFocusStep } from '../../shared/focus-step';
import { useKept } from '../../shared/kept';
import { useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { Col, Door, Fail, Grid, Key, Panel, PFoot, StatusWord, TextField } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';
import { useSession } from '../session';
import { navigate } from '../../app/location';
import { MAX_INPUT_LENGTH, passwordIssue, passwordProblem, singleFlight } from '../../shared/password';
import { passwordCopy } from '../../shared/password-copy';
import { ContactSupport } from './help/ContactSupport';
import { AppealPart } from './AppealPart';
import { appealSignedOutCopy } from './appeal-signed-out-copy';
import { HandleRecovery } from './HandleRecovery';
import { LockedOutCard, RecoveryLinkPart, type GetBackInPart } from './GetBackInParts';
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

export function PasswordRecovery({ linkCode, at }: { linkCode?: string; at?: GetBackInPart } = {}) {
  const copy = recoveryCopy.useCopy();
  const { t: pw } = passwordCopy.useCopy();
  const { t: appeal } = appealSignedOutCopy.useCopy();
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
  const cardId = useId();

  useLeave(() => abort.current?.abort());
  const part = useRef<HTMLHeadingElement | null>(null);
  const opened = useRef(false);
  useFocusStep([state.step], () => {
    const first = !opened.current;
    opened.current = true;
    return first && at ? part.current : form.current?.querySelector<HTMLInputElement>('input');
  });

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
  const quiet = at === 'recovery-link' || at === 'appeal';
  return (
    <div data-room="get-back-in" data-system="app" className="app-shell app-scope">
      <Grid>
        <header className="app-c12 app-pagehead app-gbi-head">
          <h1 className="app-title">{copy.t('title')}</h1>
          <p className="app-label app-t2">{copy.t('intro')}</p>
          <a className="app-link" href="/login">
            {copy.t('backToSignIn')}
          </a>
        </header>
        <Col span={7} stack="col">
          {at === 'recovery-link' ? <RecoveryLinkPart headingRef={part} /> : at === 'appeal' ? <AppealPart headingRef={part} /> : null}
          <section className="app-panel" aria-labelledby={cardId}>
            <div className="app-panel__head">
              <h2 className="app-head" id={cardId}>
                {copy.t(TITLE[state.step])}
              </h2>
              {state.step === 'done' ? <StatusWord tone="done">{copy.t('stateDone')}</StatusWord> : null}
            </div>
            <div className="app-panel__body">
              <p className="app-t2">{copy.t(BODY[state.step])}</p>
            </div>
            <StepBody
              step={state.step}
              formRef={form}
              busy={state.busy}
              email={state.email}
              codeAsked={state.codeAsked}
              linkCode={state.fromLink ? linkCode : undefined}
              limitLine={limitLine}
              quiet={quiet}
              onAsk={askCode}
              onFinish={finish}
              describedBy={problemText ? problemId : undefined}
              onRestart={() => dispatch({ type: 'restart' })}
              problem={
                problemText ? (
                  <div id={problemId}>
                    <Fail name={problemText} sub={problem === 'mailOff' ? <RefusalReference code="vendor.email" /> : undefined} />
                  </div>
                ) : null
              }
              track={
                <div className="app-panel__body">
                  <ol className="app-box app-gbi-track" aria-label={copy.t('stepsLabel')}>
                    {RECOVERY_STEPS.map((step, index) => (
                      <li key={step} data-step={states[step]} aria-current={states[step] === 'current' ? 'step' : undefined}>
                        <span className="app-gbi-track__n">{index + 1}</span>
                        <span className="app-gbi-track__name">{copy.t(TITLE[step])}</span>
                        {states[step] === 'done' ? (
                          <StatusWord tone="done">{copy.t('stateDone')}</StatusWord>
                        ) : states[step] === 'current' ? (
                          <StatusWord tone="live">{copy.t('stateNow')}</StatusWord>
                        ) : (
                          <span className="app-label app-t3">{copy.t('stateNext')}</span>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              }
            />
          </section>
        </Col>
        <Col span={5} stack="col">
          <Panel title={copy.t('otherWaysTitle')}>
            <div className="app-panel__body">
              <HandleRecovery />
              <Door href="#locked-out">{copy.t('cannotSignIn')}</Door>
              {at === 'appeal' ? null : <Door href="/appeal">{appeal('title')}</Door>}
              <Door href="/help">{copy.t('help')}</Door>
            </div>
          </Panel>
          <LockedOutCard headingRef={at === 'locked-out' ? part : undefined} />
          <ContactSupport context="recovery" />
          <Panel title={copy.t('resetDoesTitle')}>
            <div className="app-panel__body">
              <dl className="app-box app-lines">
                <div>
                  <dt>{copy.t('otherDevices')}</dt>
                  <dd>{copy.t('otherDevicesValue')}</dd>
                </div>
                <div>
                  <dt>{copy.t('notice')}</dt>
                  <dd>{copy.t('noticeValue')}</dd>
                </div>
                <div>
                  <dt>{copy.t('apiKeys')}</dt>
                  <dd>{copy.t('apiKeysValue')}</dd>
                </div>
              </dl>
            </div>
          </Panel>
        </Col>
      </Grid>
    </div>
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
  quiet,
  onAsk,
  onFinish,
  onRestart,
  describedBy,
  problem,
  track,
}: {
  step: RecoveryStep;
  formRef: React.RefObject<HTMLFormElement | null>;
  busy: boolean;
  email: string;
  codeAsked: boolean;
  linkCode: string | undefined;
  limitLine: string | null;
  quiet: boolean;
  onAsk: (event: FormEvent<HTMLFormElement>) => void;
  onFinish: (event: FormEvent<HTMLFormElement>) => void;
  onRestart: () => void;
  describedBy: string | undefined;
  problem: ReactNode;
  track: ReactNode;
}) {
  const copy = recoveryCopy.useCopy();
  const { t: pw } = passwordCopy.useCopy();
  const variant = quiet ? 'grey' : 'lime';
  const foot = (number: number, key: ReactNode) => (
    <PFoot>
      <span className="app-label app-grow">{copy.t('stepOf', { number })}</span>
      {key}
    </PFoot>
  );
  if (step === 'done') {
    return (
      <>
        <div className="app-panel__body">
          <p role="status">{copy.t('doneBody')}</p>
        </div>
        {track}
        {foot(
          3,
          <Key variant={variant} onClick={() => navigate('/login')}>
            {copy.t('signIn')}
          </Key>,
        )}
      </>
    );
  }
  if (step === 'request') {
    return (
      <form ref={formRef} method="post" onSubmit={onAsk} noValidate>
        <div className="app-panel__body">
          <TextField
            label={copy.t('emailField')}
            formName="email"
            type="email"
            autoComplete="email"
            defaultValue={email}
            maxLength={320}
            required
            disabled={busy}
            aria-describedby={describedBy}
            hint={limitLine ?? undefined}
          />
        </div>
        {problem}
        {track}
        {foot(
          1,
          <Key variant={variant} type="submit" aria-disabled={busy || undefined}>
            {busy ? copy.t('sending') : copy.t('sendCode')}
          </Key>,
        )}
      </form>
    );
  }
  return (
    <form ref={formRef} method="post" onSubmit={onFinish} noValidate>
      <div className="app-panel__body">
        {codeAsked && (
          <p role="status" className="app-label app-t2">
            {copy.t('codeOnItsWay')}
          </p>
        )}
        {limitLine ? (
          <p className="app-label app-t2" data-testid="reset-limit">
            {limitLine}
          </p>
        ) : null}
        <TextField
          label={copy.t('codeField')}
          formName="code"
          defaultValue={linkCode}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={MAX_INPUT_LENGTH}
          required
          disabled={busy}
        />
        <TextField
          label={copy.t('newPasswordField')}
          formName="new-password"
          type="password"
          autoComplete="new-password"
          hint={pw('hint')}
          maxLength={MAX_INPUT_LENGTH}
          required
          disabled={busy}
          aria-describedby={describedBy}
        />
        <TextField
          label={copy.t('confirmField')}
          formName="confirm-password"
          type="password"
          autoComplete="new-password"
          maxLength={MAX_INPUT_LENGTH}
          required
          disabled={busy}
        />
        <div className="app-keys">
          <Door onPress={busy ? undefined : onRestart}>{copy.t('askAgain')}</Door>
        </div>
      </div>
      {problem}
      {track}
      {foot(
        2,
        <Key variant={variant} type="submit" aria-disabled={busy || undefined}>
          {busy ? copy.t('saving') : copy.t('saveNewPassword')}
        </Key>,
      )}
    </form>
  );
}
