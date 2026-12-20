import { useRef, useState, type FormEvent } from 'react';
import { totpConfirmedSchema } from '@intafaced/contracts/identity-account-room';
import { IDENTITY_TOTP_CONFIRM, IDENTITY_TOTP_ENROL } from '@intafaced/contracts/identity-totp-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { callAs } from '../../shared/api';
import { useFailureWords } from '../../shared/failure-words';
import { useWhenSet } from '../../shared/outside';
import { useRoomAbort } from '../../shared/room-abort';
import { useSession } from '../session';
import { SetupCode } from './SetupCode';
import { securityCopy } from './security-copy';
import {
  actionBlocked,
  finishSecurity,
  isPreEffectRefusal,
  prepareSecurity,
  readSecurity,
  saveSecurity,
  securitySessionLock,
  type SecurityRecord,
} from './security-guards';
import { Button, Checkbox, Field } from './security-parts';

type Setup = {
  record: SecurityRecord;
  data: ProcedureOutput<typeof IDENTITY_TOTP_ENROL>;
  at: 'scan' | 'on' | 'unknown';
};

const sent = (owner: string, kind: 'setup' | 'confirm', setupRequest?: string): SecurityRecord => ({
  owner,
  requestId: crypto.randomUUID(),
  kind,
  state: 'sent',
  createdAt: new Date().toISOString(),
  ...(setupRequest ? { setupRequest } : {}),
});

export function useAddAuthenticator(onSettled: () => void) {
  const { api, userId } = useSession();
  const { t } = securityCopy.useCopy();
  const failureWords = useFailureWords();
  const alive = useRoomAbort();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [held, setHeld] = useState<Setup | null>(null);
  const setup = held?.record.owner === userId ? held : null;

  async function alone(work: (owner: string, signal: AbortSignal) => Promise<void>) {
    const signal = alive.current?.signal;
    if (busy || !userId || !signal) return;
    setProblem(null);
    if (!navigator.locks) return setProblem(t('locks'));
    setBusy(true);
    await navigator.locks.request(securitySessionLock(userId), { ifAvailable: true }, async (lock) =>
      lock ? work(userId, signal) : setProblem(t('another')),
    );
    if (!signal.aborted) setBusy(false);
  }

  const start = () =>
    alone(async (owner, signal) => {
      const before = readSecurity(owner);
      if (before.failed) return setProblem(t('storage'));
      if (actionBlocked(before, 'setup')) return setProblem(t('unknownBody'));
      const record = sent(owner, 'setup');
      if (!saveSecurity(record)) return setProblem(t('storage'));
      const answer = await api.call(IDENTITY_TOTP_ENROL, undefined);
      if (!answer.ok) {
        if (isPreEffectRefusal('setup', answer)) finishSecurity(record);
        if (signal.aborted) return;
        setProblem(failureWords(answer).body);
        if (answer.code === 'auth.mfa_already_enrolled' || answer.code === 'identity.step_up_required') onSettled();
        return;
      }
      if (!prepareSecurity(record)) return setProblem(t('storage'));
      setHeld({ record: { ...record, state: 'prepared' }, data: answer.data, at: 'scan' });
    });

  const confirm = (code: string) =>
    alone(async (owner, signal) => {
      if (!setup || setup.at !== 'scan') return;
      const latest = readSecurity(owner);
      if (latest.failed) return setProblem(t('storage'));
      if (!latest.records.some((row) => row.requestId === setup.record.requestId && row.state === 'prepared')) {
        setHeld(null);
        return setProblem(t('setupChanged'));
      }
      const record = sent(owner, 'confirm', setup.record.requestId);
      if (!saveSecurity(record)) return setProblem(t('storage'));
      const answer = await callAs(api, IDENTITY_TOTP_CONFIRM, { secret: setup.data.secret, code }, totpConfirmedSchema, {
        keepSessionFor: ['auth.mfa_invalid'],
      });
      const refused = !answer.ok && isPreEffectRefusal('confirm', answer);
      if (answer.ok || refused) finishSecurity(record);
      if (signal.aborted) return;
      if (!answer.ok && refused) return setProblem(answer.code === 'auth.mfa_invalid' ? t('setupCodeWrong') : failureWords(answer).body);
      setHeld({ ...setup, at: answer.ok ? 'on' : 'unknown' });
    });

  function close() {
    if (setup) finishSecurity(setup.record);
    const changed = setup !== null && setup.at !== 'scan';
    setHeld(null);
    setProblem(null);
    if (changed) onSettled();
  }

  return { start, confirm, close, setup, busy, problem, label: t('useAuthenticator') };
}

export function AddAuthenticator({ adding }: { adding: ReturnType<typeof useAddAuthenticator> }) {
  const { t } = securityCopy.useCopy();
  const { setup, busy, problem, confirm, close } = adding;
  const [code, setCode] = useState('');
  const [kept, setKept] = useState(false);
  const goOn = useRef<HTMLDivElement>(null);
  const codeForm = useRef<HTMLFormElement>(null);
  useWhenSet(kept || null, () => goOn.current?.scrollIntoView?.({ block: 'nearest' }));
  useWhenSet(problem, () => codeForm.current?.scrollIntoView?.({ block: 'nearest' }));
  if (!setup) return null;
  function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (code.length !== 6) return;
    setCode('');
    void confirm(code);
  }
  return (
    <section className="app-fields" aria-label={t('authenticator')} data-testid="add-authenticator" data-security-sensitive="true">
      {setup.at === 'scan' ? (
        <>
          <p>{t('setupBody')}</p>
          <SetupCode value={setup.data.uri} label={t('qrLabel')} failed={t('qrFailed')} testId="add-authenticator-qr" />
          <Field label={t('setupKey')} lang="zxx" readOnly autoComplete="off" value={setup.data.secret} />
          <form ref={codeForm} className="app-fields" onSubmit={submit} noValidate>
            <Field
              label={t('code')}
              name="add-authenticator-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              error={problem}
              disabled={busy}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            />
            <Button tone="primary" type="submit" disabled={busy || code.length < 6}>
              {t('confirm')}
            </Button>
          </form>
          <Button tone="quiet" disabled={busy} onClick={close}>
            {t('setupBack')}
          </Button>
        </>
      ) : (
        <>
          <p role="status">{t(setup.at === 'on' ? 'setupOn' : 'setupUnknown')}</p>
          <h3>{t('recoveryTitle')}</h3>
          <p>{t('recoveryOnce')}</p>
          <ul data-testid="recovery-codes" className="app-addr">
            {setup.data.recoveryCodes.map((value) => (
              <li key={value} lang="zxx">
                {value}
              </li>
            ))}
          </ul>
          <Checkbox checked={kept} onCheckedChange={setKept}>
            {t('recoveryCheck')}
          </Checkbox>
          <div ref={goOn} className="app-fields">
            <p>{t('setupNextCode')}</p>
            <Button tone="primary" disabled={!kept} onClick={close}>
              {t('recoverySaved')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
