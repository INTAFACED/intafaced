import { useCallback, useState, type JSX } from 'react';
import type { CardPart } from '../../../plug/rooms/card.ts';
import { Hold } from '../../glass/hold.tsx';
import { cash } from '../../columns/kit.tsx';
import { fromMinor, useAsked, useOne } from '../family.tsx';

export function ShopPass({ cardId, engine }: { cardId: string; engine: CardPart }): JSX.Element {
  const [checking, watch] = useState(false),
    one = useOne();
  const bill = useAsked(
    useCallback(async () => {
      const answer = await engine.shopPass!(cardId, checking ? 'read' : 'open');
      watch(answer.state === 'checking');
      return answer;
    }, [engine, cardId, checking]),
    checking ? 3000 : null,
  );
  const act = (action: 'pay' | 'back') =>
    void one.run(action, async () => {
      try {
        await engine.shopPass!(cardId, action);
      } finally {
        await bill.again();
      }
    });
  if (bill.lost !== null)
    return (
      <button type="button" className="m-copy" onClick={() => void bill.again()}>
        Check the shop again
      </button>
    );
  if (!bill.is) return <p role="status">Checking the price…</p>;
  const { state, minor } = bill.is,
    price = cash(fromMinor(minor));
  return (
    <>
      <p>One book at Station Books · {price}</p>
      {one.busy || state === 'checking' ? (
        <p role="status">Checking the receipt. You can come back here.</p>
      ) : state === 'open' || state === 'declined' ? (
        <>
          {state === 'declined' ? <p className="rk-warn">The purchase didn’t go through. Nothing was collected.</p> : null}
          <p className="rk-note">
            This shop takes passes only. We’ll use Spending to get one for the exact price and use it at the till. If the pass fails, the
            hold goes back.
          </p>
          <Hold off={!!one.busy} go={() => act('pay')}>
            Hold to pay {price}
          </Hold>
        </>
      ) : state === 'paid' ? (
        <>
          <p role="status">Pass used. Station Books received {price}.</p>
          <Hold off={!!one.busy} go={() => act('back')}>
            Hold to return the book
          </Hold>
        </>
      ) : state === 'refunded' ? (
        <p role="status">{price} returned to Spending.</p>
      ) : (
        <p className="rk-note">Check your card activity before you try again.</p>
      )}
      {one.bad ? (
        <p role="alert" className="rk-warn">
          {one.bad}
        </p>
      ) : null}
    </>
  );
}
