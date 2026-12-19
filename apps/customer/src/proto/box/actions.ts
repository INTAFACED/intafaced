import type { IconName } from '@intafaced/ui/app';
import { num } from '../../data/figures';
import { DESK_PATH } from '../../app/way-in';
import { isHiddenPath } from '../../app/feature-registry';
import { findRoom } from '../../app/navigation';
import { coinName, getWorld, n, baseOf } from './store';
import { getMine, pin, pinOf, setMine } from './mine';

export type Thing =
  | { kind: 'coin'; coin: string }
  | { kind: 'position'; symbol: string }
  | { kind: 'order'; id: string }
  | { kind: 'balance'; account: 'cash' | 'spot' | 'futures' }
  | { kind: 'page'; path: string; title: string; icon: IconName }
  | { kind: 'row'; id: string };

export type ThingKind = Thing['kind'];

export const thingId = (t: Thing): string =>
  `${t.kind}:${t.kind === 'coin' ? t.coin : t.kind === 'position' ? t.symbol : t.kind === 'order' ? t.id : t.kind === 'balance' ? t.account : t.kind === 'row' ? t.id : t.path}`;

export const PAGES: readonly { path: string; title: string; icon: IconName; also: string }[] = [
  { path: '/home', title: 'Home', icon: 'home', also: 'overview portfolio' },
  { path: '/trade', title: 'Markets', icon: 'chart', also: 'prices coins list' },
  { path: DESK_PATH, title: 'Pro Desk', icon: 'desk', also: 'trade futures chart order' },
  { path: '/money', title: 'Money', icon: 'money', also: 'balance assets cash' },
  { path: '/money/activity', title: 'Activity', icon: 'receipt', also: 'history past trades deposits' },
  { path: '/wallet', title: 'Wallet', icon: 'wallet', also: 'address' },
  { path: '/uc/account', title: 'Account', icon: 'account', also: 'settings profile security' },
  { path: '/fees', title: 'Fees', icon: 'fees', also: 'cost price tier' },
  { path: '/help', title: 'Help', icon: 'help', also: 'support question' },
];

export const RUN_ROW = 'run-row';
export const ROWS: Readonly<Record<string, { label: string; icon: IconName }>> = {
  'g:trade': { label: 'Buy or sell', icon: 'trade' },
  'g:alert': { label: 'Tell me at a price', icon: 'bell' },
  'g:words': { label: 'Your short words', icon: 'key' },
  'g:keys': { label: 'Letter keys on pages', icon: 'sliders' },
};

export function thingOf(id: string): Thing | null {
  const at = id.indexOf(':');
  const rest = id.slice(at + 1);
  switch (id.slice(0, at)) {
    case 'coin':
      return { kind: 'coin', coin: rest };
    case 'position':
      return { kind: 'position', symbol: rest };
    case 'order':
      return { kind: 'order', id: rest };
    case 'balance':
      return { kind: 'balance', account: rest as 'cash' | 'spot' | 'futures' };
    case 'row':
      return ROWS[rest] ? { kind: 'row', id: rest } : null;
    case 'page': {
      const page = PAGES.find((p) => p.path === rest);
      if (page) return { kind: 'page', path: page.path, title: page.title, icon: page.icon };
      const room = findRoom(rest);
      return room?.path === rest && !room.hidden && !isHiddenPath(rest)
        ? { kind: 'page', path: rest, title: room.title, icon: 'compass' }
        : null;
    }
    default:
      return null;
  }
}

export function exists(t: Thing): boolean {
  const w = getWorld();
  if (t.kind === 'coin') return w.coins.some((c) => c.coin === t.coin);
  if (t.kind === 'position') return w.positions.some((p) => p.symbol === t.symbol);
  if (t.kind === 'order') return w.orders.some((o) => o.id === t.id);
  return true;
}

