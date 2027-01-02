/** His open trades and where they end, and the names of the places his money lies. */
import { madeInCents } from '../../base/total.ts';
import { type JSX } from 'react';
import { liquidationOf } from '../../base/liquidation.ts';
import { useLive } from '../../base/use-live.ts';
import type { Also } from '../../plug/also.ts';
import type { Where } from '../../plug/money.ts';
import { Spark } from './chart.tsx';
import { Stops } from './below.tsx';
import { NEVER, Away, Face, Sign, marketsBy, useKnown, usePlug, useSomeRead } from './kit.tsx';
import { Head, Part, Row, useCol } from './pieces.tsx';
import { cash, pct, priced, tone } from './figure.ts';
import { baseOf, coinOf, idOf, known } from './trail.ts';
import { useKept } from './kept.ts';
import { Why } from './state.tsx';
import { alsoNow } from '../../base/also.ts';
import { noneOpen } from '../../base/also-said.ts';

/** His trades, one line each with a quiet line of its day, and where every one of them ends by itself. */
export function Trades(): JSX.Element {
  const plug = usePlug(),
    col = useCol(),
    all = useSomeRead(plug.positions),
    account = useKnown(plug.account),
    paths = useKnown(plug.daily?.paths?.('1D')),
    by = marketsBy(plug);
  const also = useLive<Also>(plug.also ?? NEVER);
  const list = useKept([all], () => [...all].sort((a, b) => Number(b.value) - Number(a.value)));
  const lines = (
    <div className="quiet">
      <Part name="Open positions" a="24h" b="so far" c="on margin" />
      {list.map((p) => {
        const b = baseOf(plug, p.market),
          path = paths?.[idOf(plug, p.market)];
        return (
          <Row
            key={p.market}
            id={`trade:${p.market}`}
            to={coinOf(plug, p.market)}
            face={<Face of={b} share={by.get(p.market)?.group === 'stock'} />}
            name={b}
            more={
              <>
                <span className={p.side === 'long' ? 'up' : 'down'}>{p.side}</span> {p.leverage}×
              </>
            }
            a={<Spark path={path} up={(path?.at(-1)?.v ?? 0) >= 0} />}
            b={<span className={tone(madeInCents(p))}>{cash(madeInCents(p), true)}</span>}
            c={<span className={tone(p.share, 3)}>{pct(p.share, 1)}</span>}
          />
        );
      })}
    </div>
  );
  const ends = (
    <>
      <Part name="Liquidation" a="at" b="" c="away" />
      {list.map((p) => {
        const b = baseOf(plug, p.market),
          m = by.get(p.market) ?? null,
          liq = liquidationOf(p);
        return (
          <Row
            key={p.market}
            id={`liq:${p.market}`}
            to={coinOf(plug, p.market)}
            face={<Face of={b} share={m?.group === 'stock'} />}
            name={b}
            more={<span className={p.side === 'long' ? 'up' : 'down'}>{p.side}</span>}
            a={liq.is === 'price' ? priced(m, liq.price) : <span className="old">{liq.is === 'none' ? 'none' : 'Unknown'}</span>}
            b=""
            c={liq.is === 'price' ? <Away id={p.market} to={liq.price} /> : ''}
          />
        );
      })}
    </>
  );
  return (
    <>
      <Head
        face={<Sign of="chart" />}
        name="Your trades"
        sub={known(plug.positions.read()) ? `${list.length} open` : ''}
        figure={account ? <span className={tone(account.openProfit)}>{cash(account.openProfit, true)}</span> : ''}
        more="so far, all of them"
      />
      {!list.length ? (
        <Why
          what="Your trades"
          of={[plug.positions]}
          none={noneOpen(alsoNow(plug.also && also), 'No trade is open.', 'No trade of your own is open.')}
        />
      ) : col.span === 2 ? (
        <div className="two">
          <div>
            {lines}
            {ends}
          </div>
          <div>
            <Stops />
          </div>
        </div>
      ) : (
        <div className="body">
          {lines}
          <Stops />
          {ends}
        </div>
      )}
    </>
  );
}

/** The places by what they hold: the wallet has coins and dollars, so it says so. */
export const PLACE: Record<Where, string> = {
  trading: 'Trading',
  wallet: 'In your wallet, coins and dollars',
  spending: 'Spending',
  savings: 'Savings',
  protected: 'Protected money',
  ideas: 'Ideas and copies',
  orders: 'Wallet for orders',
};
