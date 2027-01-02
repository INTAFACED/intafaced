/**
 * What a person had at earlier moments, and what changed it. No service keeps that for all their places together, so it is worked out:
 * from what they have now back through every move, with the exchange's own record of what trading made and the price of each coin then.
 * It counts only as far back as every one of those is known, and only if the moves explain what the trading account holds.
 */
import { PAR_ASSETS } from '../../../features/money/screen/standing';
import { add, dec, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import { centsNear, centsTo } from '../../base/cents.ts';
import type { Change, CoinChange, Dec, Point, Time } from '../../plug';
import { perKey, perObject } from '../store';
import type { Unseen } from './coins';
import type { Leg, Moved } from './moved';

/** What trading futures made, fees and funding included, from a moment until the last one the exchange recorded. */
export interface Made {
  readonly at: Time;
  readonly until: Scaled;
}
export interface PastIn {
  readonly now: Time;
  /** Everything that counts now: coins with a price, by the place they lie in. `value`: what it is worth. Without it nobody hears what each coin did. */
  readonly has: readonly (Leg & { readonly value?: Scaled })[];
  /** Coins that lie here now without a price, so they are neither in `has` nor in `worth`. */
  readonly unpriced?: readonly Pick<Leg, 'where' | 'asset'>[];
  /** What everything is worth now. */
  readonly worth: Scaled;
  readonly made: readonly Made[];
  readonly moved: readonly Moved[];
  /** Everything the exchange listed since the beginning explains the dollars in the trading account, but for this. Null: it doesn't. */
  readonly drift: Scaled | null;
  /** What the exchange itself wrote down. Left out: the lists alone say what lay there. */
  readonly said?: Said | undefined;
  /** The first moment from which each part is known, with what to say about the time before it. */
  readonly known: readonly { readonly from: Time; readonly words: string }[];
  /** What a coin was worth then. Dollars are never asked. */
  readonly price: (asset: string, at: Time) => Scaled | null;
  /** The same for a coin that moved, from the source every list of moves uses: then a deposit has one worth everywhere. */
  readonly paid?: PastIn['price'];
  /** Only the places named here. The whole of `has` and `worth` lies in them. */
  readonly only?: readonly Leg['where'][];
  readonly notes?: readonly string[];
  /** What trading had made at the end of the record that every `made` counts to. With it each moment says what had been made until then. */
  readonly end?: Scaled;
  /**
   * The moments whose worth is kept, on paper. A network fee that nobody can say hides every moment before it, but not these: what lay there then is
   * known without it, so the count goes on to them and names the fee (`Past.feesUnsaid`). Left out: the past stops at such a fee.
   */
  readonly keptAt?: readonly Time[];
}
/**
 * What the exchange wrote down as the worth of the whole trading account. Its record of what the futures made leaves cents out at every change, and a
 * day that is counted from it alone is off by all of them. `of`: the moments of that record, which have to be put right. `within`: more than this is
 * another thing, and the lists stand.
 */
export interface Said {
  readonly at: ReadonlyMap<Time, Scaled>;
  readonly of: ReadonlySet<Time>;
  readonly within: Scaled;
}
export interface Parts {
  readonly deposits: Scaled;
  readonly withdrawals: Scaled;
  /** To and from sub-accounts and vaults, and to their own main key, which nothing here counts. */
  readonly apart: Scaled;
  /** What of `apart` went between two of their own wallets: nothing at all, once both are added up. */
  readonly crossed: Scaled;
  readonly trading: Scaled;
  readonly funding: Scaled;
  readonly fees: Scaled;
}
/** One coin in one place at a moment, in dollars. */
interface Coin {
  readonly where: Leg['where'];
  readonly asset: string;
  /** What it was worth then. */
  readonly worth: Scaled;
  /**
   * What was put into it from then until now, at the prices of that time, less what was taken out. `into`: only what was put in, and not what
   * came from another of the person's places, where it counts already.
   */
  readonly put: Scaled;
  readonly into: Scaled;
  /** What buying and selling it cost since. */
  readonly fees: Scaled;
}
/** What everything was worth at a moment, and what each part brought from then until now. */
export interface Moment extends Parts {
  /** Coins that no list saw come, and the price at which they count in `worth`. Only on paper. */
  readonly unseen?: readonly { readonly asset: string; readonly amount: Scaled; readonly price: Scaled }[];
  readonly t: Time;
  readonly worth: Scaled;
  /** Each coin for itself. Together they come to `coins` of a change. Left out: a move since then can't be put to one coin. */
  readonly each?: Readonly<Record<string, Coin>>;
  /** What trading had made until then, on the exchange's own scale. Only where `end` was said. */
  readonly made?: Scaled;
  /** What savings made from then until now, which `worth` is without. Only on paper (`months-savings.ts`). */
  readonly savings?: Scaled;
}
export interface Past {
  /** Oldest first. The last one is now. */
  readonly moments: readonly Moment[];
  readonly note: string | null;
  /** Why nothing is known of the time before the first moment. Null: they had nothing here before it. */
  readonly stopped: string | null;
  /** Some prices are still being read: then moments are missing that will come. */
  readonly waiting?: boolean;
  /** Something of theirs moved long before the first moment, so what they had before it isn't known. */
  readonly older?: boolean;
  /** Something couldn't be read just now and is left out, so that another look can find more. */
  readonly partial?: true;
  /** It stopped at a coin that has no price now, and goes further back once that is read. */
  readonly unpriced?: true;
  /** What a coin cost at a moment, as it was counted here, and which coins there are. */
  readonly costs?: { readonly coins: readonly string[]; readonly price: PastIn['price'] };
  /** What lies there now, while the moments are still those of before something moved that no list explains yet. Left out: the last moment. */
  readonly lies?: Scaled;
  /** What savings made since the beginning. Every moment but the last one has all of it in its worth, as if it had lain there already. */
  readonly grown?: Dec;
  /** Everything that lies there now and that no list explains, as it counts now. Only on paper. */
  readonly unlisted?: readonly Unseen[];
  /** When the wallet paid a network fee that nobody can say. It is in no sum here, so each moment before it is too low by that fee. Left out: never. */
  readonly feesUnsaid?: readonly Time[];
  /** What came in or went out in a coin whose price at that moment isn't final yet, so its worth still moves. Only on paper. Left out: none. */
  readonly estimated?: readonly { readonly at: Time; readonly way: 'in' | 'out' }[];
}
const SMALL = dec('1')!;
/** How far our price of a coin at a past moment can stand from the one the exchange counted it at. */
const PRICED_APART = dec('0.02')!;
export const NOTHING: Parts = { deposits: ZERO, withdrawals: ZERO, apart: ZERO, crossed: ZERO, trading: ZERO, funding: ZERO, fees: ZERO };

export const isDollar = (asset: string) => PAR_ASSETS.has(asset);
/** What a coin goes by here. One that calls itself a dollar and isn't one of those the exchange takes has a name of its own: every screen reads "USDC" as dollars. */
export const calledHere = (asset: string, sure: boolean): string => (sure || !isDollar(asset) ? asset : `Other ${asset}`);
/** What an amount of a coin was worth at a moment. Null: its price then isn't known. */
export function worthAt(leg: Pick<Leg, 'asset' | 'amount'>, at: Time, price: PastIn['price']): Scaled | null {
  if (leg.amount === ZERO || isDollar(leg.asset)) return leg.amount;
  const each = price(leg.asset, at);
  return each === null ? null : times(leg.amount, each);
}

/** What trading had made at each moment, counted from the beginning of the record. */
type Line = readonly { readonly at: string; readonly value: Dec }[];
/**
 * The futures result between any two moments, from several of the exchange's records. A finer one wins where both have a moment.
 *
 * Every record counts from a beginning of its own and ends when it was read, up to a minute apart, and the open trades go on in between. Laid end on
 * end, a day of last month was worth something else after every read. So each is laid on `whole`, the one that `drift` counts from, by the last
 * moment that both hold. `ahead`: for one that shares none, what was made between its end and the end of `whole`.
 */
export function madeOf(records: readonly Line[], whole: Line = records[0] ?? [], ahead: (record: number) => Scaled = () => ZERO): Made[] {
  const end = dec(whole.at(-1)?.value);
  if (end === null) return [];
  const laid = new Map<Time, Scaled>();
  const lay = (line: Line, by: Scaled) => {
    const times: Time[] = [];
    for (const { at, value } of line) {
      const then = dec(value);
      if (then === null) continue;
      const time = Date.parse(at);
      laid.set(time, add(then, by));
      times.push(time);
    }
    return times;
  };
  const reference = lay(whole, ZERO);
  const by = new Map<Time, Scaled>();
  records.forEach((line, i) => {
    const last = dec(line.at(-1)?.value);
    if (last === null) return;
    const both = line === whole ? undefined : line.findLast((one) => laid.has(Date.parse(one.at)) && dec(one.value) !== null);
    // Read the final value at each recorded time after the whole line is laid, including any repeated time.
    const times =
      line === whole ? reference : lay(line, both ? sub(laid.get(Date.parse(both.at))!, dec(both.value)!) : sub(sub(end, ahead(i)), last));
    for (const at of times) by.set(at, sub(end, laid.get(at)!));
  });
  return [...by].map(([at, until]) => ({ at, until })).sort((a, b) => a.at - b.at);
}

type Priced = (leg: Pick<Leg, 'asset' | 'amount'>) => Scaled | null;
/** What a leg of a move was worth when it moved. A coin that was bought or sold for dollars says it itself. */
const worthIn =
  (one: Moved, price: PastIn['price']): Priced =>
  (leg) =>
    worthAt(leg, one.at, (asset, at) => (asset === one.each?.asset ? one.each.price : price(asset, at)));
/** What a move cost in dollars. */
function feeOf(one: Moved, price: PastIn['price'], only?: PastIn['only']): Scaled | null {
  if (one.networkFeeUnknown && (!only || only.includes('wallet'))) return null;
  if (!one.fee || (only && !only.includes(one.fee.where))) return ZERO;
  return isDollar(one.fee.asset) ? one.fee.amount : worthIn(one, price)(one.fee);
}
/** The same move without the network fee that nobody can say, for whoever names it instead. */
export const withoutUnsaidFee = (one: Moved): Moved => ({ ...one, networkFeeUnknown: undefined });
/** What one move was worth in dollars, by what it was. Null where a price of that moment isn't known. */
export function partsOf(one: Moved, price: PastIn['price'], only?: PastIn['only']): Parts | null {
  const fee = feeOf(one, price, only);
  if (fee === null) return null;
  const parts: Parts = { ...NOTHING, trading: one.closed, funding: one.funding, fees: -fee };
  if (one.kind === 'spot' || one.kind === 'perp' || one.kind === 'funding' || one.kind === 'swap' || one.kind === 'gas') return parts;
  const worth = worthIn(one, price);
  let put = fee;
  for (const leg of one.legs) {
    if (only && !only.includes(leg.where)) continue;
    const value = worth(leg);
    if (value === null) return null;
    put = add(put, value);
  }
  // What went to another wallet of theirs is as much theirs as before.
  // $6.56 for the fees of their own main key stood under "Went out", beside payments of $50.14 (the beta, 2 Jan 2027)
  if (one.crosses !== undefined) return { ...parts, apart: put, crossed: put };
  if (one.kind === 'apart' || one.toOwnKey) return { ...parts, apart: put };
  return put >= ZERO ? { ...parts, deposits: put } : { ...parts, withdrawals: put };
}

/** What lies where nobody can read isn't in the total, so what came there or left it is in no change of the total either. */
export const readable = ({ moved, dark }: { readonly moved: readonly Moved[]; readonly dark: string }): readonly Moved[] => {
  const by = new Map(JSON.parse(dark) as [string, readonly string[] | null][]);
  const hidden = ({ on, state }: Moved, leg: Leg) => {
    if (leg.where !== 'wallet') return false;
    // what arrived and stands in no list that can be read lies where one can't
    const places = on !== undefined ? [by.get(on)] : state === 'done' ? [...by.values()] : [];
    return places.some((coins) => coins === null || coins?.includes(leg.asset) === true);
  };
  if (by.size === 0) return moved;
  const dimmed = (one: Moved) => one.legs.some((leg) => !leg.gas && hidden(one, leg));
  // Each side of a swap is a line of its own, in one transaction. With one side out of sight the other came in or went out: nobody made or lost it.
  const halves = new Set(moved.flatMap((one) => (one.kind === 'swap' && dimmed(one) && one.proof ? [one.proof.value] : [])));
  return moved.map((one) => {
    const legs = one.legs.some((leg) => hidden(one, leg)) ? one.legs.filter((leg) => !hidden(one, leg)) : one.legs;
    // a cost nobody saw leave is no cost of what can be read
    const fee = one.fee?.gas && hidden(one, one.fee) ? null : one.fee;
    const left = legs.find((leg) => !leg.gas);
    if (one.kind === 'swap' && left && one.proof && halves.has(one.proof.value))
      return { ...one, legs, fee, kind: left.amount > ZERO ? ('in' as const) : ('out' as const) };
    return legs === one.legs ? one : { ...one, legs, fee };
  });
};

const nameOf = ({ where, asset }: Pick<Leg, 'where' | 'asset'>) => `${where} ${asset}`;
/**
 * What a move put into each coin, in dollars, so that all of them together are exactly what it did to everything but the dollars. A coin whose price
 * then isn't known takes what the others leave. Null: there are two of those.
 */
function putInto(one: Moved, parts: Parts, price: PastIn['price'], only?: PastIn['only']): (readonly [Leg, Scaled])[] | null {
  // what the network took is out of its own coin, whatever else the transaction moved
  const isGas = (leg: Leg) => leg.gas === true && !isDollar(leg.asset);
  const every = only ? one.legs.filter((leg) => only.includes(leg.where)) : one.legs;
  const here = every.filter((leg) => !isGas(leg));
  const gas = every.filter(isGas).map((leg) => [leg, worthAt(leg, one.at, price) ?? ZERO] as const);
  const dollars = sumOf(here.filter((leg) => isDollar(leg.asset)).map((leg) => leg.amount));
  const all = sub(sumOf([parts.deposits, parts.withdrawals, parts.apart, parts.fees]), sumOf(gas.map(([, value]) => value)));
  const coins = here.filter((leg) => !isDollar(leg.asset));
  const each = coins.map((leg) => worthAt(leg, one.at, (asset, at) => (asset === one.each?.asset ? one.each.price : price(asset, at))));
  const [blind, ...more] = each.flatMap((value, i) => (value === null ? [i] : []));
  if (more.length > 0) return null;
  const rest = sub(sub(all, dollars), sumOf(each.flatMap((value) => value ?? [])));
  // one dollar that was given for another has no coin: it stands for itself
  const takes =
    blind ??
    Math.max(
      0,
      coins.findIndex((leg) => leg.amount > ZERO),
    );
  const legs = coins.length > 0 ? coins : here.slice(0, rest === ZERO ? 0 : 1);
  return [...legs.map((leg, i) => [leg, i === takes ? add(each[i] ?? ZERO, rest) : (each[i] ?? ZERO)] as const), ...gas];
}

/** The newest first. */
const newest = perObject((moved: readonly Moved[]): readonly Moved[] => [...moved].sort((a, b) => b.at - a.at));

/**
 * A moment that is over, without the dollars that lie there now and without what trading made until now. Those two change at every price; nothing
 * else in here does, and together they come to the same worth of that moment whatever they are now.
 */
interface Step {
  /** Which of the moments it is. */
  readonly of: number;
  /** What every coin was worth then, less the dollars that moved since. */
  readonly rest: Scaled;
  /** What lay in the wallet in dollars, less what lies there now. */
  readonly wallet: Scaled;
  /** The same for the trading account, without what was made. */
  readonly trading: Scaled;
  /** What the coins were worth that lay there too. */
  readonly coins: Scaled;
  /** How far that, and every other dollar there, can stand from what the exchange counted them at: our price of a coin is that of a candle. */
  readonly unsure: Scaled;
  readonly since: Parts;
  readonly futures: Scaled;
  readonly each: Pick<Moment, 'each'>;
}
interface Way {
  /** One for each moment, the newest first, as far as everything is known. */
  readonly steps: readonly Step[];
  readonly stopped: string | null;
  readonly unpriced?: true;
  readonly feesUnsaid?: readonly Time[];
}
interface WayIn extends Pick<PastIn, 'moved' | 'known' | 'price' | 'only' | 'unpriced' | 'keptAt'> {
  /** The moments, the newest first. */
  readonly times: readonly Time[];
  /** What lies there now but the dollars. */
  readonly coins: readonly Leg[];
  /** Each coin's worth of now is known, so what each of them did can be told. */
  readonly told: boolean;
  readonly paid: PastIn['price'];
}
const eachOf = (moves: ReadonlyMap<string, Omit<Coin, 'worth'>> | null, worths: readonly (Leg & { readonly value?: Scaled })[]) => {
  if (!moves) return {};
  const each: Record<string, Coin> = {};
  for (const [name, one] of moves) each[name] = { ...one, worth: ZERO };
  for (const { where, asset, value = ZERO } of worths) {
    const was = each[nameOf({ where, asset })] ?? { where, asset, worth: ZERO, put: ZERO, into: ZERO, fees: ZERO };
    each[nameOf(was)] = { ...was, worth: add(was.worth, value) };
  }
  return { each };
};

const FEE_UNSAID = 'The network fee is unknown.';
/** From now back through every move. */
function wayBack({ moved, known, price, only, times: moments, coins, told, paid, unpriced = [], keptAt }: WayIn): Way {
  const amounts = new Map<string, Map<Leg['where'], Scaled>>();
  let [dollars, wallet, trading]: [Scaled, Scaled, Scaled] = [ZERO, ZERO, ZERO];
  const others = new Map<string, Scaled>();
  const put = ({ asset, where, amount }: Leg, way: 1n | -1n) => {
    if (isDollar(asset)) {
      dollars += way * amount;
      if (where === 'wallet') wallet += way * amount;
      if (where === 'trading') trading += way * amount;
      if (where === 'trading' && asset !== 'USDC') others.set(asset, (others.get(asset) ?? ZERO) + way * amount);
      return;
    }
    const places = amounts.get(asset) ?? new Map<Leg['where'], Scaled>();
    amounts.set(asset, places.set(where, (places.get(where) ?? ZERO) + way * amount));
  };
  for (const one of coins) put(one, 1n);
  const blind = new Set(unpriced.map(nameOf));

  /** Since then, coin by coin. Null: from here back nobody can tell it for each. */
  let moves: Map<string, Omit<Coin, 'worth'>> | null = told ? new Map() : null;
  const steps: Step[] = [];
  const feesUnsaid: Time[] = [];
  const firstKept = Math.min(Infinity, ...(keptAt ?? []));
  const rows = newest(moved);
  const from = Math.max(-Infinity, ...known.map((one) => one.from));
  let [next, since, futures]: [number, Parts, Scaled] = [0, NOTHING, ZERO];
  for (const [of, at] of moments.entries()) {
    if (at < from) return { steps, stopped: known.find((one) => one.from === from)?.words ?? null, feesUnsaid };
    for (; next < rows.length && rows[next]!.at > at; next++) {
      const one = rows[next]!;
      let parts = partsOf(one, paid, only);
      if (parts === null && one.networkFeeUnknown) {
        if (firstKept > at) return { steps, stopped: FEE_UNSAID, feesUnsaid };
        parts = partsOf(withoutUnsaidFee(one), paid, only);
        feesUnsaid.push(one.at);
      }
      if (parts === null) return { steps, stopped: `The price of ${one.asset} when it moved is unknown.`, feesUnsaid };
      for (const leg of one.legs) if (!only || only.includes(leg.where)) put(leg, -1n);
      if (moves && one.kind !== 'perp' && one.kind !== 'funding') {
        const own = putInto(one, parts, paid, only);
        const none = ({ where, asset }: Pick<Leg, 'where' | 'asset'>) => ({ where, asset, put: ZERO, into: ZERO, fees: ZERO });
        const came = new Map<string, Scaled>();
        for (const [{ asset }, value] of own ?? []) came.set(asset, add(came.get(asset) ?? ZERO, value));
        for (const [leg, value] of own ?? []) {
          const fresh = came.get(leg.asset)! < value ? came.get(leg.asset)! : value;
          const was = moves.get(nameOf(leg)) ?? none(leg);
          moves.set(nameOf(leg), { ...was, put: add(was.put, value), into: fresh > ZERO ? add(was.into, fresh) : was.into });
        }
        if (one.kind === 'spot' && one.fee && parts.fees !== ZERO) {
          const of = { where: one.fee.where, asset: one.asset };
          const was = moves.get(nameOf(of)) ?? none(of);
          moves.set(nameOf(of), { ...was, fees: sub(was.fees, parts.fees) });
        }
        if (own === null) moves = null;
      }
      if (one.kind === 'perp') {
        futures = sub(futures, parts.fees);
        // what an idea made is in no record of the exchange that this is counted with, so it stands in its own place
        for (const leg of one.legs) if (!only || only.includes(leg.where)) futures = add(futures, leg.amount);
      }
      since = {
        deposits: add(since.deposits, parts.deposits),
        withdrawals: add(since.withdrawals, parts.withdrawals),
        apart: add(since.apart, parts.apart),
        crossed: add(since.crossed, parts.crossed),
        // closed trades are in the exchange's own record already, with what the open ones made
        trading: ZERO,
        funding: add(since.funding, parts.funding),
        fees: add(since.fees, parts.fees),
      };
    }
    // too low by a fee that nobody can say, and only what is kept says what it was
    if (feesUnsaid.length > 0 && !keptAt?.includes(at)) continue;
    let rest = dollars;
    const worths: (Leg & { value: Scaled })[] = [];
    for (const [asset, places] of amounts) {
      // Some of what came in since then lies here without a price: whoever takes it for nothing tells its whole worth as a loss.
      if (blind.size > 0 && [...places].some(([where, amount]) => amount < ZERO && blind.has(nameOf({ where, asset }))))
        return { steps, stopped: `The price of ${asset} is unknown right now.`, unpriced: true, feesUnsaid };
      const lay = [...places].map(([where, amount]) => ({ where, asset, amount, value: worthAt({ asset, amount }, at, price) }));
      if (lay.some((one) => one.value === null)) return { steps, stopped: `The price of ${asset} before then is unknown.`, feesUnsaid };
      const value = sumOf(lay.map((one) => one.value!));
      // not every list tells a network's own fee, so a coin that paid some can come out a little under nothing
      if (value < ZERO) {
        if (value > -SMALL) continue;
        return { steps, stopped: `Some incoming ${asset} isn’t in your history.`, feesUnsaid };
      }
      worths.push(...lay.map((one) => ({ ...one, value: one.value! })));
      rest = add(rest, value);
    }
    const inCoins = sumOf(worths.filter((one) => one.where === 'trading').map((one) => one.value));
    const priced = sumOf([inCoins, ...[...others.values()].map((one) => (one < ZERO ? -one : one))]);
    steps.push({
      of,
      rest,
      wallet,
      trading,
      coins: inCoins,
      unsure: times(priced, PRICED_APART),
      since,
      futures,
      each: eachOf(moves, worths),
    });
  }
  return { steps, stopped: feesUnsaid.length > 0 ? FEE_UNSAID : null, feesUnsaid };
}

const alike = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined, same: (x: T, y: T) => boolean): boolean =>
  a === b || (a !== undefined && b !== undefined && a.length === b.length && a.every((one, i) => same(one, b[i]!)));
