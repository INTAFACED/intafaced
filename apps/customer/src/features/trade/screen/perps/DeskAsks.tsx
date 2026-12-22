import { useState, useSyncExternalStore } from 'react';
import { useCommandValue } from '../../../../shared/command-values';
import { deskAskWaiting, subscribeDeskAsk, takeDeskAsk, type DeskAsk } from '../../../../shared/desk-ask';
import { useWhenSet } from '../../../../shared/outside';
import { ReadProblem, useVenueAccount, useVenueActions } from '../../venue/VenueKit';
import { VenueCancelMany } from '../desk/VenueOrderChanges';
import type { DeskParts } from '../futures/desk-parts';
import { openDeskAlert } from './alerts-open';

type Parts = Pick<DeskParts, 'perps' | 'owner' | 'toTicketOn' | 'status' | 'market'>;
type CancelAsk = Extract<DeskAsk, { kind: 'cancel' }>;

export function DeskAsks({ parts }: { parts: Parts }) {
  useCommandValue('trader', parts.owner);
  const ask = useSyncExternalStore(subscribeDeskAsk, deskAskWaiting, () => null);
  const [cancelling, setCancelling] = useState<CancelAsk | null>(null);
  const put = (order: Extract<DeskAsk, { kind: 'order' }>) => {
    const market = parts.perps.find((one) => one.symbol === order.symbol);
    if (!market) return;
    parts.toTicketOn(market)(order.side, {
      size: order.size ?? '',
      ...(order.price ? { price: order.price } : {}),
      whole: { reduceOnly: order.reduceOnly ?? false, ...(order.value ? { value: order.value } : {}) },
    });
  };
  const walletStillConnecting = ask !== null && ask.kind !== 'alert' && parts.owner === null;
  useWhenSet(walletStillConnecting ? ask : null, (early) => {
    if (early.kind === 'order') put(early);
  });
  useWhenSet(ask !== null && !walletStillConnecting ? ask : null, () => {
    const taken = takeDeskAsk();
    if (taken?.kind === 'order') put(taken);
    else if (taken?.kind === 'cancel') setCancelling(taken);
    else if (taken?.kind === 'alert')
      openDeskAlert({
        symbol: taken.symbol,
        price: taken.price,
        condition: taken.crosses === 'below' ? 'less_than' : taken.crosses === 'above' ? 'greater_than' : undefined,
      });
  });
  return cancelling && parts.owner ? (
    <CancelAsked parts={parts} owner={parts.owner} asked={cancelling} onClose={() => setCancelling(null)} />
  ) : null;
}

function CancelAsked({ parts, owner, asked, onClose }: { parts: Parts; owner: string; asked: CancelAsk; onClose: () => void }) {
  const account = useVenueAccount(owner, { positions: true });
  const { run } = useVenueActions(owner);
  const { data, failure } = account.openOrders;
  if (!data) return <ReadProblem failure={failure} venueName={parts.status.venue.displayName} />;
  return (
    <VenueCancelMany
      orders={data.value}
      market={parts.market}
      markets={parts.perps}
      status={parts.status}
      owner={owner}
      run={run}
      selected={[]}
      onDone={account.reload}
      asked={{ name: asked.name, ids: asked.ids, onClose }}
    />
  );
}
