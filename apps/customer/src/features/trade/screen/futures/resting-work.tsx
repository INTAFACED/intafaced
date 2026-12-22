import { useState, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../../shared/money';
import { reloadVenueReads, useVenueRead } from '../../venue/shared-read';
import { venueCopy } from '../../venue/venue-copy';
import { OutcomeLine, reloadVenueAccount, useVenueActions, useVenueApi } from '../../venue/VenueKit';
import type { VenueOrder, VenueUp } from '../../venue-api';
import { VenueEditOrder } from '../desk/VenueOrderChanges';
import { useRowsMarket } from '../perps/panel-market';
import { useCancelOne } from './cancel-one';
import { chartOrderMenuCopy } from './chart-orders-copy';
import { useBalance } from './desk-view';
import './resting-work.css';

const MARKETS_MS = 60_000;

export const restsOnVenue = (order: VenueOrder): boolean =>
  Boolean(order.venueClientOrderId) && (order.status === 'open' || order.status === 'partially_filled');

export interface RestingWork {
  readonly keysOf: (order: VenueOrder) => ReactNode;
  readonly foot: ReactNode;
}

export function WorkResting({ owner, status, children }: { owner: string; status: VenueUp; children: (work: RestingWork) => ReactNode }) {
  const v = venueCopy.useCopy().t;
  const { t } = chartOrderMenuCopy.useCopy();
  const shown = useBalance();
  const venue = useVenueApi();
  const { run } = useVenueActions(owner);
  const here = useRowsMarket()?.symbol;
  const markets = useVenueRead((signal) => venue.markets(signal), 'venue-markets', MARKETS_MS).data?.value ?? [];
  const [editing, setEditing] = useState<VenueOrder | null>(null);
  const reload = () => {
    reloadVenueAccount(owner, { positions: true });
    reloadVenueReads(`venue-recent-orders:${owner}`, ...(here ? [`venue-recent-orders:${owner}:${here}`] : []));
  };
  const one = useCancelOne({ owner, markets, status, run, onDone: reload });
  const keysOf = (order: VenueOrder) => {
    if (!restsOnVenue(order)) return null;
    const named = t('Order title', {
      side: t(order.side === 'buy' ? 'Buy' : 'Sell'),
      size: shown(displayAmount(order.remaining)),
      base: order.symbol,
      price: shown(displayAmount(order.trigger?.price ?? order.price)),
    });
    return (
      <>
        <Button tone="secondary" size="sm" aria-label={t('Change named', { order: named })} onClick={() => setEditing(order)}>
          {v('Edit')}
        </Button>
        <Button
          tone="secondary"
          size="sm"
          aria-label={t('Cancel named', { order: named })}
          disabled={one.going?.venueClientOrderId === order.venueClientOrderId}
          onClick={() => one.cancel(order)}
        >
          {v('Cancel')}
        </Button>
      </>
    );
  };
  return (
    <>
      {children({
        keysOf,
        foot: (
          <>
            {one.review}
            <div className="pd-resting-answer">
              <OutcomeLine result={one.last?.answer ?? null} owner={owner} onSession={one.again} />
            </div>
            {editing ? (
              <VenueEditOrder
                key={editing.venueClientOrderId ?? ''}
                order={editing}
                market={markets.find((m) => m.symbol === editing.symbol) ?? null}
                status={status}
                owner={owner}
                run={run}
                onDone={reload}
                onClose={() => setEditing(null)}
              />
            ) : null}
          </>
        ),
      })}
    </>
  );
}
