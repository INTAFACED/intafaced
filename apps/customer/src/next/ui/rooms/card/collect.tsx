import { useCallback, useState, type JSX } from 'react';
import type { CardPart } from '../../../plug/rooms/card.ts';
import { useAsked, useOne, fromMinor } from '../family.tsx';
import { cash } from '../../columns/figure.ts';

export function useCollection(engine: CardPart, cardId: string | null) {
  const [wait, poll] = useState(false);
  const order = useAsked(
    useCallback(async () => {
      if (!engine.collection || !cardId) return null;
      const answer = await engine.collection(cardId, 'metalRead');
      poll(answer.state === 'making' || answer.state === 'sent');
      return answer;
    }, [engine, cardId]),
    wait && cardId ? 2000 : null,
  );
  const label =
    order.lost !== null
      ? 'Check order'
      : order.is
        ? {
            none: 'Not ordered',
            making: 'In production',
            sent: 'Sent',
            delivered: 'Ready to collect',
            active: 'Active',
            locked: 'Activation blocked',
          }[order.is.state]
        : 'Checking';
  return { ...order, label };
}

export function Collect({
  engine,
  cardId,
  order,
}: {
  engine: CardPart;
  cardId: string;
  order: ReturnType<typeof useCollection>;
}): JSX.Element {
  const [proof, write] = useState(''),
    [enter, show] = useState(false),
    [paid, confirm] = useState(false);
  const one = useOne(),
    state = order.is?.state;
  const send = (action: 'metalOrder' | 'metalActivate') =>
    void one.run(action, async () => {
      write('');
      try {
        await engine.collection!(cardId, action, action === 'metalActivate' ? proof : undefined);
      } finally {
        await order.again();
      }
    });
  return (
    <>
      <p className="rk-note">These steps are simulated. No metal card will arrive. It shares this card’s Spending, limits and freeze.</p>
      <div className="cd-where" role="status">
        {order.lost !== null ? (
          <button className="m-copy" type="button" onClick={() => void order.again()}>
            Check order again
          </button>
        ) : !state ? (
          'Checking order…'
        ) : state === 'none' ? (
          <button type="button" className="press" disabled={!!one.busy} onClick={() => send('metalOrder')}>
            {one.busy ? 'Ordering' : 'Order for collection'}
          </button>
        ) : state === 'making' ? (
          'Card in production.'
        ) : state === 'sent' ? (
          'Sent to the collection point.'
        ) : state === 'locked' ? (
          <p className="rk-warn">Activation blocked after three wrong codes. Close this card below and get a replacement.</p>
        ) : state === 'delivered' ? (
          <>
            <p>Ready to collect. Give this reference to the local card printer. Only the printed code activates your card.</p>
            <code className="cd-reference">{cardId}</code>
            {!enter ? (
              <button className="press" type="button" onClick={() => show(true)}>
                Enter code
              </button>
            ) : (
              <>
                <p>Enter the 12 characters printed on the card.</p>
                {order.is!.left < 3 ? (
                  <p className="rk-warn">Incorrect code. {order.is!.left === 1 ? '1 attempt' : '2 attempts'} left.</p>
                ) : null}
                <label className="rk-field">
                  <input
                    aria-label="Printed code"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={proof}
                    maxLength={12}
                    onChange={(e) => write(e.target.value.trim().toUpperCase())}
                  />
                </label>
                <button
                  type="button"
                  className="press"
                  disabled={!!one.busy || !/^[0-9A-F]{12}$/.test(proof)}
                  onClick={() => send('metalActivate')}
                >
                  Activate metal card
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <p>Metal card active. You can pay at Corner Cafe, our own shop.</p>
            {paid ? (
              <p>Paid at Corner Cafe. See Purchases for the receipt.</p>
            ) : (
              <button
                type="button"
                className="press"
                disabled={!!one.busy}
                onClick={() =>
                  void one.run('tap', async () => {
                    await engine.tryOut(cardId, 'metal');
                    confirm(true);
                  })
                }
              >
                {one.busy ? 'Checking' : `Pay ${cash(fromMinor(engine.trial().minor))} with metal`}
              </button>
            )}
          </>
        )}
      </div>
      {one.bad ? <p className="rk-warn">{one.bad}</p> : null}
    </>
  );
}
