/** Home for whoever never ordered: one door for somebody new and one for somebody who trades already. Each leads on, and neither closes the other. */
import { useContext, useMemo, useState, type JSX } from 'react';
import { cmp } from '../../base/dec.ts';
import { useNeverOrdered } from '../../base/never-ordered.ts';
import { useLive } from '../../base/use-live.ts';
import { Face, HouseIs, priced, useKnown, useMarket, usePlug } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import type { First } from './entry.ts';
import './doors.css';

/** Where a first trade begins: the easy first order, with its stop. */
export const FIRST_TRADE = { k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long', lever: 1 } as const satisfies Page;

/** Once it is sure that they never ordered, a read that is late or old takes nothing away from under their hand. An order does. */
export function useDoorsOn(first: First): boolean {
  const plug = usePlug(),
    never = useNeverOrdered(plug),
    who = useKnown(plug.who),
    name = who?.as === 'person' ? (who.name ?? '') : null,
    has = useKnown(plug.account)?.hasPlacedOrder === true,
    trades = useKnown(plug.positions),
    orders = useKnown(plug.orders),
    ordered = has || !!trades?.length || !!orders?.length,
    [sure, know] = useState<string | null>(null);
  if (never && sure !== name) know(name);
  return name !== null && (never || sure === name) && !ordered && !first.skipped && !first.visible && !first.visitor;
}

export function TwoDoors({ first, go }: { first: First; go: (to: Page) => void }): JSX.Element {
  const plug = usePlug(),
    { leave, desk } = useContext(HouseIs),
    m = useMarket(FIRST_TRADE.market),
    quote = useLive(useMemo(() => plug.quote(FIRST_TRADE.market), [plug])),
    mark = 'value' in quote && cmp(quote.value.mark, '0') > 0 ? quote.value.mark : null,
    toDesk = desk ? () => desk() : leave ? () => leave({ room: 'desk' }) : null;
  return (
    <div className="ft-doors">
      <div className="ft-doors-head">
        <h2>One account to trade, hold and spend</h2>
        <button type="button" className="ft-later" onClick={first.skip}>
          Skip
        </button>
      </div>
      <section aria-labelledby="door-new">
        <h3 id="door-new">I’m new</h3>
        <p>Buy Bitcoin from $100. If the price falls 2%, it sells by itself. You see what that costs before you buy.</p>
        <div className="ft-door-do">
          <button type="button" className="press" onClick={() => go(FIRST_TRADE)}>
            Buy Bitcoin
          </button>
          {mark ? (
            <small>
              <Face of="BTC" /> {priced(m, mark)}
            </small>
          ) : null}
        </div>
      </section>
      <section aria-labelledby="door-trader">
        <h3 id="door-trader">I trade already</h3>
        <p>
          {first.copy
            ? 'Charts, order book and your own layout on the desk. Or copy your positions from Hyperliquid.'
            : 'Charts, order book and your own layout on the desk.'}
        </p>
        <div className="ft-door-do">
          {toDesk ? (
            <button type="button" className="press" onClick={toDesk}>
              Open the desk
            </button>
          ) : null}
          {first.copy ? (
            <button type="button" className="press quiet" onClick={first.back}>
              Import from Hyperliquid
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
