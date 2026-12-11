import { useResource } from '../../../../shared/resource';
import type { PortalApi } from '../api';
import { MoneyLines } from '../volt/parts';
import { dateRange } from '../ui/FilterRow';
import { portalCopy } from './copy';
import { refundsIssuedTotals } from './model';

export type RefundsWindow = 'today' | '7d' | '30d';

export function RefundsIssuedValue({ portal, merchantId, when }: { portal: PortalApi; merchantId: string; when: RefundsWindow }) {
  const { t } = portalCopy.useCopy();
  const range = dateRange(when, Date.now());
  const read = useResource(
    (signal) => portal.refundsIssued(merchantId, range, signal),
    `portal:refunds-issued:${merchantId}:${when}:${range.from ?? ''}`,
  );
  if (read.resource.status === 'loading') return <span>…</span>;
  if (read.resource.status === 'failed')
    return (
      <>
        <span>—</span>
        <small className="lt-hint"> {t('refundsIssuedFailed')}</small>
      </>
    );
  const { rows, complete } = read.resource.data;
  const totals = refundsIssuedTotals(rows);
  if (totals.length === 0) return <span>{t('refundsIssuedNone')}</span>;
  return (
    <>
      <MoneyLines items={totals} />
      {!complete && <small className="lt-hint"> {t('refundsIssuedPartial')}</small>}
    </>
  );
}
