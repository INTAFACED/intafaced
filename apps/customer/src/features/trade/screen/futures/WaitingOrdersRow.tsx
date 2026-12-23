import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import { deskName } from '../../venue/desk-name';
import type { VenueAccount } from '../../venue/VenueKit';
import { honestLinesCopy } from './honest-lines-copy';
import { alreadyWaiting, opensOf, type AskedOrder } from './waiting-orders';
import './waiting-orders.css';

/** The orders that already wait to open more the way this one does. They are cancelled in the same window as everywhere, where they are named and confirmed. */
export function WaitingOrdersRow({
  asked,
  asset,
  account,
  onCancel,
}: {
  asked: AskedOrder;
  asset: string;
  account: Pick<VenueAccount, 'positions' | 'openOrders'>;
  onCancel: ((ids: readonly string[]) => void) | null;
}) {
  const { t } = honestLinesCopy.useCopy();
  const positions = account.positions.data?.value ?? null;
  const { data, failure } = account.openOrders;
  if (data === null) {
    if (failure === null || opensOf(asked, positions) === 0n) return null;
    return (
      <div>
        <dt>{t('Already waiting')}</dt>
        <dd data-line="waiting-orders" data-unread="">
          {t('Open orders unread')}
        </dd>
      </div>
    );
  }
  const found = alreadyWaiting(asked, data.value, positions);
  if (found === null) return null;
  const { waiting, total, ids } = found;
  const named = { waiting: displayAmount(waiting), base: deskName(asset) };
  return (
    <div>
      <dt>{t('Already waiting')}</dt>
      <dd className="lt-num" data-line="waiting-orders" data-waiting={waiting} data-total={total ?? undefined}>
        <span>
          {total === null ? t('Waiting size', named) : t('Waiting size of', { ...named, total: displayAmount(total) })}{' '}
          {ids && onCancel ? (
            <Button tone="bare" className="lt-link" onClick={() => onCancel(ids)}>
              {t('Cancel those')}
            </Button>
          ) : null}
        </span>
      </dd>
    </div>
  );
}
