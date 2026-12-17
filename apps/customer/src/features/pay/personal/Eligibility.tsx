import { StatusChip } from '@intafaced/ui/lit/templates';
import { useResource } from '../../../shared/resource';
import { PaySection, PayState } from '../volt/parts';
import type { PersonalPayApi } from '../pay-api';
import type { P2P_ACCESS_ELIGIBILITY } from '@intafaced/contracts/p2p-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { eligibilityCopy } from './p2p-eligibility-copy';

type CopyT = ReturnType<typeof eligibilityCopy.useCopy>['t'];
type Check = ProcedureOutput<typeof P2P_ACCESS_ELIGIBILITY>['checks'][number];

const MET_LOOK = 'lt-hint';
const UNMET_LOOK = 'lt-refusal';

export function eligibilityReason(t: CopyT, check: Check): string {
  const { id, state, reason } = check;
  if (id === 'verification') {
    if (state === 'met') return t('reason_verified', { tier: reason.replace(/^tier\./, '') });
    if (reason === 'denied.kyc_required') return t('reason_kyc');
    return t('reason_region_first');
  }
  if (id === 'contact') {
    if (state === 'met') return t('reason_contact_ok');
    return reason === 'p2p.contact_required' ? t('reason_contact_needed') : t('reason_contact_unknown');
  }
  if (id === 'jurisdiction') {
    if (state === 'met') return t('reason_region_ok');
    if (reason.startsWith('denied.screening')) return t('reason_screening');
    if (reason.startsWith('denied.region')) return t('reason_region_blocked');
    return t('reason_other');
  }
  if (id === 'deposit') return t('reason_deposit');
  return t('reason_other');
}

export function StaySafe() {
  const { t } = eligibilityCopy.useCopy();
  return (
    <details>
      <summary className="app-link">{t('safeTitle')}</summary>
      <div className="app-p2p-safe" role="region" aria-label={t('safeTitle')} data-testid="p2p-stay-safe">
        <p>{t('safeIntro')}</p>
        <ul>
          <li>{t('safeRole')}</li>
          <li>{t('safeOutside')}</li>
          <li>{t('safeProhibited')}</li>
          <li>{t('safeFakeReceipt')}</li>
          <li>{t('safePhishing')}</li>
          <li>{t('safeMiddle')}</li>
          <li>{t('safePressure')}</li>
          <li>{t('safeCancelAfterPay')}</li>
        </ul>
      </div>
    </details>
  );
}

export function P2PEligibilityPanel({ pay, userId, compact = false }: { pay: PersonalPayApi; userId: string | null; compact?: boolean }) {
  const { t } = eligibilityCopy.useCopy();
  const eligibility = useResource((signal) => pay.eligibility(signal), `pay:p2p-eligibility:${userId}`);
  if (compact && eligibility.resource.status === 'ready' && eligibility.resource.data.canTake) return null;
  return (
    <PaySection title={t('title')} description={compact ? undefined : t('intro')}>
      <div aria-label={t('title')} role="region" data-testid="p2p-eligibility">
        <PayState resource={eligibility.resource} retry={eligibility.reload}>
          {(data) => (
            <>
              <p data-testid={data.canTake ? undefined : 'failure'} className={data.canTake ? MET_LOOK : UNMET_LOOK} role="status">
                {data.canTake ? t('allMet') : t('someUnmet')}
              </p>
              <ul>
                {data.checks
                  .filter((check) => !compact || check.state !== 'met')
                  .map((check) => (
                    <li key={check.id} data-check={check.id} data-state={check.state}>
                      <strong>{t(`check_${check.id}` as const)}</strong>{' '}
                      <StatusChip
                        status={check.state === 'met' ? 'done' : check.state === 'not_met' ? 'failed' : 'pending'}
                        label={t(`state_${check.state}` as const)}
                      />
                      <p className="lt-hint">{eligibilityReason(t, check)}</p>
                      {check.state === 'not_met' && check.fix ? (
                        <a className="lt-link" href={check.fix}>
                          {check.id === 'verification' ? t('fix_verification') : t('fix_contact')}
                        </a>
                      ) : null}
                    </li>
                  ))}
              </ul>
            </>
          )}
        </PayState>
      </div>
    </PaySection>
  );
}
