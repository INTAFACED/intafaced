import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import { deskName } from '../../venue/desk-name';
import type { VenueOrder } from '../../venue-api';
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
  onCancel: OnCancel;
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
          <CancelThose ids={ids} onCancel={onCancel} />
        </span>
      </dd>
    </div>
  );
}

type OnCancel = ((ids: readonly string[]) => void) | null;
function CancelThose({ ids, onCancel }: { ids: readonly string[] | null; onCancel: OnCancel }) {
  const { t } = honestLinesCopy.useCopy();
  if (!ids || !onCancel) return null;
  return (
    <Button tone="bare" className="lt-link" onClick={() => onCancel(ids)}>
      {t('Cancel those')}
    </Button>
  );
}

/** The same row where positions are closed: the orders that stay, and can open one again. `orders` is null when they can't be read. */
export function OrdersThatStay({ orders, coins, onCancel }: { orders: readonly VenueOrder[] | null; coins: string; onCancel: OnCancel }) {
  const { t } = honestLinesCopy.useCopy();
  if (orders?.length === 0) return null;
  const ids = orders?.flatMap((order) => order.venueClientOrderId ?? []) ?? [];
  return (
    <dl className="lt-kv">
      <div>
        <dt>{t('Already waiting')}</dt>
        <dd className="lt-num" data-line="waiting-orders" data-unread={orders === null || undefined}>
          <span>
            {orders === null ? t('Open orders unread') : t('Waiting stays', { count: orders.length, coins })}{' '}
            <CancelThose ids={ids.length > 0 && ids.length === orders?.length ? ids : null} onCancel={onCancel} />
          </span>
        </dd>
      </div>
    </dl>
  );
}
