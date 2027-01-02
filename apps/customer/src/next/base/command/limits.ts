/**
 * Three lines that aren't a trade: "day limit 500", "done 1h" and "btc bids up 0.1%". Every word in them gets one job or is named,
 * and Enter leads to one review that says everything it does.
 */
import type { Dec, Draft, Market } from '../../plug.ts';
import type { RestOrder } from '../../plug/rest.ts';
import { A_DAY, entries, lasting, looser, moment, morning, opensAt } from '../reviews.ts';
import { cmp, div, mul, neg, plain as clean, sign, sub } from '../dec.ts';
import { dayLimits } from '../day-limit.ts';
import { percent, price } from '../format.ts';
import { accountAmount } from '../total.ts';
import { rest } from './deeds.ts';
import { label, type Shelf } from './markets.ts';
import { whichDollars } from './numbers.ts';
import type { Row, Seen } from './rows.ts';
import { val } from './rows.ts';
import { marketBy, marketsBy } from './typed.ts';
import { amountOf, cash, comma } from './words.ts';

const row = (id: string, title: string, note: string, off: string | null, means: string, more: Partial<Row> = {}): Row => ({
  id,
  title,
  note,
  word: null,
  thing: { is: 'step' },
  off,
  means: `${id}|${means}`,
  typed: true,
  acts: [],
  ...more,
});
const strange = (words: string): string => `I don’t know “${words.trim()}”.`;
const usdc = (a: Dec): string => `${cash(a).replace(/\.00$/, '')} USDC`;

// ---------------------------------------------------------------- no new trades

/**
 * "Until 9", "before 9:30am", "till noon": the next time their own clock says so. Null: it isn't a time. A time without am or pm is read on 24 hours, and the
 * line says which day it means.
 */
