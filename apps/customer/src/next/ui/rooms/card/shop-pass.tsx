import { useCallback, useContext, useState, type JSX } from 'react';
import type { CardPart } from '../../../plug/rooms/card.ts';
import { Hold } from '../../glass/hold.tsx';
import type { CardsNow } from './state.ts';
import { HouseIs, Sign, useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { fromMinor, useAsked, useOne } from '../family.tsx';

/** Every shop's passes lie in one room. The book of the first trial stays here only for whoever bought it, so that they can return it. */
export function PassRow({ now, engine }: { now: CardsNow; engine: CardPart }): JSX.Element | null {
  const { leave } = useContext(HouseIs),
    room = useKnown(usePlug().more?.rooms)?.find((one) => one.name === 'passes' && !one.closed),
    id = now.makes && now.card?.status === 'active' ? now.card.id : null,
    was = useAsked(
      useCallback(async () => (room && id && engine.shopPass ? (await engine.shopPass(id, 'read')).state : null), [engine, id, room]),
      null,
    ).is;
  if (room && leave && was !== 'paid' && was !== 'checking')
    return (
      <div className="cd-row cd-pass">
        <button type="button" onClick={() => leave({ room: 'more', part: 'passes' })}>
          <span>{room.title}</span>
          <Sign of="go" />
        </button>
      </div>
    );
  if (!now.makes || !engine.shopPass || !engine.passPrice || now.card?.status !== 'active') return null;
  return (
    <div className={`cd-row cd-pass${now.passOpen ? ' open' : ''}`}>
      <button type="button" aria-expanded={now.passOpen} onClick={now.passToggle}>
        <span>Shop pass</span>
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
        Check again
      </button>
    );
  if (!bill.is) return <p role="status">Checking the price…</p>;
  const { state, minor } = bill.is,
    price = cash(fromMinor(minor));
  return (
    <>
      <p>One book at Station Books · {price}</p>
      {one.busy || state === 'checking' ? (
        <p role="status">Checking the receipt. You can leave and come back.</p>
      ) : state === 'open' || state === 'declined' ? (
        <>
          {state === 'declined' ? <p className="rk-warn">Purchase declined. Nothing was collected.</p> : null}
          <p className="rk-note">
            Station Books is our own shop. It takes passes only. We buy one for the exact price from Spending and use it at once. If it
            fails, the money returns to Spending.
          </p>
          <Hold off={!!one.busy} go={() => act('pay')}>
            Hold to pay {price}
          </Hold>
        </>
      ) : state === 'paid' ? (
        <>
          <p role="status">Paid {price} with a pass at our own shop.</p>
          {!returning ? (
            <button className="press quiet" type="button" onClick={() => askReturn(true)}>
              Return book
            </button>
          ) : (
            <Hold off={!!one.busy} go={() => act('back')}>
              Hold to return book
            </Hold>
          )}
        </>
      ) : state === 'refunded' ? (
        <p role="status">{price} returned to Spending.</p>
      ) : (
        <p className="rk-note">Check Purchases before you try again.</p>
      )}
      {one.bad ? (
        <p role="alert" className="rk-warn">
          {one.bad}
        </p>
      ) : null}
    </>
  );
}