const isSame = (a: WayIn, b: WayIn): boolean =>
  a.moved === b.moved &&
  a.price === b.price &&
  a.paid === b.paid &&
  a.told === b.told &&
  alike(a.times, b.times, Object.is) &&
  alike(a.coins, b.coins, (x, y) => x.where === y.where && x.asset === y.asset && x.amount === y.amount) &&
  alike(a.known, b.known, (x, y) => x.from === y.from && x.words === y.words) &&
  alike(a.unpriced, b.unpriced, (x, y) => x.where === y.where && x.asset === y.asset) &&
  alike(a.keptAt, b.keptAt, Object.is) &&
  alike(a.only, b.only, Object.is);
/** The last way back, for whoever asks for the same past again at every new price: only the dollars of now and what trading made are counted anew. */
export interface WayKept {
  last?: { readonly from: WayIn; readonly is: Way };
}

/**
 * As far back as the lists explain the dollars in the wallet. Before that they say that less than nothing lay there: more came in than is there or is
 * listed as gone, and whoever counts on takes it off that day: a month began with −$1,871.01 (the beta, 27 Dec 2026).
 * On which day they left nobody knows, so what is told of the time since can be too low, and the words say so.
 */
function heldBy(inWallet: Scaled, way: Way): Way {
  const unsaid = way.steps.findIndex(({ wallet }) => add(inWallet, wallet) <= -SMALL);
  return unsaid < 0
    ? way
    : {
        ...way,
        steps: way.steps.slice(0, unsaid),
        stopped: 'Some outgoing dollars aren’t in your history, so your balance then may have been higher.',
      };
}

