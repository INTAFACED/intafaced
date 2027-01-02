/** A question from the command line has one answer across the whole of Home. A chart scrub keeps its own pointer. */
import { createContext, useContext, type ReactNode, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { add, isZero, mul, sub } from '../../base/dec.ts';
import { centsOf, centsTo, nearest } from '../../base/cents.ts';
import { metNoun, stopCap, type ExitSide } from '../../base/stop-words.ts';
import { splitCents } from './parts.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Dec, Plug, Time } from '../../plug.ts';
import { usePart } from '../../base/use-live.ts';
import { hasApart, hereOf, inCents, madeInCents } from '../../base/total.ts';
import { marketsBy, NEVER, useKnown, usePlug, seenOf, when } from '../columns/kit.tsx';
import { cash, priced, tone } from '../columns/figure.ts';
import type { Ask, Line } from '../sheet/moment.ts';
import { countedOf, projectAll, readNow, uncountedWords } from '../sheet/rows.ts';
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
/** `theirs`: it is answered for an account that somebody only looks at, in a room that shows their own. */
export function question({ move, only }: Ask, theirs = false) {
  const way =
    'f ' + (only ? nameOf(only) : 'every price') + ' ' + (move < 0 ? 'falls ' : 'rises ') + Number(Math.abs(move * 100).toFixed(10)) + '%';
  return (theirs ? 'This account, i' : 'I') + way;
}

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
    hereOf(account.value) !== null &&
    parts.every((s) => 'value' in s) &&
    !n.each.some((c) => c.asset !== 'USDC' && c.value === null);
  if (!there) return null;
  const late = parts.flatMap((s) => (s.is === 'old' ? [s.at] : []));
  const at: Time | null = late.length ? Math.min(...late) : null;
  const answer = projectAll(plug, n, move, only);
  const open = account.value.openProfit;
  if (answer.trades == null || answer.change == null || (only && open === null)) return null;
  const cents = splitCents(answer.trades, answer.coins, answer.byIdeas ?? '0');
  // What moves is one price, so everybody can check it: what stood here, and the change beside it, make the new figure to the cent.
  const [stands, apart] = [hereOf(account.value)!, hasApart(account.value)];
  const total = only ? add(nearest(stands), cents.change) : add(stands, answer.change);
  // A trade that a waiting order opens on the way has a line in this sum like every other one.
  const then = [
    ...answer.ends,
    ...answer.opened.flatMap((o) => (o.profit === null ? [] : [{ market: o.market, profit: o.profit, ends: o.ends }])),
  ];
  const profits = then.map((e) => e.profit);
  const had = then.map((e) => n.positions.get(e.market)?.profit ?? '0');
  const stood = then.map((e) => {
    const p = n.positions.get(e.market);
    return p ? nearest(madeInCents(p)) : '0';
  });
  const deltas = then.map((e, i) => sub(e.profit, had[i]!));
  // One that never moved takes no cent of what the others make.
  const moved = deltas.flatMap((d, i) => (only && isZero(d) ? [] : [i]));
  // Never assign a fee or a liquidation penalty to a trade unless the venue did.
  const shares = centsOf(
    moved.map((i) => deltas[i]!),
    add(...deltas) === answer.trades ? () => cents.trades : nearest,
  );
  const changes = deltas.map((_, i) => shares[moved.indexOf(i)] ?? '0');
  const rounded = only ? changes.map((c, i) => add(stood[i]!, c)) : centsOf(profits);
  const ends = new Map<string, Pick<(typeof answer.ends)[number], 'ends' | 'price'> & { profit: Dec; change: Dec }>(
    then.map((e, i) => [e.market, { ...e, profit: rounded[i]!, change: changes[i]! }]),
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
  const roundedCoins = centsTo(
    coinRows.map((c) => c.change),
    cents.coins,
  );
  // What stands above the open trades is theirs alone: what a waiting order opens has its own line and its own row.
  const opened = answer.opened.flatMap((o) => (o.profit === null ? [] : [o.market]));
  const ofOrders = add('0', ...opened.map((id) => ends.get(id)!.change));
  const profit = only
    ? sub(add(nearest(open!), cents.trades), ofOrders)
    : opened.length
      ? sub(add('0', ...rounded), ofOrders)
      : add(...profits);
  const places = n.each.filter((h) => h.asset === 'USDC' && !h.onItsWay && h.value !== null);
  const dollars = new Map<string, Dec>();
  if (only) {
    const held = n.coins.get(only.symbol)?.cents ?? '0';
    const [fill] = answer.own;
    // What was sold on the way becomes dollars. When nothing is left of the coin in any place, those are all of it.
    const none = isZero(coins.get(only.symbol)?.amount ?? '0');
    const got = !fill ? '0' : none ? add(held, cents.coins) : nearest(fill.cash);
    for (const [asset, coin] of coins)
      Object.assign(
        coin,
        asset === only.symbol
          ? { change: cents.coins, value: sub(add(held, cents.coins), got) }
          : { change: '0', value: n.coins.get(asset)?.cents ?? coin.value },
      );
    for (const h of places)
      dollars.set(
        h.where,
        h.where === 'trading' ? add(inCents(h)!, cents.trades, got) : add(inCents(h)!, h.where === 'ideas' ? cents.byIdeas : '0'),
      );
    return { at, parts: cents, answer, total, ends, profit, coins, dollars, apart };
  }
  // Apply the same rule to what remains in the account. A sale moves value from a coin to trading dollars.
  const proceeds = add(answer.trades, ...answer.own.map((c) => c.cash));
  const values = centsOf([
    ...coinRows.map((c) => c.value),
    ...places.map((h) =>
      h.where === 'trading' ? add(h.value!, proceeds) : h.where === 'ideas' ? add(h.value!, answer.byIdeas ?? '0') : h.value!,
    ),
  ]);
  coinRows.forEach((coin, i) => {
    coin.change = roundedCoins[i]!;
    coin.value = values[i]!;
  });
  places.forEach((h, i) => dollars.set(h.where, values[coinRows.length + i]!));
  return { at, parts: cents, answer, total, ends, profit, coins, dollars, apart };
}
/** Why there is no answer. `reading`: it is still coming. Otherwise nobody can say it now, and it says so as the chart beside it does. */
interface Missing {
  readonly reading: boolean;
  readonly words: string;
}
function missingOf(plug: Plug): Missing {
  const counted = countedOf(plug);
  if (counted === 'unread') return { reading: false, words: uncountedWords(plug) };
  // The chart does without these, and the total here doesn't. It isn't there either while another place is still being read, and then no gap says why.
  const seen = seenOf(plug);
  const parts = [plug.orders, seen.account, seen.holdings].map((one) => one.read());
  const account = seen.account.read();
  const gaps = plug.money?.gaps.read();
  const waits =
    counted === 'reading' ||
    parts.some((one) => one.is === 'loading') ||
    ('value' in account && hereOf(account.value) === null && !(gaps && 'value' in gaps && gaps.value.some((one) => !one.aside)));
  return waits
    ? { reading: true, words: 'Reading your prices and trades…' }
    : { reading: false, words: 'That can’t be counted right now.' };
}
type View = Ask & { back(): void } & (
    { result: NonNullable<ReturnType<typeof forecast>>; missing: null } | { result: null; missing: Missing }
  );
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
  useKnown(source?.also);
  // An idea's price can come after everything else. Only then this draws again, and not with every price.
  usePart<unknown, string>(source?.quotes ?? NEVER, () => (source ? countedOf(source) : ''));
  const asked = ask && { move: ask.move, ...(ask.only ? { only: ask.only } : {}), back };
  const result = ask && forecast(plug, ask);
  const value: View | null = asked && (result ? { ...asked, result, missing: null } : { ...asked, result: null, missing: missingOf(plug) });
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

/** The waiting orders that fill on the way there, each with what it makes, in the words of the order: "XRP buy at 0.76, stop at 0.7372". */
function Opened({ result }: { result: NonNullable<View['result']> }): ReactNode {
  const plug = usePlug(),
    by = marketsBy(plug);
  return result.answer.opened.map(({ market, met, profit }) => {
    const m = by.get(market) ?? null,
      name = m?.base ?? market;
    return (
      <span key={market}>
        {profit === null ? (
          `${name}: the waiting order isn’t counted`
        ) : (
          <>
            {name} {met.map((x) => `${metNoun(x.what)} at ${priced(m, x.price)}`).join(', ')}{' '}
            <b className={tone(result.ends.get(market)?.change)}>{cash(result.ends.get(market)?.change, true)}</b>
          </>
        )}
      </span>
    );
  });
}

export function PriceTotal({ phone = false }: { phone?: boolean }) {
  const view = useScenario()!;
  const { result, missing } = view;
  const [whole, cents] = result ? cash(result.total).split('.') : [missing!.reading ? '…' : 'Not known'];
  return (
    <div className="hero-sum price-total">
      {phone ? <h2>{result?.apart ? 'The open wallet would have' : 'Projected account value'}</h2> : <PriceNotice />}
      <strong className={phone ? 't-fig' : undefined}>
        {whole}
        {cents ? <i>.{cents}</i> : null}
      </strong>
      <p className={phone ? `t-more${missing ? ' says' : ''}` : undefined}>
        {result ? (
          <>
            <span className={tone(result.parts.change)}>{cash(result.parts.change, true)}</span>
            {result.apart && !phone ? <span>Open wallet only</span> : null}
            <span>
              Trades <b className={tone(result.parts.trades)}>{cash(result.parts.trades, true)}</b>
            </span>
            <span>
              Coins <b className={tone(result.parts.coins)}>{cash(result.parts.coins, true)}</b>
            </span>
            {isZero(result.parts.byIdeas) ? null : (
              <span>
                Ideas and copies <b className={tone(result.parts.byIdeas)}>{cash(result.parts.byIdeas, true)}</b>
              </span>
            )}
            <Opened result={result} />
            {/* With a trade open it stands in the note under "Change by trade". */}
            {result.answer.worst != null && !result.answer.ends.length ? (
              <span>
                At worst <b className={tone(result.answer.worst)}>{cash(result.answer.worst, true)}</b>
              </span>
            ) : null}
            {asOf(result.at) ? <span>{asOf(result.at)}</span> : null}
          </>
        ) : (
          <span>{missing!.words}</span>
        )}
      </p>
    </div>
  );
}

export function cashThere(s: View, where: string, has: Dec | null | undefined, borrowed: Dec = '0') {
  const own = has ? s.result?.dollars.get(where) : undefined;
  return own ? cash(add(own, borrowed)) : '–';
}
export const exitWord = (end: string | null | undefined, side?: ExitSide | null) =>
  end === 'liquidation'
    ? 'Liquidated'
    : end === 'stop'
      ? side
        ? `${stopCap(side)} hit`
        : 'Stop loss hit'
      : end === 'target'
        ? 'Take profit hit'
        : 'Open';
