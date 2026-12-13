import { useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { useMounted } from '../../shared/outside';
import { useLeave } from '../../shared/leave';
import { CardNote, Door, Key, TextField } from '@intafaced/ui/app';
import { singleFlight } from '../../shared/password';
import { passwordCopy } from '../../shared/password-copy';
import { RefusalReference } from '../../shared/refusal-reference';
import { useSession } from '../session';
import { CardRefusal, GetBackInCard } from './GetBackInFrame';
import { recoveryCopy } from './password-recovery-copy';
import { maskedEmail, requestProblem, validEmail, type RecoveryProblem } from './password-recovery';
import { handleRecoveryCopy } from './handle-recovery-copy';
import { IDENTITY_AUTH_REQUEST_HANDLE_RECOVERY } from '@intafaced/contracts/identity-auth-procedures';

export function HandleRecovery({
  headingRef,
  signInHref,
  onReset,
}: {
  headingRef: Ref<HTMLHeadingElement>;
  signInHref: string;
  onReset: () => void;
}) {
  const { t } = handleRecoveryCopy.useCopy();
  const { t: pw } = passwordCopy.useCopy();
  const recovery = recoveryCopy.useCopy();
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [problem, setProblem] = useState<RecoveryProblem | null>(null);
  const flight = useRef(singleFlight()).current;
  const mounted = useMounted();
  const abort = useRef<AbortController | null>(null);
  const problemId = useId();

  useLeave(() => abort.current?.abort());

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('handle-email') ?? '').trim();
    if (flight.busy) return;
    if (!validEmail(email)) {
      setProblem('invalidEmail');
      return;
    }
    await flight.run(async () => {
      setProblem(null);
      setBusy(true);
      const controller = new AbortController();
      abort.current = controller;
      const result = await api.call(IDENTITY_AUTH_REQUEST_HANDLE_RECOVERY, { email }, { signal: controller.signal });
      if (!mounted.current) return;
      setBusy(false);
      const refused = requestProblem(result);
      setProblem(refused);
      setSent(refused === null ? email : null);
    });
  }

  if (sent !== null)
    return (
      <GetBackInCard
        title={t('sentTitle')}
        headingRef={headingRef}
        lede={t('sent', { email: maskedEmail(sent) })}
        done
        action={
          <Key variant="lime" href={signInHref}>
            {recovery.t('signIn')}
          </Key>
        }
      >
        <div className="app-gbi__doors">
          <Door onPress={onReset}>{recovery.t('backToReset')}</Door>
        </div>
      </GetBackInCard>
    );
  const problemText = !problem
    ? null
    : problem === 'invalidEmail' || problem === 'codeMissing'
      ? t('invalidEmail')
      : problem === 'resetOff'
        ? t('off')
        : problem === 'mailOff' || problem === 'resetLimit'
          ? recovery.t(problem === 'mailOff' ? 'mailOff' : 'resetLimitUnnamed')
          : pw(problem);
  return (
    <GetBackInCard
      title={t('title')}
      headingRef={headingRef}
      lede={t('body')}
      onSubmit={(event) => void ask(event)}
      action={
        <Key variant="lime" type="submit" aria-disabled={busy || undefined}>
          {busy ? t('sending') : t('send')}
        </Key>
      }
    >
      <TextField
        label={t('emailField')}
        formName="handle-email"
        type="email"
        autoComplete="email"
        maxLength={320}
        required
        disabled={busy}
        aria-describedby={problemText ? problemId : undefined}
      />
      {problemText && (
        <CardRefusal id={problemId} name={problemText} sub={problem === 'mailOff' ? <RefusalReference code="vendor.email" /> : undefined} />
      )}
      <CardNote icon="mail" name={t('never')} sub={t('neverSub')} quiet />
    </GetBackInCard>
  );
}