/** The coins in the trading account at the price the exchange counted them at: `less` of all that they were worth by ours, each by its part. */
function atTheirs({ each }: Pick<Moment, 'each'>, less: Scaled, all: Scaled): Pick<Moment, 'each'> {
  if (!each) return {};
  const there = Object.keys(each).filter((name) => each[name]!.where === 'trading' && each[name]!.worth !== ZERO);
  let left = less;
  const part = (name: string, i: number): Scaled => {
    const own = i === there.length - 1 ? left : (less * each[name]!.worth) / all;
    left = sub(left, own);
    return own;
  };
  return {
    each: {
      ...each,
      ...Object.fromEntries(there.map((name, i) => [name, { ...each[name]!, worth: sub(each[name]!.worth, part(name, i)) }])),
    },
  };
}

/** The first moments have to be ones the exchange recorded: only there is it known what the open trades had made. */
export function pastOf(all: PastIn, kept: WayKept = {}): Past | { readonly why: string } {
  if (all.drift === null) return { why: 'The exchange’s history doesn’t match your balance. The cause of the difference is unknown.' };
  const { drift, end } = all;
  const made = recordedOf(all).reverse();
  const coins = all.has.filter((one) => !isDollar(one.asset));
  const told = all.has.every((one) => one.value !== undefined);
  const { moved, known, price, only, unpriced, keptAt, paid = price } = all;
  const times = made.map((one) => one.at);
  const from: WayIn = {
    moved,
    known,
    price,
    paid,
    told,
    coins,
    times,
    ...(only ? { only } : {}),
    ...(unpriced ? { unpriced } : {}),
    ...(keptAt ? { keptAt } : {}),
  };
  if (!kept.last || !isSame(kept.last.from, from)) kept.last = { from, is: wayBack(from) };
  const inWallet = sumOf(all.has.filter((one) => one.where === 'wallet' && isDollar(one.asset)).map((one) => one.amount));
  const { steps, stopped, unpriced: blind, feesUnsaid = [] } = heldBy(inWallet, kept.last.is);
  if (steps.length === 0 && stopped !== null) return { why: stopped };

  const dollars = sumOf(all.has.filter((one) => isDollar(one.asset)).map((one) => one.amount));
  const said = isPlain(all.has, unpriced) ? all.said : undefined;
  // From the first dollar in a vault or a loan on, that stands in the figure too.
  const alone = Math.min(...moved.filter((one) => one.beside !== undefined).map((one) => one.at));
  const inTrading = sumOf(all.has.filter((one) => one.where === 'trading' && isDollar(one.asset)).map((one) => one.amount));
  let off = ZERO;
  const moments = steps.map(({ of, rest, trading, coins: inCoins, unsure, since, futures, each }): Moment => {
    const { at, until } = made[of]!;
    const wrote = said?.at.get(at);
    let priced = ZERO;
    if (said && wrote !== undefined && at < alone) {
      const more = sub(sub(sumOf([inTrading, trading, inCoins]), add(until, drift)), wrote);
      const size = (one: Scaled) => (one < ZERO ? -one : one);
      // What the price of a coin can explain is its price: the day is worth what was written, and nobody made or lost it by trading.
      if (inCoins > ZERO && size(sub(more, off)) < unsure) priced = sub(more, off);
      else if (size(more) <= said.within && size(sub(more, off)) >= unsure) off = more;
    }
    // A moment between two of the record was counted from now, trade by trade, and lacks no cent.
    const result = add(add(until, drift), said?.of.has(at) ? off : ZERO);
    return {
      ...since,
      trading: add(sub(result, since.funding), futures),
      t: at,
      worth: sub(add(sub(rest, result), dollars), priced),
      ...(priced === ZERO ? each : atTheirs(each, priced, inCoins)),
      ...(end === undefined ? {} : { made: sub(end, until) }),
    };
  });
  const now: Moment = { ...NOTHING, t: all.now, worth: all.worth, ...eachOf(told ? new Map() : null, coins) };
  const note = all.notes?.length ? all.notes.join(' ') : null;
  return {
    moments: [...moments.reverse(), now],
    note,
    stopped,
    ...(blind ? { unpriced: blind } : {}),
    ...(feesUnsaid.length > 0 ? { feesUnsaid } : {}),
  };
}

