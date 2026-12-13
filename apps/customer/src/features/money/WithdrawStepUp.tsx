import type { ApiResult } from '../../shared/api';
import { Button, Dialog, Field } from '../../shared/ui';
import { useWithdrawStepUp } from './use-withdraw-step-up';
import { withdrawStepUpCopy } from './withdraw-step-up-copy';

export function WithdrawStepUp({
  why,
  run,
  onDone,
  onCancel,
}: {
  why?: string;
  run: (token: string) => Promise<ApiResult<unknown>>;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = withdrawStepUpCopy.useCopy();
  const { code, setCode, busy, problem, withPasskey, withCode } = useWithdrawStepUp({ run, onDone });
  return (
    <Dialog
      title={t('title')}
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <div className="lt-stack">
        <p className="lt-muted">{why ?? t('why')}</p>
        <Button variant="secondary" disabled={busy !== null} onClick={withPasskey}>
          {busy === 'passkey' ? t('passkeyWaiting') : t('passkey')}
        </Button>
        <p className="lt-muted">{t('or')}</p>
        <form className="lt-stack" onSubmit={withCode} noValidate>
          <Field
            label={t('code')}
            hint={t('codeHint')}
            name="withdraw-stepup-code"
            autoComplete="one-time-code"
            maxLength={11}
            value={code}
            disabled={busy !== null}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button type="submit" variant="primary" disabled={busy !== null || code.length < 6}>
            {busy === 'code' ? t('checking') : t('confirm')}
          </Button>
        </form>
        {problem && (
          <p data-testid="failure" className="lt-refusal" role="alert">
            {problem}
          </p>
        )}
        <Button variant="ghost" disabled={busy !== null} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </Dialog>
  );
}
