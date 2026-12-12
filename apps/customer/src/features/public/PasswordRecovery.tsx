import { useId, useReducer, useRef, useState, type FormEvent } from 'react';
import {
  IDENTITY_AUTH_COMPLETE_PASSWORD_RESET,
  IDENTITY_AUTH_PASSWORD_RESET_LIMITS,
  IDENTITY_AUTH_REQUEST_PASSWORD_RESET,
} from '@intafaced/contracts/identity-auth-procedures';
import {
  CardNote,
  CodeField,
  Col,
  Door,
  Fields,
  Grid,
  Icon,
  Key,
  Lines,
  PageHead,
  Panel,
  Row,
  Rows,
  StatusWord,
  TextField,
} from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-tools.css';
import '@intafaced/ui/app/parts-wayin.css';
import { navigate } from '../../app/location';
import { openWayIn } from '../../app/way-in';
import { useFocusStep } from '../../shared/focus-step';
import { useKept } from '../../shared/kept';
import { useLeave } from '../../shared/leave';
import { useLinkToken } from '../../shared/link-token';
import { useMounted } from '../../shared/outside';
import { MAX_INPUT_LENGTH, passwordIssue, singleFlight } from '../../shared/password';
import { passwordCopy } from '../../shared/password-copy';
import { usePreferences } from '../../shared/preferences';
import { RefusalReference } from '../../shared/refusal-reference';
import { useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { clockTime, stamp } from '../../shared/time';
import { useSession } from '../session';
import { AppealPart } from './AppealPart';
import { publicAuthContext, publicAuthHref } from './auth-context';
import { CardRefusal, GetBackInCard, GetBackInFrame } from './GetBackInFrame';
import { DeadLink, getBackInHref, getBackInPart, RecoveryLinkPart, SupportPart, type GetBackInPart } from './GetBackInParts';
import { HandleRecovery } from './HandleRecovery';
import {
  RECOVERY_STEPS,
  maskedEmail,
  recoveryFrom,
  recoveryReducer,
  stepState,
  validEmail,
  windowWords,
  type RecoveryProblem,
  type RecoveryState,
  type ResetLimits,
} from './password-recovery';
import { recoveryCopy } from './password-recovery-copy';
import { SecondStepPart } from './SecondStepPart';

export function PasswordRecovery({ search = '' }: { search?: string } = {}) {
  const { t } = recoveryCopy.useCopy();
  const { t: pw } = passwordCopy.useCopy();
  const { api } = useSession();
  const at = getBackInPart(search);
  const token = useLinkToken('search', search);
  const context = publicAuthContext('/findPwd', search);
  const signInHref = publicAuthHref(context, '/login');
  const [state, dispatch] = useReducer(recoveryReducer, new URLSearchParams(search).get('code')?.trim() || undefined, recoveryFrom);
  const [deadRecovery, setDeadRecovery] = useState(false);
  const limitsRead = useResource(
    (signal) => api.call(IDENTITY_AUTH_PASSWORD_RESET_LIMITS, undefined, { signal }),
    `password-reset-limits:${keyOf(api)}`,
  ).resource;
  const limits: ResetLimits = useKept(limitsRead.status === 'ready' ? limitsRead.data : null);
  const flight = useRef(singleFlight()).current;
  const form = useRef<HTMLFormElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const opened = useRef(false);
  const mounted = useMounted();
  const abort = useRef<AbortController | null>(null);
  useLeave(() => abort.current?.abort());

  const dead = at === 'recovery-link' ? (deadRecovery || !token ? 'recovery' : null) : state.deadLink && !at ? 'reset' : null;
  useFocusStep([state.step, state.locked !== null, at, dead], () => {
    const first = !opened.current;
    opened.current = true;
    if (at) return heading.current;
    return form.current?.querySelector<HTMLInputElement>('input') ?? (first ? null : heading.current);
  });

  const open = (part?: GetBackInPart) => navigate(getBackInHref(search, part));
  const reset = () => {
    dispatch({ type: 'restart' });
    open();
  };
  const signInSheet = () =>
    openWayIn({ step: 'start', invite: context.invite, returnTo: context.hasReturn ? context.destination : undefined });

  async function ask(email: string) {
    if (flight.busy) return;
    dispatch({ type: 'askCode', email });
    if (!validEmail(email)) return;
    await flight.run(async () => {
      const controller = new AbortController();
      abort.current = controller;
      const result = await api.call(IDENTITY_AUTH_REQUEST_PASSWORD_RESET, { email }, { signal: controller.signal });
      if (mounted.current) dispatch({ type: 'codeAnswered', result });
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.busy) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get('new-password') ?? '');
    const issue = passwordIssue(password, String(data.get('confirm-password') ?? ''));
    dispatch({ type: 'reset', issue });
    if (issue) return;
    const { code, email } = state;
    await flight.run(async () => {
      const controller = new AbortController();
      abort.current = controller;
      const result = await api.call(
        IDENTITY_AUTH_COMPLETE_PASSWORD_RESET,
        state.fromLink ? { code, newPassword: password } : { email, code, newPassword: password },
        { signal: controller.signal },
      );
      if (mounted.current) dispatch({ type: 'resetAnswered', result, now: Date.now() });
    });
  }

  function words(problem: RecoveryProblem): string {
    if (problem === 'invalidEmail' || problem === 'codeMissing' || problem === 'mailOff') return t(problem);
    if (problem !== 'resetLimit') return pw(problem);
    return limits ? t('resetLimit', { count: limits.requestMax, window: windowWords(limits.windowSeconds) }) : t('resetLimitUnnamed');
  }

  if (dead)
    return (
      <GetBackInFrame signInHref={signInHref}>
        <Grid>
          <DeadLink
            kind={dead}
            codeSeconds={dead === 'reset' ? (limits?.codeSeconds ?? null) : null}
            onNew={() => (dead === 'reset' ? reset() : open('locked-out'))}
          />
        </Grid>
      </GetBackInFrame>
    );
  return (
    <GetBackInFrame signInHref={signInHref} title={t('title')}>
      <Grid>
        <PageHead title={t('title')} words={t('intro')} aside={<Clock />} />
        <Col span={7} stack="col">
          {at === 'recovery-link' ? (
            <RecoveryLinkPart headingRef={heading} token={token} onDead={() => setDeadRecovery(true)} />
          ) : at === 'appeal' ? (
            <AppealPart headingRef={heading} />
          ) : at === 'handle' ? (
            <HandleRecovery headingRef={heading} signInHref={signInHref} onReset={reset} />
          ) : at === 'second-step' ? (
            <SecondStepPart
              headingRef={heading}
              waitSeconds={limits?.secondStepWaitSeconds ?? null}
              signInHref={signInHref}
              onSupport={() => open('locked-out')}
            />
          ) : at === 'locked-out' ? (
            <SupportPart headingRef={heading} signInHref={signInHref} />
          ) : (
            <ResetCard
              state={state}
              limits={limits}
              formRef={form}
              headingRef={heading}
              problem={state.problem && words(state.problem)}
              signInHref={signInHref}
              onAsk={(email) => void ask(email)}
              onCode={(code) => dispatch({ type: 'codeEntered', code })}
              onSave={(event) => void save(event)}
              onRestart={() => dispatch({ type: 'restart' })}
              onSupport={() => open('locked-out')}
            />
          )}
        </Col>
        <Col span={5} stack="col">
          <Panel title={t('otherWaysTitle')}>
            <Rows>
              <li>
                <Row lead={<Icon name="passkey" small />} name={t('wayPasskey')} sub={t('wayPasskeySub')} onPress={signInSheet} chevron />
              </li>
              <li>
                <Row lead={<Icon name="mail" small />} name={t('wayCode')} sub={t('wayCodeSub')} onPress={signInSheet} chevron />
              </li>
              <li>
                <Row
                  lead={<Icon name="key" small />}
                  name={t('waySecond')}
                  sub={t('waySecondSub')}
                  onPress={() => open('second-step')}
                  chevron
                />
              </li>
              <li>
                <Row lead={<Icon name="at" small />} name={t('wayHandle')} sub={t('wayHandleSub')} onPress={() => open('handle')} chevron />
              </li>
              <li>
                <Row
                  lead={<Icon name="people" small />}
                  name={t('waySupport')}
                  sub={t('waySupportSub')}
                  onPress={() => open('locked-out')}
                  chevron
                />
              </li>
            </Rows>
          </Panel>
          <Panel title={t('someoneTitle')}>
            <Rows>
              <li>
                <Row
                  lead={<Icon name="alert" small />}
                  name={t('compromised')}
                  sub={t('compromisedSub')}
                  href="/uc/safe/compromised"
                  chevron
                />
              </li>
              <li>
                <Row
                  lead={<Icon name="shield" small />}
                  name={t('official')}
                  sub={t('officialSub')}
                  href="/help/official-channels"
                  chevron
                />
              </li>
            </Rows>
          </Panel>
          <Panel title={t('resetDoesTitle')}>
            <div>
              <Lines
                lines={[
                  { label: t('otherDevices'), value: t('otherDevicesValue') },
                  { label: t('funds'), value: t('fundsValue') },
                  { label: t('notice'), value: t('noticeValue') },
                ]}
              />
            </div>
          </Panel>
        </Col>
      </Grid>
    </GetBackInFrame>
  );
}

function Clock() {
  const { timeZone } = usePreferences();
  return <>{clockTime(Date.now(), timeZone)}</>;
}

function Track({ state }: { state: RecoveryState }) {
  const { t } = recoveryCopy.useCopy();
  return (
    <ol className="app-box app-gbi-track" aria-label={t('stepsLabel')}>
      {RECOVERY_STEPS.map((step, index) => {
        const at = stepState(step, state.step);
        return (
          <li key={step} data-step={at} aria-current={at === 'current' ? 'step' : undefined}>
            <span className="app-gbi-track__name">
              {index + 1} {t(`step_${step}`)}
            </span>
            {at === 'done' ? (
              <StatusWord tone="done">{t('stateDone')}</StatusWord>
            ) : at === 'upcoming' ? (
              <span className="app-t3">{t('stateNext')}</span>
            ) : state.locked ? (
              <span className="app-gbi__locked">{t('stateLocked')}</span>
            ) : (
              <StatusWord tone="live">{t('stateNow')}</StatusWord>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function ResetCard({
  state,
  limits,
  formRef,
  headingRef,
  problem,
  signInHref,
  onAsk,
  onCode,
  onSave,
  onRestart,
  onSupport,
}: {
  state: RecoveryState;
  limits: ResetLimits;
  formRef: React.RefObject<HTMLFormElement | null>;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  problem: string | null;
  signInHref: string;
  onAsk: (email: string) => void;
  onCode: (code: string) => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
  onRestart: () => void;
  onSupport: () => void;
}) {
  const { t } = recoveryCopy.useCopy();
  const { timeZone } = usePreferences();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const problemId = useId();
  const { busy } = state;
  const refusal = problem && (
    <CardRefusal id={problemId} name={problem} sub={state.problem === 'mailOff' ? <RefusalReference code="vendor.email" /> : undefined} />
  );
  const describedBy = problem ? problemId : undefined;
  const read = (event: FormEvent<HTMLFormElement>, name: string) => {
    event.preventDefault();
    return String(new FormData(event.currentTarget).get(name) ?? '').trim();
  };

  if (state.step === 'done') {
    const done = state.done!;
    return (
      <GetBackInCard
        title={t('doneTitle')}
        headingRef={headingRef}
        lede={t('doneBody')}
        done
        step={t('doneAt', { time: clockTime(Date.parse(done.changedAt), timeZone) })}
        action={
          <Key variant="lime" href={signInHref}>
            {t('signIn')}
          </Key>
        }
      >
        <div className="app-box">
          <Lines
            lines={[
              {
                label: t('everyDevice'),
                value: done.sessionsEnded > 0 ? t('devicesOut', { count: done.sessionsEnded }) : t('noDevices'),
              },
              ...(done.noticeTo === null ? [] : [{ label: t('noticeSentTo'), value: done.noticeTo }]),
              { label: t('changed'), value: stamp(done.changedAt, timeZone) },
            ]}
          />
        </div>
      </GetBackInCard>
    );
  }
  if (state.locked)
    return (
      <GetBackInCard
        title={t('lockedTitle')}
        headingRef={headingRef}
        lede={t('lockedBody', { email: maskedEmail(state.email) })}
        step={
          state.locked.seconds === null ? undefined : t('lockedFor', { window: windowWords(Math.ceil(state.locked.seconds / 60) * 60) })
        }
        action={
          <Key variant="lime" onClick={onSupport}>
            {t('askSupport')}
          </Key>
        }
      >
        <CardRefusal
          icon="lock"
          name={t('lockedName')}
          sub={state.locked.until ? t('lockedUntil', { time: stamp(state.locked.until, timeZone) }) : t('lockedNoTime')}
        />
        <Track state={state} />
      </GetBackInCard>
    );
  if (state.step === 'request')
    return (
      <GetBackInCard
        key="request"
        title={t('requestTitle')}
        headingRef={headingRef}
        lede={t('requestBody')}
        formRef={formRef}
        onSubmit={(event) => onAsk(read(event, 'email'))}
        step={t('stepOf', { number: 1 })}
        action={
          <Key variant="lime" type="submit" aria-disabled={busy || undefined}>
            {busy ? t('sending') : t('sendCode')}
          </Key>
        }
      >
        <TextField
          label={t('emailField')}
          formName="email"
          type="email"
          autoComplete="email"
          defaultValue={state.email}
          maxLength={320}
          required
          disabled={busy}
          aria-describedby={describedBy}
        />
        {refusal}
        <Track state={state} />
      </GetBackInCard>
    );
  if (state.step === 'code')
    return (
      <GetBackInCard
        key="code"
        title={t('codeTitle')}
        headingRef={headingRef}
        lede={<span role="status">{t('codeBody', { email: maskedEmail(state.email) })}</span>}
        formRef={formRef}
        onSubmit={(event) => onCode(read(event, 'code'))}
        step={t('stepOf', { number: 2 })}
        action={
          <Key variant="lime" type="submit" aria-disabled={busy || undefined}>
            {t('continue')}
          </Key>
        }
      >
        <CodeField
          label={t('codeField')}
          formName="code"
          named
          inputMode="text"
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={MAX_INPUT_LENGTH}
          required
          readOnly={busy}
          aria-describedby={describedBy}
        />
        {refusal}
        <div className="app-gbi__doors">
          <Door onPress={() => onAsk(state.email)} disabled={busy}>
            {t('askAgain')}
          </Door>
          <Door onPress={onRestart} disabled={busy}>
            {t('otherEmail')}
          </Door>
          {state.sentAgain && (
            <span className="app-label app-t2" role="status">
              {t('sentAgain')}
              {limits && <> {t('limitLine', { count: limits.requestMax, window: windowWords(limits.windowSeconds) })}</>}
            </span>
          )}
        </div>
        <Track state={state} />
      </GetBackInCard>
    );
  const hint = (met: boolean, text: string) => (
    <>
      {met && <Icon name="check" small />}
      {text}
    </>
  );
  return (
    <GetBackInCard
      key="password"
      title={t('passwordTitle')}
      headingRef={headingRef}
      lede={t('passwordBody')}
      formRef={formRef}
      onSubmit={onSave}
      step={t('stepOf', { number: 3 })}
      action={
        <Key variant="lime" type="submit" aria-disabled={busy || undefined}>
          {busy ? t('saving') : t('saveNewPassword')}
        </Key>
      }
    >
      <Fields>
        <TextField
          label={t('newPasswordField')}
          formName="new-password"
          type="password"
          autoComplete="new-password"
          hint={hint(password.length >= 12, t('lengthHint'))}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          maxLength={MAX_INPUT_LENGTH}
          required
          readOnly={busy}
          aria-describedby={describedBy}
        />
        <TextField
          label={t('confirmField')}
          formName="confirm-password"
          type="password"
          autoComplete="new-password"
          hint={repeat !== '' && repeat === password ? hint(true, t('matchHint')) : undefined}
          value={repeat}
          onChange={(event) => setRepeat(event.target.value)}
          maxLength={MAX_INPUT_LENGTH}
          required
          readOnly={busy}
        />
      </Fields>
      {refusal}
      <CardNote icon="shield" name={t('breachTitle')} sub={t('breachBody')} quiet />
      <Track state={state} />
    </GetBackInCard>
  );
}
