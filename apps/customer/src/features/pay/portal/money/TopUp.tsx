// volt-room: /pay/money/top-up
// volt-room: portal:money-top-up
import { useId, useState } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { useResource, type Resource } from '../../../../shared/resource';
import { codeOf } from '../refusal';
import type { PortalApi } from '../api';
import { FlowRoom } from '../volt/FlowRoom';
import { Failure, Loading, Section } from '../volt/parts';
import { TestBanner } from './kit-parts';
import { mc } from './copy';
import { TOP_UP_OFF } from './refusals';

export function TopUpRoom({ portal }: { portal: PortalApi }) {
  return <FlowRoom need="payments.read">{({ merchantId }) => <TopUp portal={portal} merchantId={merchantId} />}</FlowRoom>;
}

function TopUp({ portal, merchantId }: { portal: PortalApi; merchantId: string }) {
  const options = useResource((s) => portal.topUpOptions(merchantId, s), `money:top-up:${merchantId}`);
  return <TopUpView resource={options.resource} retry={options.reload} />;
}

export function TopUpView({ resource: r, retry }: { resource: Resource<unknown>; retry: () => void }) {
  const { t } = mc.useCopy();
  const whyId = useId();
  const [amount, setAmount] = useState('');
  const off = r.status !== 'ready';
  const why = r.status === 'ready' ? null : r.status === 'failed' && codeOf(r.failure) === TOP_UP_OFF ? t('tuOffWhy') : t('tuOffPending');
  return (
    <div className="lt-stack">
      <TestBanner />
      <Section title={t('tuFormTitle')} description={t('tuFormBody')}>
        {r.status === 'loading' ? <Loading rows={2} /> : r.status === 'failed' ? <Failure result={r.failure} retry={retry} /> : null}
        <form data-testid="form-stack" className="lt-stack" noValidate onSubmit={(e) => e.preventDefault()}>
          <Field
            label={t('tuAmount')}
            hint={t('tuAmountHint')}
            inputMode="decimal"
            autoComplete="off"
            value={off ? '' : amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={off}
          />
          <div className="lt-actions">
            <Button type="submit" tone="primary" disabled={off} aria-describedby={why ? whyId : undefined}>
              {t('tuRequest')}
            </Button>
          </div>
          {why && (
            <p id={whyId} className="lt-hint" role="note">
              {why}
            </p>
          )}
        </form>
      </Section>
    </div>
  );
}