export function nameOf(t: Thing): string {
  const w = getWorld();
  if (t.kind === 'coin') return coinName(t.coin);
  if (t.kind === 'page') return t.title;
  if (t.kind === 'row') return ROWS[t.id]!.label;
  if (t.kind === 'balance') return t.account === 'cash' ? 'Ready to use' : t.account === 'spot' ? 'Cash in Spot' : 'Cash in Futures';
  if (t.kind === 'position')
    return `Your ${coinName(baseOf(t.symbol))} ${w.positions.find((p) => p.symbol === t.symbol)?.side ?? 'position'}`;
  const o = w.orders.find((x) => x.id === t.id);
  return o ? `Your order to ${o.side} ${num.coin(o.amount)} ${o.coin}` : 'Your order';
}

export const coinOfThing = (t: Thing): string | null =>
  t.kind === 'coin'
    ? t.coin
    : t.kind === 'position'
      ? baseOf(t.symbol)
      : t.kind === 'order'
        ? (getWorld().orders.find((o) => o.id === t.id)?.coin ?? null)
        : null;

const positionFor = (t: Thing) => {
  const { positions } = getWorld();
  return t.kind === 'position'
    ? positions.find((p) => p.symbol === t.symbol)
    : t.kind === 'coin'
      ? positions.find((p) => p.coin === t.coin)
      : undefined;
};

export type PerpSpec = {
  form: 'trade';
  market: 'perp';
  side: 'buy' | 'sell';
  coin: string;
  size: string;
  leverage: string;
  type: 'market' | 'limit';
  price?: string;
  reduceOnly?: boolean;
  amount?: undefined;
  unit?: undefined;
};

export type FormSpec =
  | { form: 'trade'; market?: 'spot'; side: 'buy' | 'sell'; coin: string; amount?: string; unit?: 'usdc' | 'coin' }
  | PerpSpec
  | { form: 'flatten' }
  | { form: 'close'; symbol: string; part: 'half' | 'all' }
  | { form: 'protect'; symbol: string; takeProfit?: string; stopLoss?: string }
  | { form: 'reverse'; symbol: string }
  | { form: 'move'; from: 'spot' | 'futures'; amount?: string }
  | { form: 'deposit'; amount?: string; method?: 'bank' | 'crypto' }
  | { form: 'withdraw'; amount?: string; method?: 'bank' | 'crypto' }
  | { form: 'convert'; from: string; to: string; amount?: string }
  | { form: 'alert'; coin: string; amount?: string }
  | { form: 'cancel'; id: string };

type Base = {
  id: string;
  title: string;
  on: readonly ThingKind[];
  words: string;
  icon: IconName;
  key?: string;
  danger?: true;
  room?: string;
  name: (t: Thing) => string;
  hint?: string;
  chord?: string;
  copies?: true;
  when: (t: Thing) => boolean;
};

export type MoneyAction = Base & {
  movesMoney: true;
  touches: 'order' | 'money';
  form: (t: Thing) => FormSpec;
  run?: never;
  go?: never;
};

export type PlainAction = Base & {
  movesMoney: false;
  touches: 'nothing';
} & (
    | { go: (t: Thing) => string; run?: never; form?: never }
    | { run: (t: Thing) => string | null | Promise<string>; go?: never; form?: never }
    | { form: (t: Thing) => Extract<FormSpec, { form: 'alert' }>; run?: never; go?: never }
  );

export type Action = MoneyAction | PlainAction;

const isCoin = (t: Thing) => t.kind === 'coin';
const deskOf = (t: Thing): string | null => {
  const coin = getWorld().coins.find((c) => c.coin === coinOfThing(t));
  return coin?.perp ? `${DESK_PATH}?symbol=${encodeURIComponent(coin.perp)}` : null;
};

const defaultConvertTarget = (from: string): string => {
  if (from === 'USDC') return getWorld().coins[0]?.coin ?? 'BTC';
  return 'USDC';
};

const priceToCopy = (t: Thing): string | null => {
  const coin = coinOfThing(t);
  return getWorld().coins.find((c) => c.coin === coin)?.last ?? (t.kind === 'position' ? (positionFor(t)?.markPrice ?? null) : null);
};