/**
 * Whether what the exchange wrote down can be held against the lists. It counts another dollar at its price, and here it stands at a dollar.
 */
const isPlain = (has: PastIn['has'], unpriced: PastIn['unpriced']): boolean =>
  !has.some((one) => one.where === 'trading' && isDollar(one.asset) && one.asset !== 'USDC' && one.amount !== ZERO) &&
  !unpriced?.some((one) => one.where === 'trading');
/** Every record begins with a zero of its own, also where money lay there already, and that says nothing. */
export const saidIn = perObject((line: Line): ReadonlyMap<Time, Scaled> => {
  const at = new Map<Time, Scaled>();
  line.forEach((one, i) => {
    const worth = dec(one.value);
    if (worth !== null && !(i === 0 && worth === ZERO)) at.set(Date.parse(one.at), worth);
  });
  return at;
});

/** The moments that the exchange recorded. It ends its record with this very moment, which `now` already is. */
const recordedOf = ({ made, now }: Pick<PastIn, 'made' | 'now'>) => made.filter(({ at }) => at <= now - 30_000);

const LONG = { '1D': 1, '1W': 7, '1M': 30, '3M': 91, '1Y': 365, ALL: Infinity } as const;
/** The moments of a range: from the last one recorded before it, or the first of all, until now. */
export const within = (past: Past, range: keyof typeof LONG): readonly Moment[] => sinceRange(past.moments, range);
export function sinceRange<T extends { readonly t: Time }>(moments: readonly T[], range: keyof typeof LONG): readonly T[] {
  const start = (moments.at(-1)?.t ?? 0) - LONG[range] * 86_400_000;
  return moments.slice(
    Math.max(
      0,
      moments.findLastIndex((one) => one.t <= start),
    ),
  );
}

