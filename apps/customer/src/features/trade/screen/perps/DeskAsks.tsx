import { Suspense, useRef, useState, useSyncExternalStore } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { useCommandValue } from '../../../../shared/command-values';
import { deskAskWaiting, subscribeDeskAsk, takeDeskAsk, type DeskAsk } from '../../../../shared/desk-ask';
import { lazyPart } from '../../../../shared/lazy-room';
import { useWhenSet } from '../../../../shared/outside';
import { useVenueAccount, useVenueActions } from '../../venue/VenueKit';
import { CancelAsked, type CancelAsk } from '../desk/CancelAsked';
import type { DeskParts } from '../futures/desk-parts';
import type { PositionAsk } from '../futures/position-asked';
import { openDeskAlert } from './alerts-open';

const PositionAsked = lazyPart(() => import('../futures/position-asked').then((m) => ({ default: m.PositionAsked })));

type Parts = Pick<DeskParts, 'perps' | 'owner' | 'toTicketOn' | 'reviewTicket' | 'status' | 'market'>;

export function DeskAsks({ parts }: { parts: Parts }) {
  useCommandValue('trader', parts.owner);
  useCommandValue('market', parts.market.symbol);
  const ask = useSyncExternalStore(subscribeDeskAsk, deskAskWaiting, () => null);
  const [review, setReview] = useState<CancelAsk | PositionAsk | null>(null);
  const put = (order: Extract<DeskAsk, { kind: 'order' }>) => {
    const market = parts.perps.find((one) => one.symbol === order.symbol);
    if (!market) return false;
    const taken = parts.toTicketOn(market)(order.side, {
      size: order.size ?? '',
      ...(order.price ? { price: order.price } : {}),
      whole: {
        ...(order.value ? { value: order.value } : {}),
        ...(order.risk ? { risk: order.risk } : {}),
        ...(order.stop ? { stop: order.stop } : {}),
        ...(order.target ? { target: order.target } : {}),
        ...(order.leverage ? { leverage: order.leverage } : {}),
      },
    });
    return taken !== false;
  };
  const keepsTyped = useAppProduct() === 'desktop';
  const filledEarly = useRef<DeskAsk | null>(null);
  const waitsForWallet = ask !== null && ask.kind !== 'alert' && parts.owner === null;
  useWhenSet(waitsForWallet ? ask : null, (early) => {
    if (early.kind === 'order' && put(early)) filledEarly.current = early;
  });
  const reviewWhatStands = (order: Extract<DeskAsk, { kind: 'order' }>) => {
    if ((order.size || order.value || order.risk) && parts.market.symbol === order.symbol) parts.reviewTicket?.();
  };
  useWhenSet(waitsForWallet ? null : ask, () => {
    const taken = takeDeskAsk();
    if (!taken) return;
    if (taken.kind === 'order') {
      if (keepsTyped && filledEarly.current === taken) reviewWhatStands(taken);
      else put(taken);
    } else if (taken.kind === 'alert')
      openDeskAlert({
        symbol: taken.symbol,
        price: taken.price,
        condition: taken.crosses === 'below' ? 'less_than' : taken.crosses === 'above' ? 'greater_than' : undefined,
      });
    else setReview(taken);
  });
  if (!review || !parts.owner) return null;
  const onClose = () => setReview(null);
  return (
    <div className="pd-asked" data-lit-keys={review.kind === 'cancel' ? undefined : 'row'}>
      {review.kind === 'cancel' ? (
        <CancelHere parts={parts} owner={parts.owner} asked={review} onClose={onClose} />
      ) : (
        <Suspense fallback={null}>
          <PositionAsked ask={review} perps={parts.perps} status={parts.status} owner={parts.owner} onClose={onClose} />
        </Suspense>
      )}
    </div>
  );
}

function CancelHere({ parts, owner, asked, onClose }: { parts: Parts; owner: string; asked: CancelAsk; onClose: () => void }) {
  const account = useVenueAccount(owner, { positions: true });
  const { run } = useVenueActions(owner);
  return (
    <CancelAsked
      status={parts.status}
      market={parts.market}
      markets={parts.perps}
      owner={owner}
      run={run}
      account={account}
      asked={asked}
      onClose={onClose}
    />
  );
}
