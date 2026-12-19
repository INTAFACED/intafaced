import type { IconName } from '@intafaced/ui/app';
import { num } from '../../data/figures';
import { ratio, str, times, type Scaled } from '../../data/decimal';
import { searchableRooms, searchRooms } from '../../app/navigation';
import { betaAccess } from '../../app/beta-volt';
import { coinName, getWorld, n, type Coin } from './store';
import { getMine, learnedTexts, usesOf as uses } from './mine';
import { BEGUN, bestMatch, EXACT, findMatch, INSIDE, isGapped, isScattered, pageMatch, plain, type Match } from './find';
import { actionById, fuller, nameOf, PAGES, perpDraft, ROWS, thingId, thingOf, type FormSpec, type Thing } from './actions';

export type Result = {
  id: string;
  label: string;
  sub?: string;
  icon?: IconName;
  coin?: string;
  right?: string;
  off?: boolean;
  card?: { give: string; get: string; giveLabel: string; getLabel: string; note: string };
} & (
  | { kind: 'thing'; thing: Thing }
  | { kind: 'form'; spec: FormSpec; count: { action: string; thing: string } }
  | { kind: 'act'; action: string; thing: Thing }
  | { kind: 'go'; href: string }
  | { kind: 'type'; text: string }
  | { kind: 'keys' }
);

const LEAST = '10';
const AMOUNT = /^\$?\d[\d.,]*k?$|^\$?[.,]\d+$/i;
const VERBS: Record<string, string> = {
  buy: 'buy',
  sell: 'sell',
  move: 'move',
  transfer: 'move',
  close: 'close',
  half: 'half',
  all: 'all',
  protect: 'protect',
  stop: 'protect',
  tp: 'protect',
  sl: 'protect',
  reverse: 'reverse',
  flip: 'reverse',
  deposit: 'deposit',
  withdraw: 'withdraw',
  alert: 'alert',
  tell: 'alert',
  convert: 'convert',
  swap: 'convert',
};

function commasRead(body: string): string | null {
  if (!body.includes(',')) return body;
  const [whole = '', fraction, ...more] = body.split('.');
  if (more.length) return null;
  const groups = whole.split(',');
  const [head = '', ...tail] = groups;
  const thousands = /^\d{1,3}$/.test(head) && !/^0+$/.test(head) && tail.every((g) => /^\d{3}$/.test(g));
  if (thousands) return `${groups.join('')}${fraction === undefined ? '' : `.${fraction}`}`;
  if (fraction === undefined && tail.length === 1 && /^\d*$/.test(head) && /^\d+$/.test(tail[0]!)) return `${head}.${tail[0]}`;
  return null;
}

export function normalizeAmountToken(raw: string): string | null {
  const trimmed = raw.trim().replace(/^\$/, '');
  const k = /k$/i.test(trimmed);
  const body = k ? trimmed.slice(0, -1) : trimmed;
  if (!body) return null;
  let normalized = /^\d{1,3}(\.\d{3})+,\d+$/.test(body) ? body.replace(/\./g, '').replace(',', '.') : commasRead(body);
  if (normalized === null) return null;
  if (normalized.startsWith('.')) normalized = `0${normalized}`;
  if (normalized.endsWith('.')) normalized = normalized.slice(0, -1);
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const val = n(normalized);
  return str(k ? val * 1000n : val);
}

type Asked = { verbs: Set<string>; amount: string | null; usdc: boolean; rest: string };
function read(query: string): Asked {
  const out: Asked = { verbs: new Set(), amount: null, usdc: false, rest: '' };
  const rest: string[] = [];
  const parts = query
    .toLowerCase()
    .trim()
    .replace(/^(\$?\d[\d.,]*)([a-z]{3,})/, '$1 $2')
    .split(/\s+/)
    .filter(Boolean);
  const numbers = parts.filter((part) => AMOUNT.test(part)).length;
  for (const part of parts) {
    if (numbers === 1 && AMOUNT.test(part)) {
      const parsed = normalizeAmountToken(part);
      if (parsed !== null) {
        if (part.startsWith('$')) out.usdc = true;
        out.amount = parsed;
        continue;
      }
    }
    if (VERBS[part]) out.verbs.add(VERBS[part]);
    else if (/^(usdc|usd|dollars?)$/.test(part)) out.usdc = true;
    else rest.push(part);
  }
  out.rest = rest.join(' ');
  return out;
}

type Found = { c: Coin; i: number; match: Match };
const findCoins = (typed: string, from: readonly Coin[]): Found[] =>
  from
    .map((c, i) => ({ c, i, match: findMatch(typed, c.name, c.coin) }))
    .filter((x): x is Found => x.match !== null)
    .sort((a, b) => Number(b.match.how === EXACT) - Number(a.match.how === EXACT) || b.match.points - a.match.points);