/**
 * `fees` of a range's change, before anybody knows what the coins cost at its first moment: the fees are the only part that needs no such price. That
 * first moment is one the exchange recorded or one worked out between two of its records. Null: a fee lies in that gap, or a part isn't known so far
 * back, and then only the whole past can tell which moment it is. Null as well where a move is missing from the lists: its fee is missing too.
 */
export function feesBefore(
  all: Pick<PastIn, 'now' | 'made' | 'moved' | 'known' | 'drift' | 'only'> & { readonly paid: PastIn['price'] },
  range: keyof typeof LONG,
): Scaled | null {
  const from = all.now - LONG[range] * 86_400_000;
  const records = recordedOf(all);
  const first = records.findLast(({ at }) => at <= from) ?? records[0];
  if (!first || all.drift === null || all.known.some((one) => one.from > first.at)) return null;
  let fees = ZERO;
  for (const one of all.moved) {
    if (one.at <= first.at || (!one.fee && !one.networkFeeUnknown)) continue;
    const cost = one.at <= from ? null : feeOf(one, all.paid, all.only);
    if (cost === null) return null;
    fees = sub(fees, cost);
  }
  return fees;
}

const MINUTE = 60_000;
/** Further apart than this, nobody knows what happened in between. */
export const HOLE = {
  '1D': 65 * MINUTE,
  '1W': 270 * MINUTE,
  '1M': 270 * MINUTE,
  '3M': 1_800 * MINUTE,
  '1Y': 1_800 * MINUTE,
  ALL: 1_800 * MINUTE,
};
/** Marks the way over a hole. */
export const holed = (points: readonly Point[], hole: number): readonly Point[] =>
  points.map((one, i) => (i > 0 && one.t - points[i - 1]!.t > hole ? { ...one, gap: true as const } : one));
