/**
 * What answers while it is typed: "500 usd in btc", "btc 44200 to liq", "funding eth", "what if btc -10", "sol at 60", "120*3"; and the
 * lines that aren't an order: "alert btc 90000", "move 100 to trading", "convert 50 usdc to hype".
 * An answer never invents: no price, no position or no figure is said in words.
 */
import { nearest } from '../cents.ts';
import { dayOf, spanWords } from '../day.ts';
import type { Dec, Known, Live, Market, MarketId, Plug, Order, Position, Quote, Range } from '../../plug.ts';
import type { MoneyDraft, Where } from '../../plug/money.ts';
import { wholeOf } from '../aside.ts';
import { atThat, ifClosed } from '../at-price.ts';
import { borrowedNow } from '../borrowed.ts';
import { entry, ifMoved, type Coin } from '../if-moved.ts';
import { abs, add, cmp, div, isDec, isZero, mul, neg, plain as clean, round, sign, sub, toStep } from '../dec.ts';
import { noBetter } from '../dollars.ts';
import { age, countdown, percent, price, size } from '../format.ts';
import { madeBy, madeUntil } from '../made.ts';
import { accountAmount, hasApart, hereOf, madeInCents, placeOf, unreadOf } from '../total.ts';
import { currentPosition } from '../cover.ts';
import { liquidationOf } from '../liquidation.ts';
import { metNoun } from '../stop-words.ts';
import { whileOpen } from '../tell-here.ts';
import { whileAway } from '../waits.ts';
import { movePicture, type AccountPicture } from './account-picture.ts';
import { ownedNow } from './beside.ts';
import { room, sendMoney } from './deeds.ts';
import { clockTime } from '../shared.ts';
import { doneLine, limitLine, moveLine } from './limits.ts';
import { DOING } from './lines.ts';
import { besideTheirs } from './looked-at.ts';
import { label, type Shelf } from './markets.ts';
import { BEGUN, NEAR, fits, typedOf } from './match.ts';
import { plain } from './plain.ts';
import { myNotes } from './my-notes.ts';
import { myResults } from './my-results.ts';
import { trailLine, watchLine } from './newer-lines.ts';
import { targetsLine } from './several-targets.ts';
import { term } from './terms.ts';
import { asksSpend, canSpend, spendLive } from '../can-spend.ts';
import { manual, pageAsked, questionAsked } from '../manual.ts';
import { addLine, orderLine } from './what-is-there.ts';
import { realMoney } from './plain-questions.ts';
import { numbersIn, priceWord, whichDollars } from './numbers.ts';
import type { Act, Do, Row, Seen } from './rows.ts';
import { askWord, val, wording } from './rows.ts';
import { saleOf, type SaleAsk } from './sale.ts';
import { amountOf, cash } from './words.ts';
import { cap } from './cap.ts';

/** The row of an order that the exchange holds until the price breaks through. */
export const STOP_ENTRY = 'stop-entry';
/** The line under the answer to "can I sleep": the same question for an account that isn't here. Every screen that shows one answer shows this beside it. */
export const ANY_ACCOUNT = 'step:sleep';

type Tone = 'up' | 'down';
interface Said {
  title: string;
  note: string;
  tone?: Tone;
  of?: readonly MarketId[];
  from?: Live<unknown>;
  copy?: string;
  picture?: AccountPicture;
  /** The same words can give a rate without a position, and money with one. */
  rate?: true;
  more?: readonly Act[];
  /** What has to be said differently before there is an answer. */
  off?: string;
}
const tone = (a: Dec): Tone | undefined => (sign(a) > 0 ? 'up' : sign(a) < 0 ? 'down' : undefined);
const usd = (a: Dec, plus = false): string => `${cash(a, plus)} USDC`;
const share = (a: Dec): string => percent(a, { places: 2 });
const at = (m: Market, p: Dec): string => price(p, m.priceStep(p));
const ratio = (to: Dec, from: Dec): Dec => (isZero(from) ? '0' : div(sub(to, from), from, 'half-up'));

/** Several with the same name: what is in front, then the future, then what trades most. */
export function marketsBy(s: Seen, names: Shelf, words: string): Market[] {
  const k = plain(words).replaceAll(' ', '');
  if (!k) return [];
  let ms: readonly Market[] = names.calls.get(k) ?? [];
  if (!ms.length) ms = names.said.get(k) ?? [];
  if (!ms.length && k.length >= 3) {
    const q = typedOf(words);
    ms = names.list.filter((x) => (fits(q, x.names) ?? 9) <= BEGUN).map((x) => x.market);
  }
  // The action writes a listing ID. A normalized pair alias can also name its future.
  const exact = words.trim().toLowerCase();
  const rank = (m: Market): number => (m.id === s.here ? 1e18 : 0) + (m.kind === 'perp' ? 1e16 : 0) + (s.volume.get(m.id) ?? 0);
  return [...ms].sort((a, b) => Number(b.id.toLowerCase() === exact) - Number(a.id.toLowerCase() === exact) || rank(b) - rank(a));
}
export function marketBy(s: Seen, names: Shelf, words: string): Market | null {
  return marketsBy(s, names, words)[0] ?? null;
}
/**
 * "pen": PENGU or PENDLE. "anth": two things with one ticker, at different prices. Outside the desk a sentence that acts asks which one and never takes
 * the largest. Empty: it is clear. On the desk the row says which market it took, and its review says it again.
 */
function unsure(s: Seen, names: Shelf, words: string): readonly Market[] {
  const k = plain(words).replaceAll(' ', ''),
    exact = names.calls.get(k) ?? names.said.get(k) ?? [];
  if (!s.host.owns || !k || exact.some((m) => !m.id.includes(':'))) return [];
  const q = typedOf(words),
    all = exact.length ? exact : k.length < 3 ? [] : names.list.filter((x) => (fits(q, x.names) ?? 9) <= BEGUN).map((x) => x.market),
    each = new Map<string, Market>();
  for (const m of [...all].sort((a, b) => (s.volume.get(b.id) ?? 0) - (s.volume.get(a.id) ?? 0))) {
    const a = val(s.plug.daily?.asset(m.id).read()),
      id = a?.id ?? m.base;
    if (!each.has(id)) each.set(id, names.by.get(a?.main ?? m.id) ?? m);
  }
  return each.size > 1 ? [...each.values()].slice(0, 5) : [];
}
const WHICH = 'Which one do you mean?';
/** The same sentence, once for each thing it could mean. */
const eachOf = (all: readonly Market[], text: string, word: string): string[] =>
  all.map((m) =>
    text
      .trim()
      .replace(
        new RegExp(`\\b${word.replace(/[^\p{L}\p{N} ]/gu, '.')}\\b`, 'iu'),
        all.some((x) => x !== m && x.base === m.base) ? m.id : m.base.toLowerCase(),
      ),
  );
const quoteOf = (s: Seen, m: Market): Known<Quote> => s.plug.quote(m.id).read();
const markOf = (s: Seen, m: Market): Dec | null => {
  const p = val(quoteOf(s, m))?.mark;
  return p && sign(p) > 0 ? p : null;
};
const since = (s: Seen, m: Market): string => {
  const k = quoteOf(s, m);
  return k.is === 'old' ? ` · price ${age(k.at, s.now())} old` : '';
};
/** Only a current list can establish absence. Keep the reason from the same read as the lookup. */
function positionsNow(s: Seen, m?: Market) {
  const read = s.plug.positions.read();
  if (read.is === 'known') return { positions: read } as const;
  if (val(s.plug.who.read())?.as === 'visitor') return { title: 'Sign in to see your positions' } as const;
  if (read.is === 'unknown') return { title: 'Your positions can’t be read right now' } as const;
  return {
    title: m ? `Checking what you have open in ${m.base}` : 'Checking what you have open',
    last: read.is === 'old' ? read : undefined,
  } as const;
}
function positionIn(s: Seen, m: Market) {
  const read = positionsNow(s, m);
  if (!read.positions)
    return {
      p: null,
      missing: read.title,
      last: read.last?.value.find((p) => p.market === m.id),
      at: read.last?.at,
      checking: read.title,
    } as const;
  const p = currentPosition(read.positions, m.id);
  return p ? ({ p, missing: null } as const) : ({ p: null, missing: `You have no ${m.base} position` } as const);
}
const AMOUNT = String.raw`\$?\s?(?:\d[\d,]*(?:\.\d+)?|\.\d+)`;
const NUM = String.raw`${AMOUNT}\s?(?:k|m)?`;
const DOLLAR = String.raw`(?:usdc?|usdt|dollars?|bucks|\$)`;
const num = (raw: string): Dec | null => {
  const m = /m$/i.test(raw.trim());
  const a = amountOf(m ? raw.trim().slice(0, -1) : raw);
  return a && m ? mul(a, '1000000', 'half-up') : a;
};

// ---------------------------------------------------------------- answers