const meantForMoney = <T extends Found>(found: T[]): T[] => {
  const named = found.some((x) => x.match.how <= BEGUN);
  return found.filter((x) => !(named ? isGapped(x.match) : isScattered(x.match))).sort((a, b) => a.match.how - b.match.how);
};
const ROOMS_MAX = 4;
const ROWS_MAX = 8;
const NAMED_MAX = 3;

const money = (value: Scaled) => {
  const million = n('1000000');
  return value >= million ? `$${num.coin(str(((value / (million / 10n)) * n('1')) / 10n))} million` : `${num.price(str(value))} USDC`;
};
const inWords = (amount: string, coin: string) =>
  coin === 'BTC' && !amount.includes('.') ? `${num.coin(amount)} whole bitcoin${amount === '1' ? '' : 's'}` : `${num.coin(amount)} ${coin}`;

function tradeReadings(side: 'buy' | 'sell', coin: Coin, amount: string, only: 'usdc' | 'coin' | null, word?: string): Result[] {
  const w = getWorld();
  const a = n(amount);
  const last = n(coin.last);
  if (a <= 0n || last <= 0n) return [];
  const cash = n(w.cash.spot) + n(w.cash.futures);
  const held = n(w.held[coin.coin]);
  const worth = times(a, last);
  const get = ratio(a, last) ?? 0n;
  const verb = side === 'buy' ? 'Buy' : 'Sell';
  const limit = (usdc: Scaled, coins: Scaled) =>
    usdc < n(LEAST)
      ? `${LEAST} USDC is the least`
      : side === 'buy' && usdc > cash
        ? 'more than you have'
        : side === 'sell' && coins > held
          ? `you have ${num.coin(str(held))} ${coin.coin}`
          : null;
  const one = (unit: 'usdc' | 'coin'): Result => {
    const why = unit === 'usdc' ? limit(a, get) : limit(worth, a);
    const about =
      unit === 'usdc' ? `about ${num.coin(str(get))} ${coin.coin}` : worth >= n('1000000') ? money(worth) : `about ${money(worth)}`;
    return {
      id: `trade:${side}:${coin.coin}:${unit}`,
      kind: 'form',
      spec: { form: 'trade', side, coin: coin.coin, amount, unit },
      count: { action: side, thing: `coin:${coin.coin}` },
      label:
        unit === 'usdc'
          ? `${verb} ${num.coin(amount)} USDC ${side === 'buy' ? 'of' : 'worth of'} ${coin.name}`
          : `${verb} ${inWords(amount, coin.coin)}`,
      sub: word ? `your word: ${word}` : undefined,
      coin: coin.coin,
      right: why ? (unit === 'coin' && side === 'buy' && worth > cash ? `${money(worth)}, ${why}` : why) : about,
      off: why !== null,
      card: {
        giveLabel: 'You give',
        getLabel: 'You get about',
        give: side === 'buy' ? money(unit === 'usdc' ? a : worth) : `${num.coin(str(unit === 'usdc' ? get : a))} ${coin.coin}`,
        get: side === 'buy' ? `${num.coin(str(unit === 'usdc' ? get : a))} ${coin.coin}` : money(unit === 'usdc' ? a : worth),
        note: why ?? `${verb} ${coin.name} at ${num.exactPrice(coin.last)}, before the fee`,
      },
    };
  };
  const both = only ? [one(only)] : side === 'buy' && a >= n(LEAST) ? [one('usdc'), one('coin')] : [one('coin'), one('usdc')];
  return both.sort((x, y) => Number(x.off) - Number(y.off));
}

function moves(amount: string, prefer?: 'spot' | 'futures'): Result[] {
  const { cash } = getWorld();
  const one = (from: 'spot' | 'futures'): Result => {
    const short = n(amount) > n(cash[from]);
    return {
      id: `move:${from}`,
      kind: 'form',
      spec: { form: 'move', from, amount },
      count: { action: 'move', thing: `balance:${from}` },
      label: `Move ${num.coin(amount)} USDC`,
      sub: from === 'futures' ? 'Futures to Spot' : 'Spot to Futures',
      icon: 'swap',
      right: `${short ? 'only ' : ''}${num.price(cash[from])} there`,
      off: short,
    };
  };
  const first = prefer ?? fuller();
  return [one(first), one(first === 'spot' ? 'futures' : 'spot')];
}

const page = (id: string, label: string, icon: IconName, href: string, sub?: string): Result => ({
  id,
  kind: 'go',
  label,
  icon,
  href,
  sub,
});

