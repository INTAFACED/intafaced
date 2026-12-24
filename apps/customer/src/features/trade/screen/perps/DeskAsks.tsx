import { Suspense, useRef, useState, useSyncExternalStore } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { askedNow } from '../../../../shared/asked-now';
import { useCommandValue } from '../../../../shared/command-values';
import { deskAskWaiting, isWholeTrade, subscribeDeskAsk, takeDeskAsk, type DeskAsk } from '../../../../shared/desk-ask';
import { lazyPart } from '../../../../shared/lazy-room';
import { useWhenSet } from '../../../../shared/outside';
import { TypedLine } from '../../venue/keyboard-start';
import { useVenueAccount, useVenueActions } from '../../venue/VenueKit';
import { CancelAsked, type CancelAsk } from '../desk/CancelAsked';
import type { DeskParts } from '../futures/desk-parts';
import { useMovesUnderWay } from '../futures/moves-under-way';
import type { PositionAsk } from '../futures/position-asked';
import { openDeskAlert } from './alerts-open';
import type { WaitInReview } from '../../venue/waited-order';
import { useWaitInAddress, useWaitInReview, useWaitsFoundOut } from './waits';

const PositionAsked = lazyPart(() => import('../futures/position-asked').then((m) => ({ default: m.PositionAsked })));
const MovesLeft = lazyPart(() => import('../futures/MovesLeft').then((m) => ({ default: m.MovesLeft })));
const CloseManyTyped = lazyPart(() => import('../futures/typed-exits').then((m) => ({ default: m.CloseManyTyped })));
type CloseManyAsk = Extract<DeskAsk, { kind: 'close-many' }>;

type Parts = Pick<DeskParts, 'perps' | 'owner' | 'toTicketOn' | 'reviewTicket' | 'status' | 'market'>;

export function DeskAsks({ parts }: { parts: Parts }) {
  const { owner } = parts;
  const left = useMovesUnderWay(owner ?? '');
  return (
    <>
      {owner && left ? (
        <Suspense fallback={null}>
          <MovesLeft key={owner} owner={owner} underWay={left} />
        </Suspense>
      ) : null}
      <Asked parts={parts} />
    </>
  );
}

function Asked({ parts }: { parts: Parts }) {
  useCommandValue('trader', parts.owner);
  useCommandValue('market', parts.market.symbol);
  useWaitInAddress(parts.owner);
  const inReview = useWaitInReview(parts.owner);
  const ask = useSyncExternalStore(subscribeDeskAsk, deskAskWaiting, () => null);
  /** One review, for the wallet it was asked with. It doesn't come back when that wallet does. */
  const [asked, setAsked] = useState<{
    review: CancelAsk | PositionAsk | CloseManyAsk;
    owner: string;
    waited?: WaitInReview;
    /** Each question gets a window of its own: one that takes over another's would keep its percent and its size. */
    turn: number;
  } | null>(null);
  const turn = useRef(0);
  // Its window still says that nobody knows. The message says what is known now, and the order asks in its list.
  useWaitsFoundOut((id) => setAsked((now) => (now && 'wait' in now.review && now.review.wait === id ? null : now)));
  const { owner } = parts;
  if (asked && asked.owner !== owner) setAsked(null);
  const box = useRef<HTMLDivElement>(null);
  /** The review somebody pressed something in. It may be sending, without a window of its own while the wallet has one, so it stays. */
  const pressed = useRef<typeof asked>(null);
  const openReview = (review: CancelAsk | PositionAsk | CloseManyAsk) => {
    if (!owner) return;
    const waited = review.kind === 'cancel' ? undefined : inReview(review.wait);
    turn.current += 1;
    const mine = { review, owner, turn: turn.current, ...(waited ? { waited } : {}) };
    setAsked(mine);
    askedNow(() => {
      if (pressed.current !== mine && !box.current?.querySelector('dialog[open]')) setAsked((now) => (now === mine ? null : now));
    });
  };
  const put = (order: Extract<DeskAsk, { kind: 'order' }>) => {
    const market = parts.perps.find((one) => one.symbol === order.symbol);
    if (!market) return false;
    const taken = parts.toTicketOn(market)(order.side, {
      size: order.size ?? '',
      ...(order.price ? { price: order.price } : {}),
      whole: {
        ...(order.value ? { value: order.value } : {}),
        ...(order.byKey ? { byKey: true } : {}),
        ...(isWholeTrade(order) ? { plan: { risk: order.risk ?? '', stop: order.stop ?? null, target: order.target ?? null } } : {}),
      },
      ...(order.take ? { take: order.take } : {}),
      waited: inReview(order.wait),
    });
    return taken !== false;
  };
  const keepsTyped = useAppProduct() === 'desktop';
  const filledEarly = useRef<DeskAsk | null>(null);
  const waitsForWallet = ask !== null && ask.kind !== 'alert' && parts.owner === null;
  useWhenSet(waitsForWallet ? ask : null, (early) => {
    if (early.kind === 'order' && !isWholeTrade(early) && put(early)) filledEarly.current = early;
  });
  const reviewWhatStands = (order: Extract<DeskAsk, { kind: 'order' }>) => {
    if ((order.size || order.value) && parts.market.symbol === order.symbol) parts.reviewTicket?.();
  };
  useWhenSet(waitsForWallet ? null : ask, () => {
    const taken = takeDeskAsk();
    if (!taken) return;
    if (taken.kind === 'order') {
      if (keepsTyped && filledEarly.current === taken) reviewWhatStands(taken);
      else put(taken);
    } else if (taken.kind !== 'alert') openReview(taken);
    else
      openDeskAlert({
        symbol: taken.symbol,
        price: taken.price,
        condition: taken.crosses === 'below' ? 'less_than' : taken.crosses === 'above' ? 'greater_than' : undefined,
      });
  });
  if (!asked || asked.owner !== owner) return null;
  const { review, waited } = asked;
  const onClose = () => {
    setAsked(null);
    waited?.left();
  };
  /** A flip always has something to read first, and a stop without a price still has its form to fill in. */
  const enterSends = review.byKey === true && review.kind !== 'flip' && !(review.kind === 'stop' && !review.price);
  return (
    <TypedLine.Provider value={enterSends}>
      <div
        className="pd-asked"
        ref={box}
        data-lit-keys={review.kind === 'cancel' ? undefined : 'row'}
        onClickCapture={() => (pressed.current = asked)}
      >
        {review.kind === 'cancel' ? (
          <CancelHere parts={parts} owner={owner} asked={review} onClose={onClose} />
        ) : (
          <Suspense key={asked.turn} fallback={null}>
            {review.kind === 'close-many' ? (
              <CloseManyTyped ask={review} perps={parts.perps} status={parts.status} owner={owner} onClose={onClose} />
            ) : (
              <PositionAsked ask={review} perps={parts.perps} status={parts.status} owner={owner} waited={waited} onClose={onClose} />
            )}
          </Suspense>
        )}
      </div>
    </TypedLine.Provider>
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
