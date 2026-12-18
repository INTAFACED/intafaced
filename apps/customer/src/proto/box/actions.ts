/**
 * TRIAL ONLY. The one list of what you can do, read by the box, the right-click menu, the "⋯" and the page keys.
 *
 * The rule that matters is held by the types: an action that touches an order or money has no `run` and no `go`.
 * All it can give back is a form, and only a form's review can confirm (see forms.tsx).
 */
import type { IconName } from '@intafaced/ui/app';
import { num } from '../../data/figures';
import { DESK_PATH } from '../../app/way-in';
import { coinName, getWorld, n, baseOf } from './store';
import { getMine, pin, pinOf, setMine } from './mine';

export type Thing =
  | { kind: 'coin'; coin: string }
  | { kind: 'position'; symbol: string }
  | { kind: 'order'; id: string }
  | { kind: 'balance'; account: 'cash' | 'spot' | 'futures' }
  | { kind: 'page'; path: string; title: string; icon: IconName };

export const thingId = (t: Thing): string =>
  `${t.kind}:${t.kind === 'coin' ? t.coin : t.kind === 'position' ? t.symbol : t.kind === 'order' ? t.id : t.kind === 'balance' ? t.account : t.path}`;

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
    case 'page': {
      const page = PAGES.find((p) => p.path === rest);
      return page ? { kind: 'page', path: page.path, title: page.title, icon: page.icon } : null;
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
  if (t.kind === 'balance') return t.account === 'cash' ? 'Ready to use' : t.account === 'spot' ? 'Cash in Spot' : 'Cash in Futures';
  if (t.kind === 'position') return `Your ${coinName(baseOf(t.symbol))} ${w.positions.find((p) => p.symbol === t.symbol)?.side ?? 'position'}`;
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
  return t.kind === 'position' ? positions.find((p) => p.symbol === t.symbol) : t.kind === 'coin' ? positions.find((p) => p.coin === t.coin) : undefined;
};

/** What a form starts with. Plain data: holding one of these sends nothing. */
export type FormSpec =
  | { form: 'trade'; side: 'buy' | 'sell'; coin: string; amount?: string; unit?: 'usdc' | 'coin' }
  | { form: 'close'; symbol: string; part: 'half' | 'all' }
  | { form: 'move'; from: 'spot' | 'futures'; amount?: string }
  | { form: 'alert'; coin: string; amount?: string }
  | { form: 'cancel'; id: string };

type Base = {
  id: string;
  icon: IconName;
  /** The letter that does it on the page. Inside the box letters only ever type. */
  key?: string;
  name: (t: Thing) => string;
  /** Where it ends up, when that isn't the box. */
  hint?: string;
  when: (t: Thing) => boolean;
};
/** Touches an order or money. It can only open a form. `run` and `go` can't be written here. */
export type MoneyAction = Base & { touches: 'order' | 'money'; form: (t: Thing) => FormSpec; run?: never; go?: never };
/** Touches neither. It may open a page, or change something that is only yours to look at. */
export type PlainAction = Base & { touches: 'nothing' } & (
    | { go: (t: Thing) => string; run?: never; form?: never }
    | { run: (t: Thing) => string | null; go?: never; form?: never }
    | { form: (t: Thing) => Extract<FormSpec, { form: 'alert' }>; run?: never; go?: never }
  );
export type Action = MoneyAction | PlainAction;

