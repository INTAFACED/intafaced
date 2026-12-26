/** A question from the command line has one answer across the whole of Home. A chart scrub keeps its own pointer. */
import { createContext, useContext, type ReactNode, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { add, isZero, mul, round, sub } from '../../base/dec.ts';
import { centsOf, splitCents } from './parts.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Dec, Plug, Time } from '../../plug.ts';
import { inCents, madeInCents } from '../../base/total.ts';
import { leftOutWords } from '../../base/if-moved.ts';
import { cash, tone, useKnown, usePlug, seenOf, when } from '../columns/kit.tsx';
import { baseOf } from '../columns/trail.ts';
import type { Ask, Line } from '../sheet/moment.ts';
import { countedOf, projectAll, readNow } from '../sheet/rows.ts';
import './scenario.css';

const idle = () => () => {};
const LATE_MS = 60_000;
export function useQuestion(line: Line | undefined): Ask | null {
  // On phone the hidden room is kept in Activity. Its layout effects still clean up.
  useLayoutEffect(
    () => () => {
      if (line?.moment.is === 'if') line.now();
    },
    [line],
  );
  return useSyncExternalStore(line?.watch ?? idle, () => (line?.moment.is === 'if' && line.moment.typed ? line.moment : null));
}

/** The same lifetime on both devices. Back also dismisses a question still being typed. */
export function usePriceCommand(line: Line | undefined, ask: Ask | null, allowed: boolean, close: () => void) {
  const move = ask?.move ?? null,
    only = ask?.only;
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
    line.put({ is: 'if', move, typed: true, ...(only ? { only } : {}) }, true);
    const off = line.watch(() => {
      if (line.moment.is === 'now') cancel.current();
    });
    return () => {
      off();
      if (!stays.current) line.now();
      stays.current = false;
    };
  }, [move, only, line, allowed]);
  return stays;
}

export const nameOf = (a: Pick<Asset, 'name' | 'symbol'>) => a.name ?? a.symbol;
export function question({ move, only }: Ask) {
  return (
    'If ' + (only ? nameOf(only) : 'every price') + ' ' + (move < 0 ? 'falls ' : 'rises ') + Number(Math.abs(move * 100).toFixed(10)) + '%'
  );
}

/** An amount as it stands on the page. */
const shown = (amount: Dec) => round(amount, 2, 'half-up');
/**
 * One reading for the existing chart, positions and holdings. The chart alone needs pixel coordinates. While the newest answers are away it is
 * worked out from the last ones, and `at` says from when the oldest of them is. Without one of them there is no answer: half a sum is a wrong one.
 * With `only` one price moves, and every line of anything else keeps the figures it has now.
 */