const roomRow = (room: { path: string; title: string }) => page(`room:${room.path}`, room.title, 'compass', room.path);

const depositRow = (amount?: string): Result =>
  amount
    ? {
        id: 'form:deposit',
        kind: 'form',
        spec: { form: 'deposit', amount, method: 'bank' },
        count: { action: 'deposit', thing: 'balance:spot' },
        label: `Deposit ${num.coin(amount)} USDC`,
        sub: 'into Spot',
        icon: 'deposit',
      }
    : { id: 'g:deposit', kind: 'act', action: 'deposit', thing: { kind: 'balance', account: 'spot' }, label: 'Deposit', icon: 'deposit' };

const withdrawRow = (amount?: string): Result => {
  const spot = getWorld().cash.spot;
  const short = amount ? n(amount) > n(spot) : false;
  return amount
    ? {
        id: 'form:withdraw',
        kind: 'form',
        spec: { form: 'withdraw', amount, method: 'bank' },
        count: { action: 'withdraw', thing: 'balance:spot' },
        label: `Withdraw ${num.coin(amount)} USDC`,
        sub: 'from Spot',
        icon: 'withdraw',
        right: short ? `only ${num.price(spot)} free` : `${num.price(spot)} free`,
      }
    : {
        id: 'g:withdraw',
        kind: 'act',
        action: 'withdraw',
        thing: { kind: 'balance', account: 'spot' },
        label: 'Withdraw',
        icon: 'withdraw',
      };
};

const convertRow = (from: string, to: string, amount?: string): Result => ({
  id: `form:convert:${from}:${to}`,
  kind: 'form',
  spec: { form: 'convert', from, to, amount },
  count: { action: 'convert', thing: from === 'USDC' ? 'balance:spot' : `coin:${from}` },
  label: amount ? `Convert ${num.coin(amount)} ${from} to ${to}` : `Convert ${from} to ${to}`,
  icon: 'swap',
});

const GENERAL: readonly Result[] = [
  { id: 'g:trade', kind: 'type', text: 'buy ', ...ROWS['g:trade']! },
  {
    id: 'g:move',
    kind: 'act',
    action: 'move',
    thing: { kind: 'balance', account: 'cash' },
    label: 'Move between your accounts',
    icon: 'swap',
  },
  { id: 'g:deposit', kind: 'act', action: 'deposit', thing: { kind: 'balance', account: 'spot' }, label: 'Deposit', icon: 'deposit' },
  { id: 'g:withdraw', kind: 'act', action: 'withdraw', thing: { kind: 'balance', account: 'spot' }, label: 'Withdraw', icon: 'withdraw' },
  { id: 'g:convert', kind: 'act', action: 'convert', thing: { kind: 'balance', account: 'spot' }, label: 'Convert', icon: 'swap' },
  { id: 'g:alert', kind: 'type', text: 'alert ', ...ROWS['g:alert']! },
  { id: 'g:words', kind: 'type', text: 'words', ...ROWS['g:words']! },
  { id: 'g:keys', kind: 'keys', ...ROWS['g:keys']! },
];
type Rooms = ReturnType<typeof searchableRooms>;
let known: { access: ReturnType<typeof betaAccess>; rooms: Rooms } | null = null;
function listedRooms(): Rooms {
  const access = betaAccess();
  if (known?.access !== access)
    known = {
      access,
      rooms: searchableRooms('Personal').filter(
        (room) => !PAGES.some((p) => p.path === room.path) && !GENERAL.some((g) => g.label === room.title) && !room.path.includes(':'),
      ),
    };
  return known.rooms;
}
export const rowById = (id: string) => GENERAL.find((g) => g.id === id);

export const searchedRows = (w = getWorld()) =>
  w.coins.length + w.orders.length + w.positions.length * 5 + PAGES.length + 3 + GENERAL.length;

const thing = (t: Thing): Result => {
  const w = getWorld();
  const id = thingId(t);
  const label = nameOf(t);
  if (t.kind === 'coin') return { id, kind: 'thing', thing: t, label, sub: t.coin, coin: t.coin };
  if (t.kind === 'position') {
    const p = w.positions.find((x) => x.symbol === t.symbol)!;
    return { id, kind: 'thing', thing: t, label, coin: p.coin, sub: `${num.coin(p.size)} ${p.coin} · ${num.times(p.leverageBps)}` };
  }
  if (t.kind === 'order') {
    const o = w.orders.find((x) => x.id === t.id)!;
    return { id, kind: 'thing', thing: t, label, icon: 'clock', sub: `waiting at ${num.price(o.price)}` };
  }
  if (t.kind === 'balance') {
    const value = t.account === 'cash' ? str(n(w.cash.spot) + n(w.cash.futures)) : w.cash[t.account];
    return { id, kind: 'thing', thing: t, label, icon: 'wallet', sub: 'USDC', right: num.price(value) };
  }
  if (t.kind === 'row') return rowById(t.id)!;
  return { id, kind: 'thing', thing: t, label, icon: t.icon };
};
export const thingResult = thing;