const isCoin = (t: Thing) => t.kind === 'coin';
const deskOf = (t: Thing): string | null => {
  const coin = getWorld().coins.find((c) => c.coin === coinOfThing(t));
  return coin?.perp ? `${DESK_PATH}?symbol=${encodeURIComponent(coin.perp)}` : null;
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
    id: 'buy',
    icon: 'deposit',
    key: 'B',
    touches: 'order',
    name: () => 'Buy',
    when: isCoin,
    form: (t) => ({ form: 'trade', side: 'buy', coin: coinOfThing(t)! }),
  },
  {
    id: 'sell',
    icon: 'withdraw',
    key: 'S',
    touches: 'order',
    name: () => 'Sell',
    when: (t) => t.kind === 'coin' && n(getWorld().held[t.coin]) > 0n,
    form: (t) => ({ form: 'trade', side: 'sell', coin: coinOfThing(t)! }),
  },
  {
    id: 'close-half',
    icon: 'scale',
    key: 'H',
    touches: 'order',
    name: (t) => (t.kind === 'coin' ? `Close half of your ${positionFor(t)?.side}` : 'Close half of it'),
    when: (t) => Boolean(positionFor(t)),
    form: (t) => ({ form: 'close', symbol: positionFor(t)!.symbol, part: 'half' }),
  },
  {
    id: 'close-all',
    icon: 'close',
    key: 'C',
    touches: 'order',
    name: (t) => (t.kind === 'coin' ? `Close all of your ${positionFor(t)?.side}` : 'Close all of it'),
    when: (t) => Boolean(positionFor(t)),
    form: (t) => ({ form: 'close', symbol: positionFor(t)!.symbol, part: 'all' }),
  },
  {
    id: 'cancel',
    icon: 'close',
    key: 'X',
    touches: 'order',
    name: () => 'Cancel it',
    when: (t) => t.kind === 'order',
    form: (t) => ({ form: 'cancel', id: t.kind === 'order' ? t.id : '' }),
  },
  {
    id: 'move',
    icon: 'swap',
    key: 'M',
    touches: 'money',
    name: (t) => (t.kind === 'balance' && t.account === 'spot' ? 'Move to Futures' : t.kind === 'balance' && t.account === 'futures' ? 'Move to Spot' : 'Move between your accounts'),
    when: (t) => t.kind === 'balance',
    form: (t) => ({ form: 'move', from: t.kind === 'balance' && t.account === 'spot' ? 'spot' : t.kind === 'balance' && t.account === 'futures' ? 'futures' : fuller() }),
  },
  {
    id: 'protect',
    icon: 'guard',
    key: 'P',
    touches: 'nothing',
    name: () => 'Protect it with a stop',
    hint: 'on Pro Desk',
    when: (t) => Boolean(positionFor(t)),
    go: (t) => deskOf(t) ?? DESK_PATH,
  },
  {
    id: 'add',
    icon: 'plus',
    key: 'B',
    touches: 'nothing',
    name: () => 'Add to it',
    hint: 'on Pro Desk',
    when: (t) => t.kind === 'position',
    go: (t) => deskOf(t) ?? DESK_PATH,
  },
  {
    id: 'alert',
    icon: 'bell',
    key: 'A',
    touches: 'nothing',
    name: () => 'Tell me at a price',
    when: (t) => coinOfThing(t) !== null,
    form: (t) => ({ form: 'alert', coin: coinOfThing(t)! }),
  },
  {
    id: 'deposit',
    icon: 'deposit',
    key: 'D',
    touches: 'nothing',
    name: () => 'Deposit',
    hint: 'in Money',
    when: (t) => t.kind === 'balance',
    go: () => '/money/move',
  },
  {
    id: 'coin-page',
    icon: 'chart',
    key: 'O',
    touches: 'nothing',
    name: (t) => `Open ${coinName(coinOfThing(t)!)}`,
    when: (t) => coinOfThing(t) !== null && location.pathname !== `/coin/${coinOfThing(t)}`,
    go: (t) => `/coin/${coinOfThing(t)}`,
  },
  {
    id: 'desk',
    icon: 'trade',
    key: 'D',
    touches: 'nothing',
    name: () => (location.pathname.startsWith(DESK_PATH) ? 'Show it on this chart' : 'Open on Pro Desk'),
    when: (t) => deskOf(t) !== null,
    go: (t) => deskOf(t)!,
  },
  {
    id: 'watch',
    icon: 'star',
    key: 'W',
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
    icon: 'layers',
    key: 'N',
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
    icon: 'plus',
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
    icon: 'back',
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
    icon: 'close',
    key: 'N',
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
    icon: 'arrow',
    touches: 'nothing',
    name: () => 'Open',
    when: (t) => t.kind === 'page',
    go: (t) => (t.kind === 'page' ? t.path : '/home'),
  },
];

export const fuller = (): 'spot' | 'futures' => (n(getWorld().cash.spot) > n(getWorld().cash.futures) ? 'spot' : 'futures');
export const actionsFor = (t: Thing): Action[] => (exists(t) ? ACTIONS.filter((a) => a.when(t)) : []);
export const keyOf = (a: Action): string | undefined => getMine().keys[a.id] ?? a.key;
/** Why a letter can't be the key for this action, or null when it can. */
export function keyProblem(key: string, a: Action): string | null {
  if (!/^[A-Z]$/.test(key)) return 'Use one letter.';
  const other = ACTIONS.find((x) => x.id !== a.id && keyOf(x) === key && keyOf(x) !== keyOf(a));
  return other ? `${key} is already “${KEY_NAMES[other.id] ?? other.id}”.` : null;
}
const KEY_NAMES: Record<string, string> = { buy: 'Buy', sell: 'Sell', 'close-half': 'Close half', 'close-all': 'Close all', cancel: 'Cancel', move: 'Move', protect: 'Protect', add: 'Add', alert: 'Tell me at a price', deposit: 'Deposit', 'coin-page': 'Open', desk: 'Open on Pro Desk', watch: 'Watch', pin: 'Pin to Home', unpin: 'Take it off Home' };
/** The thing a form is about, so its other actions are one key away. */
export const thingOfSpec = (s: FormSpec): Thing =>
  s.form === 'move' ? { kind: 'balance', account: s.from } : s.form === 'close' ? { kind: 'position', symbol: s.symbol } : s.form === 'cancel' ? { kind: 'order', id: s.id } : { kind: 'coin', coin: s.coin };
export const actionById = (id: string) => ACTIONS.find((a) => a.id === id);
export const togglePageKeys = () => setMine({ keysOff: !getMine().keysOff });

/** What Enter does on a thing: look at it. On Pro Desk that switches the desk's own chart. */
export function openOf(t: Thing): string {
  if (t.kind === 'page') return t.path;
  if (t.kind === 'balance') return '/money';
  if (location.pathname.startsWith(DESK_PATH)) {
    const desk = deskOf(t);
    if (desk) return desk;
  }
  return `/coin/${coinOfThing(t)}`;
}