/** External: Hyperliquid draws an account's whole life with points two weeks apart at most, and its last month, week and day closer. */
export const JOINED_MS = 15 * 86_400_000;
/** What an account was worth before it was copied comes from that line. It is one line there, so it is one here too, up to when it was read. */
export const joinedUntil = (points: readonly Point[], read: Time): readonly Point[] =>
  points.map((one, i) =>
    one.gap && i > 0 && one.t <= read && one.t - points[i - 1]!.t <= JOINED_MS ? { t: one.t, v: one.v, thin: true as const } : one,
  );
/**
 * Why the time in which a range begins isn't known: a sum from another moment would be called "today" and be another day's. Null: it is known, or
 * they had nothing here yet.
 */
export function unread(past: Past, range: keyof typeof LONG): string | null {
  const [first, now] = [within(past, range)[0], past.moments.at(-1)];
  if (!first || !now) return null;
  const from = now.t - LONG[range] * 86_400_000;
  if (first.t > from + HOLE[range]) return past.stopped;
  return first.t < from - HOLE[range] ? 'Some prices of that time are missing.' : null;
}

/**
 * What each coin did between two moments, the fees of its own trades inside, in whole cents: with the rest in cents they come to the sum in cents.
 * One that is sold out made what Activity and the search say it
 * made, so it is rounded like everywhere, and the line of the trades beside it takes what is left.
 */