const actOn = (action: string, t: Thing): Result => {
  const a = actionById(action)!;
  const coin = t.kind === 'coin' ? t.coin : undefined;
  const name = coin ? coinName(coin) : nameOf(t);
  const label =
    t.kind === 'row'
      ? nameOf(t)
      : action === 'buy' || action === 'sell'
        ? `${a.name(t)} ${name}`
        : action === 'close-half'
          ? `Close half of ${name.replace(/^Your/, 'your')}`
          : action === 'close-all'
            ? `Close all of ${name.replace(/^Your/, 'your')}`
            : action === 'protect'
              ? `Protect ${name.replace(/^Your/, 'your')}`
              : action === 'reverse'
                ? `Reverse ${name.replace(/^Your/, 'your')}`
                : action === 'alert'
                  ? `Tell me when ${name} reaches…`
                  : action === 'desk'
                    ? `${name} on Pro Desk`
                    : a.name(t);
  return {
    id: `${action}|${thingId(t)}`,
    kind: 'act',
    action,
    thing: t,
    label,
    icon: a.icon,
    coin: action === 'buy' || action === 'sell' ? coin : undefined,
  };
};
export const actResult = actOn;

const wordRow = (action: string, t: Thing): Result => (t.kind === 'row' && rowById(t.id)) || actOn(action, t);

const asWord = (query: string): Result[] => {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed || /^\s/.test(query)) return [];
  const [typed = '', ...more] = trimmed.split(/\s+/);
  const first = plain(typed);
  if (!first) return [];
  const exact = getMine().words.find((w) => w.word === first);
  if (exact) {
    const t = thingOf(exact.thing);
    if (!t) return [];
    const asked = read(more.join(' '));
    if (asked.rest || asked.verbs.size) return [];
    const tell = `your word: ${exact.word}`;
    const literal: Result[] = more.length
      ? [{ id: 'literal', kind: 'type', text: `“${query.trim()}”`, label: `Search for “${query.trim()}”`, icon: 'search' }]
      : [];
    if (asked.amount && t.kind === 'coin' && (exact.action === 'buy' || exact.action === 'sell')) {
      const coin = getWorld().coins.find((c) => c.coin === t.coin);
      return coin ? [...tradeReadings(exact.action, coin, asked.amount, asked.usdc ? 'usdc' : null, exact.word), ...literal] : literal;
    }
    if (asked.amount && exact.action === 'move' && t.kind === 'balance' && t.account !== 'cash')
      return [
        ...moves(asked.amount, t.account)
          .filter((r) => r.id === `move:${t.account}`)
          .map((r) => ({ ...r, sub: `${r.sub} · ${tell}` })),
        ...literal,
      ];
    if (asked.amount) return literal;
    return [{ ...wordRow(exact.action, t), sub: tell }];
  }
  if (more.length === 0) {
    return getMine()
      .words.filter((w) => w.word.startsWith(first))
      .flatMap((w): Result[] => {
        const t = thingOf(w.thing);
        return t && actionById(w.action) ? [{ ...wordRow(w.action, t), sub: `your word: ${w.word}` }] : [];
      });
  }
  return [];
};

const FUTURES = /^(long|short)(?:\s+(.*))?$/;
const FLATTEN = /^(flatten|close (all|every)( my| of my)? positions?|close everything)$/;

