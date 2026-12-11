import { useRef } from 'react';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { Tag } from '@intafaced/ui/lit';
import { Failure, Loading } from './kit-parts';
import { securityChecklistCopy as copy } from './security-checklist-copy';
import { type FactorStatus } from './security-checklist';
import { ScamGuidesLink } from './CompromisedEntry';
import { IDENTITY_FACTOR_STATUS } from '@intafaced/contracts/identity-factor-status-procedures';

export function SecurityChecklist({ revision = 0 }: { revision?: number } = {}) {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const client = useRef({ api, version: 0 });
  if (client.current.api !== api) client.current = { api, version: client.current.version + 1 };
  const last = useRef<{ userId: string | null; data: FactorStatus } | null>(null);
  const { resource, reload } = useResource(
    (signal) => (userId ? api.call(IDENTITY_FACTOR_STATUS, undefined, { signal }) : Promise.resolve({ ok: true as const, data: null })),
    `security-checklist:${userId}:${client.current.version}:${revision}`,
  );
  if (resource.status === 'ready' && resource.data) last.current = { userId, data: resource.data };
  const shown = resource.status === 'ready' ? resource.data : last.current?.userId === userId ? last.current.data : null;
  if (resource.status === 'failed') return <Failure result={resource.failure} retry={reload} />;
  if (resource.status === 'loading' && !shown) return <Loading />;
  const status = shown;
  if (!status) return null;
  const hasSecondStep = status.checklist.some((item) => item.key === 'second_factor' && item.done);
  return (
    <section
      data-testid="security__checklist"

      aria-label={t('title')}
      lang={languageFor('title')}
    >
      <h2>{t('title')}</h2>
      <p>{t('body')}</p>
      <ScamGuidesLink />
      <ul className="lt-rows" data-testid="security__rows">
        {status.checklist.map((item) => {
          const more = detail(status, item.key, t);
          return (
            <li key={item.key} data-testid="security__row" data-done={item.done}>
              <div>
                <strong>{t(item.key)}</strong> <Tag>{item.done ? t('done') : t('pending')}</Tag>
                {more && <span className="lt-hint"> · {more}</span>}
                {!item.done && <p className="lt-hint">{t(`${item.key}Why`)}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      <h3>{hasSecondStep ? t('requiredTitle') : t('requiredTitleNoFactor')}</h3>
      {!hasSecondStep && <p className="lt-hint">{t('noFactorYet')}</p>}
      <ul className="lt-rows" data-testid="security__rows">
        {status.secondStepRequired.floor.map((action) => (
          <li key={action} data-testid="security__row">
            <span>{t(action)}</span> <Tag>{t('required')}</Tag>
          </li>
        ))}
      </ul>
      {status.secondStepRequired.policy === null && <p className="lt-hint">{t('policyUnset')}</p>}
    </section>
  );
}

function detail(status: FactorStatus, key: FactorStatus['checklist'][number]['key'], t: ReturnType<typeof copy.useCopy>['t']) {
  if (key === 'passkey' && status.passkeys.count > 0) return t('passkeyCount', { count: status.passkeys.count });
  if (key === 'authenticator' && status.authenticator.on && status.authenticator.label) return status.authenticator.label;
  if (key === 'recovery_codes' && status.authenticator.on) return t('codesLeft', { count: status.recoveryCodesLeft });
  return null;
}
