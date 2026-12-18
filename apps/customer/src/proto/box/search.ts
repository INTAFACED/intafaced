/** TRIAL ONLY. From what was typed to the list under it. Pure and in memory, so the list is there with the letter. */
import type { IconName } from '@intafaced/ui/app';
import { num } from '../../data/figures';
import { ratio, str, times, type Scaled } from '../../data/decimal';
import { searchRooms } from '../../app/navigation';
import { coinName, getWorld, n, type Coin } from './store';
import { getMine } from './mine';
import { actionById, fuller, nameOf, PAGES, thingId, thingOf, type FormSpec, type Thing } from './actions';

export type Result = {
  id: string;
  label: string;
  sub?: string;
  icon?: IconName;
  coin?: string;
  right?: string;
  /** Why it can't be done. Shown, and Enter does nothing. */
  off?: boolean;
  /** An amount with a target: shown large when it comes first. */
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
const AMOUNT = /^\$?\d[\d,]*(\.\d*)?k?$|^\$?\.\d+$/i;
const VERBS: Record<string, string> = { buy: 'buy', sell: 'sell', move: 'move', transfer: 'move', close: 'close', half: 'half', all: 'all', deposit: 'deposit', withdraw: 'withdraw', alert: 'alert', tell: 'alert', convert: 'convert', swap: 'convert' };

type Asked = { verbs: Set<string>; amount: string | null; usdc: boolean; rest: string };
function read(query: string): Asked {
  const out: Asked = { verbs: new Set(), amount: null, usdc: false, rest: '' };
  const rest: string[] = [];
  const parts = query.toLowerCase().trim().replace(/^(\$?\d[\d.,]*)([a-z]{3,})/, '$1 $2').split(/\s+/).filter(Boolean);
  for (const part of parts) {
    if (out.amount === null && AMOUNT.test(part)) {
      if (part.startsWith('$')) out.usdc = true;
      const plain = part.replace(/[$,k]/g, '');
      const value = n(plain.startsWith('.') ? `0${plain}` : plain.replace(/\.$/, ''));
      out.amount = str(part.endsWith('k') ? value * 1000n : value);
    } else if (VERBS[part]) out.verbs.add(VERBS[part]);
    else if (/^(usdc|usd|dollars?)$/.test(part)) out.usdc = true;
    else rest.push(part);
  }
  out.rest = rest.join(' ');
  return out;
}

/** 1: starts with it. 2: somewhere in it. Null: not there. */
const tierOf = (q: string, ...names: string[]): number | null => {
  const low = names.map((x) => x.toLowerCase());
  return low.some((x) => x.startsWith(q)) ? 1 : low.some((x) => x.includes(q)) ? 2 : null;
};
const uses = (id: string) => getMine().uses[id] ?? 0;

const money = (value: Scaled) => {
  const million = n('1000000');
  return value >= million ? `$${num.coin(str(((value / (million / 10n)) * n('1')) / 10n))} million` : `${num.price(str(value))} USDC`;
};
const inWords = (amount: string, coin: string) =>
  coin === 'BTC' && !amount.includes('.') ? `${num.coin(amount)} whole bitcoin${amount === '1' ? '' : 's'}` : `${num.coin(amount)} ${coin}`;

/** A bare number can be dollars or coins. Both are shown, and the one that can't be done says why. */
export function tradeReadings(side: 'buy' | 'sell', coin: Coin, amount: string, only: 'usdc' | 'coin' | null, word?: string): Result[] {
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
    usdc < n(LEAST) ? `${LEAST} USDC is the least` : side === 'buy' && usdc > cash ? 'more than you have' : side === 'sell' && coins > held ? `you have ${num.coin(str(held))} ${coin.coin}` : null;
  const one = (unit: 'usdc' | 'coin'): Result => {
    const why = unit === 'usdc' ? limit(a, get) : limit(worth, a);
    const about = unit === 'usdc' ? `about ${num.coin(str(get))} ${coin.coin}` : worth >= n('1000000') ? money(worth) : `about ${money(worth)}`;
    return {
      id: `trade:${side}:${coin.coin}:${unit}`,
      kind: 'form',
      spec: { form: 'trade', side, coin: coin.coin, amount, unit },
      count: { action: side, thing: `coin:${coin.coin}` },
      label: unit === 'usdc' ? `${verb} ${num.coin(amount)} USDC ${side === 'buy' ? 'of' : 'worth of'} ${coin.name}` : `${verb} ${inWords(amount, coin.coin)}`,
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

function moves(amount: string): Result[] {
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
  const first = fuller();
  return [one(first), one(first === 'spot' ? 'futures' : 'spot')];
}
const page = (id: string, label: string, icon: IconName, href: string, sub?: string): Result => ({ id, kind: 'go', label, icon, href, sub });
/** The Money page takes no amount in its address yet, so the row says where the amount is typed. */
const inMoney = (what: 'deposit' | 'withdraw'): Result =>
  page(`g:${what}`, what === 'deposit' ? 'Deposit' : 'Withdraw', what, '/money/move', 'type the amount in Money');

export const GENERAL: readonly Result[] = [
  { id: 'g:trade', kind: 'type', text: 'buy ', label: 'Buy or sell', icon: 'trade' },
  { id: 'g:move', kind: 'act', action: 'move', thing: { kind: 'balance', account: 'cash' }, label: 'Move between your accounts', icon: 'swap' },
  page('g:deposit', 'Deposit', 'deposit', '/money/move'),
  page('g:withdraw', 'Withdraw', 'withdraw', '/money/move'),
  { id: 'g:alert', kind: 'type', text: 'alert ', label: 'Tell me at a price', icon: 'bell' },
  { id: 'g:words', kind: 'type', text: 'words', label: 'Your short words', icon: 'key' },
  { id: 'g:keys', kind: 'keys', label: 'Letter keys on pages', icon: 'sliders' },
];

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
  return { id, kind: 'thing', thing: t, label, icon: t.icon };
};
export const thingResult = thing;

const actOn = (action: string, t: Thing): Result => {
  const a = actionById(action)!;
  const coin = t.kind === 'coin' ? t.coin : undefined;
  const name = coin ? coinName(coin) : nameOf(t);
  const label =
    action === 'buy' || action === 'sell'
      ? `${a.name(t)} ${name}`
      : action === 'close-half'
        ? `Close half of ${name.replace(/^Your/, 'your')}`
        : action === 'close-all'
          ? `Close all of ${name.replace(/^Your/, 'your')}`
          : action === 'alert'
            ? `Tell me when ${name} reaches…`
            : action === 'desk'
              ? `${name} on Pro Desk`
              : a.name(t);
  return { id: `${action}|${thingId(t)}`, kind: 'act', action, thing: t, label, icon: a.icon, coin: action === 'buy' || action === 'sell' ? coin : undefined };
};
export const actResult = actOn;

const asWord = (query: string): Result[] => {
  const [first = '', ...more] = query.trim().toLowerCase().split(/\s+/);
  const word = getMine().words.find((w) => w.word === first);
  const t = word && thingOf(word.thing);
  if (!word || !t) return [];
  const asked = read(more.join(' '));
  if (asked.rest || asked.verbs.size) return [];
  const tell = `your word: ${word.word}`;
  const literal: Result[] = more.length ? [{ id: 'literal', kind: 'type', text: `“${query.trim()}”`, label: `Search for “${query.trim()}”`, icon: 'search' }] : [];
  if (asked.amount && t.kind === 'coin' && (word.action === 'buy' || word.action === 'sell')) {
    const coin = getWorld().coins.find((c) => c.coin === t.coin);
    return coin ? [...tradeReadings(word.action, coin, asked.amount, asked.usdc ? 'usdc' : null, word.word), ...literal] : literal;
  }
  if (asked.amount && word.action === 'move' && t.kind === 'balance' && t.account !== 'cash')
    return [...moves(asked.amount).filter((r) => r.id === `move:${t.account}`).map((r) => ({ ...r, sub: `${r.sub} · ${tell}` })), ...literal];
  if (asked.amount) return literal;
  return [{ ...actOn(word.action, t), sub: tell }];
};

/** `here` is the coin on the page, used when an amount names no coin. */
export function search(raw: string, here: string | null): Result[] {
  const quoted = /^[“"](.+?)[”"]?$/.exec(raw.trim());
  const query = quoted ? quoted[1]! : raw;
  const own = quoted ? [] : asWord(query);
  const asked = read(query);
  const w = getWorld();
  const out: Result[] = [...own];
  const has = (verb: string) => asked.verbs.has(verb);

  const coins = w.coins
    .map((c, i) => ({ c, i, tier: asked.rest ? tierOf(asked.rest, c.coin, c.name) : 3 }))
    .filter((x): x is { c: Coin; i: number; tier: number } => x.tier !== null)
    .map((x) => ({ ...x, exact: asked.rest === x.c.coin.toLowerCase() ? 0 : 1, uses: uses(`coin:${x.c.coin}`) }))
    .sort((a, b) => a.tier - b.tier || a.exact - b.exact || b.uses - a.uses || a.i - b.i);
  const hereFirst = asked.rest ? coins : [...coins].sort((a, b) => Number(b.c.coin === here) - Number(a.c.coin === here));

  const swap = quoted ? null : /^(?:buy |sell |convert |swap )?(\$?\d[\d,]*\.?\d*k?)\s*([a-z]+)\s+(?:in|to|into|for)(?:\s+([a-z0-9]*))?$/.exec(query.trim().toLowerCase());
  const DOLLARS = /^(usdc|usd|dollars?)$/;
  if (swap) {
    const [, number = '', unit = '', target = ''] = swap;
    const amount = read(number).amount ?? '0';
    const matches = (q: string) => w.coins.map((c) => ({ c, tier: q ? tierOf(q, c.coin, c.name) : 1 })).filter((x) => x.tier !== null).sort((a, b) => a.tier! - b.tier!).map((x) => x.c);
    const from = w.coins.find((c) => c.coin.toLowerCase() === unit);
    if (DOLLARS.test(unit)) return shown(matches(target).slice(0, target ? 3 : 5).flatMap((c) => tradeReadings('buy', c, amount, 'usdc')));
    if (from && 'usdc'.startsWith(target)) return shown(tradeReadings('sell', from, amount, 'coin'));
    const to = matches(target)[0];
    if (from && to) return [page('g:convert', `Convert ${from.name} to ${to.name}`, 'swap', '/trade/convert', 'type the amount there')];
  }
  if (/^(your )?(short )?words?$/.test(query.trim().toLowerCase())) {
    const { words } = getMine();
    const rows = words.flatMap((x): Result[] => {
      const t = thingOf(x.thing);
      return t && actionById(x.action) ? [{ ...actOn(x.action, t), id: `word:${x.word}`, sub: 'change or remove it in Actions' }] : [];
    });
    return rows.length ? rows : [{ id: 'nowords', kind: 'type', text: '', label: 'No short words yet', sub: 'give anything one in Actions', icon: 'key', off: true }];
  }

  if (own.length === 0 && (has('buy') || has('sell') || (asked.amount && asked.rest && coins.length && asked.verbs.size === 0))) {
    const side = has('sell') ? 'sell' : 'buy';
    const from = side === 'sell' ? hereFirst.filter((x) => n(w.held[x.c.coin]) > 0n) : hereFirst;
    if (asked.amount) for (const { c } of from.slice(0, asked.rest ? 2 : 3)) out.push(...tradeReadings(side, c, asked.amount, asked.usdc ? 'usdc' : null).slice(0, asked.rest ? 2 : 1));
    else for (const { c } of from.slice(0, 6)) out.push(actOn(side, { kind: 'coin', coin: c.coin }));
  }
  if (has('close') || has('half') || has('all'))
    for (const p of w.positions.filter((x) => !asked.rest || coins.some((y) => y.c.coin === x.coin))) {
      if (!has('all')) out.push(actOn('close-half', { kind: 'position', symbol: p.symbol }));
      if (!has('half')) out.push(actOn('close-all', { kind: 'position', symbol: p.symbol }));
    }
  if (has('convert')) out.push(page('g:convert', 'Convert', 'swap', '/trade/convert', asked.amount ? 'type the amount there' : undefined));
  if (has('move') && !asked.rest) out.push(...(asked.amount ? moves(asked.amount) : [GENERAL[1]!]));
  if ((has('deposit') || has('move')) && !asked.rest) out.push(inMoney('deposit'));
  if ((has('withdraw') || has('move')) && !asked.rest) out.push(inMoney('withdraw'));
  if (has('alert'))
    for (const { c } of hereFirst.slice(0, asked.amount ? 3 : 6))
      out.push(
        asked.amount
          ? { id: `alert:${c.coin}`, kind: 'form', spec: { form: 'alert', coin: c.coin, amount: asked.amount }, count: { action: 'alert', thing: `coin:${c.coin}` }, label: `Tell me when ${c.name} reaches ${num.price(asked.amount)}`, coin: c.coin, right: `now ${num.price(c.last)}` }
          : actOn('alert', { kind: 'coin', coin: c.coin }),
      );

  const q = query.trim().toLowerCase();
  if (q && asked.verbs.size === 0 && !asked.amount) {
    type Ranked = { r: Result; tier: number; uses: number; kind: number; at: number };
    const ranked: Ranked[] = [];
    const strong = coins.filter((x) => x.tier === 1);
    const lone = coins[0] && (coins[0].exact === 0 || strong.length === 1) ? coins[0].c.coin : null;
    coins.forEach(({ c, tier }, i) => {
      const t: Thing = { kind: 'coin', coin: c.coin };
      const group = [
        thing(t),
        ...w.positions.filter((p) => p.coin === c.coin).map((p) => thing({ kind: 'position', symbol: p.symbol })),
        ...w.orders.filter((o) => o.coin === c.coin).map((o) => thing({ kind: 'order', id: o.id })),
        ...(lone === c.coin ? [actOn('alert', t), ...(c.perp ? [actOn('desk', t)] : [])] : []),
      ];
      const exact = coins[i]!.exact === 0 ? 1_000_000 : 0;
      for (const r of group) ranked.push({ r, tier, uses: exact + uses(`coin:${c.coin}`), kind: 0, at: i });
    });
    // Your own positions and orders also answer to what they are: "order", "long", "waiting".
    if (q.length > 2) {
      const own = [
        ...w.positions.map((p) => ({ coin: p.coin, r: thing({ kind: 'position', symbol: p.symbol }), also: ['positions', p.side] })),
        ...w.orders.map((o) => ({ coin: o.coin, r: thing({ kind: 'order', id: o.id }), also: ['orders', 'waiting', `${o.side} order`] })),
      ];
      own.forEach(({ coin, r, also }, i) => {
        const tier = coins.some((x) => x.c.coin === coin) ? null : tierOf(q, r.label, ...also);
        if (tier) ranked.push({ r, tier, uses: uses(r.id), kind: -1, at: i });
      });
    }
    for (const p of PAGES) {
      const tier = tierOf(q, p.title) ?? (tierOf(q, ...p.also.split(' ')) === 1 ? 2 : null);
      if (tier) ranked.push({ r: thing({ kind: 'page', path: p.path, title: p.title, icon: p.icon }), tier, uses: uses(`page:${p.path}`), kind: 1, at: 0 });
    }
    for (const account of ['cash', 'spot', 'futures'] as const) {
      const r = thing({ kind: 'balance', account });
      const tier = tierOf(q, r.label, ...(account === 'cash' ? ['usdc', 'cash'] : [account, 'usdc']));
      if (tier) ranked.push({ r, tier, uses: uses(r.id), kind: 2, at: 0 });
    }
    for (const g of GENERAL) {
      const tier = tierOf(q, g.label);
      if (tier) ranked.push({ r: g, tier, uses: uses(g.id), kind: 3, at: 0 });
    }
    for (const p of w.positions)
      for (const id of ['close-half', 'close-all']) {
        const r = actOn(id, { kind: 'position', symbol: p.symbol });
        const tier = q.length > 2 ? tierOf(q, r.label) : null;
        if (tier && !coins.length) ranked.push({ r, tier, uses: uses(r.id), kind: 3, at: 1 });
      }
    ranked.sort((a, b) => a.tier - b.tier || b.uses - a.uses || a.kind - b.kind || a.at - b.at);
    out.push(...ranked.map((x) => x.r));
    if (q.length > 2 && out.length < 8)
      for (const room of searchRooms(q, 'Personal').slice(0, 4))
        if (!PAGES.some((p) => p.path === room.path) && !room.path.includes(':')) out.push(page(`room:${room.path}`, room.title, 'compass', room.path));
  }
  const seen = new Set<string>();
  return shown(out.filter((r) => !seen.has(r.id) && seen.add(r.id)).slice(0, 8));
}
/** The first answer can always be opened: its form says what is wrong and offers the way out. */
const shown = (rows: Result[]): Result[] => rows.map((r, i) => (i === 0 && r.card ? { ...r, off: false } : r));

/** Never a dead end: what can take the thing that was typed, whatever it is. */
export function takers(raw: string): { title: string; rows: Result[] } {
  const { amount } = read(raw);
  const typed = raw.trim();
  if (amount === null)
    return {
      title: `Use “${typed}” with…`,
      rows: [page('u:markets', 'Search markets', 'search', `/trade?tab=all&q=${encodeURIComponent(typed)}`), page('u:help', 'Help', 'help', '/help')],
    };
  return {
    title: `Use “${num.coin(amount)}” with…`,
    rows: [
      { id: 'u:buy', kind: 'type', text: `${amount} usdc in `, label: 'Buy', sub: 'a coin for this many USDC', icon: 'deposit' },
      { id: 'u:move', kind: 'form', spec: { form: 'move', from: fuller(), amount }, count: { action: 'move', thing: `balance:${fuller()}` }, label: 'Move', sub: 'between Spot and Futures', icon: 'swap' },
      page('u:deposit', 'Deposit', 'deposit', '/money/move', 'type the amount in Money'),
      page('u:convert', 'Convert', 'swap', '/trade/convert', 'type the amount there'),
    ],
  };
}

const USUAL: Record<string, readonly string[]> = {
  home: ['g:trade', 'g:deposit', 'g:move'],
  money: ['g:deposit', 'g:move', 'g:withdraw'],
  trade: ['g:trade', 'g:alert', 'g:move'],
  coin: ['g:move', 'g:deposit', 'g:trade'],
};
export const areaOf = (path: string) => (path.startsWith('/coin') ? 'coin' : path.startsWith('/trade') ? 'trade' : path.startsWith('/money') ? 'money' : 'home');
/** Three things done often on this kind of page. The usual ones until there is a habit. */
export function often(path: string): Result[] {
  const area = areaOf(path);
  const usual = USUAL[area]!;
  const rank = (g: Result) => (usual.includes(g.id) ? usual.indexOf(g.id) : 9);
  return GENERAL.filter((g) => g.id !== 'g:words').sort((a, b) => uses(`${area}/${b.id}`) - uses(`${area}/${a.id}`) || rank(a) - rank(b)).slice(0, 3);
}