function futuresRows(query: string, here: string | null): Result[] | null {
  const m = FUTURES.exec(query.trim().toLowerCase());
  if (!m) return null;
  const side = m[1] === 'long' ? 'buy' : 'sell';
  const tokens = (m[2] ?? '').split(/\s+/).filter(Boolean);
  let size = '';
  let sizes = 0;
  let leverage: string | null = null;
  let price: string | undefined;
  let reduceOnly = false;
  const words: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (/^\d+(\.\d+)?x$/.test(t)) leverage = t.slice(0, -1);
    else if (t === 'limit' || t === 'at') {
      price = tokens[i + 1] ?? '';
      i += 1;
    } else if (t === 'reduce' || t === 'reduce-only') reduceOnly = true;
    else if (/^[$\d.,]/.test(t)) {
      size = t;
      sizes += 1;
    } else words.push(t);
  }
  if (sizes > 1 || (size && normalizeAmountToken(size) === null)) return [];
  const w = getWorld();
  const named = words.join(' ');
  const perps = w.coins.filter((c) => c.perp);
  const coins = named
    ? meantForMoney(findCoins(named, perps))
        .map((x) => x.c)
        .slice(0, 3)
    : [...perps].sort((a, b) => Number(b.coin === here) - Number(a.coin === here)).slice(0, 3);
  const verb = side === 'buy' ? 'Long' : 'Short';
  return coins.map((c): Result => {
    const spec = { ...perpDraft(side, c.coin, size), ...(leverage ? { leverage } : {}) };
    const full = { ...spec, ...(price !== undefined ? { type: 'limit' as const, price } : {}), ...(reduceOnly ? { reduceOnly } : {}) };
    const extra = `${price !== undefined ? ` at ${price}` : ''}${reduceOnly ? ' · reduce only' : ''}`;
    return {
      id: `perp:${side}:${c.coin}`,
      kind: 'form',
      spec: full,
      count: { action: side === 'buy' ? 'long' : 'short', thing: `coin:${c.coin}` },
      label: size ? `${verb} ${size} ${c.coin} futures · ${full.leverage}×${extra}` : `${verb} ${c.name} futures`,
      sub: size ? undefined : `type a size, like ${verb.toLowerCase()} ${c.coin.toLowerCase()} 0.1`,
      off: !size,
      icon: 'trade',
      coin: c.coin,
    };
  });
}

const PLACE = { word: 0, learned: 1, name: 2, learnedShort: 3, ticker: 4, wordBegun: 5, learnedLonger: 6, learnedShorter: 7, rest: 8 };
const LEARNED_REACH = 3;

function placeOf(r: Result, text: string, own: readonly Result[]): number {
  const long = text.length > 2;
  if (own.includes(r)) return getMine().words.some((w) => w.word === text.split(' ')[0]) ? PLACE.word : PLACE.wordBegun;
  const texts = r.off || !text ? [] : learnedTexts(r.id);
  if (texts.includes(text)) return long ? PLACE.learned : PLACE.learnedShort;
  if (long && plain(r.label) === text) return PLACE.name;
  if (r.kind === 'thing' && r.thing.kind === 'coin' && plain(r.thing.coin) === text) return PLACE.ticker;
  if (texts.some((x) => x.startsWith(text))) return PLACE.learnedLonger;
  if (texts.some((x) => text.startsWith(x) && text.length - x.length <= LEARNED_REACH)) return PLACE.learnedShorter;
  return PLACE.rest;
}

const readingOf = (r: Result): string =>
  r.kind !== 'form' ? r.id : r.spec.form === 'trade' && r.spec.market !== 'perp' ? `trade:${r.spec.side}:${r.spec.coin}` : r.spec.form;

function inOrder(rows: readonly Result[], query: string, own: readonly Result[] = []): Result[] {
  const text = plain(query).trim();
  const seen = new Set<string>();
  const placed = rows
    .filter((r) => !seen.has(r.id) && seen.add(r.id))
    .map((r) => ({ r, reading: readingOf(r), place: placeOf(r, text, own) }));
  const best = new Map<string, number>();
  for (const { reading, place } of placed) best.set(reading, Math.min(place, best.get(reading) ?? place));
  return shown(
    placed
      .sort((a, b) => best.get(a.reading)! - best.get(b.reading)!)
      .slice(0, 8)
      .map((x) => x.r),
  );
}

export function search(raw: string, here: string | null): Result[] {
  const rest = everyOther(raw, here);
  const quoted = /^[“"](.+?)[”"]?$/.test(raw.trim());
  const futures = quoted || asWord(raw).length ? [] : (futuresRows(raw, here) ?? []);
  if (!futures.length) return rest;
  const merged = futures.some((r) => !r.off) ? [...futures, ...rest] : [...rest.slice(0, 8 - futures.length), ...futures];
  return inOrder(merged, raw);
}

