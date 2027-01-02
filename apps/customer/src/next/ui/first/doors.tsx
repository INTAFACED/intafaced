/** Home for a stranger, and for whoever never ordered: one door for somebody new and one for somebody who trades already. Each leads on, and neither closes the other. */
import { useContext, useMemo, useState, type JSX } from 'react';
import { cmp, isZero } from '../../base/dec.ts';
import { LEAST } from '../../base/first-order.ts';
import { useNeverOrdered } from '../../base/never-ordered.ts';
import { STOP_DISTANCE } from '../../base/ticket-terms.ts';
import { useLive } from '../../base/use-live.ts';
import { pct, priced } from '../columns/figure.ts';
import { Now } from '../columns/fresh.tsx';
import { Face, HouseIs, useKnown, useMarket, usePlug } from '../columns/kit.tsx';
import { Simulated } from '../columns/simulated.tsx';
import type { Page } from '../columns/trail.ts';
import type { First } from './entry.ts';
import { What } from './what.tsx';
import { ONE_ACCOUNT } from './words.ts';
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

/** `phone`: there is no desk there, so whoever trades already goes to the markets. */
export function TwoDoors({ first, go, phone = false }: { first: First; go: (to: Page) => void; phone?: boolean }): JSX.Element {
  const plug = usePlug(),
    { leave, desk } = useContext(HouseIs),
    m = useMarket(FIRST_TRADE.market),
    quote = useLive(useMemo(() => plug.quote(FIRST_TRADE.market), [plug])),
    /** With nothing in the account the buy has to wait, and the first door leads to what it waits for. */
    broke = isZero(useKnown(plug.account)?.everything ?? '1'),
    falls = pct(STOP_DISTANCE, 0, false),
    mark = 'value' in quote && cmp(quote.value.mark, '0') > 0 ? quote.value.mark : null,
    /** Whoever has an account finds the desk as they left it. A stranger's begins at the market named here. */
    market = first.visitor ? FIRST_TRADE.market : undefined,
    toDesk = desk ? () => desk(market) : leave ? () => leave({ room: 'desk', ...(market ? { market } : {}) }) : null,
    start = phone ? () => go({ k: 'markets' }) : toDesk;
  return (
    <div className={first.visitor ? 'ft-doors ft-stranger' : 'ft-doors'}>
      {/* On the laptop it stands in the bar. */}
      {phone && first.visitor ? <What /> : null}
      <div className="ft-doors-head">
        <h2>{ONE_ACCOUNT}</h2>
        <Simulated plug={plug} as="small" />
        {/* A stranger has nothing that could stand here instead. */}
        {first.visitor ? null : (
          <button type="button" className="ft-later" onClick={first.skip}>
            Skip
          </button>
        )}
      </div>
      <section aria-labelledby="door-new">
        <h3 id="door-new">I’m new</h3>
        <p>{`Buy Bitcoin from ${LEAST}. If the price falls ${falls}, it sells by itself. You see what that costs before you buy.`}</p>
        <div className="ft-door-do">
          <button type="button" className="press" onClick={() => go(broke ? { k: 'add' } : FIRST_TRADE)}>
            {broke ? 'Add money' : 'Buy Bitcoin'}
          </button>
          {mark ? (
            <small>
              <Face of="BTC" /> {priced(m, mark)}
              <Now market={FIRST_TRADE.market} live="" />
            </small>
          ) : null}
        </div>
      </section>
      <section aria-labelledby="door-trader">
        <h3 id="door-trader">I trade already</h3>
        <p>
          {phone
            ? first.copies
              ? 'Every market with its chart, and the order book under Pro in an order. Or copy your positions from Hyperliquid.'
              : 'Every market with its chart, and the order book under Pro in an order.'
            : first.copies
              ? 'Charts, order book and your own layout on the desk. Or copy your positions from Hyperliquid.'
              : 'Charts, order book and your own layout on the desk.'}
        </p>
        <div className="ft-door-do">
          {start ? (
            <button type="button" className="press" onClick={start}>
              {phone ? 'Open Markets' : 'Open the desk'}
            </button>
          ) : null}
          {first.copies ? (
            <button type="button" className="press quiet" onClick={first.back}>
              Import from Hyperliquid
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
