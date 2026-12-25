/** A question from the command line has one answer across the whole of Home. A chart scrub keeps its own pointer. */
import { createContext, useContext, type ReactNode, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { add, mul, sub } from '../../base/dec.ts';
import { centsOf, splitCents } from './parts.ts';
import type { Dec, Plug, Time } from '../../plug.ts';
import { cash, tone, useKnown, seenOf, when } from '../columns/kit.tsx';
import type { Line } from '../sheet/moment.ts';
import { countedOf, projectAll, readNow } from '../sheet/rows.ts';
import './scenario.css';

const idle = () => () => {};
const LATE_MS = 60_000;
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

/**
 * One reading for the existing chart, positions and holdings. The chart alone needs pixel coordinates. While the newest answers are away it is
 * worked out from the last ones, and `at` says from when the oldest of them is. Without one of them there is no answer: half a sum is a wrong one.
 */
function forecast(plug: Plug, move: number) {
  const n = readNow(plug);
  const account = seenOf(plug).account.read();
  const parts = [account, ...[plug.orders, plug.positions, plug.holdings, seenOf(plug).holdings].map((s) => s.read())];
  const there =
    countedOf(plug) === 'all' &&
    'value' in account &&
    account.value.everything != null &&
    parts.every((s) => 'value' in s) &&
    !n.each.some((c) => c.asset !== 'USDC' && c.value === null);
  if (!there) return null;
  const late = parts.flatMap((s) => (s.is === 'old' ? [s.at] : []));
  const at: Time | null = late.length ? Math.min(...late) : null;
  const answer = projectAll(plug, n, move);
  if (answer.trades == null || answer.change == null) return null;
  const cents = splitCents(answer.trades, answer.coins);
  const total = add(account.value.everything!, answer.change);
  const profits = answer.ends.map((e) => e.profit);
  const rounded = centsOf(profits);
  const deltas = answer.ends.map((e) => sub(e.profit, n.positions.get(e.market)?.profit ?? '0'));
  // Never assign a fee or a liquidation penalty to a trade unless the venue did.
  const changes = centsOf(deltas, add(...deltas) === answer.trades ? cents.trades : undefined);
  const ends = new Map(answer.ends.map((e, i) => [e.market, { ...e, profit: rounded[i]!, change: changes[i]! }]));
  const coins = new Map<string, { amount: Dec; price: Dec | null; value: Dec; change: Dec }>();
  const factor = move.toFixed(12);
  for (const c of n.lying) {
    if (c.asset === 'USDC' || c.value === null) continue;
    const fill = c.market ? answer.own.find((x) => x.market === c.market) : undefined;
    const old = coins.get(c.asset);
    const change = fill?.change ?? mul(c.value, factor, 'half-up');
    coins.set(c.asset, {
      price: c.price ? mul(c.price, add('1', factor), 'half-up') : (old?.price ?? null),
      amount: add(old?.amount ?? '0', fill?.left ?? c.amount ?? '0'),
      value: add(old?.value ?? '0', sub(add(c.value, change), fill?.cash ?? '0')),
      change: add(old?.change ?? '0', change),
    });
  }
  const coinRows = [...coins.values()];
  const roundedCoins = centsOf(
    coinRows.map((c) => c.change),
    cents.coins,
  );
  // Apply the same rule to what remains in the account. A sale moves value from a coin to trading dollars.
  const proceeds = add(answer.trades, ...answer.own.map((c) => c.cash));
  const places = n.each.filter((h) => h.asset === 'USDC' && !h.onItsWay && h.value !== null);
  const values = centsOf([
    ...coinRows.map((c) => c.value),
    ...places.map((h) => (h.where === 'trading' ? add(h.value!, proceeds) : h.value!)),
  ]);
  coinRows.forEach((coin, i) => {
    coin.change = roundedCoins[i]!;
    coin.value = values[i]!;
  });
  const dollars = new Map<string, Dec>(places.map((h, i) => [h.where, values[coinRows.length + i]!]));
  return { at, parts: cents, answer, total, ends, profit: add(...profits), coins, dollars };
}
type View = { move: number; back(): void; result: ReturnType<typeof forecast> };
const Projection = createContext<View | null>(null);
export const useScenario = () => useContext(Projection);

export function Scenario({ plug, move, back, children }: { plug: Plug; move: number | null; back(): void; children: ReactNode }) {
  const source = move === null ? undefined : plug;
  useKnown(source?.account);
  useKnown(source?.seen?.account);
  useKnown(source?.positions);
  useKnown(source?.holdings);
  useKnown(source?.seen?.holdings);
  useKnown(source?.orders);
  useKnown(source?.owned);
  useKnown(source?.money?.gaps);
  const value = move === null ? null : { move, back, result: forecast(plug, move) };
  return <Projection.Provider value={value}>{children}</Projection.Provider>;
}

/** What the last figures are of, where the newest aren't there. A read that comes a little late is of now. */
export const asOf = (at: Time | null | undefined): string | null => (at == null || Date.now() - at < LATE_MS ? null : `As of ${when(at)}`);

export function PriceNotice() {
  const s = useScenario();
  if (!s) return null;
  return (
    <div className="price-notice">
      <span role="status">{question(s.move)}</span>
      <button type="button" onClick={s.back}>
        Back to now
      </button>
    </div>
  );
}

export function PriceTotal({ phone = false }: { phone?: boolean }) {
  const view = useScenario()!;
  const { result } = view;
  const [whole, cents] = result ? cash(result.total).split('.') : ['…'];
  return (
    <div className="hero-sum price-total">
      {phone ? <h2>Projected account value</h2> : <PriceNotice />}
      <strong className={phone ? 't-fig' : undefined}>
        {whole}
        {cents ? <i>.{cents}</i> : null}
      </strong>
      <p className={phone ? 't-more' : undefined}>
        {result ? (
          <>
            <span className={tone(result.parts.change)}>{cash(result.parts.change, true)}</span>
            <span>
              Trades <b className={tone(result.parts.trades)}>{cash(result.parts.trades, true)}</b>
            </span>
            <span>
              Coins <b className={tone(result.parts.coins)}>{cash(result.parts.coins, true)}</b>
            </span>
            {asOf(result.at) ? <span>{asOf(result.at)}</span> : null}
          </>
        ) : (
          <span>Reading your prices and trades…</span>
        )}
      </p>
    </div>
  );
}

export function cashThere(s: View, where: string, has: Dec | null | undefined) {
  if (!s.result || !has) return '–';
  return cash(s.result.dollars.get(where));
}
export const exitWord = (end: string | null | undefined) =>
  end === 'liquidation' ? 'Liquidated' : end === 'stop' ? 'Stop hit' : end === 'target' ? 'Target hit' : 'Open';
