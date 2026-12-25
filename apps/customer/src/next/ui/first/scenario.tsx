/** A question from the command line has one answer across the whole of Home. A chart scrub keeps its own pointer. */
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { add, mul, sub } from '../../base/dec.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Plug } from '../../plug.ts';
import { cash, priced, tone, useKnown } from '../columns/kit.tsx';
import { baseOf } from '../columns/trail.ts';
import type { Line } from '../sheet/moment.ts';
import { countedOf, projectAll, readNow } from '../sheet/rows.ts';
import './scenario.css';

const idle = () => () => {};
export function useQuestion(line: Line | undefined) {
  // On phone the hidden room is kept in Activity. Its layout effects still clean up.
  useLayoutEffect(
    () => () => {
      if (line?.moment.is === 'if') line.now();
    },
    [line],
  );
  return useSyncExternalStore(line?.watch ?? idle, () => (line?.moment.is === 'if' && line.moment.typed ? line.moment.move : null));
}

/** The same lifetime on both devices. Back also dismisses a question still being typed. */
export function usePriceCommand(line: Line | undefined, move: number | null, allowed: boolean, close: () => void) {
  const stays = useRef(false);
  const cancel = useRef(close);
  cancel.current = close;
  useLayoutEffect(() => {
    if (!line) return;
    if (!allowed) {
      if (line.moment.is === 'if') line.now();
      return;
    }
    if (move === null) return;
    line.put({ is: 'if', move, typed: true }, true);
    const off = line.watch(() => {
      if (line.moment.is === 'now') cancel.current();
    });
    return () => {
      off();
      if (!stays.current) line.now();
      stays.current = false;
    };
  }, [move, line, allowed]);
  return stays;
}

export function question(move: number) {
  return 'If every price ' + (move < 0 ? 'falls ' : 'rises ') + Number(Math.abs(move * 100).toFixed(10)) + '%';
}

export function Scenario({ plug, move, back }: { plug: Plug; move: number; back(): void }) {
  const account = useLive(plug.account);
  useLive(plug.positions);
  useLive(plug.holdings);
  useLive(plug.orders);
  useKnown(plug.owned);
  useKnown(plug.money?.gaps);
  const now = readNow(plug);
  const ready =
    countedOf(plug) === 'all' && [plug.account, plug.positions, plug.holdings, plug.orders].every((s) => s.read().is === 'known');
  const result = ready ? projectAll(plug, now, move) : null;
  const balance = account.is === 'known' ? account.value.everything : null;
  const unpriced = now.each.filter((c) => c.asset !== 'USDC' && c.value === null);
  const change = unpriced.length ? null : result?.change;
  const total = balance != null && change != null ? add(balance, change) : null;
  const coins = new Map<string, Dec>();
  if (result) {
    const remaining = new Map(result.own.map((c) => [c.asset, c.change]));
    for (const c of now.each) {
      if (c.asset === 'USDC' || c.value === null) continue;
      const traded = c.where === 'trading' && !c.onItsWay ? remaining.get(c.asset) : undefined;
      if (traded !== undefined) remaining.delete(c.asset);
      coins.set(c.asset, add(coins.get(c.asset) ?? '0', traded ?? mul(c.value, move.toFixed(12), 'half-up')));
    }
    for (const [asset, amount] of remaining) coins.set(asset, add(coins.get(asset) ?? '0', amount));
  }
  return (
    <main className="price-question" aria-label="Price scenario">
      <header>
        <h2>{question(move)}</h2>
        <button type="button" onClick={back}>
          Back to now
        </button>
      </header>
      <section className="price-summary">
        <div>
          <span>Projected account value</span>
          <strong>{total === null ? 'Unknown' : cash(total)}</strong>
          <span className={tone(change)}>
            {cash(change, true)} <small>before fees</small>
          </span>
        </div>
        <div>
          <span>Change from trades</span>
          <b className={tone(result?.trades)}>{cash(result?.trades, true)}</b>
          <span>Change from coins</span>
          <b className={tone(unpriced.length ? null : result?.coins)}>{cash(unpriced.length ? null : result?.coins, true)}</b>
        </div>
      </section>
      {total === null ? (
        <p role="status">
          {unpriced.length
            ? 'Missing prices for ' + unpriced.map((c) => c.asset).join(', ')
            : 'The account and all its trades need current prices.'}
        </p>
      ) : null}
      {result?.unsure ? <p>Some trades could be liquidated before prices get there.</p> : null}
      {result?.worst != null ? <p>At worst, the change would be {cash(result.worst, true)}.</p> : null}
      {result?.ends.length ? (
        <table>
          <caption>Trades at those prices</caption>
          <thead>
            <tr>
              <th>Trade</th>
              <th>Price or exit</th>
              <th>Change</th>
              <th>Projected P&amp;L</th>
            </tr>
          </thead>
          <tbody>
            {result.ends.map((end) => {
              const trade = now.positions.get(end.market);
              const delta = trade ? sub(end.profit, trade.profit) : null;
              return (
                <tr key={end.market}>
                  <th scope="row">
                    {baseOf(plug, end.market)}
                    <small>
                      {trade?.side ?? 'Order'}
                      {end.ends ? ' · ' + end.ends : end.fills ? ' · fills' : ''}
                    </small>
                  </th>
                  <td>{priced(now.markets.get(end.market) ?? null, end.price)}</td>
                  <td className={tone(delta)}>{cash(delta, true)}</td>
                  <td className={tone(end.profit)}>{cash(end.profit, true)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
      {coins.size ? (
        <table>
          <caption>Coins at those prices</caption>
          <thead>
            <tr>
              <th>Coin</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {[...coins].map(([asset, amount]) => (
              <tr key={asset}>
                <th scope="row">{asset}</th>
                <td className={tone(amount)}>{cash(amount, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </main>
  );
}
