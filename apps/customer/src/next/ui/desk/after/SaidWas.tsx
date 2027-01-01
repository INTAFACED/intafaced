/** What we said, what it was. The parts come from the plug and add up to the cent; what the plug doesn't know isn't said. */
import type { SaidAndWas, Trade } from '../../../plug';
import { centsTo, nearest, noBetter } from '../../../base/cents.ts';
import { add, abs, cmp, isZero, sub } from '../../../base/dec';
import { AGAIN, useAgainWith } from '../../../base/again';
import { cash, makes, tone, usePlug, useShell } from '../core';
import { replay, type Played } from '../chart';
import { PayMyself } from './PayMyself';
import { Note } from './Note';
import { Picture } from './Picture';

const ENDED: Record<Trade['ended'], string> = {
  'by hand': 'Closed',
  stop: 'Stopped',
  target: 'Take profit hit',
  liquidation: 'Liquidated',
  unknown: 'Closed',
};
/** The plug's parts in whole cents. They come to the difference of the two amounts as both are written beside them, so whoever adds them up finds it right. */
export function parts(said: SaidAndWas, t: Trade): { name: string; amount: string }[] {
  const whole = sub(nearest(t.result), noBetter(said.amount));
  // Leaving at another price costs another fee: it belongs to the exit. On its own it would read as all the fees of the trade.
  const all = [
    {
      name: t.ended === 'target' ? 'target' : t.ended === 'liquidation' ? 'liquidation' : 'exit',
      amount: isZero(said.price) ? '0' : add(said.price, said.fees),
    },
    { name: 'slippage', amount: isZero(said.price) ? add(said.slippage, said.fees) : said.slippage },
    { name: 'funding', amount: said.funding },
  ].sort((a, b) => cmp(abs(b.amount), abs(a.amount)));
  const cents = centsTo(
    all.map((x) => x.amount),
    whole,
  );
  return all.map((x, i) => ({ ...x, amount: cents[i]! })).filter((x) => !isZero(x.amount));
}
export function Why({ trade: t }: { trade: Trade }) {
  return t.said ? (
    <span className="why">
      {parts(t.said, t).map((x) => (
        <span key={x.name}>
          {x.name} {cash(x.amount, true)}
        </span>
      ))}
    </span>
  ) : null;
}
export function SaidWas({ trade: t }: { trade: Trade }) {
  // What the stop would have cost matters where the stop was the end. Whoever closed by hand asks only what it made.
  if (t.ended === 'by hand' || t.ended === 'target' || t.ended === 'unknown')
    return (
      <span className="saidwas">
        <span>{ENDED[t.ended]}</span>
        <b className={tone(t.result)}>{cash(t.result, true)}</b>
      </span>
    );
  return (
    <span className="saidwas">
      <span>{ENDED[t.ended]}</span>
      {t.said && (
        <span>
          Said <b>{makes(t.said.amount)}</b> at the stop
        </span>
      )}
      <span>
        Was <b className={tone(t.result)}>{cash(t.result, true)}</b>
      </span>
      <Why trade={t} />
    </span>
  );
}
/** Shows the trade on the chart it happened on, from its first fill to its last. */
export function usePlayed() {
  const { popup, go } = useShell();
  return (t: Played) => {
    popup(null);
    go('desk', t.market);
    replay.set(t);
  };
}
/** In the receipt. */
export function TradeReceipt({ trade }: { trade: Trade }) {
  const play = usePlayed(),
    p = usePlug(),
    { popup, go } = useShell(),
    again = useAgainWith(p, trade, () => {
      popup(null);
      go('replay');
    });
  return (
    <>
      <div className="tradeEnd">
        <button className="tradeReceipt" onClick={() => play(trade)}>
          <SaidWas trade={trade} />
        </button>
        <Picture trade={trade} />
        <Note of={trade} />
      </div>
      <PayMyself of={[trade]} as="receipt" />
      {again && (
        <button type="button" className="tradeAgain" onClick={again}>
          {AGAIN}
        </button>
      )}
    </>
  );
}