let star: ((coin: string) => void) | null = null;
let starred: (coin: string) => boolean = () => false;
export const setStars = (has: (coin: string) => boolean, toggle: (coin: string) => void) => {
  starred = has;
  star = toggle;
};
export const isStarred = (coin: string) => starred(coin);

export const ACTIONS: readonly Action[] = [
  {
    id: RUN_ROW,
    title: 'Run it',
    on: ['row'],
    words: 'run open start',
    icon: 'arrow',
    movesMoney: false,
    touches: 'nothing',
    name: () => 'Run it',
    when: () => true,
    run: () => null,
  },
  {
    id: 'buy',
    title: 'Buy',
    on: ['coin'],
    words: 'buy purchase long spot order',
    icon: 'deposit',
    key: 'B',
    movesMoney: true,
    touches: 'order',
    name: () => 'Buy',
    when: isCoin,
    form: (t) => ({ form: 'trade', side: 'buy', coin: coinOfThing(t)! }),
  },
  {
    id: 'sell',
    title: 'Sell',
    on: ['coin'],
    words: 'sell spot order',
    icon: 'withdraw',
    key: 'S',
    movesMoney: true,
    touches: 'order',
    name: () => 'Sell',
    when: (t) => t.kind === 'coin' && n(getWorld().held[t.coin]) > 0n,
    form: (t) => ({ form: 'trade', side: 'sell', coin: coinOfThing(t)! }),
  },
  {
    id: 'close-half',
    title: 'Close half',
    on: ['position', 'coin'],
    words: 'close half trim reduce position',
    icon: 'scale',
    key: 'H',
    movesMoney: true,
    touches: 'order',
    name: (t) => (t.kind === 'coin' ? `Close half of your ${positionFor(t)?.side}` : 'Close half of it'),
    when: (t) => Boolean(positionFor(t)),
    form: (t) => ({ form: 'close', symbol: positionFor(t)!.symbol, part: 'half' }),
  },
  {
    id: 'protect',
    title: 'Protect with TP/SL',
    on: ['position', 'coin'],
    words: 'protect stop loss take profit tp sl guard',
    icon: 'guard',
    key: 'P',
    movesMoney: true,
    touches: 'order',
    name: () => 'Protect it with a stop',
    when: (t) => Boolean(positionFor(t)),
    form: (t) => {
      const symbol = positionFor(t)!.symbol;
      const existing = getWorld().protections[symbol];
      return { form: 'protect', symbol, takeProfit: existing?.takeProfit ?? '', stopLoss: existing?.stopLoss ?? '' };
    },
  },
  {
    id: 'add',
    title: 'Add to position',
    on: ['position'],
    words: 'add buy sell increase position ticket',
    icon: 'plus',
    key: 'B',
    movesMoney: true,
    touches: 'order',
    name: () => 'Add to it',
    when: (t) => t.kind === 'position' && Boolean(positionFor(t)),
    form: (t) => {
      const p = positionFor(t)!;
      return { form: 'trade', side: p.side === 'short' ? 'sell' : 'buy', coin: p.coin };
    },
  },
  {
    id: 'move',
    title: 'Move between accounts',
    on: ['balance'],
    words: 'move transfer spot futures cash',
    icon: 'swap',
    key: 'M',
    movesMoney: true,
    touches: 'money',
    name: (t) =>
      t.kind === 'balance' && t.account === 'spot'
        ? 'Move to Futures'
        : t.kind === 'balance' && t.account === 'futures'
          ? 'Move to Spot'
          : 'Move between your accounts',
    when: (t) => t.kind === 'balance',
    form: (t) => ({
      form: 'move',
      from: t.kind === 'balance' && t.account === 'spot' ? 'spot' : t.kind === 'balance' && t.account === 'futures' ? 'futures' : fuller(),
    }),
  },
  {
    id: 'deposit',
    title: 'Deposit',
    on: ['balance'],
    words: 'deposit fund add cash money',
    icon: 'deposit',
    key: 'D',
    movesMoney: true,
    touches: 'money',
    name: () => 'Deposit',
    when: (t) => t.kind === 'balance',
    form: () => ({ form: 'deposit', method: 'bank' }),
  },
  {
    id: 'convert',
    title: 'Convert',
    on: ['coin', 'balance'],
    words: 'convert swap exchange coin',
    icon: 'swap',
    key: 'V',
    movesMoney: true,
    touches: 'order',
    name: (t) => (t.kind === 'coin' ? `Convert ${coinName(t.coin)}` : 'Convert'),
    when: (t) => (t.kind === 'coin' && n(getWorld().held[t.coin]) > 0n) || t.kind === 'balance',
    form: (t) => {
      const from = t.kind === 'coin' ? t.coin : 'USDC';
      return { form: 'convert', from, to: defaultConvertTarget(from) };
    },
  },
  {
    id: 'alert',
    title: 'Price alert',
    on: ['coin', 'position', 'order'],
    words: 'alert price notify tell watch trigger',
    icon: 'bell',
    key: 'A',
    movesMoney: false,
    touches: 'nothing',
    name: () => 'Tell me at a price',
    when: (t) => coinOfThing(t) !== null,
    form: (t) => ({ form: 'alert', coin: coinOfThing(t)! }),
  },
  {
    id: 'coin-page',
    title: 'Open coin page',
    on: ['coin', 'position', 'order'],
    words: 'open view chart detail',
    icon: 'chart',
    key: 'O',
    movesMoney: false,
    touches: 'nothing',
    name: (t) => `Open ${coinName(coinOfThing(t)!)}`,
    when: (t) => coinOfThing(t) !== null,
    go: (t) => `/coin/${coinOfThing(t)}`,
  },
  {
    id: 'desk',
    title: 'Open on Pro Desk',
    on: ['coin', 'position', 'order'],
    words: 'desk pro chart futures perp',
    icon: 'trade',
    key: 'D',
    room: DESK_PATH,
    movesMoney: false,
    touches: 'nothing',
    name: () => (location.pathname.startsWith(DESK_PATH) ? 'Show it on this chart' : 'Open on Pro Desk'),
    when: (t) => deskOf(t) !== null,
    go: (t) => deskOf(t)!,
  },
  {
    id: 'copy-price',
    title: 'Copy price',
    on: ['coin', 'position'],
    words: 'copy price clipboard number',
    icon: 'layers',
    chord: 'C',
    copies: true,
    movesMoney: false,
    touches: 'nothing',
    name: () => 'Copy price',
    when: (t) => priceToCopy(t) !== null,
    run: async (t) => {
      const price = priceToCopy(t)!;
      await navigator.clipboard.writeText(price);
      return `Copied ${price}`;
    },
  },
  {
    id: 'watch',
    title: 'Watch',
    on: ['coin'],
    words: 'watch star favourite favorite watchlist',
    icon: 'star',
    key: 'W',
    movesMoney: false,
    touches: 'nothing',
    name: (t) => (t.kind === 'coin' && starred(t.coin) ? 'Stop watching' : 'Watch'),
    when: isCoin,
    run: (t) => {
      if (t.kind !== 'coin') return null;
      const was = starred(t.coin);
      star?.(t.coin);
      return was ? `${coinName(t.coin)} is off your watchlist` : `Watching ${coinName(t.coin)}`;
    },
  },
  {
    id: 'pin',
    title: 'Pin to Home',
    on: ['coin', 'position', 'balance'],
    words: 'pin widget home',
    icon: 'layers',
    key: 'N',
    movesMoney: false,
    touches: 'nothing',
    name: () => 'Pin to Home',
    when: (t) => ['coin', 'position', 'balance'].includes(t.kind) && !pinOf(thingId(t)),
    run: (t) => {
      pin.add(thingId(t));
      return `${nameOf(t)} is on your Home`;
    },
  },
  {
    id: 'pin-size',
    title: 'Resize on Home',
    on: ['coin', 'position', 'balance'],
    words: 'resize bigger smaller widget home',
    icon: 'plus',
    movesMoney: false,
    touches: 'nothing',
    name: (t) => (pinOf(thingId(t))?.size === 2 ? 'Make it smaller on Home' : 'Make it bigger on Home'),
    when: (t) => Boolean(pinOf(thingId(t))),
    run: (t) => {
      pin.resize(thingId(t), pinOf(thingId(t))?.size === 2 ? 1 : 2);
      return null;
    },
  },
  {
    id: 'pin-first',
    title: 'Move to front on Home',
    on: ['coin', 'position', 'balance'],
    words: 'front first reorder widget home',
    icon: 'back',
    movesMoney: false,
    touches: 'nothing',
    name: () => 'Move it to the front on Home',
    when: (t) => getMine().pins.findIndex((p) => p.thing === thingId(t)) > 0,
    run: (t) => {
      pin.move(thingId(t), 0);
      return null;
    },
  },
  {
    id: 'unpin',
    title: 'Take off Home',
    on: ['coin', 'position', 'balance'],
    words: 'unpin remove widget home',
    icon: 'close',
    key: 'N',
    movesMoney: false,
    touches: 'nothing',
    name: () => 'Take it off Home',
    when: (t) => Boolean(pinOf(thingId(t))),
    run: (t) => {
      pin.remove(thingId(t));
      return null;
    },
  },
  {
    id: 'open',
    title: 'Open',
    on: ['page'],
    words: 'open go page',
    icon: 'arrow',
    movesMoney: false,
    touches: 'nothing',
    name: () => 'Open',
    when: (t) => t.kind === 'page',
    go: (t) => (t.kind === 'page' ? t.path : '/home'),
  },
  {
    id: 'close-all',
    title: 'Close all',
    on: ['position', 'coin'],
    words: 'close all exit flatten position',
    icon: 'close',
    key: 'C',
    danger: true,
    movesMoney: true,
    touches: 'order',
    name: (t) => (t.kind === 'coin' ? `Close all of your ${positionFor(t)?.side}` : 'Close all of it'),
    when: (t) => Boolean(positionFor(t)),
    form: (t) => ({ form: 'close', symbol: positionFor(t)!.symbol, part: 'all' }),
  },
  {
    id: 'reverse',
    title: 'Reverse position',
    on: ['position', 'coin'],
    words: 'reverse flip opposite side position',
    icon: 'swap',
    key: 'R',
    danger: true,
    movesMoney: true,
    touches: 'order',
    name: () => 'Reverse position',
    when: (t) => Boolean(positionFor(t)),
    form: (t) => ({ form: 'reverse', symbol: positionFor(t)!.symbol }),
  },
  {
    id: 'cancel',
    title: 'Cancel order',
    on: ['order'],
    words: 'cancel order remove',
    icon: 'close',
    key: 'X',
    danger: true,
    movesMoney: true,
    touches: 'order',
    name: () => 'Cancel it',
    when: (t) => t.kind === 'order',
    form: (t) => ({ form: 'cancel', id: t.kind === 'order' ? t.id : '' }),
  },
  {
    id: 'withdraw',
    title: 'Withdraw',
    on: ['balance'],
    words: 'withdraw cash out send bank',
    icon: 'withdraw',
    key: 'W',
    danger: true,
    movesMoney: true,
    touches: 'money',
    name: () => 'Withdraw',
    when: (t) => t.kind === 'balance',
    form: () => ({ form: 'withdraw', method: 'bank' }),
  },
  {
    id: 'flatten',
    title: 'Close all positions',
    on: ['balance', 'position'],
    words: 'close all positions flatten exit everything futures',
    icon: 'close',
    key: 'F',
    danger: true,
    movesMoney: true,
    touches: 'order',
    name: () => 'Close all positions',
    when: (t) => getWorld().positions.length > 0 && (t.kind === 'position' || (t.kind === 'balance' && t.account !== 'spot')),
    form: () => ({ form: 'flatten' }),
  },
  {
    id: 'long',
    title: 'Long with futures',
    on: ['coin'],
    words: 'long futures perp leverage',
    icon: 'trade',
    key: 'L',
    movesMoney: true,
    touches: 'order',
    name: () => 'Long with futures',
    when: (t) => t.kind === 'coin' && Boolean(getWorld().coins.find((c) => c.coin === t.coin)?.perp),
    form: (t) => perpDraft('buy', coinOfThing(t)!),
  },
  {
    id: 'short',
    title: 'Short with futures',
    on: ['coin'],
    words: 'short futures perp leverage',
    icon: 'trade',
    key: 'T',
    movesMoney: true,
    touches: 'order',
    name: () => 'Short with futures',
    when: (t) => t.kind === 'coin' && Boolean(getWorld().coins.find((c) => c.coin === t.coin)?.perp),
    form: (t) => perpDraft('sell', coinOfThing(t)!),
  },
];

