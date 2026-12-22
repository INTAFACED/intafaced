import { useState, type FormEvent } from 'react';
import { useRoomAbort } from '../../shared/room-abort';
import { Button, Field } from '@intafaced/ui/lit';
import { LoadingLine } from '../../shared/record/record-parts';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { AddAuthenticator, confirmWithStepUp, useAddAuthenticator, useAddPasskey, type StepUpBegin, type StepUpMethod } from '../account';
import { stepUpRefusalKeys, withdrawStepUpCopy } from './withdraw-step-up-copy';
import { IDENTITY_FACTOR_STATUS } from '@intafaced/contracts/identity-factor-status-procedures';

const refusalKeys = { ...stepUpRefusalKeys, 'stepUp.no_passkey': 'noPasskey' } as const;

export type StepUpWords = { why: string; code: string; codeHint: string; codeShort: string; noFactor: string };

export function useStepUpConfirm({
  request,
  words,
  disabled,
  onApproved,
}: {
  request: () => StepUpBegin;
  words: Pick<StepUpWords, 'codeShort'>;
  disabled: boolean;
  onApproved: (stepUpApprovalId: string) => void;
}) {
  const { api, userId } = useSession();
  const { t } = withdrawStepUpCopy.useCopy();
  const factors = useResource((signal) => api.call(IDENTITY_FACTOR_STATUS, undefined, { signal }), `factors:${userId}`);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'code' | 'passkey' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRoomAbort();

  async function confirm(method: StepUpMethod, how: 'code' | 'passkey') {
    if (busy || disabled) return;
    setBusy(how);
    setProblem(null);
    const approved = await confirmWithStepUp(api, request(), method, alive.current?.signal);
    if (alive.current?.signal.aborted ?? true) return;
    setBusy(null);
    setCode('');
    if (!approved.ok) {
      if (approved.code === 'stepUp.code_malformed') return setProblem(words.codeShort);
      const key = approved.code ? refusalKeys[approved.code as keyof typeof refusalKeys] : undefined;
      setProblem(key ? t(key) : approved.message || t('failed'));
      return;
    }
    onApproved(approved.data.stepUpApprovalId);
  }
  function withCode(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!/^\d{6}$/.test(code)) {
      setProblem(words.codeShort);
      return;
    }
    void confirm({ totpCode: code }, 'code');
  }
  return { factors: factors.resource, reload: factors.reload, code, setCode, busy, problem, confirm, withCode };
}

export type StepUpPartProps = {
  request: () => StepUpBegin;
  words: StepUpWords;
  disabled: boolean;
  onApproved: (stepUpApprovalId: string) => void;
};

export function StepUpConfirm({ request, words, disabled, onApproved }: StepUpPartProps) {
  const { t } = withdrawStepUpCopy.useCopy();
  const {
    factors: status,
    reload,
    code,
    setCode,
    busy,
    problem,
    confirm,
    withCode,
  } = useStepUpConfirm({ request, words, disabled, onApproved });
  const passkey = useAddPasskey(reload);
  const authenticator = useAddAuthenticator(reload);
  const adding = passkey.busy || authenticator.busy;
  const addProblem = authenticator.problem ?? passkey.problem;
  if (status.status === 'loading') return <LoadingLine label={t('checking')} />;
  const none = status.status === 'ready' && !status.data.authenticator.on && status.data.passkeys.count === 0;
  const passkeyOnly = status.status === 'ready' && !status.data.authenticator.on && status.data.passkeys.count > 0;
  return (
    <section className="lt-review" aria-label={t('title')} data-testid="step-up-confirm">
      <h3 className="lt-sheet-title">{t('title')}</h3>
      {none && authenticator.setup ? (
        <AddAuthenticator adding={authenticator} />
      ) : none ? (
        <>
          <p className="lt-hint">{words.noFactor}</p>
          <Button tone="primary" disabled={disabled || adding} onClick={() => (authenticator.close(), void passkey.add())}>
            {passkey.busy ? t('passkeyWaiting') : passkey.label}
          </Button>
          <Button tone="secondary" disabled={disabled || adding} onClick={() => void authenticator.start()}>
            {authenticator.label}
          </Button>
          {addProblem ? (
            <p data-testid="failure" className="lt-refusal" role="alert">
              {addProblem}
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p className="lt-hint">{words.why}</p>
          {passkeyOnly ? null : (
            <form className="lt-review" onSubmit={withCode} noValidate>
              <Field
                label={words.code}
                hint={words.codeHint}
                name="step-up-code"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={6}
                value={code}
                disabled={busy !== null || disabled}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              <Button tone="primary" type="submit" disabled={busy !== null || disabled || code.length < 6}>
                {busy === 'code' ? t('checking') : t('confirm')}
              </Button>
            </form>
          )}
          <Button
            tone={passkeyOnly ? 'primary' : 'secondary'}
            disabled={busy !== null || disabled}
            onClick={() => void confirm({ passkey: true }, 'passkey')}
          >
            {busy === 'passkey' ? t('passkeyWaiting') : t('passkey')}
          </Button>
        </>
      )}
      {problem && (
        <p data-testid="failure" className="lt-refusal" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
