import { useState, type ReactNode } from 'react';
import { usePolled } from '../../protocol';
import type { VenueBestPrices, VenueUp } from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { WalletBar, useVenueAccount, useVenueApi, word } from '../venue/VenueKit';
import { venueCopy } from '../venue/venue-copy';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { recordsCopy } from '../screen/records/records-copy';
import { VenueOrdersPanel, type OrdersLayout } from './VenueOrders';
import { useVenueOrdersTitle } from './venue-orders-address';
import { filledOf, waitingOf } from './orders-records-math';
import { OrdersSideIdle, OrdersStrip } from './OrdersPanes';
import { UnownedPanes, UnownedStrip } from '../screen/records/RecordsUnowned';
import { ordersRecordsCopy } from './orders-records-copy';

export default function OrdersRecords({ path, order, off }: { path: string; order: string | null; off: ReactNode }) {
  const title = useVenueOrdersTitle(path);
  return (
    <VenueRecords room="orders" off={off}>
      {({ owner, status }) => <Owned path={path} order={order} owner={owner} status={status} title={title} />}
    </VenueRecords>
  );
}

function useBestPrices(symbols: readonly string[]): Map<string, VenueBestPrices> | null {
  const venue = useVenueApi();
  const list = [...new Set(symbols)].sort();
  const read = usePolled<VenueBestPrices[]>(
    async (signal) => {
      const all = await Promise.all(list.map((symbol) => venue.bestPrices(symbol, signal)));
      return { ok: true, data: all.flatMap((r) => (r.ok ? [r.data.value] : [])) };
    },
    `records-best:${list.join(',')}`,
    VENUE_POLL_MS,
  );
  return read.data === null ? null : new Map(read.data.map((p) => [p.symbol, p]));
}

function Owned({
  path,
  order,
  owner,
  status,
  title,
}: {
  path: string;
  order: string | null;
  owner: string | null;
  status: VenueUp;
  title: string;
}) {
  const c = recordsCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const o = ordersRecordsCopy.useCopy().t;
  const [side, setSide] = useState<HTMLElement | null>(null);
  const account = useVenueAccount(owner);
  const open = account.openOrders.data?.value ?? null;
  const fills = account.fills.data?.value ?? null;
  const prices = useBestPrices(open?.map((o) => o.symbol) ?? []);
  const pricesOf = (symbol: string) => prices?.get(symbol);
  const waiting = open === null ? null : waitingOf(open, pricesOf);
  const filled = fills === null ? null : filledOf(fills);
  const detail = order !== null;
  const layout: OrdersLayout = { side, chosen: order, pricesOf };
  return (
    <RecordsFrame
      room="orders"
      title={title}
      sub={status.venue.practice ? undefined : c('from', { venue: status.venue.displayName })}
      side={
        <div className="rec-side" ref={setSide}>
          {detail ? null : (
            <OrdersSideIdle waiting={waiting} fills={fills} sideWord={(s) => word(v, 'side', s)} connected={owner !== null} />
          )}
          <div className="rec-wallet">
            <WalletBar />
          </div>
        </div>
      }
    >
      {owner ? (
        <OrdersStrip waiting={waiting} filled={filled} named={!detail} />
      ) : (
        <UnownedStrip
          label={o('strip')}
          stats={[o('open'), o('waiting'), o('closest'), o('filled'), o('fees'), o('realised'), o('maker')]}
        />
      )}
      <div className="rec-fill rec-orders">
        <VenueOrdersPanel path={path} owner={owner} status={status} order={order} records={layout} />
      </div>
      {owner ? null : (
        <UnownedPanes
          panes={[
            { title: o('resting'), columns: [c('cMarket'), c('cSide'), o('cType'), o('cPrice'), c('cSize'), o('cFilled'), o('cPlaced')] },
            { title: o('done'), columns: [o('cTime'), c('cMarket'), c('cSide'), o('cPrice'), c('cSize'), c('cFees'), c('cRealised')] },
          ]}
        />
      )}
    </RecordsFrame>
  );
}
