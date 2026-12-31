import { useCallback, useState, type JSX } from 'react';
import type { CardPart } from '../../../plug/rooms/card.ts';
import { Hold } from '../../glass/hold.tsx';
import type { CardsNow } from './state.ts';
import { cash, Sign } from '../../columns/kit.tsx';
import { fromMinor, useAsked, useOne } from '../family.tsx';

export function PassRow({ now, engine }: { now: CardsNow; engine: CardPart }): JSX.Element | null {
  if (!now.makes || !engine.shopPass || !engine.passPrice || now.card?.status !== 'active') return null;
  return (
    <div className={`cd-row cd-pass${now.passOpen ? ' open' : ''}`}>
      <button type="button" aria-expanded={now.passOpen} onClick={now.passToggle}>
        <span>A shop that takes only passes</span>
        <b>{cash(fromMinor(engine.passPrice()))}</b>
        <Sign of="go" />
      </button>
      {now.passOpen ? (
        <div className="cd-body">
          <ShopPass key={now.card.id} engine={engine} cardId={now.card.id} refresh={now.refreshPurchases} />
        </div>
      ) : null}
    </div>
  );
}
function ShopPass({ cardId, engine, refresh }: { cardId: string; engine: CardPart; refresh: () => Promise<void> }): JSX.Element {
  const [returning, askReturn] = useState(false);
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
        await Promise.all([bill.again(), refresh()]);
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
            Station Books is our own shop for trying this out. It takes passes only. We’ll buy one for the exact price from Spending and use
            it at once. If it fails, the money comes back.
          </p>
          <Hold off={!!one.busy} go={() => act('pay')}>
            Hold to pay {price}
          </Hold>
        </>
      ) : state === 'paid' ? (
        <>
          <p role="status">Pass used at our own till. Paid {price}.</p>
          {!returning ? (
            <button className="press quiet" type="button" onClick={() => askReturn(true)}>
              Give the book back
            </button>
          ) : (
            <Hold off={!!one.busy} go={() => act('back')}>
              Hold to return the book
            </Hold>
          )}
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
