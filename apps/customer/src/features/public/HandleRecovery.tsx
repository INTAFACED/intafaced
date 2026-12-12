import { useId, useRef, useState, type FormEvent } from 'react';
import { useMounted } from '../../shared/outside';
import { useLeave } from '../../shared/leave';
import { useFocusStep } from '../../shared/focus-step';
import { Door, Fail, Key, TextField } from '@intafaced/ui/app';
import { singleFlight } from '../../shared/password';
import { passwordCopy } from '../../shared/password-copy';
import { useSession } from '../session';
import { recoveryCopy } from './password-recovery-copy';
import { requestProblem, validEmail, type RecoveryProblem } from './password-recovery';
import { handleRecoveryCopy } from './handle-recovery-copy';
import { IDENTITY_AUTH_REQUEST_HANDLE_RECOVERY } from '@intafaced/contracts/identity-auth-procedures';

export function HandleRecovery() {
  const { t } = handleRecoveryCopy.useCopy();
  const { t: pw } = passwordCopy.useCopy();
  const recovery = recoveryCopy.useCopy();
  const { api } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<RecoveryProblem | null>(null);
  const flight = useRef(singleFlight()).current;
  const mounted = useMounted();
  const abort = useRef<AbortController | null>(null);
  const field = useRef<HTMLFormElement | null>(null);
  const problemId = useId();

  useLeave(() => abort.current?.abort());
  useFocusStep([open], () => (open ? field.current?.querySelector<HTMLInputElement>('input') : null));

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('handle-email') ?? '').trim();
    if (flight.busy) return;
    setSent(false);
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
      setSent(refused === null);
    });
  }

  if (!open) return <Door onPress={() => setOpen(true)}>{t('open')}</Door>;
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
    <section className="app-gbi-handle" aria-labelledby={`${problemId}-title`}>
      <h3 className="app-head" id={`${problemId}-title`}>
        {t('title')}
      </h3>
      <p className="app-label app-t2">{t('body')}</p>
      <form ref={field} method="post" className="app-inline" onSubmit={ask} noValidate>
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
        <Key variant="grey" type="submit" aria-disabled={busy || undefined}>
          {busy ? t('sending') : t('send')}
        </Key>
      </form>
      {sent && (
        <p role="status" className="app-label app-t2">
          {t('sent')}
        </p>
      )}
      {problemText && (
        <div id={problemId}>
          <Fail name={problemText} />
        </div>
      )}
    </section>
  );
}