const PERP_LEVERAGE = '10';
export function perpDraft(side: 'buy' | 'sell', coin: string, size = ''): PerpSpec {
  return { form: 'trade', market: 'perp', side, coin, size, leverage: PERP_LEVERAGE, type: 'market' };
}

export const fuller = (): 'spot' | 'futures' => (n(getWorld().cash.spot) > n(getWorld().cash.futures) ? 'spot' : 'futures');

export const actionsFor = (t: Thing): Action[] => {
  if (!exists(t)) return [];
  const list = ACTIONS.filter((a) => a.on.includes(t.kind) && (!a.room || !isHiddenPath(a.room)) && a.when(t));
  return [...list.filter((a) => !a.danger), ...list.filter((a) => a.danger)];
};

export const pageActions = (t: Thing): Action[] =>
  actionsFor(t).filter((a) => a.id !== 'coin-page' || location.pathname !== `/coin/${coinOfThing(t)}`);

export const rankedActions = (t: Thing, action?: string): Action[] => {
  const all = actionsFor(t);
  const first =
    all.find((a) => a.id === action) ?? all.find((a) => 'go' in a && a.go && a.go(t) === openOf(t)) ?? all.find((a) => a.id === 'add');
  return first ? [first, ...all.filter((a) => a !== first)] : all;
};

