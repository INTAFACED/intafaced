import { Pick } from '../desk/DevDesk';
import { deskCopy } from '../desk/desk-copy';
import { DocPage, GoLink } from '../DocPage';
import { categoryKey, errorClassCopy, severityKey } from './error-class-copy';
import { TRADE_ERROR_CATALOGUE } from '@intafaced/contracts/trade-errors';
import { tradeErrorsCopy, causeKey, fixKey } from './trade-errors-copy';

const FIRST = TRADE_ERROR_CATALOGUE[0]?.anchor;

function TradeErrorsCatalogue() {
  const { t } = tradeErrorsCopy.useCopy();
  const cls = errorClassCopy.useCopy();
  const { t: desk } = deskCopy.useCopy();
  return (
    <>
      <section aria-labelledby="dev-trade-errors">
        <h2 id="dev-trade-errors">{t('tableTitle')}</h2>
        <div>
          <table className="lt-table" data-testid="trade-errors-catalogue">
            <thead>
              <tr>
                <th scope="col">{t('colCode')}</th>
                <th scope="col">{t('colStatus')}</th>
                <th scope="col">{t('colDetail')}</th>
                <th scope="col">{cls.t('colSeverity')}</th>
                <th scope="col">{cls.t('colCategory')}</th>
                <th scope="col">{t('colCause')}</th>
                <th scope="col">{t('colFix')}</th>
              </tr>
            </thead>
            <tbody>
              {TRADE_ERROR_CATALOGUE.map((entry) => (
                <tr
                  key={entry.anchor}
                  id={entry.anchor}
                  data-cause={entry.cause}
                  data-code={entry.intafacedCode}
                  data-severity={entry.severity}
                  data-category={entry.category}
                >
                  <th scope="row">
                    <Pick id={entry.anchor} fallback={entry.anchor === FIRST} label={desk('showError')}>
                      <code>{entry.code}</code>
                    </Pick>
                  </th>
                  <td>{entry.status}</td>
                  <td>
                    <code>{entry.intafacedCode}</code>
                  </td>
                  <td>{cls.t(severityKey(entry.severity))}</td>
                  <td>{cls.t(categoryKey(entry.category))}</td>
                  <td>{t(causeKey(entry.cause))}</td>
                  <td>{t(fixKey(entry.cause))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <GoLink href="/developers/errors/auth">{t('authLink')}</GoLink>
    </>
  );
}

export function ErrorsPage({ title }: { title: string }) {
  const { t } = tradeErrorsCopy.useCopy();
  return (
    <DocPage id="errors" title={title} lead={t('lead')}>
      <TradeErrorsCatalogue />
    </DocPage>
  );
}