function coinsOf(a: Moment, b: Moment, sum: Scaled, coins: Scaled): readonly CoinChange[] | null {
  if (!a.each || !b.each) return null;
  const names = [...new Set([...Object.keys(a.each), ...Object.keys(b.each)])];
  const rows = names.map((name) => {
    const [from, to] = [a.each![name], b.each![name]];
    const { where, asset } = (from ?? to)!;
    const part = (of: 'put' | 'into' | 'fees') => sub(from?.[of] ?? ZERO, to?.[of] ?? ZERO);
    const made = sub(sub(sub(to?.worth ?? ZERO, from?.worth ?? ZERO), part('put')), part('fees'));
    const gone = (to?.worth ?? ZERO) === ZERO;
    return { where, asset, made, had: add(from?.worth ?? ZERO, part('into')), fees: part('fees'), gone, cents: centsNear(made) };
  });
  const others = add(sub(sum, coins), sumOf(rows.map((one) => one.fees)));
  const fixed = (one: (typeof rows)[number]) => one.gone && others !== ZERO;
  const open = rows.filter((one) => !fixed(one));
  const whole = centsNear(sum) - centsNear(others) - sumOf(rows.filter(fixed).map((one) => one.cents));
  centsTo(
    open.map((one) => str(one.made)),
    str(whole),
  ).forEach((cents, i) => void (open[i]!.cents = dec(cents)!));
  return rows.map(({ where, asset, had, made, cents }) => ({
    where,
    asset,
    made: str(cents),
    exact: str(made),
    had: str(had),
  }));
}

