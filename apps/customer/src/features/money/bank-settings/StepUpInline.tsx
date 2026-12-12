import { Button, Field } from '@intafaced/ui/lit';
import type { StepUpBegin } from '../../account';
import { useStepUpConfirm, type StepUpWords } from '../StepUpConfirm';
import { withdrawStepUpCopy } from '../withdraw-step-up-copy';
import { Loading } from './parts';

type StepUpInlineProps = { request: () => StepUpBegin; disabled: boolean } & (
  | { needsFactor: true; words: Omit<StepUpWords, 'sendWithout'>; onApproved: (stepUpApprovalId: string) => void }
  | { needsFactor?: false; words: StepUpWords; onApproved: (stepUpApprovalId: string | null) => void }
);

export function StepUpInline(props: StepUpInlineProps) {
  const { request, words, disabled, onApproved } = props;
  const { t } = withdrawStepUpCopy.useCopy();
  const { factors: status, code, setCode, busy, problem, confirm, withCode } = useStepUpConfirm({ request, words, disabled, onApproved });
  if (status.status === 'loading') return <Loading label={t('checking')} />;
  const none = status.status === 'ready' && !status.data.authenticator.on && status.data.passkeys.count === 0;
  return (
    <section aria-label={t('title')} data-testid="step-up-confirm">
      <h3>{t('title')}</h3>
      {none ? (
        <>
          <p className="lt-hint">{words.noFactor}</p>
          {props.needsFactor ? null : (
            <Button tone="primary" disabled={disabled} onClick={() => props.onApproved(null)}>
              {props.words.sendWithout}
            </Button>
          )}
        </>
      ) : (
        <>
          <p className="lt-hint">{words.why}</p>
          <form onSubmit={withCode} noValidate>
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
          <Button tone="secondary" disabled={busy !== null || disabled} onClick={() => void confirm({ passkey: true }, 'passkey')}>
            {busy === 'passkey' ? t('passkeyWaiting') : t('passkey')}
          </Button>
        </>
      )}
      {problem && (
        <p data-testid="failure" className="lt-refusal-body" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
