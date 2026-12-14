import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { hostDispatchCopy as copy } from './host-dispatch-copy';
import { hostDispatchOnce, type HostDispatchView } from './host-dispatch';
import { usePreferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';

export function HostDispatch() {
  const { t } = copy.useCopy();
  const { timeZone } = usePreferences();
  const { resource } = useResource(
    (): Promise<ApiResult<HostDispatchView>> => hostDispatchOnce().then((data) => ({ ok: true, data })),
    'host-dispatch',
  );
  const view = resource.status === 'ready' ? resource.data : null;
  return (
    <section className="app-panel" data-testid="host-dispatch" aria-labelledby="host-dispatch-title">
      <div className="app-panel__head">
        <h2 className="app-head" id="host-dispatch-title">
          {t('title')}
          {view?.test && (
            <>
              {' '}
              <span className="app-tag app-tag--test" data-testid="host-dispatch-test" data-status="test">
                {t('TEST')}
              </span>
            </>
          )}
        </h2>
      </div>
      <div className="app-panel__body">
        {!view ? (
          <p className="app-label app-t2">{t('checking')}</p>
        ) : (
          <>
            {view.test && (
              <p className="app-label app-t2" role="status">
                {t('testHosts')}
              </p>
            )}
            {view.source !== 'receipt' && (
              <p className="app-label app-t2" role="status">
                {t(view.source)}
              </p>
            )}
            {view.everyHost && (
              <p role="status" data-result={view.everyHost}>
                {t('everyHost')}
              </p>
            )}
            <ul className="app-rows">
              {view.rows.map((row) => (
                <li key={row.role} data-testid={`host-dispatch-${row.role}`} data-result={row.result}>
                  <span>{t(row.role)}</span>{' '}
                  <span lang="zxx" className="app-label app-t2">
                    {row.host ?? t('notNamed')}
                  </span>{' '}
                  <strong>{row.result === 'served' ? t('served') : t('notServed')}</strong>
                </li>
              ))}
            </ul>
            {view.checkedAt && (
              <p className="app-label app-t2">
                {t('checkedAt')} <span lang="zxx">{stamp(view.checkedAt, timeZone)}</span>
              </p>
            )}
            {view.lastGood && (
              <p className="app-label app-t2">
                {t('lastGood', {
                  at: stamp(view.lastGood.checkedAt, timeZone),
                  since: stamp(view.lastGood.staleSince ?? view.checkedAt ?? view.lastGood.checkedAt, timeZone),
                })}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