const go = (s: Seen, m: Market): Act => ({ id: 'open', title: `Open ${m.base}`, do: { to: 'go', run: () => s.host.open(m.id) } });
const wake = (m: Market, p: Dec): Act => ({
  id: 'alert',
  title: `Tell me when it gets there`,
  do: { to: 'line', text: `alert ${m.id} ${p}` },
});
const none = (m: Market): Said => ({ title: `No price for ${m.base} yet`, note: '', of: [m.id] });

function convert(s: Seen, names: Shelf, t: string): Said | null {
  const a = new RegExp(String.raw`^(${NUM})\s*(${DOLLAR}|[a-z][\w:/-]*)?(?:\s+(?:in|to|as|of|worth of|=)\s+([\w:/&. -]+?))?$`, 'i').exec(t);
  if (!a) return null;
  const n = num(a[1]!),
    left = a[2]?.toLowerCase(),
    isUsd = (x: string | undefined): boolean => !!x && new RegExp(`^${DOLLAR}$`, 'i').test(x);
  if (!n || (!a[2] && !a[3])) return null;
  const from = isUsd(left) || a[1]!.includes('$') || !left ? null : marketBy(s, names, left),
    to = !a[3] || isUsd(a[3]) ? null : marketBy(s, names, a[3]);
  if ((left && !isUsd(left) && !from) || (a[3] && !isUsd(a[3]) && !to) || (!from && !to)) return null;
  // "1.000 in btc": of a coin that is the number itself, of dollars it is one or a thousand.
  const which = from ? null : whichDollars(a[1]!);
  if (which) return { title: 'Check the number', note: '', off: which };
  let worth = n;
  if (from) {
    const p = markOf(s, from);
    if (!p) return none(from);
    worth = mul(n, p, 'half-up');
  }
  if (!to) {
    const p = markOf(s, from!)!;
    return {
      title: usd(worth),
      note: `${cash(n, false, 8)} ${from!.base} at ${at(from!, p)}${since(s, from!)}`,
      of: [from!.id],
      copy: worth,
      more: [go(s, from!)],
    };
  }
  const p = markOf(s, to);
  if (!p) return none(to);
  const got = div(worth, p, 'floor'),
    step = toStep(got, to.sizeStep, 'floor'),
    shown = isZero(step) ? got : step;
  return {
    title: `${isZero(step) ? cash(got, false, 8) : size(step, to.sizeStep)} ${to.base}`,
    note: `${from ? `${cash(n, false, 8)} ${from.base}` : usd(n)} at ${at(to, p)}${since(s, to)}`,
    of: [to.id, ...(from ? [from.id] : [])],
    copy: shown,
    more: [
      {
        id: 'buy',
        title: to.kind === 'spot' ? `Buy it…` : 'Long it…',
        do: { to: 'line', text: `${to.kind === 'spot' ? 'buy' : 'long'} ${to.id} ${shown} ` },
      },
      go(s, to),
    ],
  };
}

const GOALS: Readonly<Record<string, 'liquidation' | 'stop' | 'target' | 'entry'>> = {
  liq: 'liquidation',
  liquidation: 'liquidation',
  stop: 'stop',
  sl: 'stop',
  target: 'target',
  tp: 'target',
  entry: 'entry',
};
function distance(s: Seen, names: Shelf, t: string): Said | null {
  const a = new RegExp(
    String.raw`^([a-z][\w:/&-]*)(?:\s+(?:at\s+|from\s+)?(${NUM}))?\s+to\s+(?:my\s+|the\s+)?(${Object.keys(GOALS).join('|')})$`,
    'i',
  ).exec(t);
  const m = a && marketBy(s, names, a[1]!);
  if (!a || !m) return null;
  const what = GOALS[a[3]!.toLowerCase()]!,
    { p, missing } = positionIn(s, m),
    from = a[2] ? num(a[2]) : markOf(s, m),
    of = [m.id];
  if (!from) return none(m);
  if (!p) return { title: missing, note: '', of, more: [go(s, m)] };
  const to =
    what === 'liquidation'
      ? p.liquidation
      : what === 'entry'
        ? p.entry
        : what === 'stop'
          ? (p.stop?.trigger ?? null)
          : (p.target?.trigger ?? null);
  if (!to)
    return {
      title:
        what === 'liquidation'
          ? liquidationOf(p).is === 'none'
            ? `Your ${m.base} ${p.side} can’t be liquidated at this size`
            : 'No liquidation price known'
          : p.guardsRead === 'unknown' || p.guardsRead === 'old'
            ? `Your ${what} can’t be read right now`
            : what === 'stop' && p.fired
              ? `The stop on your ${m.base} ${p.side} fired and isn’t done`
              : what === 'target' && p.targetFired
                ? `The take profit on your ${m.base} ${p.side} fired and isn’t done`
                : `No ${what} on your ${m.base} ${p.side}`,
      note: a[2] || what !== 'liquidation' ? '' : 'Try “what if” to see what a fall does',
      of,
      more: [go(s, m)],
    };
  const gap = ratio(to, from),
    then = s.plug.whatIf({ [m.id]: to }).positions.find((x) => x.market === m.id);
  return {
    title: share(gap),
    note: `${at(m, from)} to your ${what} at ${at(m, to)}, ${at(m, abs(sub(to, from)))} away${then && what !== 'entry' ? ` · ${usd(noBetter(ifClosed(then)), true)} there` : ''}${a[2] ? '' : since(s, m)}`,
    of,
    copy: to,
    more: [wake(m, to), go(s, m)],
  };
}

function funding(s: Seen, names: Shelf, t: string): Said | null {
  const a = /^(?:funding(?:\s+(?:on|for|of))?\s+(.+)|(.+?)\s+funding)$/i.exec(t),
    m = t === 'funding' && s.here ? names.by.get(s.here) : a && marketBy(s, names, a[1] ?? a[2]!);
  if (!m) return null;
  const q = val(quoteOf(s, m)),
    f = q?.funding,
    of = [m.id],
    more = [go(s, m)];
  if (!q) return none(m);
  if (!f)
    return m.kind === 'spot'
      ? { title: `${m.base} spot has no funding`, note: '', of, more }
      : { title: `${m.base} funding is not known right now`, note: '', of, more };
  const left = countdown(f.next, s.now()),
    rate = percent(f.rate, { places: 4 }),
    year = percent(mul(f.rate, div('8760', String(f.everyHours), 'half-up'), 'half-up'), { places: 1 }),
    { p } = positionIn(s, m);
  const each = `${rate} every ${f.everyHours === 1 ? 'hour' : `${f.everyHours} hours`}, ${year} a year`;
  if (!p)
    return {
      title: isZero(f.rate)
        ? 'Nobody pays'
        : `${sign(f.rate) > 0 ? 'Longs' : 'Shorts'} pay ${percent(abs(f.rate), { places: 4, plus: false })} in ${left}`,
      note: each + since(s, m),
      of,
      copy: f.rate,
      rate: true,
      more,
    };
  const pay = mul(p.value, p.side === 'long' ? neg(f.rate) : f.rate, 'half-up');
  return {
    title: `${isZero(pay) ? 'You pay nothing' : `You ${sign(pay) < 0 ? 'pay' : 'get'} ${usd(abs(pay))}`} in ${left}`,
    note: `${m.base} ${p.side} · ${each}${since(s, m)}`,
    tone: tone(pay),
    of,
    copy: pay,
    more,
  };
}

