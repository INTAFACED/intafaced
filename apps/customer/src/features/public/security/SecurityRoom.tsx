import { useMemo } from 'react';
import { ReadingTemplate, type RoomState } from '@intafaced/ui/lit/templates';
import { useDataEnv, useSource } from '../../../data/hooks';
import { refusalCopy } from '../../../data';
import type { Loadable } from '../../../data/types';
import { SECURITY_PAGE_OFF, securityPageFetcher, type SecurityPage } from './security-data';
import { securityCopy } from './security-copy';

const whenUtc = (instant: string) => `${instant.slice(0, 16).replace('T', ' ')} UTC`;

/**
 * /security: public, signed in or not, on the reading template. Lists the post-quantum protections svc-notify
 * answers, which are only those whose live check passes now; a protection whose check is red, stale or missing is not
 * on the page at all. While the page is off (its public text not yet approved) it says it is not published.
 */
export function SecurityRoom() {
  const env = useDataEnv();
  const source = useMemo(
    () => env.poller.source<SecurityPage>('public-security', securityPageFetcher(env.api), { intervalMs: 60_000 }),
    [env],
  );
  return <SecurityView load={useSource(source)} />;
}

export function SecurityView({ load }: { load: Loadable<SecurityPage> }) {
  const { t } = securityCopy.useCopy();
  const protections = load.status === 'ready' ? load.data.protections : [];

  let state: RoomState;
  if (load.status === 'loading') state = { kind: 'loading' };
  else if (load.status === 'refused' && load.code === SECURITY_PAGE_OFF)
    state = { kind: 'empty', title: t('offTitle'), body: t('offBody') };
  else if (load.status === 'refused') {
    const words = refusalCopy(load.code);
    state = { kind: 'refused', refusal: { variant: 'refused', title: words.title, body: words.body ?? '', reference: load.code } };
  } else if (load.status === 'error' || load.status === 'empty') {
    state = {
      kind: 'refused',
      refusal: {
        variant: 'unreachable',
        title: t('unreachableTitle'),
        body: t('unreachableBody'),
        action: { label: t('retry'), href: '/security' },
      },
    };
  } else if (protections.length === 0) state = { kind: 'empty', title: t('noneTitle'), body: t('noneBody') };
  else state = { kind: 'ready' };

  const off = load.status === 'refused' && load.code === SECURITY_PAGE_OFF;
  return (
    <div data-room="security" data-published={off ? 'false' : 'true'}>
      <ReadingTemplate
        title={t('title')}
        description={off ? undefined : t('lead')}
        state={state}
        body={
          protections.length > 0 ? (
            <section className="lt-stack" aria-labelledby="security-protections" data-testid="security-protections">
              <h2 id="security-protections">{t('protectionsTitle')}</h2>
              <ul className="lt-stack">
                {protections.map((p) => (
                  <li key={p.id} data-protection={p.id}>
                    <p>{t(p.id)}</p>
                    {p.id === 'pq-account-withdrawal' ? <p className="lt-hint">{t('testnetUntilAudited')}</p> : null}
                    <p className="lt-hint">
                      <time dateTime={p.checkedAt}>{t('checkedAt', { at: whenUtc(p.checkedAt) })}</time>
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null
        }
      />
    </div>
  );
}
