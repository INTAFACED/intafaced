/** The small card beside a price: what the account would be there. */
import { createPortal } from 'react-dom';
import type { Market } from '../../../plug';
import { ifClosed } from '../../../base/at-price';
import { div } from '../../../base/dec';
import { cap } from '../../../base/command/cap';
import { metNoun } from '../../../base/stop-words';
import { cash, gets, makes, Pair, price, tone, useFeed, usePlug } from '../core';
import type { Point } from './PriceStudy';

/** Drawn on the desk itself, as `MarketPeek` is: every box is a layer of its own, and a fixed place in it counts from the box's corner.
 * Not a popover: an open one means that something lies over the desk, and then its keys are off. */
export function PriceStudy({ point, m }: { point: Point; m: Market }) {
  const p = usePlug(),
    account = useFeed(p.account),
    positions = useFeed(p.positions);
  if (
    account.is !== 'known' ||
    positions.is !== 'known' ||
    !positions.value.some((r) => r.market === m.id && r.guardsRead !== 'old' && r.guardsRead !== 'unknown')
  )
    return null;
  const result = p.whatIf({ [m.id]: point.price }),
    r = result.positions.find((x) => x.market === m.id);
  return createPortal(
    <div role="tooltip" className="priceStudy" style={{ left: point.x, top: point.y }}>
      <Pair
        name={
          <b>
            {m.base} at {price(point.price, m)}
          </b>
        }
      >
        {r?.ends ? cap(metNoun(r.ends)) : 'If reached'}
      </Pair>
      {result.unsure && <p className="warn">A liquidation can’t be ruled out</p>}
      {r && (
        <Pair name="Est. PnL">
          <span className={tone(ifClosed(r))}>{makes(ifClosed(r))}</span>
        </Pair>
      )}
      <Pair name="Equity">{cash(result.equity)}</Pair>
      <Pair name="Available">{gets(result.free)}</Pair>
      <Pair name="Unrealized PnL">
        <span className={tone(result.openProfit)}>{cash(result.openProfit, true)}</span>
      </Pair>
    </div>,
    point.root,
  );
}