function everyOther(raw: string, here: string | null): Result[] {
  const quoted = /^[“"](.+?)[”"]?$/.exec(raw.trim());
  const query = quoted ? quoted[1]! : raw;
  const own = quoted ? [] : asWord(query);
  const asked = read(query);
  const w = getWorld();
  const out: Result[] = [...own];
  if (!quoted && FLATTEN.test(query.trim().toLowerCase()) && actionById('flatten')?.when({ kind: 'balance', account: 'futures' }))
    out.push(actOn('flatten', { kind: 'balance', account: 'futures' }));
  const has = (verb: string) => asked.verbs.has(verb);

  const trading = asked.verbs.size > 0 || asked.amount !== null;
  const found = asked.rest ? findCoins(asked.rest, w.coins) : w.coins.map((c, i) => ({ c, i, match: { points: 0, how: INSIDE } }));
  const coins = (trading ? meantForMoney(found) : found)
    .map((x) => ({ ...x, uses: uses(`coin:${x.c.coin}`) }))
    .sort((a, b) => (trading ? a.match.how - b.match.how : 0) || b.match.points - a.match.points || b.uses - a.uses || a.i - b.i);
  const hereFirst = asked.rest ? coins : [...coins].sort((a, b) => Number(b.c.coin === here) - Number(a.c.coin === here));

  const swap = quoted
    ? null
    : /^(?:buy |sell |convert |swap )?(\$?\d[\d.,]*k?)\s*([a-z]+)\s+(?:in|to|into|for)(?:\s+([a-z0-9]*))?$/.exec(
        query.trim().toLowerCase(),
      );
  const DOLLARS = /^(usdc|usd|dollars?)$/;
  const swapAmount = swap ? normalizeAmountToken(swap[1] ?? '') : null;
  if (swap && swapAmount !== null) {
    const [, , unit = '', target = ''] = swap;
    const amount = swapAmount;
    const matches = (q: string) => (q ? meantForMoney(findCoins(q, w.coins)).map((x) => x.c) : w.coins);
    const from = w.coins.find((c) => c.coin.toLowerCase() === unit);
    if (DOLLARS.test(unit) && (query.trim().toLowerCase().startsWith('convert') || query.trim().toLowerCase().startsWith('swap'))) {
      const to = matches(target)[0];
      if (to) return [convertRow('USDC', to.coin, amount)];
    }
    if (DOLLARS.test(unit))
      return shown(
        matches(target)
          .slice(0, target ? 3 : 5)
          .flatMap((c) => tradeReadings('buy', c, amount, 'usdc')),
      );
    if (from && 'usdc'.startsWith(target)) return shown(tradeReadings('sell', from, amount, 'coin'));
    const to = matches(target)[0];
    if (from && to) return [convertRow(from.coin, to.coin, amount)];
  }
  if (/^(short )?words?$/.test(query.trim().toLowerCase())) {
    const { words } = getMine();
    const rows = words.flatMap((x): Result[] => {
      const t = thingOf(x.thing);
      return t && actionById(x.action) ? [{ ...actOn(x.action, t), id: `word:${x.word}`, sub: 'change or remove it in Actions' }] : [];
    });
    return rows.length
      ? rows
      : [
          {
            id: 'nowords',
            kind: 'type',
            text: '',
            label: 'No short words yet',
            sub: 'give anything one in Actions',
            icon: 'key',
            off: true,
          },
        ];
  }

  if (own.length === 0 && (has('buy') || has('sell') || (asked.amount && asked.rest && coins.length && asked.verbs.size === 0))) {
    const side = has('sell') ? 'sell' : 'buy';
    const from = side === 'sell' ? hereFirst.filter((x) => n(w.held[x.c.coin]) > 0n) : hereFirst;
    if (asked.amount)
      for (const { c } of from.slice(0, asked.rest ? 2 : 3))
        out.push(...tradeReadings(side, c, asked.amount, asked.usdc ? 'usdc' : null).slice(0, asked.rest ? 2 : 1));
    else for (const { c } of from.slice(0, 6)) out.push(actOn(side, { kind: 'coin', coin: c.coin }));
  }
  const nth = (coin: string) => coins.findIndex((x) => x.c.coin === coin);
  const positions = asked.rest ? w.positions.filter((p) => nth(p.coin) >= 0).sort((a, b) => nth(a.coin) - nth(b.coin)) : w.positions;
  if (has('close') || has('half') || has('all'))
    for (const p of positions) {
      if (!has('all')) out.push(actOn('close-half', { kind: 'position', symbol: p.symbol }));
      if (!has('half')) out.push(actOn('close-all', { kind: 'position', symbol: p.symbol }));
    }
  if (has('protect')) for (const p of positions) out.push(actOn('protect', { kind: 'position', symbol: p.symbol }));
  if (has('reverse')) for (const p of positions) out.push(actOn('reverse', { kind: 'position', symbol: p.symbol }));
  if (has('convert')) {
    const [from, to] = [...coins].sort((a, b) => a.match.how - b.match.how || b.match.points - a.match.points || a.i - b.i);
    const fromCoin = from?.c.coin ?? 'USDC';
    const toCoin = fromCoin === 'USDC' ? (w.coins[0]?.coin ?? 'BTC') : to && !isGapped(to.match) ? to.c.coin : 'USDC';
    out.push(convertRow(fromCoin, toCoin, asked.amount ?? undefined));
  }
  if (has('move')) {
    const prefer: 'spot' | 'futures' | undefined = /\bfutures\s+to\s+spot\b/i.test(query)
      ? 'futures'
      : /\bspot\s+to\s+futures\b/i.test(query)
        ? 'spot'
        : undefined;
    if (prefer || !asked.rest) {
      if (asked.amount) out.push(...moves(asked.amount, prefer));
      else if (prefer)
        out.push({
          id: `move:${prefer}`,
          kind: 'form',
          spec: { form: 'move', from: prefer },
          count: { action: 'move', thing: `balance:${prefer}` },
          label: prefer === 'futures' ? 'Move Futures to Spot' : 'Move Spot to Futures',
          icon: 'swap',
        });
      else out.push(GENERAL[1]!);
    }
  }
  if ((has('deposit') || (has('move') && !asked.rest)) && !asked.rest) out.push(depositRow(asked.amount ?? undefined));
  if ((has('withdraw') || (has('move') && !asked.rest)) && !asked.rest) out.push(withdrawRow(asked.amount ?? undefined));
  if (has('alert'))
    for (const { c } of hereFirst.slice(0, asked.amount ? 3 : 6))
      out.push(
        asked.amount
          ? {
              id: `alert:${c.coin}`,
              kind: 'form',
              spec: { form: 'alert', coin: c.coin, amount: asked.amount },
              count: { action: 'alert', thing: `coin:${c.coin}` },
              label: `Tell me when ${c.name} reaches ${num.price(asked.amount)}`,
              coin: c.coin,
              right: `now ${num.price(c.last)}`,
            }
          : actOn('alert', { kind: 'coin', coin: c.coin }),
      );

  const q = plain(query);
  const long = q.trim().length > 2;
  const rooms = long ? listedRooms() : [];
  if (q && asked.verbs.size === 0 && !asked.amount) {
    type Ranked = { r: Result; match: Match; uses: number; kind: number; at: number };
    const ranked: Ranked[] = [];
    const strong = coins.filter((x) => x.match.how <= BEGUN);
    const lone = coins[0] && (coins[0].match.how === EXACT || strong.length === 1) ? coins[0].c.coin : null;
    coins.forEach(({ c, match, uses: used }, i) => {
      const t: Thing = { kind: 'coin', coin: c.coin };
      const group = [
        thing(t),
        ...w.positions.filter((p) => p.coin === c.coin).map((p) => thing({ kind: 'position', symbol: p.symbol })),
        ...w.orders.filter((o) => o.coin === c.coin).map((o) => thing({ kind: 'order', id: o.id })),
        ...(lone === c.coin ? [actOn('alert', t), ...(c.perp ? [actOn('desk', t)] : [])] : []),
      ];
      for (const r of group) ranked.push({ r, match, uses: (match.how === EXACT ? 1_000_000 : 0) + used, kind: 0, at: i });
    });
    if (long) {
      const ownThings = [
        ...w.positions.map((p) => ({ coin: p.coin, r: thing({ kind: 'position', symbol: p.symbol }), also: ['positions', p.side] })),
        ...w.orders.map((o) => ({ coin: o.coin, r: thing({ kind: 'order', id: o.id }), also: ['orders', 'waiting', `${o.side} order`] })),
      ];
      ownThings.forEach(({ coin, r, also }, i) => {
        const match = coins.some((x) => x.c.coin === coin && !isGapped(x.match)) ? null : bestMatch(q, r.label, ...also);
        if (match) ranked.push({ r, match, uses: uses(r.id), kind: -1, at: i });
      });
    }
    for (const p of PAGES) {
      const match = pageMatch(q, p.title, p.also);
      if (match)
        ranked.push({
          r: thing({ kind: 'page', path: p.path, title: p.title, icon: p.icon }),
          match,
          uses: uses(`page:${p.path}`),
          kind: 1,
          at: 0,
        });
    }
    for (const account of ['cash', 'spot', 'futures'] as const) {
      const r = thing({ kind: 'balance', account });
      const match = bestMatch(q, r.label, ...(account === 'cash' ? ['usdc', 'cash'] : [account, 'usdc']));
      if (match) ranked.push({ r, match, uses: uses(r.id), kind: 1, at: 0 });
    }
    for (const g of GENERAL) {
      const match = findMatch(q, g.label);
      if (match) ranked.push({ r: g, match, uses: uses(g.id), kind: 1, at: 0 });
    }
    for (const p of w.positions)
      for (const id of ['close-half', 'close-all', 'protect', 'reverse']) {
        const r = actOn(id, { kind: 'position', symbol: p.symbol });
        const match = long ? findMatch(q, r.label) : null;
        if (match && !isGapped(match) && !coins.some((x) => !isGapped(x.match)))
          ranked.push({ r, match, uses: uses(r.id), kind: 1, at: 1 });
      }
    const titled = rooms
      .map((room) => ({ room, match: findMatch(q, room.title) }))
      .filter((x): x is { room: typeof x.room; match: Match } => x.match !== null);
    for (const { room, match } of titled) ranked.push({ r: roomRow(room), match, uses: uses(`room:${room.path}`), kind: 1, at: 0 });
    const byLabel = (a: Ranked, b: Ranked) => (a.kind > 0 ? a.r.label.localeCompare(b.r.label) : 0);
    ranked.sort((a, b) => b.match.points - a.match.points || b.uses - a.uses || a.kind - b.kind || a.at - b.at || byLabel(a, b));
    out.push(...ranked.map((x) => x.r));
    const described = rooms.length ? searchRooms(q, 'Personal', undefined, rooms).slice(0, ROOMS_MAX) : [];
    out.push(...described.map(roomRow));
  } else if (q) {
    const begun = (r: Result) => (findMatch(q, r.label)?.how ?? INSIDE) <= BEGUN;
    const held = (kind: 'position' | 'order') =>
      kind === 'position' ? w.positions.map((p) => thing({ kind, symbol: p.symbol })) : w.orders.map((o) => thing({ kind, id: o.id }));
    const byName = [
      ...GENERAL.filter(begun),
      ...PAGES.map((p) => thing({ kind: 'page', path: p.path, title: p.title, icon: p.icon })).filter(begun),
      ...w.coins.filter((c) => (findMatch(q, c.name, c.coin)?.how ?? INSIDE) <= BEGUN).map((c) => thing({ kind: 'coin', coin: c.coin })),
      ...[...held('position'), ...held('order')].filter(begun),
      ...w.positions.flatMap((p) =>
        ['close-half', 'close-all', 'protect', 'reverse'].map((id) => actOn(id, { kind: 'position', symbol: p.symbol })).filter(begun),
      ),
      ...(has('alert') && asked.rest ? w.coins.map((c) => actOn('alert', { kind: 'coin', coin: c.coin })).filter(begun) : []),
      ...rooms.map(roomRow).filter(begun),
    ].filter((r) => !out.some((x) => x.id === r.id));
    const kept = byName.slice(0, NAMED_MAX);
    out.splice(Math.min(out.length, ROWS_MAX - kept.length), 0, ...kept);
  }
  return inOrder(out, query, own);
}