function forecast(plug: Plug, { move, only }: Ask) {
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
  const answer = projectAll(plug, n, move, only);
  if (answer.trades == null || answer.change == null) return null;
  const cents = splitCents(answer.trades, answer.coins);
  // What moves is one price, so everybody can check it: what stood here, and the change beside it, make the new figure to the cent.
  const total = only ? add(shown(account.value.everything!), cents.change) : add(account.value.everything!, answer.change);
  const profits = answer.ends.map((e) => e.profit);
  const had = answer.ends.map((e) => n.positions.get(e.market)?.profit ?? '0');
  const stood = answer.ends.map((e) => {
    const p = n.positions.get(e.market);
    return p ? shown(madeInCents(p)) : '0';
  });
  const deltas = answer.ends.map((e, i) => sub(e.profit, had[i]!));
  // One that never moved takes no cent of what the others make.
  const moved = deltas.flatMap((d, i) => (only && isZero(d) ? [] : [i]));
  // Never assign a fee or a liquidation penalty to a trade unless the venue did.
  const shares = centsOf(
    moved.map((i) => deltas[i]!),
    add(...deltas) === answer.trades ? cents.trades : undefined,
  );
  const changes = deltas.map((_, i) => shares[moved.indexOf(i)] ?? '0');
  const rounded = only ? changes.map((c, i) => add(stood[i]!, c)) : centsOf(profits);
  const ends = new Map<string, Pick<(typeof answer.ends)[number], 'ends' | 'price' | 'opens'> & { profit: Dec; change: Dec }>(
    answer.ends.map((e, i) => [e.market, { ...e, profit: rounded[i]!, change: changes[i]! }]),
  );
  for (const p of n.positions.values())
    if (!ends.has(p.market)) ends.set(p.market, { profit: madeInCents(p), change: '0', price: p.mark, ends: null });
  const coins = new Map<string, { amount: Dec; price: Dec | null; value: Dec; change: Dec }>();
  for (const c of n.lying) {
    if (c.asset === 'USDC' || c.value === null) continue;
    const factor = !only || c.asset === only.symbol ? move.toFixed(12) : '0';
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
  // What stands above the open trades is theirs alone. An order that opens one has its own line, and is no trade of now.
  const of = (all: readonly Dec[], opens: boolean) => add('0', ...all.filter((_, i) => !!answer.ends[i]!.opens === opens));
  const profit = only
    ? sub(add(shown(account.value.openProfit), cents.trades), of(changes, true))
    : answer.ends.some((e) => e.opens)
      ? of(rounded, false)
      : add(...profits);
  const places = n.each.filter((h) => h.asset === 'USDC' && !h.onItsWay && h.value !== null);
  const dollars = new Map<string, Dec>();
  if (only) {
    const held = n.coins.get(only.symbol)?.cents ?? '0';
    const [fill] = answer.own;
    // What was sold on the way becomes dollars. When nothing is left of the coin in any place, those are all of it.
    const none = isZero(coins.get(only.symbol)?.amount ?? '0');
    const got = !fill ? '0' : none ? add(held, cents.coins) : shown(fill.cash);
    for (const [asset, coin] of coins)
      Object.assign(
        coin,
        asset === only.symbol
          ? { change: cents.coins, value: sub(add(held, cents.coins), got) }
          : { change: '0', value: n.coins.get(asset)?.cents ?? coin.value },
      );
    for (const h of places) dollars.set(h.where, h.where === 'trading' ? add(inCents(h)!, cents.trades, got) : inCents(h)!);
    return { at, parts: cents, answer, total, ends, profit, coins, dollars };
  }
  // Apply the same rule to what remains in the account. A sale moves value from a coin to trading dollars.
  const proceeds = add(answer.trades, ...answer.own.map((c) => c.cash));
  const values = centsOf([
    ...coinRows.map((c) => c.value),
    ...places.map((h) => (h.where === 'trading' ? add(h.value!, proceeds) : h.value!)),
  ]);
  coinRows.forEach((coin, i) => {
    coin.change = roundedCoins[i]!;
    coin.value = values[i]!;
  });
  places.forEach((h, i) => dollars.set(h.where, values[coinRows.length + i]!));
  return { at, parts: cents, answer, total, ends, profit, coins, dollars };
}
type View = Ask & { back(): void; result: ReturnType<typeof forecast> };
const Projection = createContext<View | null>(null);
export const useScenario = () => useContext(Projection);

export function Scenario({ plug, ask, back, children }: { plug: Plug; ask: Ask | null; back(): void; children: ReactNode }) {
  const source = ask === null ? undefined : plug;
  useKnown(source?.account);
  useKnown(source?.seen?.account);
  useKnown(source?.positions);
  useKnown(source?.holdings);
  useKnown(source?.seen?.holdings);
  useKnown(source?.orders);
  useKnown(source?.owned);
  useKnown(source?.money?.gaps);
  const value = ask === null ? null : { move: ask.move, ...(ask.only ? { only: ask.only } : {}), back, result: forecast(plug, ask) };
  return <Projection.Provider value={value}>{children}</Projection.Provider>;
}

/** What the last figures are of, where the newest aren't there. A read that comes a little late is of now. */
export const asOf = (at: Time | null | undefined): string | null => (at == null || Date.now() - at < LATE_MS ? null : `As of ${when(at)}`);

export function PriceNotice() {
  const s = useScenario();
  if (!s) return null;
  return (
    <div className="price-notice">
      <span role="status">{question(s)}</span>
      <button type="button" onClick={s.back}>
        Back to now
      </button>
    </div>
  );
}

/** So many orders stand here one by one. More of them are one sum. */
const EACH = 2;
/** The orders that wait and fill on the way there. The sum of the trades counts them, and they stand in no row of the page. One that nobody can count is named. */
function Waits({ of: { ends, answer } }: { of: NonNullable<View['result']> }) {
  const plug = usePlug(),
    all = [...ends].filter(([, end]) => end.opens),
    out = leftOutWords(answer.leftOut.map((id) => baseOf(plug, id)));
  return (
    <>
      {all.length > EACH ? (
        <span>
          {all.length} waiting orders fill <Gain of={add(...all.map(([, end]) => end.change))} />
        </span>
      ) : (
        all.map(([id, end]) => (
          <span key={id}>
            {baseOf(plug, id)} order fills{end.ends ? `, ${exitWord(end.ends).toLowerCase()}` : ''} <Gain of={end.change} />
          </span>
        ))
      )}
      {out ? <span>{out[0]!.toUpperCase() + out.slice(1)}</span> : null}
    </>
  );
}
const Gain = ({ of }: { of: Dec }) => <b className={tone(of)}>{cash(of, true)}</b>;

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
            <Waits of={result} />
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
