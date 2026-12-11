// The APP look of "Before you trade": what a person needs before taking an ad, read from svc-p2p's eligibility record.
import { Door, Panel, PLine, Row, Rows, StatusWord } from '@intafaced/ui/app';
import { useResource } from '../../../shared/resource';
import type { PersonalPayApi } from '../pay-api';
import { eligibilityReason } from '../personal/Eligibility';
import { eligibilityCopy } from '../personal/p2p-eligibility-copy';
import { AppState } from './parts';

const TONE = { met: 'done', not_met: 'waiting', unknown: 'plain' } as const;

export function Verification({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  const { t } = eligibilityCopy.useCopy();
  const eligibility = useResource((signal) => pay.eligibility(signal), `pay:p2p-eligibility:${userId}`);
  return (
    <Panel title={t('title')}>
      <div aria-label={t('title')} role="region" data-testid="p2p-eligibility">
        <AppState resource={eligibility.resource} retry={eligibility.reload}>
          {(data) => (
            <>
              <PLine>
                <span data-testid={data.canTake ? undefined : 'failure'} role="status">
                  {data.canTake ? t('allMet') : t('someUnmet')}
                </span>
              </PLine>
              <Rows>
                {data.checks.map((check) => (
                  <li key={check.id} data-check={check.id} data-state={check.state}>
                    <Row
                      size="two"
                      name={t(`check_${check.id}` as const)}
                      sub={eligibilityReason(t, check)}
                      trailing={
                        <span className="app-row__end">
                          <StatusWord tone={TONE[check.state]}>{t(`state_${check.state}` as const)}</StatusWord>
                          {check.state === 'not_met' && check.fix ? (
                            <Door href={check.fix}>{check.id === 'verification' ? t('fix_verification') : t('fix_contact')}</Door>
                          ) : null}
                        </span>
                      }
                    />
                  </li>
                ))}
              </Rows>
            </>
          )}
        </AppState>
      </div>
    </Panel>
  );
}
