import { useResource } from '../../shared/resource';
import { ReadView } from '../../shared/record/record-parts';
import { useApi } from '../session';
import { usageCopy } from './usage-copy';
import { limitsCopy } from './limits-copy';
import { limitText, readTime } from './limit-words';
import { limitWords } from './LimitsRoom';
import { QUANT_QUOTA_GET } from '@intafaced/contracts/quant-quota-procedures';

export function UsagePanel({ revision }: { revision: number }) {
  const api = useApi();
  const { t, requestedLocale } = usageCopy.useCopy();
  const limits = limitsCopy.useCopy();
  const words = limitWords(limits.t);
  const amount = (resource: string, value: string) => limitText(value, resource === 'storage' ? 'bytes' : 'count', words);
  const usage = useResource((signal) => api.call(QUANT_QUOTA_GET, undefined, { signal }), `quant-usage:${revision}`);
  return (
    <section>
      <h2>{t('title')}</h2>
      <section data-testid="quant-usage" aria-label={t('title')}>
        <p className="lt-hint">{t('intro')}</p>
        <ReadView resource={usage.resource} retry={usage.reload}>
          {(data) => (
            <>
              {data.profile ? (
                <p data-testid="quant-usage-plan" data-profile={data.profile} data-source={data.source ?? ''}>
                  {t('plan', { profile: data.profile })}
                </p>
              ) : (
                <p data-testid="quant-usage-plan" data-profile="" role="status">
                  {t('planUnset')}
                </p>
              )}
              <div>
                <table className="lt-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('resource')}</th>
                      <th scope="col" data-align="end">
                        {t('used')}
                      </th>
                      <th scope="col" data-align="end">
                        {t('limit')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.resources.map((row) => (
                      <tr key={row.resource} data-resource={row.resource} data-used={row.used} data-limit={row.limit ?? ''}>
                        <th scope="row">{t(row.resource)}</th>
                        <td data-align="end">{amount(row.resource, row.used)}</td>
                        <td data-align="end">{row.limit === null ? t('notSet') : amount(row.resource, row.limit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="lt-hint">{t('asOf', { at: readTime(data.asOf, requestedLocale) })}</p>
              <a className="lt-link" href="/quant/limits" data-testid="quant-usage-limits-link">
                {limits.t('openLimits')}
              </a>
            </>
          )}
        </ReadView>
      </section>
    </section>
  );
}
