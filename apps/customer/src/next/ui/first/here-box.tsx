/** Home of whoever trades with the money of this browser: what it is worth, what is open, and the one way to where it trades. */
import { useMemo, type JSX } from 'react';
import { NAME } from '../../base/card/mark.ts';
import { madeBy, madeUntil } from '../../base/made.ts';
import { madeInCents, totalOf } from '../../base/total.ts';
import { useLive } from '../../base/use-live.ts';
import { Face, Moved, Price, cash, many, tone, useAsset, useKnown, usePlug } from '../columns/kit.tsx';
import { idOf } from '../columns/trail.ts';
import './here-box.css';

export function HereBox({ phone = false, go }: { phone?: boolean; go(market: string, id: string): void }): JSX.Element {
  const plug = usePlug(),
    account = useKnown(plug.account),
    positions = useKnown(plug.positions),
    orders = useKnown(plug.orders),
    all = account && totalOf(account),
    day = useLive(useMemo(() => plug.change('1D', 'place'), [plug])),
    until = madeUntil(day, all),
    made = until && madeBy(until),
    // What is open leads. Without a trade the way goes to where the first one is prepared.
    held = positions?.length ? [...positions].sort((a, b) => Number(b.value) - Number(a.value))[0]! : null,
    a = useAsset(held ? idOf(plug, held.market) : 'BTC'),
    market = held?.market ?? a?.main;
  return (
    <div className={`hb${phone ? ' hb-phone' : ''}`}>
      {phone ? (
        <svg className="hb-name" viewBox="0 0 2730 200" role="img" aria-label="INTAFACED">
          <path d={NAME} fill="currentColor" />
        </svg>
      ) : null}
      <h2>Account value</h2>
      <strong>{all ? cash(all) : '…'}</strong>
      {/* Its line stays empty until it is known: this account begins with a round sum, and a word of doubt beside it would be about that. */}
      <p className="hb-day">
        {made !== null && (
          <>
            <b className={tone(made)}>{cash(made, true)}</b> <span>24h</span>
          </>
        )}
      </p>
      <dl>
        <div>
          <dt>Available</dt>
          <dd>{cash(account?.free)}</dd>
        </div>
        <div>
          <dt>Positions</dt>
          <dd>{positions ? positions.length : '–'}</dd>
        </div>
        <div>
          <dt>Open orders</dt>
          <dd>{orders ? orders.length : '–'}</dd>
        </div>
      </dl>
      {a && market ? (
        <button type="button" onClick={() => go(market, a.id)}>
          <Face of={a.symbol} share={a.group === 'stock'} />
          <span>
            <b>{a.name ?? a.symbol}</b> <i>{a.symbol}</i>
          </span>
          <span data-open>
            <Price live id={a.main} />
          </span>
          <small>
            {held ? (
              <>
                {held.side === 'long' ? 'Long' : 'Short'} {many(held.size, 8)} {a.symbol} ·{' '}
                <b className={tone(madeInCents(held))}>{cash(madeInCents(held), true)}</b>
              </>
            ) : (
              <>
                <Moved live id={a.main} /> in 24h
              </>
            )}
          </small>
          <small>{phone ? 'Trade' : 'Trading desk'} →</small>
        </button>
      ) : null}
    </div>
  );
}