/** What the coins themselves make, and the words for what of them is in no sum. */
interface Coins {
  readonly change: Dec;
  readonly left: readonly string[];
}
/** "What if …": a question about a move, whatever is named in it. */
export const WHAT_IF = /^(?:what\s+(?:happens\s+)?if|if|whatif)\s+(.+)$/i;
/** While somebody looks at another account, a move is answered for that one, as "Am I safe?" is, in every room. It says whose answer it is. */
function whatIf(s: Seen, names: Shelf, t: string): Said | null {
  // Every line that is typed comes by here, so the other account is only asked for where the words are such a question.
  const looks = WHAT_IF.test(t) ? borrowedNow(s.plug) : null;
  if (!looks) return moveOf(s, names, t);
  const said = moveOf({ ...s, plug: looks }, names, t);
  return said && { ...said, note: `This account: ${said.note.replace(/^You have /, 'it has ')}` };
}
/** "btc -10 eth +5", "everything falls 10%", "sol 60". Signed or with %: that far from now. Else the price itself. */
function moveOf(s: Seen, names: Shelf, t: string): Said | null {
  const a = WHAT_IF.exec(t);
  if (!a) return null;
  const read = positionsNow(s),
    prices: Record<MarketId, Dec> = {},
    said: string[] = [],
    held = read.positions?.value ?? [],
    lying = ownedNow(s.plug, names),
    gaps = val(s.plug.money?.gaps.read()) ?? [],
    /** How far each coin goes, and the price that was named for it. Said twice, the last one counts, as for the trades. */ moves = new Map<
      Coin,
      { by: Dec; to: Dec | null }
    >(),
    /** What was named. Undefined: everything. */ things = new Set<string | undefined>();
  let ms: Market[] = [],
    all = false,
    way = 1,
    /** "Falls to 0": what follows is the price itself, however it got there. */ named = false,
    sum = 0;
  for (const raw of a[1]!
    .toLowerCase()
    .replace(/([+−-])\s+(?=\d)/g, '$1')
    .split(/[\s,]+/)) {
    if (/^(it|is|by|to|at|and|goes|the|percent|market|crash(es)?)$/.test(raw)) {
      if (raw.startsWith('crash')) way = -1;
      if (raw === 'to' || raw === 'at') named = true;
      continue;
    }
    if (/^(falls?|drops?|down|loses|minus)$/.test(raw)) {
      way = -1;
      continue;
    }
    if (/^(rises?|gains?|up|plus)$/.test(raw)) {
      way = 1;
      continue;
    }
    const n = /^([+−-])?\$?([\d.,]+k?)(%)?$/.exec(raw),
      v = n && amountOf(n[2]!);
    if (n && v) {
      const here = s.here ? names.by.get(s.here) : undefined;
      if (!ms.length && !all) {
        if (!here) return null;
        ms = [here];
      }
      const rel = !!n[1] || !!n[3] || (way < 0 && !named) || ((all || ms.length > 1) && !(named && isZero(v))),
        step = n[1] === '-' || n[1] === '−' || (way < 0 && !n[1]) ? neg(v) : v;
      if (rel && cmp(step, '-100') < 0) return null;
      for (const m of ms) {
        const p = markOf(s, m),
          asset = all ? null : val(s.plug.daily?.asset(m.id).read());
        if (!p) return none(m);
        // From the price their trade is counted at, or what passed between two answers would be in the sum.
        const from = held.find((x) => x.market === m.id)?.mark ?? p,
          by = rel ? div(step, '100', 'half-up') : sub(div(v, p, 'half-up'), '1');
        prices[m.id] = rel ? mul(from, add('1', by), 'half-up') : v;
        if (all) continue;
        // Its other markets go with it, and so does what is owned of it.
        if (rel)
          for (const x of held)
            if (x.market !== m.id && asset?.markets.includes(x.market)) prices[x.market] = mul(x.mark, add('1', by), 'half-up');
        const symbol = asset?.symbol ?? m.base,
          own = (lying ?? []).filter((c) => c.asset === symbol);
        things.add(symbol);
        for (const c of own) moves.set(c, { by, to: rel ? null : v });
      }
      if (all) {
        things.add(undefined);
        for (const c of lying ?? []) moves.set(c, { by: rel ? div(step, '100', 'half-up') : '-1', to: null });
      }
      said.push(
        `${all ? 'Everything' : ms[0]!.base} ${rel ? `${sign(step) < 0 ? '−' : '+'}${abs(step)}%` : `at ${all ? '0' : at(ms[0]!, v)}`}`,
      );
      ms = [];
      all = false;
      way = 1;
      named = false;
      sum++;
      continue;
    }
    if (/^(everything|all|every)$/.test(raw)) {
      if (!read.positions) return { title: read.title, note: '' };
      ms = held.flatMap((p) => names.by.get(p.market) ?? []);
      if (ms.length !== held.length) return { title: 'Not all your markets could be read', note: '' };
      // An order that waits in another market fills on the way, and what it opens goes with everything else.
      ms.push(...opensIn(val(s.plug.orders.read()) ?? [], held, names));
      all = true;
      if (!ms.length && !lying?.length) {
        if (!lying || unreadOf(gaps).length) return { title: 'What you own can’t be read right now', note: '' };
        return { title: 'Nothing would change', note: 'You have no open position' };
      }
      continue;
    }
    const m = marketBy(s, names, raw);
    if (!m) return null;
    ms = [m];
    all = false;
  }
  if (!sum) return null;
  if (!read.positions) return { title: read.title, note: '' };
  const coins = add('0', ...[...moves].map(([c, { by, to }]) => ifMoved(s.plug.whatIf, [], [c], by, [], to).coins)),
    bare = [...new Set([...moves.keys()].flatMap((c) => (c.value === null ? [c.asset] : [])))],
    part = [...things].some((asset) => unreadOf(gaps, asset).length > 0);
  return after(s, names, prices, said.join(', '), {
    change: coins,
    left: [
      ...(!lying ? ['what you own can’t be read now, so it isn’t in this'] : part ? ['a part of what you own can’t be read now'] : []),
      ...(bare.length ? [`${bare.join(', ')} you own has no price now, so it isn’t in this`] : []),
    ],
  });
}
/** The markets where an order waits that would open a trade, and none stands yet. */
const opensIn = (orders: readonly Order[], held: readonly Position[], names: Shelf): Market[] =>
  [...new Set(orders.flatMap((o) => (entry(o) ? [o.market] : [])))].flatMap((id) => {
    const m = names.by.get(id);
    return m && m.kind !== 'spot' && !held.some((p) => p.market === id) ? [m] : [];
  });
function after(s: Seen, names: Shelf, prices: Record<MarketId, Dec>, words: string, coins?: Coins, here?: Position): Said {
  const now = s.plug.account.read(),
    of = Object.keys(prices);
  if (now.is !== 'known') return { title: 'Your account can’t be read right now', note: words, of };
  const { equity } = wholeOf(now.value),
    w = s.plug.whatIf(prices),
    ends = w.positions.filter((p) => p.ends),
    // Another order fills on the way, so its stop or target closes only a part of it.
    parts = w.positions.flatMap((p) =>
      p.ends ? [] : (p.met ?? []).filter((x) => x.what === 'stop' || x.what === 'target').map((x) => [p, x.what] as const),
    );
  const balance = equity !== null && w.equity !== null ? { from: equity, to: w.equity } : null;
  const moved = balance ? sub(balance.to, balance.from) : w.change;
  if (moved == null) return { title: 'Your account can’t be read right now', note: words, of };
  const how = [
    ...ends.map(
      (p) =>
        `${names.by.get(p.market)?.base ?? p.market} ${p.ends === 'liquidation' ? 'is liquidated' : `ends at its ${metNoun(p.ends!)}`}`,
    ),
    ...(w.opened ?? []).map(({ market, met, profit }) => {
      const m = names.by.get(market),
        name = m?.base ?? market;
      return profit === null
        ? `the order that waits in ${name} isn’t counted`
        : `${name} ${met.map((x) => `${metNoun(x.what)} at ${m ? at(m, x.price) : x.price}`).join(', ')}: ${usd(profit, true)}`;
    }),
    ...parts.map(([p, what]) => `a part of ${names.by.get(p.market)?.base ?? p.market} ends at its ${metNoun(what)}`),
    ...(w.unsure ? ['a liquidation can’t be ruled out'] : []),
    ...(coins?.left ?? []),
  ].join(', ');
  const held = here ? null : positionsNow(s).positions?.value,
    /** Drawn only where a move of prices was asked about, and never beside a sum that leaves something out. */
    drawn = (from: Dec | null | undefined, change: Dec, own: Dec | null): { picture?: AccountPicture } => {
      const picture = held && from != null ? movePicture(held, w, { now: from, change, says: words, coins: own, to: prices }) : null;
      return picture ? { picture } : {};
    };
  if (coins && !isZero(coins.change)) {
    // Both parts as they are written, and the sum above them is exactly theirs.
    const exact = add(moved, coins.change),
      places = cmp(abs(exact), '0.01') < 0 ? 6 : 2,
      both = round(exact, places, 'half-up'),
      trades = round(moved, places, 'half-up'),
      here = hereOf(now.value),
      from = here === null ? null : nearest(here),
      to = from && add(from, both);
    return {
      title: usd(both, true),
      note: [
        words,
        `trades ${usd(trades, true)}, coins ${usd(sub(both, trades), true)}`,
        from && to && `${hasApart(now.value) ? 'the open wallet' : 'everything you have'} ${usd(from)} → ${usd(to)}`,
        how,
      ]
        .filter(Boolean)
        .join(' · '),
      tone: tone(both),
      of,
      copy: to ?? both,
      ...drawn(from, exact, coins.change),
    };
  }
  const one = here && w.positions.find((x) => x.market === here.market);
  if (here && !one) return { title: 'Your position can’t be read right now', note: words, of };
  const makes = one && atThat(one);
  return {
    title:
      here && makes
        ? `${usd(noBetter(makes), true)} on your ${names.by.get(here.market)?.base ?? here.market} ${here.side}`
        : isZero(moved)
          ? 'Nothing would change'
          : usd(moved, true),
    note: [words, balance && `account ${usd(nearest(balance.from))} → ${usd(add(nearest(balance.from), nearest(moved)))}`, how]
      .filter(Boolean)
      .join(' · '),
    tone: tone(makes ?? moved),
    of,
    copy: makes ?? balance?.to,
    ...drawn(balance?.from, moved, null),
  };
}

