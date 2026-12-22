import { useProduct } from '../../../shared/product';
import { Pick } from '../desk/DevDesk';
import { categoryKey, errorClassCopy, severityKey } from './error-class-copy';
import { AUTH_ERROR_CATALOGUE } from '@intafaced/contracts/auth-errors';
import { authErrorsCopy, causeKey, fixKey } from './auth-errors-copy';
import { DocTable } from '../DocTable';

const FIRST = AUTH_ERROR_CATALOGUE[0]?.anchor;

export function AuthErrorsCatalogue({ level = 2 }: { level?: 2 | 3 } = {}) {
  const Heading = `h${level}` as const;
  const { t } = authErrorsCopy.useCopy();
  const cls = errorClassCopy.useCopy();
  const stack = useProduct() === 'phone' ? 'always' : undefined;
  return (
    <>
      <p>{t('lead')}</p>
      <section aria-labelledby="dev-auth-errors">
        <Heading id="dev-auth-errors">{t('tableTitle')}</Heading>
        <DocTable data-stack={stack} data-testid="auth-errors-catalogue">
          <thead>
            <tr>
              <th scope="col">{t('colCode')}</th>
              <th scope="col">{t('colStatus')}</th>
              <th scope="col" data-col="wide">
                {t('colDetail')}
              </th>
              <th scope="col" data-col="wide">
                {cls.t('colSeverity')}
              </th>
              <th scope="col" data-col="wide">
                {cls.t('colCategory')}
              </th>
              <th scope="col">{t('colCause')}</th>
              <th scope="col" data-col="spare">
                {t('colFix')}
              </th>
            </tr>
          </thead>
          <tbody>
            {AUTH_ERROR_CATALOGUE.map((entry) => (
              <tr
                key={entry.anchor}
                id={entry.anchor}
                data-cause={entry.cause}
                data-code={entry.code}
                data-severity={entry.severity}
                data-category={entry.category}
              >
                <th scope="row">
                  <Pick id={entry.anchor} fallback={entry.anchor === FIRST}>
                    <code>{entry.code}</code>
                  </Pick>
                </th>
                <td data-label={t('colStatus')}>{entry.status}</td>
                <td data-label={t('colDetail')} data-col="wide">
                  {entry.intafacedCode ? <code>{entry.intafacedCode}</code> : t('noDetail')}
                </td>
                <td data-label={cls.t('colSeverity')} data-col="wide">
                  {cls.t(severityKey(entry.severity))}
                </td>
                <td data-label={cls.t('colCategory')} data-col="wide">
                  {cls.t(categoryKey(entry.category))}
                </td>
                <td data-label={t('colCause')}>
                  {t(causeKey(entry.cause))}
                  {entry.answeredBy === 'trade' ? <small> {t('answeredByTrade')}</small> : null}
                </td>
                <td data-label={t('colFix')} data-col="spare">
                  {entry.cause === 'scope' ? (
                    <a className="lt-link" href="/developers/permissions">
                      {t(fixKey(entry.cause))}
                    </a>
                  ) : (
                    t(fixKey(entry.cause))
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </DocTable>
      </section>
    </>
  );
}