/** What changed between two moments. What nothing else explains is what the coins did by their price, so the parts always add up. */
export function changeOf(a: Moment, b: Moment, note: string | null = null): Change {
  const part = (of: keyof Parts) => sub(a[of], b[of]);
  const made = sumOf([part('trading'), part('funding'), part('fees')]);
  const rest = sumOf([part('deposits'), part('withdrawals'), part('apart'), made]);
  const coins = sub(sub(b.worth, a.worth), rest);
  const by = coinsOf(a, b, add(coins, made), coins);
  return {
    from: str(a.worth),
    to: str(b.worth),
    deposits: str(part('deposits')),
    withdrawals: str(part('withdrawals')),
    ...(part('apart') === ZERO ? {} : { apart: str(part('apart')) }),
    trading: str(part('trading')),
    coins: str(coins),
    funding: str(part('funding')),
    fees: str(part('fees')),
    ...(by ? { by } : {}),
    ...(note === null ? {} : { note }),
  };
}

/** The same moves as the exchange sees them: what left for the trading account and hasn't come in yet is no money of it, and explains none of it. */
export const cameIn = perObject((moved: readonly Moved[]): readonly Moved[] => {
  const waits = (one: Moved, leg: Leg) => one.state === 'on its way' && leg.where === 'trading' && leg.amount > ZERO;
  if (!moved.some((one) => one.legs.some((leg) => waits(one, leg)))) return moved;
  return moved.map((one) => (one.legs.some((leg) => waits(one, leg)) ? { ...one, legs: one.legs.filter((leg) => !waits(one, leg)) } : one));
});
/** Whether it did anything in one of these places. What never happened is told where it was asked for. */
export const touches = (one: Moved, only: readonly Leg['where'][]): boolean =>
  one.legs.length === 0
    ? one.where !== null && (only as readonly string[]).includes(one.where)
    : [...one.legs, ...(one.fee ? [one.fee] : [])].some((leg) => only.includes(leg.where));

/** What every move since then put into the dollars of the trading account. */
export const listedSince = perObject((moved: readonly Moved[]) =>
  perKey((from) => {
    const after = Number(from);
    let sum = ZERO;
    for (const one of moved) {
      if (!(one.at > after)) continue;
      for (const leg of one.legs) {
        if (leg.where === 'trading' && isDollar(leg.asset)) sum = add(sum, leg.amount);
      }
    }
    return sum;
  }),
);

/** What a price can do to the open trades between two reads: a dollar, and half a percent of what is open. */
export const byPrice = (open: Scaled): Scaled => add(SMALL, times(open, dec('0.005')!));
/**
 * What nothing explains of the dollars in the trading account, counted from a moment when they were known: what the open trades made
 * since the exchange's last record. Null when it is more than a price can do in that time: then a move is missing from the lists.
 */
export function driftOf(
  dollars: Scaled,
  start: { readonly at: Time; readonly worth: Scaled; readonly made: Scaled },
  moved: readonly Moved[],
  open: Scaled,
): Scaled | null {
  const left = sub(dollars, sumOf([start.worth, start.made, listedSince(moved)(String(start.at))]));
  return (left < ZERO ? -left : left) <= byPrice(open) ? left : null;
}
