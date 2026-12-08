import { Button, Field } from '@intafaced/ui/lit';
import { stepUpCopy } from './step-up-copy';
import type { DestinationProof } from './destination-step-up';

/**
 * Inside the destination review: the authenticator code, or a passkey instead. The review's own button then confirms
 * and saves in one go. The code is the owner's to type each time: it is cleared after every try, right or wrong.
 */
export function DestinationConfirm({
  proof,
  onChange,
  hint,
}: {
  proof: DestinationProof;
  onChange: (proof: DestinationProof) => void;
  hint?: string;
}) {
  const { t } = stepUpCopy.useCopy();
  if (!('code' in proof))
    return (
      <div data-testid="form-stack">
        <p className="lt-hint">{t('suDestinationPasskey')}</p>
        <Button tone="quiet" onClick={() => onChange({ code: '' })}>
          {t('suOr')}
        </Button>
      </div>
    );
  return (
    <div data-testid="form-stack">
      <Field
        label={`${t('suCode')} *`}
        name="destination-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={proof.code}
        hint={hint ?? t('suWhyDestination')}
        onChange={(event) => onChange({ code: event.target.value.replace(/\D/g, '').slice(0, 6) })}
        data-security-sensitive="true"
      />
      <Button tone="quiet" onClick={() => onChange({ passkey: true })}>
        {t('suPasskey')}
      </Button>
    </div>
  );
}
