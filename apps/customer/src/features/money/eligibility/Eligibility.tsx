import { useState } from 'react';
import { BANK_ELIGIBILITY_GET } from '@intafaced/contracts/bank-eligibility-procedures';
import { Button, Field } from '@intafaced/ui/lit';
import { refusalCopy } from '../../../data';
import type { Resource } from '../../../shared/resource';
import { useBankRecord } from '../components';
import type { Eligibility } from '../contracts';
import { accountDetailsCopy } from '../account-details-copy';
import { Failure, Loading, Panel } from '../bank-settings/parts';

function EligibilityView({ data }: { data: Eligibility }) {
  const { t } = accountDetailsCopy.useCopy();
  const { rules, verdict } = data;
  const verdictKey = { open: 'verdictOpen', restricted: 'verdictRestricted', blocked: 'verdictBlocked' } as const;
  return (
    <div data-testid="eligibility">
      <dl>
        <div>
          <dt>{t('countries')}</dt>
          <dd lang="und">{rules.countries.join(', ')}</dd>
        </div>
        <div>
          <dt>{t('entityTypes')}</dt>
          <dd lang="und">{rules.entityTypes.join(', ')}</dd>
        </div>
      </dl>
      <h3>{t('productLimits')}</h3>
      {rules.productRestrictions.length === 0 ? (
        <p className="lt-hint">{t('noProductLimits')}</p>
      ) : (
        <ul>
          {rules.productRestrictions.map((entry) => (
            <li key={`${entry.product}:${entry.restriction}`} lang="und">
              <strong>{entry.product}</strong>: {entry.restriction}
            </li>
          ))}
        </ul>
      )}
      {verdict && (
        <div role="status" data-testid="eligibility-verdict">
          <strong>{t(verdictKey[verdict.status], { region: verdict.region })}</strong>
          <p>{verdict.listed ? t('verdictListed') : t('verdictNotListed')}</p>
          {verdict.notes && <p lang="und">{verdict.notes}</p>}
          {verdict.status !== 'blocked' && <p>{t('verdictTier', { tier: verdict.minTier })}</p>}
        </div>
      )}
    </div>
  );
}

function EligibilityBody({ resource, reload }: { resource: Resource<Eligibility>; reload: () => void }) {
  if (resource.status === 'loading') return <Loading />;
  if (resource.status === 'failed' && resource.failure.code === 'bank.eligibility_unset')
    return (
      <p role="status" data-testid="eligibility-unset" data-code={resource.failure.code}>
        {refusalCopy(resource.failure.code).body}
      </p>
    );
  if (resource.status === 'failed') return <Failure result={resource.failure} retry={reload} />;
  return <EligibilityView data={resource.data} />;
}

const isRegion = (value: string) => /^[A-Za-z]{2}$/.test(value.trim());

export function EligibilityStatement() {
  const { t } = accountDetailsCopy.useCopy();
  const [typed, setTyped] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const read = useBankRecord(BANK_ELIGIBILITY_GET, asked === null ? undefined : { region: asked });
  return (
    <Panel title={t('eligibilityTitle')} lead={t('eligibilityLead')} level={3}>
      <EligibilityBody resource={read.resource} reload={read.reload} />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (isRegion(typed)) setAsked(typed.trim().toUpperCase());
        }}
        noValidate
      >
        <Field
          label={t('checkRegion')}
          hint={t('regionHint')}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          maxLength={2}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
        <Button type="submit" tone="secondary" disabled={!isRegion(typed)}>
          {t('regionCheck')}
        </Button>
      </form>
    </Panel>
  );
}