const shown = (rows: Result[]): Result[] => rows.map((r, i) => (i === 0 && r.card ? { ...r, off: false } : r));

export function takers(raw: string): { title: string; rows: Result[] } {
  const { amount } = read(raw);
  const typed = raw.trim();
  if (amount === null)
    return {
      title: `Use “${typed}” with…`,
      rows: [
        page('u:markets', 'Search markets', 'search', `/trade?tab=all&q=${encodeURIComponent(typed)}`),
        page('u:help', 'Help', 'help', '/help'),
      ],
    };
  return {
    title: `Use “${num.coin(amount)}” with…`,
    rows: [
      { id: 'u:buy', kind: 'type', text: `${amount} usdc in `, label: 'Buy', sub: 'a coin for this many USDC', icon: 'deposit' },
      {
        id: 'u:move',
        kind: 'form',
        spec: { form: 'move', from: fuller(), amount },
        count: { action: 'move', thing: `balance:${fuller()}` },
        label: 'Move',
        sub: 'between Spot and Futures',
        icon: 'swap',
      },
      depositRow(amount),
      withdrawRow(amount),
      convertRow('USDC', getWorld().coins[0]?.coin ?? 'BTC', amount),
    ],
  };
}

const USUAL: Record<string, readonly string[]> = {
  home: ['g:trade', 'g:deposit', 'g:move'],
  money: ['g:deposit', 'g:move', 'g:withdraw'],
  trade: ['g:trade', 'g:alert', 'g:move'],
  coin: ['g:move', 'g:deposit', 'g:trade'],
};
export const areaOf = (path: string) =>
  path.startsWith('/coin') ? 'coin' : path.startsWith('/trade') ? 'trade' : path.startsWith('/money') ? 'money' : 'home';

export function often(path: string): Result[] {
  const area = areaOf(path);
  const usual = USUAL[area]!;
  const rank = (g: Result) => (usual.includes(g.id) ? usual.indexOf(g.id) : 9);
  return GENERAL.filter((g) => g.id !== 'g:words')
    .sort((a, b) => uses(`${area}/${b.id}`) - uses(`${area}/${a.id}`) || rank(a) - rank(b))
    .slice(0, 3);
}