export function clockAt(text: string, now: number): number | null {
  const a =
    /^(?:until|till|til|before)\s+(?:(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|o['’]?clock)?|(noon|midday|midnight))(?:\s+(?:today|tomorrow))?$/i.exec(
      text,
    );
  if (!a) return null;
  const half = a[3]?.toLowerCase(),
    said = a[4] ? (/midnight/i.test(a[4]) ? 0 : 12) : Number(a[1]),
    hour = half === 'pm' && said < 12 ? said + 12 : half === 'am' && said === 12 ? 0 : said,
    minute = Number(a[2] ?? 0);
  if (hour > 23 || minute > 59 || ((half === 'am' || half === 'pm') && (said > 12 || said < 1))) return null;
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

const HOURS = /^(?:for\s+)?(?:(\d+(?:[.,]\d+)?)\s*(?:h|hrs?|hours?))?\s*(?:(\d+)\s*(?:m|mins?|minutes?))?$/i;
/** "done", "done 1h", "done for today", "i'm done", "no more trades": nothing new opens until then. */
export function doneLine(s: Seen, names: Shelf, text: string): Row | null {
  const a = /^(?:(?:i\s?['’]?m|i am|we\s?['’]?re)\s+)?(?:done|no (?:more|new) trades|lock me out)\b\s*(.*)$/i.exec(text.trim());
  if (!a || !s.plug.rest?.rules) return null;
  const tail = a[1]!.replace(/^trading\b\s*/i, ''),
    now = s.now(),
    title = 'Done, no new trades';
  const named = (id: string) => {
    const m = names.by.get(id);
    return { base: m?.base ?? id, priceStep: (p: Dec) => m?.priceStep(p) ?? '1', spot: m?.kind === 'spot' };
  };
  const open = entries(val(s.plug.orders.read()) ?? [], val(s.plug.positions.read()) ?? [], named).length,
    next = ['done', 'done 1h', 'done 4h'];
  let until: number;
  const clock = clockAt(tail, now);
  if (clock !== null) until = clock;
  else if (!tail || /^(?:for )?(?:today|the day|now)$|^(?:un)?till? tomorrow$/i.test(tail)) until = morning(now);
  else {
    const h = HOURS.exec(tail);
    if (!h || (!h[1] && !h[2]))
      return row(
        'done',
        title,
        'done, or done 1h',
        /^(?:for\s*)?\d*$/i.test(tail) ? 'For how long? Such as 1h or 30m.' : strange(tail),
        tail,
        { next },
      );
    const long = Math.round(Number((h[1] ?? '0').replace(',', '.')) * 3_600_000) + Number(h[2] ?? 0) * 60_000;
    if (long <= 0) return row('done', title, 'done, or done 1h', 'For how long? Such as 1h or 30m.', tail, { next });
    if (long > A_DAY) return row('done', title, 'done, or done 1h', 'At most 24 hours.', tail, { next });
    until = now + long;
  }
  // The review says the moment of the press, not of the last letter.
  const order = (): RestOrder => ({
    do: 'done',
    until: clock !== null ? clock : tail && until !== morning(now) ? s.now() + (until - now) : morning(s.now()),
  });
  return row(
    'done',
    `No new trades until ${moment(until, now)}`,
    [`for ${lasting(until - now)}`, open && `cancels ${open} waiting ${open === 1 ? 'order' : 'orders'}`].filter(Boolean).join(' · '),
    null,
    tail.toLowerCase(),
    {
      next,
      acts: [
        {
          id: 'review',
          title: 'Review',
          do: {
            to: 'late',
            make: () => {
              const d = rest(s, order(), 'Done for now', 'Stop new trades');
              return d.to === 'late' ? d.make() : d;
            },
          },
        },
      ],
    },
  );
}

// ---------------------------------------------------------------- the most to lose in a day

const LIMIT = [
  /^(?:(?:set\s+)?(?:a\s+|my\s+)?)(?:day|daily|today['’]?s?)\s*(?:loss\s*limit|limit|loss|max(?:\s*loss)?)\b\s*(.*)$/i,
  /^(?:my\s+)?(?:loss limit|max(?:imum)?\s+(?:daily\s+|day\s+)?loss)\b\s*(.*)$/i,
  /^stop me\b\s*(.*)$/i,
];
/** What they trade with: what a day limit is measured against. */
function tradesWith(s: Seen): Dec | null {
  const a = val(s.plug.account.read());
  return a?.inTrading === undefined ? accountAmount(a, 'equity') : a.inTrading;
}
/** The limits that fit this account, as lines to go on with. None where what the account holds, or what of it is safe money, can't be read. */
function fitting(s: Seen, lost: Dec | null): string[] {
  const equity = tradesWith(s),
    safe = val(s.plug.safeMoney?.status.read());
  if (equity === null || (s.plug.safeMoney && !safe) || (safe?.configured && safe.target === null)) return [];
  return dayLimits(equity, safe?.target ?? '0', lost).map((most) => `day limit ${comma(most)}`);
}
/** "5% of your account", which says more about an amount than the amount does. */
function partOf(s: Seen, most: Dec): string | null {
  const equity = tradesWith(s);
  if (equity === null || sign(equity) <= 0) return null;
  const share = div(most, equity, 'half-up');
  return cmp(share, '0.001') < 0
    ? 'under 0.1% of your account'
    : `${percent(share, { plus: false, places: 1 }).replace('.0%', '%')} of your account`;
}
/** "day limit 500", "stop me at 500", "day limit off". Never a stop price: "me" is no market. */
export function limitLine(s: Seen, text: string): Row | null {
  const a = LIMIT.map((x) => x.exec(text.trim())).find(Boolean),
    rules = val(s.plug.rest?.rules?.read());
  if (!a || !s.plug.rest?.rules) return null;
  const tail = a[1]!
    .replace(/^(?:(?:at|to|of|is|after|when|if|once)\b|=|:)\s*/i, '')
    .replace(/^i(?:['’]?m| am)?\s+(?:down|lose|lost|losing)\s*/i, '')
    .replace(/^(?:losing|a loss of)\s*/i, '');
  const now = rules?.dayLoss.now ?? null,
    // The first one can wait for the next day. Nothing counts until then, and it can be taken away like any other.
    first = now ? null : (rules?.dayLoss.coming ?? null),
    has = now ? usdc(now.most) : first?.to ? `${usdc(first.to.most)} from ${moment(first.at, s.now())}` : 'none now',
    is = now !== null || !!first?.to,
    fits = now ? [] : fitting(s, rules?.today.lost ?? null),
    next = is ? ['day limit off'] : fits,
    asks = `How much may a day lose?${next.length ? '' : ' Such as 500.'}`;
  if (/^(?:off|none|no|remove|away)$/i.test(tail))
    return row('limit', 'Take the day limit off', is ? has : '', is ? null : 'There is no day limit.', 'off', {
      acts: [{ id: 'review', title: 'Review', do: rest(s, { do: 'rule', dayLoss: null }, 'Take the day limit off', 'Take it off') }],
    });
  if (!tail) return row('limit', 'Day limit', has, asks, '', { next });
  // "300 from tomorrow": today stays as it is, also when it lost more already.
  const later = /\s+(?:(?:from|starting)\s+)?tomorrow(?:\s+on)?$/i.exec(tail);
  const n = /^(\$?\s?[\d.,]+\s?k?)\s*(.*)$/i.exec(later ? tail.slice(0, later.index) : tail),
    most = n && amountOf(n[1]!),
    left = n
      ? n[2]!
          .replace(/^(?:\$|usdc?|usdt|dollars?|bucks)(?=\s|$)\s*/i, '')
          .replace(/^(?:lost|loss|down)\b\s*/i, '')
          .replace(/^(?:today|a day|per day|each day|every day)$/i, '')
      : tail;
  if (left.trim())
    return row('limit', 'Day limit', has, left.trim() === '%' ? 'Say it as an amount, such as 500.' : strange(left), tail, { next });
  if (!most || sign(most) <= 0) return row('limit', 'Day limit', has, asks, tail, { next });
  const which = whichDollars(n[1]!);
  if (which) return row('limit', 'Day limit', has, which, tail);
  const lost = rules?.today.lost ?? null,
    to = { most, hard: true, ...(later ? { from: 'tomorrow' as const } : {}) };
  const over = !later && lost !== null && cmp(lost, most) >= 0;
  const today = (): string => {
    if (lost === null) return 'today’s loss can’t be read right now';
    if (over) return `you lost ${usdc(lost)} today, so new trades would stop now`;
    return sign(lost) > 0 ? `${usdc(sub(most, lost))} left today` : 'nothing lost today';
  };
  const begins = (): string =>
    `counts from ${rules ? moment(rules.today.until, s.now()) : 'tomorrow'}${now ? '' : ', nothing changes today'}`;
  const note = rules && looser(rules, { do: 'rule', dayLoss: to }) ? `now ${has} · larger counts a day later` : later ? begins() : today();
  const part = over ? null : partOf(s, most),
    // "tomorrow" is how it is typed. The day of a limit often begins on this very one, so the title says when.
    when = later ? ` from ${rules ? opensAt(rules.today.until, s.now()) : 'tomorrow'}` : '';
  return row(
    'limit',
    `Day limit ${usdc(most)}${when}`,
    part ? `${note} · ${part}` : note,
    null,
    `${clean(most)}${later ? ' from tomorrow' : ''}`,
    {
      // One that is passed already does what it says, and the ones that leave something of the day stand under it.
      ...(over ? { next: fits } : {}),
      acts: [{ id: 'review', title: 'Review', do: rest(s, { do: 'rule', dayLoss: to }, `Day limit ${usdc(most)}${when}`, 'Set it') }],
    },
  );
}

// ---------------------------------------------------------------- all waiting orders at once

const SIDE: Readonly<Record<string, 'buy' | 'sell' | 'both'>> = {
  bids: 'buy',
  bid: 'buy',
  buys: 'buy',
  asks: 'sell',
  ask: 'sell',
  offers: 'sell',
  offer: 'sell',
  sells: 'sell',
  orders: 'both',
  limits: 'both',
};
const WAY: Readonly<Record<string, 1 | -1>> = { up: 1, higher: 1, raise: 1, down: -1, lower: -1, drop: -1 };
const QUIET = /^(?:move|bump|shift|push|my|all|every|the|by|open|waiting|of|please|limit|and|more)$/;

/** The first market moves. The others have matching orders that need a press of their own. */
function moveMarkets(s: Seen, names: Shelf, said: string, side: 'buy' | 'sell' | 'both'): Market[] {
  if (!said) {
    const here = s.here && names.by.get(s.here);
    return here ? [here] : [];
  }
  const base = said.replace(/ coin$/, '');
  const options = marketsBy(s, names, base);
  // Even the future can be quoted in USDC, so its pair name can look like the coin's exact id.
  const exact = options.find((m) => m.id.toLowerCase() === said);
  if (exact) return [exact];
  const same = options.filter((m) => m.base === options[0]?.base && (base === said || m.kind === 'spot'));
  if (same.length < 2) return same;
  const orders = s.plug.orders.read();
  if (orders.is !== 'known') return same.slice(0, 1);
  // The plug's version of waiting in live/orders/move-orders.ts. An entry can have its own stop and still move.
  const waiting = same.filter((m) =>
    orders.value.some(
      (o) =>
        o.market === m.id &&
        o.kind === 'limit' &&
        o.price !== null &&
        !o.trigger &&
        !o.waitsFor &&
        o.role !== 'stop' &&
        o.role !== 'target' &&
        (side === 'both' || o.side === side),
    ),
  );
  return waiting.length ? waiting : same.slice(0, 1);
}

/** "btc bids up 0.1%", "asks down 50", "raise eth orders 0.2%", "btc bids +25". */
export function moveLine(s: Seen, names: Shelf, text: string): Row | null {
  const t = text.trim().toLowerCase();
  // "alert btc orders…", "if …" and "cancel btc orders" belong to others.
  if (/^(?:if|when|once|alert|alarm|tell|notify|remind|cancel|close|what)\b/.test(t)) return null;
  const words = t
    // A bare buy or sell can start a new trade. Only read it as a side with an explicit group noun.
    .replace(/\b(buy|sell)(?=\s+(?:limit\s+)?(?:orders|limits)\b)/g, '$1s')
    .replace(/([+−-])\s*(?=[\d.$])/g, ' $1')
    .replace(/(\d)\s+(%|percent|bps|usdc?|usdt|dollars?|bucks|\$)(?=\s|$)/g, '$1$2')
    .split(/[\s;]+/)
    .filter(Boolean);
  // One order has its own way to move; this is for the word that means all of them, together with a direction.
  const plural = words.find((w) => w in SIDE && (w.endsWith('s') || words.some((x) => /^(?:up|down|higher|lower|raise)$/.test(x))));
  let way: 1 | -1 | null = null,
    side: 'buy' | 'sell' | 'both' | null = null,
    by: { in: 'share' | 'price'; amount: Dec } | null = null,
    typedStep = '',
    twice = false,
    conflicting = false;
  const direction = (value: 1 | -1) => {
    if (way && way !== value) conflicting = true;
    way = value;
  };
  const left: string[] = [];
  for (const w of words) {
    const n = /^([+−-])?(\$?[\d.,]+k?)(%|percent|bps|usdc?|usdt|dollars?|bucks|\$)?$/.exec(w),
      v = n && amountOf(n[2]!);
    if (n && v) {
      if (by) {
        twice = true;
        continue;
      }
      const unit = n[3];
      typedStep = n[2]! + (unit ?? '');
      by =
        unit === '%' || unit === 'percent'
          ? { in: 'share', amount: div(v, '100', 'half-up') }
          : unit === 'bps'
            ? { in: 'share', amount: div(v, '10000', 'half-up') }
            : { in: 'price', amount: v };
      if (n[1]) direction(n[1] === '+' ? 1 : -1);
    } else if (w in SIDE) {
      // “orders” and “limits” describe the group. They must never widen “bids” to both sides.
      if (SIDE[w] === 'both') continue;
      if (side && side !== SIDE[w]) side = 'both';
      else side = SIDE[w]!;
    } else if (w in WAY) direction(WAY[w]!);
    else if (!QUIET.test(w)) left.push(w);
  }
  if (!plural || !way) return null;
  side ??= 'both';
  const said = left.join(' '),
    [m, ...others] = moveMarkets(s, names, said, side);
  const kind = side === 'buy' ? 'bids' : side === 'sell' ? 'asks' : 'orders',
    up = way === 1 ? 'up' : 'down',
    named = m ? label(m, names.by) : 'btc',
    name = m?.kind === 'spot' && named === m.base ? `${named} coin` : named,
    low = said || m?.id.toLowerCase() || 'btc',
    next = [`${low} ${kind} ${up} 0.1%`, `${low} ${kind} ${up} 0.5%`];
  const title = (what: string): string => `Move ${what} ${up}`,
    odd =
      said
        .split(' ')
        .filter((w) => !marketBy(s, names, w))
        .join(' ') || said;
  if (!m) return row('moves', title(kind), `btc ${kind} ${up} 0.1%`, said ? strange(odd) : 'Which market?', t, {});
  if (conflicting) return row('moves', `Move ${name} ${kind}`, '', 'Two directions in one line. Which one?', t, {});
  if (twice) return row('moves', title(`${name} ${kind}`), next[0]!, 'Two steps in one line. Which one?', t, { next });
  if (!by || sign(by.amount) <= 0) return row('moves', title(`${name} ${kind}`), next[0]!, 'By how much?', t, { next });
  const draft: Draft = {
    do: 'move orders',
    market: m.id,
    ...(side === 'both' ? {} : { side }),
    by: { in: by.in, amount: way === 1 ? by.amount : neg(by.amount) },
  };
  const p = s.plug.preview(draft),
    stop = p.problems.find((x) => x.weight === 'stops')?.words ?? null,
    moves = p.moves ?? [],
    at = (x: Dec): string => price(x, m.priceStep(x));
  const step = by.in === 'share' ? `${cash(mul(by.amount, '100', 'half-up'), false, 8)}%` : cash(by.amount, false, 8),
    one = moves.length === 1;
  const stays = others.map((o) => {
    const what = o.kind === 'perp' && o.id === `${o.base}-PERP` ? `${o.base} futures` : label(o, names.by);
    return `${what} ${kind} stay where they are`;
  });
  // "eth coin" where that is one market, else its id, and the original step, before any rounding for display.
  const lone = (o: Market): boolean =>
    o.kind === 'spot' && [...names.by.values()].filter((x) => x.kind === 'spot' && x.base === o.base).length === 1;
  const more = others
    .filter((o) => /^(?:\w+:\w+|(?:\w+:)?\w+-[a-z]+)$/i.test(o.id))
    .map((o) => `${(lone(o) ? `${o.base} coin` : o.id).toLowerCase()} ${kind} ${up} ${typedStep}`);
  return row(
    'moves',
    `Move ${moves.length || ''} ${name} ${one ? kind.slice(0, -1) : kind} ${up} ${step}`.replace(/\s+/g, ' '),
    [
      ...stays,
      ...moves.slice(0, 3).map((x) => `${at(x.from)} → ${at(x.to)}`),
      ...(moves.length > 3 ? [`${moves.length - 3} more`] : []),
    ].join(' · '),
    stop,
    `${m.id}|${side}|${draft.by.in}|${draft.by.amount}|${moves.map((x) => x.order).join()}`,
    {
      of: [m.id],
      ...(more.length ? { next: more } : {}),
      ...(stop ? {} : { acts: [{ id: 'review', title: 'Review', do: { to: 'review', draft } }] }),
    },
  );
}
