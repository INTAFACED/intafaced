/** What stands beside Home on a wide screen: only what is his. His trades and where they end, his last 30 days, his money and his people. */
import { useMemo, type JSX } from 'react';
import { add } from '../../base/dec.ts';
import { liquidationOf } from '../../base/liquidation.ts';
import type { Dec } from '../../plug.ts';
import type { Where } from '../../plug/money.ts';
import { Spark } from './chart.tsx';
import { Moves, Stops } from './below.tsx';
import { sentTo } from './called.tsx';
import {
  Away,
  Face,
  Fact,
  Head,
  Part,
  Row,
  Sign,
  cash,
  everyTrade,
  many,
  marketsBy,
  pct,
  priced,
  tone,
  useCol,
  useKnown,
  usePlug,
  when,
} from './kit.tsx';
import { baseOf, coinOf, idOf, known } from './trail.ts';
import { useKept } from './kept.ts';
import { Why } from './state.tsx';
import { ends } from './can.ts';

/** His trades, one line each with a quiet line of its day, and where every one of them ends by itself. */
export function Trades(): JSX.Element {
  const plug = usePlug(),
    col = useCol(),
    all = useKnown(plug.positions) ?? [],
    account = useKnown(plug.account),
    paths = useKnown(plug.daily?.paths?.('1D')),
    by = marketsBy(plug);
  const list = useKept([all], () => [...all].sort((a, b) => Number(b.value) - Number(a.value)));
  const lines = (
    <div className="quiet">
      <Part name="Open trades" a="24h" b="so far" c="on margin" />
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
            b={<span className={tone(p.profit)}>{cash(p.profit, true)}</span>}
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
        <Why what="Your trades" of={[plug.positions]} none="No trade is open." />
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

/** His last 30 days: what it is made of, to the cent, by market, and the trades that ended in it. */
export function Month(): JSX.Element {
  const plug = usePlug(),
    col = useCol(),
    r = useKnown(plug.money?.results('1M')),
    by = marketsBy(plug),
    since = useMemo(() => Date.now() - 30 * 86_400_000, []),
    done = (useKnown(everyTrade(plug)) ?? []).filter((t) => t.closedAt >= since);
  const line = (name: string, v: Dec, strong = false): JSX.Element => (
    <Fact name={name} b={strong ? <b className={tone(v)}>{cash(v, true)}</b> : <span className={tone(v)}>{cash(v, true)}</span>} />
  );
  const sums = r ? (
    <>
      <Part name="What it is made of" b="in dollars" />
      {line('Trades you closed', r.closed)}
      {line('Open trades, since then', add(r.openNow, `-${r.openBefore}`.replace('--', '')))}
      {line('Your coins', r.coins)}
      {line('Funding', r.funding)}
      {line('Fees', r.fees)}
      {line('Together', r.total, true)}
      <Fact
        name={`${r.won + r.lost} trades ended`}
        b={<span className="up">{r.won} won</span>}
        c={<span className="down">{r.lost} lost</span>}
      />
      <Part name="By market" b="brought" c="won" />
      {r.rows
        .filter((x) => x.market && x.total)
        .slice(0, 14)
        .map((x) => {
          const b = baseOf(plug, x.market!);
          return (
            <Row
              key={x.market}
              id={`month:${x.market}`}
              to={coinOf(plug, x.market!)}
              face={<Face of={b} share={by.get(x.market!)?.group === 'stock'} />}
              name={b}
              b={<span className={tone(x.total)}>{cash(x.total ?? null, true)}</span>}
              c={x.won !== undefined && x.lost !== undefined ? `${x.won} of ${x.won + x.lost}` : ''}
            />
          );
        })}
    </>
  ) : (
    <p className="empty">Reading…</p>
  );
  const ended = done.length ? (
    <>
      <Part name="Trades that ended" b="brought" c="on" />
      {done.slice(0, 40).map((t) => {
        const b = baseOf(plug, t.market);
        return (
          <Row
            key={t.id}
            id={`ended:${t.id}`}
            to={coinOf(plug, t.market)}
            face={<Face of={b} share={by.get(t.market)?.group === 'stock'} />}
            name={b}
            more={`${t.side} ${many(t.size, 4)}${t.ended === 'stop' ? ', its stop' : t.ended === 'target' ? ', its target' : t.ended === 'liquidation' ? ', liquidated' : ''}`}
            b={<span className={tone(t.result)}>{cash(t.result, true)}</span>}
            c={when(t.closedAt)}
          />
        );
      })}
    </>
  ) : null;
  return (
    <>
      <Head
        face={<Sign of="clock" />}
        name="Your last 30 days"
        sub="Trades, coins, funding and fees"
        figure={r ? <span className={tone(r.total)}>{cash(r.total, true)}</span> : ''}
        more="together"
      />
      {col.span === 2 ? (
        <div className="two">
          <div>{sums}</div>
          <div>{ended}</div>
        </div>
      ) : (
        <div className="body">
          {sums}
          {ended}
        </div>
      )}
    </>
  );
}

/** Money in, out and to people, and where it lies. */
export function Money(): JSX.Element {
  const plug = usePlug(),
    col = useCol(),
    people = useKnown(plug.money?.people) ?? [],
    places = useKnown(plug.money?.places) ?? [];
  const acts = (
    <>
      <Part name="Do" />
      <Row id="add" to={{ k: 'add' }} face={<Sign of="in" />} name="Add money" />
      <Row id="people" to={{ k: 'people' }} face={<Sign of="person" />} name="Send to somebody" />
      <Row id="out" to={{ k: 'shift', from: 'trading', to: 'wallet' }} face={<Sign of="out" />} name="Withdraw to your wallet" />
    </>
  );
  const where = (
    <>
      <Part name="Where it lies" b="worth" />
      {places.map((p) => (
        <Row
          key={p.where}
          id={`place:${p.where}`}
          to={{ k: 'place', where: p.where }}
          face={<Sign of={SIGN[p.where]} />}
          name={PLACE[p.where]}
          more={p.aside ? 'not counted' : p.where === 'wallet' ? '' : p.keptBy}
          b={p.read === 'unknown' ? 'Not read' : cash(p.value)}
        />
      ))}
    </>
  );
  const them = people.length ? (
    <>
      <Part name="People" c="last" />
      {people.map((p) => (
        <Row
          key={p.id}
          id={p.id}
          to={{ k: 'send', to: p.address, name: p.name }}
          face={<Sign of="person" />}
          name={p.name ?? ends(p.address)}
          more={sentTo(p)}
          c={p.lastSent ? when(p.lastSent) : ''}
        />
      ))}
    </>
  ) : null;
  return (
    <>
      <Head face={<Sign of="wallet" />} name="Money" sub="In, out, and to people" />
      {col.span === 2 ? (
        <div className="two">
          <div>
            {acts}
            <Moves name="Money you moved" />
          </div>
          <div>
            {where}
            {them}
          </div>
        </div>
      ) : (
        <div className="body">
          {acts}
          {where}
          {them}
          <Moves name="Money you moved" />
        </div>
      )}
    </>
  );
}
const SIGN: Record<Where, string> = { trading: 'chart', wallet: 'wallet', spending: 'card' };
/** The places by what they hold: the wallet has coins and dollars, so it says so. */
export const PLACE: Record<Where, string> = { trading: 'Trading', wallet: 'In your wallet, coins and dollars', spending: 'Spending' };