export const keyOf = (a: Action): string | undefined => getMine().keys[a.id] ?? a.key;

export function keyProblem(key: string, a: Action): string | null {
  if (!/^[A-Z]$/.test(key)) return 'Use one letter.';
  const other = ACTIONS.find(
    (x) =>
      x.id !== a.id &&
      x.on.some((k) => a.on.includes(k)) &&
      keyOf(x) === key &&
      !(a.id === 'pin' && x.id === 'unpin') &&
      !(a.id === 'unpin' && x.id === 'pin'),
  );
  return other ? `${key} is already “${other.title}”.` : null;
}

export const thingOfSpec = (s: FormSpec): Thing => {
  if (s.form === 'move') return { kind: 'balance', account: s.from };
  if (s.form === 'deposit' || s.form === 'withdraw') return { kind: 'balance', account: 'spot' };
  if (s.form === 'convert') return s.from === 'USDC' ? { kind: 'balance', account: 'spot' } : { kind: 'coin', coin: s.from };
  if (s.form === 'close' || s.form === 'protect' || s.form === 'reverse') return { kind: 'position', symbol: s.symbol };
  if (s.form === 'cancel') return { kind: 'order', id: s.id };
  if (s.form === 'flatten') return { kind: 'balance', account: 'futures' };
  return { kind: 'coin', coin: s.coin };
};

export const actionById = (id: string) => ACTIONS.find((a) => a.id === id);
export const togglePageKeys = () => setMine({ keysOff: !getMine().keysOff });

export function openOf(t: Thing): string {
  if (t.kind === 'page') return t.path;
  if (t.kind === 'balance') return '/money';
  if (location.pathname.startsWith(DESK_PATH)) {
    const desk = deskOf(t);
    if (desk) return desk;
  }
  return `/coin/${coinOfThing(t)}`;
}