/** "sol at 60", "btc 90000": what it would be worth to me, or how far it is. */
function atPrice(s: Seen, names: Shelf, t: string): Said | null {
  const a = new RegExp(String.raw`^([a-z][\w:/&-]*)\s+(at\s+|@\s*|=\s*)?(${NUM})$`, 'i').exec(t),
    m = a && marketBy(s, names, a[1]!),
    to = a && num(a[3]!);
  if (!a || !m || !to || isZero(to)) return null;
  const p = markOf(s, m),
    { p: here, checking } = positionIn(s, m);
  if (!p) return none(m);
  // "btc 5" is the beginning of something else.
  if (!a[2] && (cmp(mul(to, '4', 'floor'), p) < 0 || cmp(to, mul(p, '4', 'floor')) > 0)) return null;
  const more = [wake(m, to), go(s, m)],
    gap = ratio(to, p);
  if (!here)
    return {
      title: share(gap),
      note: `${m.base} from ${at(m, p)} to ${at(m, to)}${since(s, m)}${checking ? ' · ' + checking : ''}`,
      tone: tone(gap),
      of: [m.id],
      copy: gap,
      rate: true,
      more,
    };
  return { ...after(s, names, { [m.id]: to }, `${m.base} at ${at(m, to)}, ${share(gap)}${since(s, m)}`, undefined, here), more };
}

function fact(s: Seen, names: Shelf, t: string): Said | null {
  const FACT =
    'spread|volume|high|low|open interest|oi|change|price|mark|index|break ?even|entry|pnl|profit|size|value|margin|max leverage|smallest order|minimum|liquidation|liq';
  const a = new RegExp(`^(?:(${FACT})\\s+(?:on |of |for )?(.+)|(.+?)\\s+(${FACT}))$`, 'i').exec(t),
    m = a && marketBy(s, names, a[2] ?? a[3]!),
    k = (a?.[1] ?? a?.[4])?.toLowerCase().replace('breakeven', 'break even');
  if (!m || !k) return null;
  const q = val(quoteOf(s, m)),
    { p: current, missing, last, at: readAt } = positionIn(s, m),
    p = current ?? last,
    of = [m.id],
    more = [go(s, m)],
    say = (v: Dec | null | undefined, draw: (v: Dec) => string, note: string, x?: Tone): Said => ({
      title: v ? draw(v) : 'Not known right now',
      note: `${note}${since(s, m)}`,
      tone: v ? x : undefined,
      of,
      copy: v ?? undefined,
      more,
    });
  if (!q) return none(m);
  const { move, closed } = dayOf(q, s.now()),
    px = (v: Dec): string => at(m, v),
    mine = (v: Dec | null | undefined, draw: (v: Dec) => string, words: string, x?: Tone): Said => {
      if (!p) return { title: missing ?? 'Not known right now', note: '', of, more };
      const answer = say(v, draw, `${words} of your ${m.base} ${p.side}`, x);
      return readAt === undefined ? answer : { ...answer, note: `${answer.note} · position ${age(readAt, s.now())} old`, copy: undefined };
    };
  switch (k) {
    case 'spread':
      return q.bid && q.ask
        ? say(sub(q.ask, q.bid), px, `${percent(ratio(q.ask, q.bid), { places: 3, plus: false })} between ${px(q.bid)} and ${px(q.ask)}`)
        : say(null, px, `${m.base}: open it to see its book`);
    case 'volume':
      return say(q.volume24h, (v) => usd(v), `${m.base}, traded in 24 hours`);
    case 'high':
      return say(q.high24h, px, `${m.base}, highest in 24 hours`);
    case 'low':
      return say(q.low24h, px, `${m.base}, lowest in 24 hours`);
    case 'oi':
    case 'open interest':
      return say(q.openInterest, (v) => usd(v), `${m.base}, all open positions`);
    case 'change':
      return say(move, share, `${m.base} ${spanWords(closed)}`, move ? tone(move) : undefined);
    case 'price':
    case 'mark':
      return say(q.mark, px, `${m.base}${move ? `, ${share(move)} ${spanWords(closed)}` : ''}`);
    case 'index':
      return say(q.index, px, `${m.base}, the average outside`);
    case 'max leverage':
      return say(m.maxLeverage === null ? null : String(m.maxLeverage), (v) => `${v}×`, `The most on ${m.base}`);
    case 'minimum':
    case 'smallest order':
      return say(m.unread?.includes('minValue') ? null : m.minValue, (v) => usd(v), `The smallest ${m.base} order`);
    case 'entry':
      return mine(p?.entry, px, 'Entry');
    case 'pnl':
    case 'profit':
      return mine(p && madeInCents(p), (v) => usd(v, true), 'Open profit', p ? tone(madeInCents(p)) : undefined);
    case 'size':
      return mine(p?.size, (v) => `${size(v, m.sizeStep)} ${m.base}`, 'Size');
    case 'value':
      return mine(p?.value, (v) => usd(v), 'Value');
    case 'margin':
      return mine(p?.margin, (v) => usd(v), 'Margin');
    case 'liquidation':
    case 'liq':
      // It moves with the money behind the trade, so one of before is no answer about now.
      if (readAt !== undefined && p)
        return {
          title: `Your ${m.base} liquidation price can’t be confirmed`,
          note: `position last read at ${clockTime(readAt)}`,
          of,
          more,
        };
      if (p && liquidationOf(p).is === 'none')
        return { title: 'None at size', note: `Liquidation of your ${m.base} ${p.side}${since(s, m)}`, of, more };
      return mine(p?.liquidation, px, 'Liquidation');
    default:
      return mine((p as { breakEven?: Dec | null } | undefined)?.breakEven, px, 'Break-even');
  }
}

/** Keep the time and availability of the read that actually supplied this figure. */
function figure<T>(source: Known<T> | undefined, get: (value: T) => Dec | null | undefined): Known<Dec | null> | undefined {
  return source && 'value' in source ? { ...source, value: get(source.value) ?? null } : source;
}
type Figure = Known<Dec | null> & { from?: Live<unknown> };
/** The same from a time that is read only while somebody watches it. The account itself is always watched while the box is open. */
function over<T>(source: Live<T> | undefined, get: (value: T) => Dec | null | undefined): Figure | undefined {
  const now = figure(source?.read(), get);
  return now && { ...now, from: source };
}
/** The same sum as in `results`, without waiting for what every coin cost all that time, where the engine tells it alone. */
const feesOver = (p: Plug, range: Range): Figure | undefined =>
  p.fees ? over(p.fees(range), (v) => v) : over(p.money?.results(range), (r) => r.fees);
/** What somebody can use or take out is never said higher than it is. */
const floored = (a: Dec | null | undefined): Dec | null => (a ? noBetter(a) : null);
const MINE: readonly [RegExp, (p: Plug) => Figure | undefined, string, boolean?][] = [
  [/^(free|available|buying power)$/, (p) => figure(p.account.read(), (a) => floored(wholeOf(a).free)), 'What a new trade may use'],
  [/^(equity|futures account)$/, (p) => figure(p.account.read(), (a) => wholeOf(a).equity), 'Your trading account'],
  [
    /^(balance|worth|total|net worth|everything i have)$/,
    // the trading account alone would be another sum under this name
    (p) => figure(p.account.read(), (a) => a.everything),
    'Everything you have',
  ],
  [/^(margin|margin used)$/, (p) => figure(p.account.read(), (a) => wholeOf(a).marginUsed), 'Held behind your positions'],
  [/^(pnl|profit|open profit|open pnl|p&l)$/, (p) => figure(p.account.read(), (a) => a.openProfit), 'Open profit of all positions', true],
  [
    /^(today|pnl today|profit today|today pnl)$/,
    (p) => {
      const day = p.change('1D', 'place'),
        a = val(p.account.read());
      // of before a trade that ended since it is no answer about today
      return over(day, (c) => (madeUntil(day.read(), a && placeOf(a)) ? madeBy(c) : null));
    },
    'The last 24 hours, without deposits and withdrawals',
    true,
  ],
  [
    /^(withdrawable|can (i )?withdraw|may leave)$/,
    (p) => (p.money ? p.money.mayLeave.read() : figure(p.account.read(), (a) => floored(accountAmount(a, 'withdrawable')))),
    'Withdrawable now',
  ],
  // Only times that end now and are counted back from it. "This week" is Monday until now, and `rest.told` answers it: another sum under the same
  // words would contradict what the findings and the page around the box say.
  [/^(fees|fees today|fees paid|fees (paid )?(24h|last 24 hours))$/, (p) => feesOver(p, '1D'), 'Fees in the last 24 hours', true],
  [/^fees (paid )?(7d|(last|past) 7 days)$/, (p) => feesOver(p, '1W'), 'Fees in the last 7 days', true],
  [/^(fees (paid )?((this )?month|30d|(last|past) 30 days)|monthly fees)$/, (p) => feesOver(p, '1M'), 'Fees in the last 30 days', true],
  [
    /^(funding paid|funding today|funding (paid )?(24h|last 24 hours))$/,
    (p) => over(p.money?.results('1D'), (r) => r.funding),
    'Funding in the last 24 hours',
    true,
  ],
  [/^funding (paid )?(7d|(last|past) 7 days)$/, (p) => over(p.money?.results('1W'), (r) => r.funding), 'Funding in the last 7 days', true],
  [
    /^(funding (paid )?((this )?month|30d|(last|past) 30 days)|monthly funding)$/,
    (p) => over(p.money?.results('1M'), (r) => r.funding),
    'Funding in the last 30 days',
    true,
  ],
];
function mine(s: Seen, t: string): Said | null {
  const hit = MINE.find(([re]) => re.test(t));
  if (!hit) return null;
  const k = hit[1](s.plug),
    v = val(k);
  // The figure of the last 24 hours can be missing where what their trades made today is known, and that answers it as well.
  if (k?.is === 'unknown' && t !== 'change' && hit[2].startsWith('The last 24 hours')) return null;
  const says = besideTheirs(s.plug) ? `Your own account · ${hit[2]}` : hit[2];
  return v === null || v === undefined
    ? { title: k?.is === 'loading' ? 'Loading' : 'Not known right now', note: says, from: k?.from }
    : {
        title: usd(v, hit[3]),
        note: says + (k?.is === 'old' ? ` · ${age(k.at, s.now())} old` : ''),
        tone: hit[3] ? tone(v) : undefined,
        from: k?.from,
        copy: v,
      };
}

