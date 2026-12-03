import { useId, useRef, useState, type FormEvent } from 'react';
import { useMounted } from '../../shared/outside';
import { useLeave } from '../../shared/leave';
import { useFocusStep } from '../../shared/focus-step';
import { Button, Field } from '@intafaced/ui/lit';
import { singleFlight } from '../../shared/password';
import { passwordCopy } from '../../shared/password-copy';
import { useSession } from '../session';
import { recoveryCopy } from './password-recovery-copy';
import { requestProblem, validEmail, type RecoveryProblem } from './password-recovery';
import { handleRecoveryCopy } from './handle-recovery-copy';
import { IDENTITY_AUTH_REQUEST_HANDLE_RECOVERY } from '@intafaced/contracts/identity-auth-procedures';

/**
 * "I forgot my handle" on /findPwd (I-signin-sessions-03). The service mails the handle to the address when an account
 * uses it, and answers the same either way; a refusal that would tell the two apart reads as "on its way" here too
 * (`requestProblem`, shared with the reset request), so this page never says whether the account exists.
 */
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
  // The panel replaces its button, so focus moves to the new email field.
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

  if (!open) {
    return (
      <Button tone="quiet" onClick={() => setOpen(true)}>
        {t('open')}
      </Button>
    );
  }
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
    <section className="lt-stack" aria-labelledby={`${problemId}-title`}>
      <h2 id={`${problemId}-title`}>{t('title')}</h2>
      <p className="lt-muted">{t('body')}</p>
      <form ref={field} method="post" className="lt-stack" onSubmit={ask} noValidate>
        <Field
          label={t('emailField')}
          name="handle-email"
          type="email"
          autoComplete="email"
          maxLength={320}
          required
          disabled={busy}
          aria-describedby={problemText ? problemId : undefined}
        />
        <Button tone="primary" type="submit" disabled={busy}>
          {busy ? t('sending') : t('send')}
        </Button>
      </form>
      {sent && (
        <p role="status" className="lt-muted">
          {t('sent')}
        </p>
      )}
      {problemText && (
        <p id={problemId} className="lt-refusal" role="alert">
          {problemText}
        </p>
      )}
    </section>
  );
}