/** "Slippage 50000 btc": what an order of that size pays over the best price, from the same preview the order itself gets. */
function slip(s: Seen, names: Shelf, t: string): Said | null {
  const a = /^(?:what(?:'s| is) the |how much )?(?:slippage|(?:price )?impact)(?: (?:on|for|of|in|if i buy))? (.+)$/.exec(t),
    b = a && (new RegExp(String.raw`^(${NUM})(?: ?${DOLLAR})?(?: (?:of|in|on))? ([\w:-]+)$`, 'i').exec(a[1]!) ?? null),
    c = a && !b ? new RegExp(String.raw`^([a-z][\w:-]*)(?: (?:of|for|with))? (${NUM})(?: ?${DOLLAR})?$`, 'i').exec(a[1]!) : null,
    typed = b?.[1] ?? c?.[2],
    m = typed && marketBy(s, names, b?.[2] ?? c![1]!),
    amount = typed ? num(typed) : null;
  if (!m || !amount || isZero(amount)) return null;
  const which = whichDollars(typed!);
  if (which) return { title: 'Check the number', note: '', off: which };
  const cost = (side: 'long' | 'short'): Dec | null => {
    const v = s.plug.preview({
      do: 'open',
      market: m.id,
      side,
      size: { in: 'quote', amount },
      kind: 'market',
      stop: 'none',
      target: 'none',
    });
    if (!v.price || !v.value || v.slippage == null || isZero(v.value)) return null;
    // Only a part of it could be filled from the prices in sight, and that part's figure would look far too good.
    return cmp(add(v.value, mul(v.price, m.sizeStep, 'ceil')), amount) < 0 ? null : v.slippage;
  };
  const buy = cost('long'),
    sell = m.kind === 'spot' ? null : cost('short'),
    of = [m.id],
    more = [go(s, m)];
  if (buy === null)
    return {
      title: `${m.base}’s order book can’t answer that right now`,
      note: `${usd(amount)} is more than the prices in sight fill, or they aren’t here yet`,
      of,
      more,
    };
  return {
    title: usd(buy),
    note: `${share(div(buy, amount, 'half-up'))} over the best price to buy ${usd(amount)} of ${m.base} at once${sell === null ? '' : ` · ${usd(sell)} to sell`}`,
    of,
    copy: buy,
    more,
  };
}
const HOW_BIG = new RegExp(
  String.raw`^(?:how (?:big|much|many|large)|(?:position |lot )?siz(?:e|ing))(?: (?:an? )?(?:trade|position))?(?: (?:for|to|with|if i|can i))*(?: risk(?:ing)?)? (${NUM})(?: ?${DOLLAR})?(?: (?:of )?risk)?(?: (?:on|in|of))? ([a-z][\w:-]*),?(?: with)?(?: an?)? (?:stop|sl)(?:[ -]?loss)?(?: (?:at|of))? \$?(\d[\d.,]*)( ?%)?$`,
);
/** "How big for 100 risk btc stop 2%": the size alone, and no side is taken for them. It is the size the order itself would get. */
function howBig(s: Seen, names: Shelf, t: string): Said | null {
  const a = HOW_BIG.exec(t),
    m = a && marketBy(s, names, a[2]!),
    risk = a && num(a[1]!),
    far = a && num(a[3]!);
  if (!a || !m || m.kind !== 'perp' || !risk || !far || isZero(risk) || isZero(far)) return null;
  const which = whichDollars(a[1]!);
  if (which) return { title: 'Check the number', note: '', off: which };
  const p = markOf(s, m),
    of = [m.id];
  if (!p) return none(m);
  const short = !a[4] && cmp(far, p) > 0,
    trigger = a[4] ? mul(p, sub('1', div(far, '100', 'half-up')), 'half-up') : far;
  if (cmp(trigger, '0') <= 0) return null;
  const stop = toStep(trigger, m.priceStep(trigger), 'half-up'),
    v = s.plug.preview({
      do: 'open',
      market: m.id,
      side: short ? 'short' : 'long',
      size: { in: 'risk', amount: risk },
      kind: 'market',
      stop,
      target: 'none',
    });
  if (!v.size || !v.value || isZero(v.size))
    return { title: 'No size right now', note: v.problems[0]?.words ?? `${m.base} has no live price`, of };
  const go2 = (side: 'long' | 'short', title: string): Act => ({
    id: side,
    title,
    do: { to: 'line', text: `${side} ${m.base.toLowerCase()} risk $${risk} stop ${a[3]}${a[4] ? '%' : ''}` },
  });
  return {
    title: `${size(v.size, m.sizeStep)} ${m.base}`,
    note: `${usd(v.value)} · loses ${usd(risk)} at ${at(m, stop)}`,
    of,
    copy: v.size,
    more: [...(short ? [] : [go2('long', 'Long it…')]), ...(short || a[4] ? [go2('short', 'Short it…')] : []), go(s, m)],
  };
}
/** "1% of my account": what somebody risks is counted from the trading account, as the order form counts it. */
function shareOf(s: Seen, t: string): Said | null {
  const a = /^(\d+(?:\.\d+)?)\s?%\s+of\s+(?:my\s+|the\s+)?(?:trading\s+)?(account|balance|equity|portfolio|money|bankroll)$/.exec(t);
  if (!a) return null;
  const now = s.plug.account.read(),
    all = val(now) && wholeOf(val(now)!).equity;
  if (!all) return { title: now.is === 'loading' ? 'Loading' : 'Not known right now', note: 'Your trading account' };
  const part = mul(all, div(a[1]!, '100', 'half-up'), 'floor');
  return {
    title: usd(part),
    note: `${a[1]}% of your trading account, ${usd(all)}${now.is === 'old' ? ` · ${age(now.at, s.now())} old` : ''}`,
    copy: part,
  };
}

/** Exact sums with + - * / and brackets: "(88000-86500)*0.2". */
export function reckon(t: string): Dec | null {
  const x = t
    .replace(/[×x](?=\s*[\d(.])/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/(\d),(?=\d{3}(\D|$))/g, '$1');
  if (!/^[\d\s.()+*/%k-]+$/.test(x) || !/\d\s*%?\)*\s*[+*/-]\s*\(*-?[\d.]/.test(x)) return null;
  const tk = x.match(/\d+(?:\.\d+)?k?%?|\.\d+%?|[()+*/-]/g) ?? [];
  let i = 0,
    bad = false;
  const atom = (): Dec => {
    const w = tk[i++];
    if (w === '-') return neg(atom());
    if (w === '(') {
      const v = sum();
      if (tk[i++] !== ')') bad = true;
      return v;
    }
    const n = w && amountOf(w.replace('%', ''));
    if (!n || !isDec(n)) {
      bad = true;
      return '0';
    }
    return w!.endsWith('%') ? div(n, '100', 'half-up') : n;
  };
  const term = (): Dec => {
    let v = atom();
    while (tk[i] === '*' || tk[i] === '/') {
      const o = tk[i++],
        b = atom();
      if (o === '/' && isZero(b)) {
        bad = true;
        return '0';
      }
      v = o === '*' ? mul(v, b, 'half-up') : div(v, b, 'half-up');
    }
    return v;
  };
  const sum = (): Dec => {
    let v = term();
    while (tk[i] === '+' || tk[i] === '-') {
      const o = tk[i++],
        // "8500 + 10%" is a tenth of it more, as on every pocket calculator.
        share = tk[i]?.endsWith('%') && !/^[*/]$/.test(tk[i + 1] ?? ''),
        b = share ? mul(v, term(), 'half-up') : term();
      v = o === '+' ? add(v, b) : sub(v, b);
    }
    return v;
  };
  try {
    const v = sum();
    return bad || i < tk.length ? null : clean(v);
  } catch {
    return null;
  }
}

/** "What can I spend": their own sum, as Money says it. */
function spending(s: Seen, asked: string): Said | null {
  const x = asksSpend(asked) ? canSpend(s.plug, (v) => `$${cash(v)}`, s.now()) : null;
  return (
    x && {
      title: x.title,
      note: x.words,
      from: spendLive(s.plug),
      ...(x.sum && !isZero(x.sum) ? { copy: x.sum } : {}),
      more: [
        { id: 'money', title: 'Open Money', do: room(s, 'money') },
        { id: 'manual', title: 'Read more', do: { to: 'go', run: () => manual.open('money') } },
      ],
    }
  );
}
/** What a word means, and the way to its page in the manual. */
function explained(asked: string): Said | null {
  const own = questionAsked(asked),
    word = own ? null : term(asked),
    page = pageAsked(asked) ?? (word && pageAsked(`what is ${word.title}`)),
    more: readonly Act[] = page ? [{ id: 'manual', title: 'Read more', do: { to: 'go', run: () => manual.open(page.id) } }] : [];
  return word ? { ...word, more } : page && { title: page.title, note: page.opens, more };
}

export function answer(s: Seen, names: Shelf, text: string): Row | null {
  const asked = text
      .trim()
      .toLowerCase()
      .replace(/\s*\?+$/, ''),
    // "What did I pay in fees this month". A question about a time within the last 7 days, or about none, is for `rest.told`, which counts whole
    // days and reads no further back: a row here would stand beside that answer with another sum. "Fees 7d" is no question, and nobody else answers it.
    paid =
      /^(?:what|how much) did i pay(?: in)? (fees|funding)(?: (?:in|over|for))?(?: the)? (30d|(?:last|past) 30 days|(?:this )?month)$/.exec(
        asked,
      );
  const t = (paid ? `${paid[1]} ${paid[2]}` : asked)
    .replace(/^(?:what(?:’|')?s|what is|how much is|how far is|show(?: me)?)\s+(?:the |my )?/, '')
    .replace(/^my\s+/, '')
    .trim();
  if (t.length < 2) return null;
  const n = reckon(t.replace(/^(\d[\d.,]*\s?%)\s+of\s+\$?(\d[\d.,]*k?)$/, '$1 * $2'));
  const a: Said | null = paid
    ? mine(s, t)
    : n !== null
      ? { title: cash(n, false, 8), note: text.trim(), copy: n }
      : (spending(s, asked) ??
        explained(asked) ??
        realMoney(s, t) ??
        mine(s, t) ??
        myResults(s, names, t) ??
        myNotes(s, names, t) ??
        shareOf(s, t) ??
        slip(s, names, t) ??
        howBig(s, names, t) ??
        whatIf(s, names, t) ??
        distance(s, names, t) ??
        funding(s, names, t) ??
        fact(s, names, t) ??
        convert(s, names, t) ??
        atPrice(s, names, t));
  if (!a) return null;
  const opensList = a.more?.[0]?.id === 'closed';
  const acts: Act[] = [
    ...(opensList ? (a.more ?? []) : []),
    ...(a.copy ? [{ id: 'copy', title: 'Copy it', do: { to: 'copy' as const, text: a.copy } }] : []),
    ...(opensList ? [] : (a.more ?? [])),
    { id: 'save', title: 'Save as a word…', key: 'mod+s', do: { to: 'ask', ask: askWord(wording(s), '', text.trim()) } },
  ];
  return {
    id: 'answer',
    title: a.title,
    note: a.note.replace(/^ · /, ''),
    word: null,
    thing: { is: 'step' },
    off: a.off ?? null,
    means: `answer|${t}|${a.of?.join(',') ?? ''}|${acts[0]!.id}|${a.rate ? 'rate' : 'value'}`,
    typed: true,
    tone: a.tone,
    of: a.of,
    ...(a.picture && { picture: a.picture }),
    from: a.from,
    acts,
  };
}

// ---------------------------------------------------------------- a price alert

const TELL = String.raw`(?:alert|alarm|tell me|notify me|remind me|ping me|wake me|let me know)`;
/** An alert knows no size and no deed: "alert on half of link at 8.6" is one about link. */
const BESIDE = new Set(
  'a an my of all half third quarter part some new long short position trade so i can and then price alerts'.split(' '),
);
export function alertLine(s: Seen, names: Shelf, text: string): Row | null {
  const alerts = s.plug.daily?.alerts,
    t = text.trim().toLowerCase();
  if (!alerts || !new RegExp(`(^|\\s)${TELL}(\\s|$)`).test(t)) return null;
  const again = /\b(again|every time|always)\b/.test(t),
    exact = (w: string): boolean => {
      const k = plain(w).replaceAll(' ', '');
      return !!k && (names.calls.has(k) || names.said.has(k));
    },
    all = t.split(/\s+/),
    { price: priceAt, amounts, more } = priceWord(all, exact),
    raw = priceAt === null ? undefined : all[priceAt],
    words = all
      .filter((_, i) => i !== priceAt && !amounts.includes(i) && !more.includes(i))
      .join(' ')
      .replace(new RegExp(TELL), ' ')
      .replace(
        /\b(again|every time|always|when|if|once|on|for|at|to|is|hits?|reaches|gets|goes|falls|drops|rises|above|below|over|under|the|price|me|it|by)\b/g,
        ' ',
      )
      .split(/\s+/)
      .filter(Boolean);
  const typed = words.join(' '),
    left = words.filter((w) => !BESIDE.has(w)),
    // "Alert me to close half of link at 8.6": the one name in it.
    alone = left.filter((w) => !DOING.has(w) && exact(w)),
    name = exact(typed) ? typed : exact(left.join(' ')) ? left.join(' ') : alone.length === 1 ? alone[0]! : left.length ? typed : '',
    m = name ? marketBy(s, names, name) : s.here ? (names.by.get(s.here) ?? null) : null;
  const make = (title: string, note: string, off: string | null, acts: readonly Act[] = []): Row => ({
    id: 'alert',
    title,
    note,
    word: null,
    thing: { is: 'step' },
    off,
    means: `alert|${m?.id}|${raw}|${again}`,
    typed: true,
    of: m ? [m.id] : [],
    acts,
  });
  if (!m) return name ? null : make('Set price alert', 'alert btc 90000', 'Which market?');
  const could = name ? unsure(s, names, name) : [];
  if (could.length) return { ...make('Set price alert', could.map((x) => x.base).join(', '), WHICH), next: eachOf(could, text, name) };
  if (more.length) return make(`Tell me about ${label(m, names.by)}`, '', 'Which price? An alert takes one.');
  if (!raw) return make(`Tell me about ${label(m, names.by)}`, `alert ${name || m.id} ${markOf(s, m) ?? '90000'}`, 'At which price?');
  const mark = markOf(s, m),
    n = /^([+−-])?(.+?)(%)?$/.exec(raw)!,
    v = num(n[2]!),
    down = n[1] ? n[1] !== '+' : /\b(falls|drops|below|under)\b/.test(t);
  if (!v) return null;
  const goal =
    n[1] || n[3]
      ? mark && toStep(mul(mark, div(add('100', down ? neg(v) : v), '100', 'half-up'), 'half-up'), m.priceStep(mark), 'half-up')
      : v;
  if (!goal) return make(`Tell me about ${label(m, names.by)}`, '', `No price for ${label(m, names.by)} yet.`);
  const ask = { market: m.id, price: goal, again },
    l = alerts.look(ask),
    where = val(alerts.read())?.watched === 'while open' ? ' · rings while a page is open' : '';
  return make(
    `Tell me when ${label(m, names.by)} ${l.way === 'down' ? 'falls' : 'rises'} to ${at(m, goal)}`,
    `${l.away ? `${percent(abs(l.away), { plus: false, places: 2 })} away` : ''}${again ? ', every time' : ''}${where}`,
    l.problem,
    [
      {
        id: 'make',
        title: 'Set the alert',
        do: {
          to: 'work',
          run: async () => {
            const r = await alerts.make(ask);
            return 'refused' in r
              ? { to: 'told', words: r.words, good: false }
              : {
                  to: 'told',
                  words: `Alert set · ${label(m, names.by)} reaches ${at(m, r.price)}${whileOpen(s.plug)}.`,
                  good: true,
                  undo: {
                    words: `the ${label(m, names.by)} alert`,
                    do: {
                      to: 'work',
                      run: async () => {
                        const x = await alerts.remove(r.id);
                        return 'refused' in x
                          ? { to: 'told', words: x.words, good: false }
                          : { to: 'told', words: 'The alert is gone.', good: true };
                      },
                    },
                  },
                };
          },
        },
      },
      go(s, m),
    ],
  );
}

// ---------------------------------------------------------------- money, and changing one coin into another

const PLACE: readonly [RegExp, Where, string][] = [
  [/^wallet$/, 'wallet', 'your wallet'],
  [/^(?:(?:trading|futures|margin)(?: account)?|account|desk)$/, 'trading', 'trading'],
  [/^(?:spending(?: account)?|card)$/, 'spending', 'spending'],
];
function moneyLine(s: Seen, text: string): Row | null {
  const money = s.plug.money,
    // "1.000,50" is a thousand and a half on the desk as well.
    t = numbersIn(text.trim()),
    a = new RegExp(
      String.raw`^(move|transfer|deposit|withdraw|send|pay|take out)\s+(?:(all|everything|max)\b|(${AMOUNT}(?:\s?[km]\b)?))?\s*(.*)$`,
      'i',
    ).exec(t);
  // "move stop btc 44200" is a trade.
  if (!money || !a || (!a[2] && !a[3] && !/^(deposit|withdraw|send|transfer|pay|take out)\b/i.test(t)) || (!a[2] && !a[3] && a[4]))
    return null;
  const verb = a[1]!.toLowerCase(),
    rest = a[4]!
      .trim()
      .replace(/[.!?]+$/, '')
      .replace(/(?:^|,?\s+)please$/i, '')
      .trim(),
    amount = a[2] ? ('all' as const) : num(a[3] ?? '');
  // Margin commands belong to the position. A blocked payment must never become a trade.
  if (/^(withdraw|take out)$/.test(verb) && /^margin(?:\s+from\s+(?:my\s+)?[\w:/-]+)?$/i.test(rest) && !/0x/i.test(rest)) return null;
  const place = (x: string) => {
    const label = x
      .toLowerCase()
      .trim()
      .replace(/^(?:(?:my|the)\s+)?(?:own\s+)?/, '')
      .replace(/\s+/g, ' ');
    return PLACE.find(([re]) => re.test(label));
  };
  const [before = '', behind, extra] = rest.split(/\b(?:to|into)\b/i);
  const source = before.trim().replace(/^(?:of\s+)?(?:my\s+)?/i, '');
  const asset = !place(source) && !/^from\b/i.test(source) ? /^([a-z][a-z0-9]{1,9})(?:\s+|$)/i.exec(source)?.[1] : undefined;
  const coin = asset?.toUpperCase().replace(/^(USD|DOLLARS?)$/, 'USDC') ?? 'USDC';
  const tail = source.slice(asset?.length ?? 0).trim();
  const from = place(tail.replace(/^from\s+/i, '')),
    who = behind?.trim() ?? '',
    to = place(who),
    // A form may fill in a missing amount or name. A source or conflicting directions stay with this command.
    routed = !!from || (Boolean(tail) && behind !== undefined) || extra !== undefined,
    made = (title: string, note: string, off: string | null, draft?: MoneyDraft): Row => ({
      id: 'money',
      title,
      note,
      word: null,
      thing: { is: 'step' },
      off,
      means: `money|${JSON.stringify(draft ?? null)}`,
      ...((draft || routed) && { moneyRoute: true as const }),
      typed: true,
      acts: draft && !off ? [{ id: 'review', title: 'Review', do: sendMoney(s, draft) }] : [],
    });
  if (!amount) return made(cap(verb), `${verb} 100`, 'How much?');
  const asks = a[3] ? whichDollars(a[3]) : null,
    which = coin === 'USDC' ? asks : null;
  if (which) return made(cap(verb), '', which);
  const shown = amount === 'all' ? `all ${coin}` : `${cash(amount, false, 8)} ${coin}`;
  // "Withdraw 100 to": only the end of the sentence is missing yet.
  if (behind !== undefined && !who && extra === undefined && (!tail || from))
    return made(`${cap(verb)} ${shown}`, '', 'Add the recipient after “to”.');
  // Consume the whole instruction before offering any default route.
  if (
    (tail && !from) ||
    (behind !== undefined && !who) ||
    extra !== undefined ||
    (who && !to && /\b0x/i.test(who) && !/^0x[0-9a-f]{40}$/i.test(who))
  ) {
    return made(cap(verb), '', 'Check the source and use “to” before the recipient.');
  }
  let draft: MoneyDraft, where: string;
  if (who && !to) {
    const people = val(money.people.read()) ?? [],
      alike = plain(who) ? people.filter((p) => p.name && plain(p.name).startsWith(plain(who))) : [],
      same = alike.filter((p) => plain(p.name!) === plain(who)),
      known = same.length ? same : alike,
      address = /^0x[0-9a-f]{40}$/i.test(who) ? who : known.length === 1 ? known[0]!.address : null;
    if (!address)
      return made(
        `Send ${shown}`,
        '',
        known.length > 1 ? `${known.length} people are called that.` : 'Paste an address, or type a name you gave somebody.',
      );
    draft = { do: 'send', asset: coin, amount, from: from?.[1] ?? s.host.pays?.(coin) ?? 'wallet', to: address };
    where = `to ${people.find((p) => p.address.toLowerCase() === address.toLowerCase())?.name ?? `${address.slice(0, 6)}…${address.slice(-4)}`}`;
  } else {
    if (verb === 'send' || verb === 'pay') return made(`Send ${shown}`, '', 'To whom?');
    const target = to?.[1] ?? (verb === 'withdraw' || verb === 'take out' ? 'wallet' : 'trading'),
      source = from?.[1] ?? (target === 'trading' ? 'wallet' : 'trading');
    draft = { do: 'move', asset: coin, amount, from: source, to: target };
    where = `from ${PLACE.find((p) => p[1] === source)![2]} to ${PLACE.find((p) => p[1] === target)![2]}`;
  }
  // "1.500 eth" is a coin and a half or fifteen hundred. Where they have that many as well it is asked, because what was sent doesn't come back.
  if (asks && !money.preview({ ...draft, amount: mul(amount as Dec, '1000', 'floor') }).problems.some((x) => x.weight === 'stops'))
    return made(cap(verb), '', asks);
  const p = money.preview(draft),
    stop = p.problems.find((x) => x.weight === 'stops')?.words ?? null,
    leaves = draft.do === 'send' ? `from ${PLACE.find((p) => p[1] === draft.from)![2]}` : null;
  // Home and phone can replace the note with their own summary. Keep the route visible there and on refusals.
  const inTitle = stop !== null || !!s.host.money;
  if (inTitle && leaves) where = `${leaves} ${where}`;
  const title = `${draft.do === 'send' ? 'Send' : draft.from === 'trading' && draft.to === 'wallet' ? 'Withdraw' : 'Move'} ${shown} ${where}`;
  // the wallet has too little and another place of theirs has the rest: the review stands behind the line and offers to bring it
  const first = stop !== null ? (s.host.before?.(draft) ?? null) : null;
  if (first !== null) return made(title, first, null, draft);
  if (stop !== null) return made(title, '', stop, draft);
  return made(
    title,
    [
      !inTitle && leaves,
      p.arrives && `${cash(p.arrives, false, 8)} ${coin} arrives`,
      p.fee && !isZero(p.fee) && `fee ${cash(p.fee, false, 8)}`,
      p.takes && `about ${p.takes < 90 ? `${p.takes} s` : `${Math.round(p.takes / 60)} min`}`,
    ]
      .filter(Boolean)
      .join(' · '),
    stop,
    draft,
  );
}
/** "Etherium": a slip in the name of a coin that lies in the wallet. The review says which coin it is. The desk corrects the text first. */
function slipOf(s: Seen, names: Shelf, words: string): Market | null {
  if (!s.host.owns || words.length < 5) return null;
  const q = typedOf(words),
    mine = new Set((val(s.plug.holdings.read()) ?? []).flatMap((h) => (h.where === 'wallet' ? [h.asset] : []))),
    all = names.list.filter((x) => mine.has(x.market.base) && fits(q, x.names) === NEAR).map((x) => x.market);
  return new Set(all.map((m) => m.base)).size === 1 ? marketBy(s, names, all[0]!.base) : null;
}
/** "sell half of my solana", "sell 500 of xrp", "sell $200 of eth", "sell all my doge": a coin that lies in the wallet. Any other word in it, and it is an order. */
function saleLine(s: Seen, names: Shelf, text: string): Row | null {
  const sale = saleOf(s.plug),
    { host } = s;
  if (!sale) return null;
  const a = new RegExp(
      String.raw`^sell\s+(?:(all|everything|half|a half|a quarter|quarter|a third|third|\d+(?:\.\d+)?\s?%)|(${NUM})\s*(${DOLLAR})?)?\s*(?:worth\s+)?(?:of\s+)?(?:my\s+|the\s+)?([a-z][a-z0-9 ]*?)(?:\s+coins?)?$`,
      'i',
    ).exec(text.trim()),
    could = a ? unsure(s, names, a[4]!) : [],
    own = could.filter((x) => val(s.plug.holdings.read())?.some((h) => h.where === 'wallet' && h.asset === x.base && sign(h.amount) > 0)),
    m = a && (could.length ? (own.length === 1 ? own[0]! : null) : (marketBy(s, names, a[4]!) ?? slipOf(s, names, a[4]!)));
  if (!a || !m) return null;
  const have = val(s.plug.holdings.read())?.find((h) => h.where === 'wallet' && h.asset === m.base && sign(h.amount) > 0);
  if (!have) return null;
  const make = (title: string, note: string, off: string | null, ask?: () => SaleAsk): Row => ({
    id: 'sale',
    title,
    note,
    word: null,
    thing: { is: 'step' },
    off,
    means: `sale|${ask ? `${m.base}|${a[1] ?? a[2]}` : m.base}`,
    typed: true,
    of: [m.id],
    acts: ask ? [{ id: 'review', title: 'Review', do: { to: 'go', run: () => host.sale?.(ask()) } }] : [],
  });
  // A screen that can't sell it says so. It never turns words about his coin into the end of a trade.
  if (!host.sale) return /\b(my|coins?)\b/i.test(text) ? make(`Sell ${m.base}`, '', 'This coin lies in your wallet. Home sells it.') : null;
  const part = a[1]?.toLowerCase().replace(/^a\s+/, ''),
    n = a[2] ? num(a[2].replace('$', '')) : null,
    usdIn = !!a[3] || !!a[2]?.includes('$'),
    cut = (x: Dec): Dec => x.replace(/(\.\d{8})\d+$/, '$1');
  if (!part && !n)
    return make(
      `Sell ${m.base}`,
      `You have ${cash(have.amount, false, 8)}. For example: sell half of my ${m.base.toLowerCase()}`,
      'How much?',
    );
  const share1 = !part
    ? null
    : /^(all|everything)$/.test(part)
      ? '1'
      : part === 'half'
        ? '0.5'
        : part === 'quarter'
          ? '0.25'
          : part === 'third'
            ? div('1', '3', 'floor')
            : div(part.replace(/\s?%/, ''), '100', 'floor');
  if (share1 && cmp(share1, '1') > 0) return make(`Sell ${m.base}`, '', 'That is more than all of it.');
  // Dollars become coins at the price of the moment: on every change of it while he reads, and once more when he goes on to the review.
  const count = (): { price: Dec | null; amount: Dec | 'all' | null } => {
      const { price } = sale.look({ asset: m.base, amount: 'all' });
      return {
        price,
        amount: share1
          ? share1 === '1'
            ? 'all'
            : cut(mul(have.amount, share1, 'floor'))
          : usdIn
            ? price
              ? cut(div(n!, price, 'floor'))
              : null
            : n,
      };
    },
    { price, amount } = count();
  if (!amount) return make(`Sell ${m.base}`, '', 'Waiting for a fresh price.');
  const x = sale.look({ asset: m.base, amount }),
    gets = x.gets ? `about $${cash(x.gets)} to your wallet` : '';
  return make(
    usdIn ? `Sell $${cash(n!)} of ${m.base}` : `Sell ${amount === 'all' ? 'all' : cash(amount, false, 8)} ${m.base}`,
    usdIn && price && amount !== 'all' ? `${cash(amount, false, 8)} ${m.base} at ${at(m, price)}, ${gets}` : gets,
    x.problem,
    () => ({ asset: m.base, amount: count().amount ?? amount }),
  );
}
function swapLine(s: Seen, names: Shelf, text: string): Row | null {
  const a = new RegExp(
      String.raw`^(?:convert|swap|exchange|change)\s+(all|${NUM})\s*(?:of\s+)?([a-z][\w]*)\s+(?:to|into|for|in)\s+(.+)$`,
      'i',
    ).exec(text.trim()),
    daily = s.plug.daily;
  if (!a || !daily) return null;
  const asset = (w: string): string | null => (/^(usdc?|dollars?)$/i.test(w) ? 'USDC' : (marketBy(s, names, w)?.base ?? null)),
    from = asset(a[2]!),
    to = asset(a[3]!),
    give = /^all$/i.test(a[1]!) ? ('all' as const) : num(a[1]!);
  const make = (title: string, note: string, off: string | null, acts: readonly Act[] = []): Row => ({
    id: 'swap',
    title,
    note,
    word: null,
    thing: { is: 'step' },
    off,
    means: `swap|${from}|${to}|${give}`,
    typed: true,
    acts,
  });
  if (!from || !to || !give) return make('Convert', 'convert 50 usdc to hype', 'Which coin?');
  const vague = [a[2]!, a[3]!].find((x) => asset(x) !== 'USDC' && unsure(s, names, x).length);
  if (vague) return { ...make('Convert', '', WHICH), next: eachOf(unsure(s, names, vague), text, vague) };
  const w = daily.swap({ from, to, give }),
    stop = w.problems.find((p) => p.weight === 'stops')?.words ?? (w.draft ? null : 'Not possible right now.');
  return make(
    `Convert ${give === 'all' ? `all ${from}` : `${cash(give, false, 8)} ${from}`} to ${to}`,
    [w.gets && `${cash(w.gets.amount, false, 8)} ${to}`, w.cost && `costs ${usd(w.cost)}`].filter(Boolean).join(' · '),
    stop,
    w.draft ? [{ id: 'review', title: 'Review', do: { to: 'review', draft: w.draft } }] : [],
  );
}

// ---------------------------------------------------------------- an order that waits

/** "if btc closes the hour below 44k, close half": Enter lets it wait, and it asks when it happens. */
function waitLine(s: Seen, names: Shelf, text: string): Row | null {
  const { waits } = s.plug,
    w = waits?.look(text, s.here);
  if (!waits || !w || (!w.ask && !w.act && answer(s, names, text))) return null;
  const m = w.market ? names.by.get(w.market) : undefined,
    tell = w.act === 'tell me';
  const make = (mode: 'ask' | 'send'): Do => ({
    to: 'work',
    run: async () => {
      const r = await waits.make(w.ask!, mode);
      if ('refused' in r) return { to: 'told', words: r.words, good: false };
      return {
        to: 'told',
        words:
          mode === 'send'
            ? `Waits, and sends it by itself: ${w.act}.`
            : tell
              ? `Alert set${whileOpen(s.plug)}.`
              : 'It waits. You will be asked when it happens.',
        good: true,
        undo: {
          words: 'the waiting order',
          do: {
            to: 'work',
            run: async () => {
              const x = await waits.drop(r.id);
              return 'refused' in x
                ? { to: 'told', words: x.words, good: false }
                : { to: 'told', words: 'It doesn’t wait any more.', good: true };
            },
          },
        },
      };
    },
  });
  const acts: Act[] = w.ask
    ? [
        { id: 'wait', title: tell ? 'Tell me then' : 'Ask me then', do: make('ask') },
        ...(w.leaves
          ? [
              {
                id: 'send',
                title: 'Send it by itself…',
                do: {
                  to: 'ask' as const,
                  ask: {
                    title: 'Send it by itself',
                    note: `When ${w.words}: ${w.act}, without asking you again.\n${w.effect}\nOnly while a page of yours is open, and for three days at most. It can only make your position smaller.`,
                    go: 'Let it wait',
                    grave: true as const,
                    fields: [],
                    done: () => make('send'),
                  },
                },
              },
            ]
          : []),
        { id: 'save', title: 'Save as a word…', key: 'mod+s', do: { to: 'ask', ask: askWord(wording(s), '', text.trim()) } },
        ...(m ? [go(s, m)] : []),
      ]
    : [];
  return {
    id: 'wait',
    title: w.when ? `When ${w.words}${w.ask || w.act ? `, ${w.act}` : ''}` : text.trim(),
    note: w.ask ? [w.effect, w.warns, whileAway(w)].filter(Boolean).join(' ') : w.when ? '' : 'An order that waits',
    word: null,
    thing: { is: 'step' },
    off: w.problem,
    means: `wait|${JSON.stringify(w.ask && [w.ask.market, w.ask.when, w.ask.draft?.do])}`,
    typed: true,
    of: w.market ? [w.market] : [],
    acts,
    wait: w,
    next: w.next,
  };
}
/** The one row that belongs to exactly this text, when it isn't an order for the market. */
export const typedRow = (s: Seen, names: Shelf, text: string): Row | null =>
  doneLine(s, names, text) ??
  limitLine(s, text) ??
  s.plug.stopEntries?.reader?.()?.stopEntryLine(s, names, text) ??
  trailLine(s, names, text) ??
  targetsLine(s, names, text) ??
  orderLine(s, names, text) ??
  addLine(s, names, text) ??
  watchLine(s, names, text) ??
  moveLine(s, names, text) ??
  waitLine(s, names, text) ??
  alertLine(s, names, text) ??
  saleLine(s, names, text) ??
  moneyLine(s, text) ??
  swapLine(s, names, text) ??
  answer(s, names, text);
/** What the same words can mean too: an order that the exchange lets go by itself, or one that asks first. Both are shown, and each says which it is. */
export function typedToo(s: Seen, names: Shelf, text: string, first: Row): Row | null {
  if (first.off) return null;
  const reader = s.plug.stopEntries?.reader?.();
  if (!reader) return null;
  if (first.id === 'wait') return reader.stopEntryIn(s, names, text);
  const line = first.id === STOP_ENTRY ? reader.asksFirst(s, names, text) : null;
  return line ? waitLine(s, names, line) : null;
}
