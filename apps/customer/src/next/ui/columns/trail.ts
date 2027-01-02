/**
 * The one rule of this product: what you pick opens beside the thing you picked it in. A trail is the row of pages from Home to where you
 * are. Every page may have a line that is chosen already (`first`), so a trail goes on by itself to the right with what matters most.
 */
import { someRead } from '../../base/known.ts';
import { failsWords, nameOf as walletOrder } from '../from-wallet/name.ts';
import { known } from '../../base/use-live.ts';
import { carried } from '../../base/carried.ts';
import { coversRest, currentPosition, isPart } from '../../base/cover.ts';
import { stopAction } from '../../base/stop-words.ts';
import { isDec, plain as bare } from '../../base/dec.ts';
import { oldSince, readAt } from '../../base/old.ts';
import { isReady, orderMarket, upFirst } from '../../base/wait-lines.ts';
import { leftFor, nameHeld, nameTold } from './left.ts';
import { dateWords, timeWords } from './locale.ts';
import { selectionOf, type Selection } from '../../base/closed-summary.ts';
import type { Room, Visit } from '../../base/house.ts';
import { nowhereOf, type Nowhere } from '../../base/nowhere.ts';
import { isPrivateRoom } from '../../places.ts';
import type { Danger, Dec, Draft, Hold, Known, MarketId, Outcome, Plug, Position, Told } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { MoneyDraft, SaleAsk, Where } from '../../plug/money.ts';
import type { PayDraft } from '../../plug/pay.ts';
import type { WalletAsk } from '../../plug/from-wallet.ts';
import type { PersonOrder } from '../../plug/person.ts';
import type { PayAsked } from '../pay/form.ts';

/** One thing somebody does to their account, or a part of it that has a page of its own. It stands in the browser's history, so it never holds what was typed. */
export interface Act {
  do:
    | PersonOrder['do']
    | 'way'
    | 'news'
    | 'keys'
    | 'telling'
    | 'letters'
    | 'letter'
    | 'dollars'
    | 'my data'
    | 'protect'
    | 'key lost'
    | 'key taken'
    | 'help friend'
    | 'helped'
    | 'hand over'
    | 'kept money';
  id?: string;
}
export interface Compared {
  words: string;
  before: readonly Page[];
}
/** A payment whose money has to come over first: its form as it was filled in, or its review. */
/** Its address alone opens it again. Every other page is a form, an answer or a choice that somebody is in the middle of. */
export const opensAgain = (page: { readonly k: string }): boolean => page.k === 'coin' || page.k === 'deal' || page.k === 'account';
export type Paying = ({ k: 'pay' } & PayAsked) | { k: 'surepay'; draft: PayDraft; simulated?: true };
export type Page =
  | { k: 'home' }
  | { k: 'worth' }
  | { k: 'trades' }
  | { k: 'month' }
  | { k: 'money' }
  /** Each calendar year as a tax form asks for it, with its file. */
  | { k: 'taxes' }
  /** Each month from what it began with to what it ended with. */
  | { k: 'months' }
  | { k: 'place'; where: Where }
  | { k: 'next' }
  | { k: 'closed'; selection: Selection }
  | { k: 'away' }
  | { k: 'activity' }
  | { k: 'markets'; buy?: true }
  | { k: 'find' }
  /** `asked`: the comparison it was chosen from, and what lay open before that. Going back from the coin leads there again. */
  | { k: 'coin'; id: string; asked?: Compared }
  | { k: 'order'; id: string }
  /** `shop`: it belongs to the till, and stands in the language of the till. */
  | { k: 'move'; id: string; pays?: Paying; shop?: true }
  | { k: 'line'; id: string }
  | {
      k: 'swap';
      id: string;
      way: 'buy' | 'sell';
      amount?: string;
      /** The price it waits for. */ at?: Dec;
      /** Where it is paid from, when that was said already. */ from?: 'wallet';
    }
  | {
      k: 'trade';
      id: string;
      market: MarketId;
      side: 'long' | 'short';
      /** What a sentence said already: in dollars, how many times, the price it waits for, and where it ends. */ amount?: string;
      lever?: number;
      at?: Dec;
      /** The price a stop entry waits for: buy above, sell below. */ when?: Dec;
      stop?: Dec;
      target?: Dec;
      /** In dollars, instead of an amount: what it may lose at its stop, which gives its size. Empty: as a share of what they trade with. */ risk?:
        Dec | '';
    }
  /** The trade behind the link this page was opened with. It says nothing itself: the link is the engine's until it is over. */
  | { k: 'taken' }
  /** An open trade of their own, as a link for somebody else. */
  | { k: 'share'; market: MarketId }
  | { k: 'exit'; id: string; market: MarketId; what: 'stop' | 'target'; at?: Dec }
  /** The money behind a trade that has its own. */
  | { k: 'margin'; id: string; market: MarketId; way?: 'add' | 'take'; amount?: Dec }
  /** `since`: on the average price since this candle, as a chart of `step` has it. */
  | { k: 'alert'; id: string; market: MarketId; at?: Dec; since?: number; step?: string }
  /** `title`: what it is about, where nothing was done. */
  /** One page for a whole morning, from what was said of it. */
  | { k: 'morning'; said: string }
  | { k: 'told'; words: string; good: boolean; title?: string }
  /**
   * An order that gave no answer: it says so until the engine knows, and then what became of it. Whoever sees it here has heard it.
   * `only`: about the one answer that came at `since`, and about no other in that market.
   */
  | { k: 'lost'; market: MarketId; since: number; words: string; only?: true; /** The name of its press. */ review?: string }
  /** One trade from its first order until it is flat. `id` null: the one that is open there, else the last one. */
  | { k: 'deal'; market: MarketId; id: string | null }
  | { k: 'account'; act?: Act }
  | { k: 'add' }
  /** `from`: where it leaves, for who chose that already, as in a withdrawal to an address. */
  | { k: 'people'; asset?: string; amount?: string; from?: Where }
  | { k: 'send'; to: string; name: string | null; asset?: string; amount?: string; note?: string; from?: Where }
  /** Paying people, asking them and sharing a bill are one form; then its review, and the page of what became of it. */
  | ({ k: 'pay' } & PayAsked)
  | { k: 'surepay'; draft: PayDraft; simulated?: true }
  | { k: 'paid'; id: string }
  /** An order from their own wallet: its review, and the page of one. Without an `id`: all of them, and what the wallet allows. */
  | { k: 'surewallet'; ask: WalletAsk }
  | {
      k: 'fromwallet';
      id?: string;
      /** It was sent just now, for this coin: the review and the form it came from are over. */ sent?: string;
    }
  /** Money that came as a link. */
  | { k: 'collect' }
  | { k: 'shift'; from: Where; to: Where; amount?: string; pays?: Paying }
  /** `said`: what was typed for it, where it came from a typed line. `beside`: the smaller size it was offered beside, after money left trading. */
  | { k: 'sure'; draft: Draft; said?: string; beside?: Dec }
  /** "Walk away": what one press can do before they go, and the verdict once nothing is left to do. */
  | { k: 'leave' }
  | { k: 'suremoney'; draft: MoneyDraft; pays?: Paying; shop?: true }
  | { k: 'suresell'; ask: SaleAsk }
  | { k: 'sold'; asset: string; amount: Dec; price: Dec; gets: Dec; fee: Dec; left: Dec; dollars: Dec; at: number }
  /** `since`: when it was sent. What became of it later is told from then on. `heard`: when its answer came. Only what was read after that can know of it. */
  | {
      k: 'done';
      draft: Draft;
      out: Outcome;
      words: string;
      since?: number;
      heard?: number;
      /** The account that sent it (`scopeOf`): another one's trades say nothing of it. */ scope?: string;
      /** On the phone: what it says stands in the row at the foot (`phone/sent.tsx`), so it only puts away what it answers. */ quiet?: true;
    };

/**
 * The room of the house each page belongs to, or null when a page lives inside the current room without a house room of its own.
 * Exhaustive over `Page['k']` so adding a page requires classifying its room and `ROOM_AUTH` policy.
 */
const PAGE_ROOM: Readonly<Record<Page['k'], Room | null>> = {
  home: null,
  markets: null,
  find: null,
  coin: null,
  told: null,
  morning: null,
  taken: null,
  swap: null,
  trade: null,
  alert: null,
  exit: null,
  margin: null,
  sure: null,
  leave: null,
  done: null,
  lost: null,
  sold: null,
  account: 'account',
  activity: 'activity',
  next: 'activity',
  trades: 'activity',
  month: 'activity',
  closed: 'activity',
  away: 'activity',
  line: 'activity',
  order: 'activity',
  share: 'activity',
  surewallet: 'activity',
  fromwallet: 'activity',
  deal: 'deal',
  money: 'money',
  worth: 'money',
  taxes: 'money',
  months: 'money',
  place: 'money',
  move: 'money',
  add: 'money',
  people: 'money',
  send: 'money',
  pay: 'money',
  surepay: 'money',
  paid: 'money',
  collect: 'money',
  shift: 'money',
  suremoney: 'money',
  suresell: 'money',
};
const PAGE_ROOMS: ReadonlyMap<string, Room | null> = new Map(Object.entries(PAGE_ROOM));

/** The room of the house a page belongs to, and the part of it. The house may have that place in another product, or gate private rooms behind the door. */
export function houseRoom(p: {
  readonly k: string;
  readonly from?: unknown;
  readonly market?: unknown;
  readonly id?: unknown;
}): Visit | null {
  const room = PAGE_ROOMS.get(p.k) ?? null;
  if (!room || !isPrivateRoom(room)) return null;
  switch (p.k) {
    case 'add':
      return { room, part: 'add' };
    case 'people':
    case 'send':
      return { room, part: 'send' };
    case 'shift':
      return { room, part: p.from === 'trading' ? 'withdraw' : 'add' };
    case 'suremoney':
    case 'suresell':
      return { room, part: 'move' };
    case 'deal':
      return {
        room,
        ...(typeof p.market === 'string' ? { market: p.market } : {}),
        ...(typeof p.id === 'string' ? { part: p.id } : {}),
      };
    default:
      return { room };
  }
}

export { known };
export const keyOf = (p: Page): string => JSON.stringify(p);
/** The payment this money is brought over for. Null: it moves for itself. */
export const paysOf = (p: Page | undefined): Paying | null => (p && 'pays' in p ? (p.pays ?? null) : null);
/** The pages of a move know the payment they are for, each from the one before it. So another move, or one from Activity, never leads to a payment. */
export const broughtFor = (page: Page, pays: Paying): Page => (page.k === 'shift' || page.k === 'move' ? { ...page, pays } : page);

export const baseOf = (plug: Plug, m: MarketId): string =>
  known(plug.markets.read())?.find((x) => x.id === m)?.base ?? m.replace(/^.*:/, '').replace(/-.*$/, '');
export const idOf = (plug: Plug, m: MarketId): string => known(plug.daily?.asset(m).read())?.id ?? baseOf(plug, m);
export const coinOf = (plug: Plug, m: MarketId): Page => ({ k: 'coin', id: idOf(plug, m) });
const openIn = (plug: Plug, a: Asset): MarketId | undefined =>
  known(plug.positions.read())?.find((p) => a.markets.includes(p.market))?.market;
/** Whose price stands for a thing: that of his own trade in it, and otherwise of where most of it is traded. */
export const marketOf = (plug: Plug, a: Asset): MarketId => openIn(plug, a) ?? a.main;
/** Where a long or a short goes: to his own trade in it, and otherwise to its futures market. Null: it has none, so neither is offered. */
export const futureOf = (plug: Plug, a: Asset): MarketId | null => openIn(plug, a) ?? a.future;

const PLACES: Readonly<Record<string, string>> = {
  xyz: 'XYZ',
  flx: 'Felix',
  vntl: 'Ventuals',
  hyna: 'HyENA',
  km: 'Kinetiq',
  mkts: 'Kinetiq',
  cash: 'dreamcash',
  para: 'Paragon',
  io: 'EntropyIO',
  abcd: 'ABCDEx',
};
export const placeOf = (m: MarketId): string => {
  const at = m.split(':');
  return at.length > 1 ? (PLACES[at[0]!] ?? at[0]!) : 'Hyperliquid';
};
const twice = new WeakMap<readonly Asset[], ReadonlySet<string>>();
/** Two things that carry one name, at different prices (one company at Paragon and at EntropyIO): then the place belongs to the name. Null: there is only one. */
export function whereOf(plug: Plug, a: Asset): string | null {
  const all = known(plug.daily?.assets.read()),
    key = (x: Asset): string => (x.name ?? x.symbol).toLowerCase();
  if (!all) return null;
  let two = twice.get(all);
  if (!two) {
    const n = new Map<string, number>();
    for (const x of all) n.set(key(x), (n.get(key(x)) ?? 0) + 1);
    two = new Set(all.filter((x) => n.get(key(x))! > 1).map((x) => x.id));
    twice.set(all, two);
  }
  if (!two.has(a.id)) return null;
  const market = marketOf(plug, a),
    place = placeOf(market),
    beside = all.some((x) => x.id !== a.id && key(x) === key(a) && placeOf(marketOf(plug, x)) === place);
  // One place can have both: a price to trade, and the coin itself to own at a price of its own.
  return beside && known(plug.markets.read())?.find((m) => m.id === market)?.kind === 'spot' ? `${place}, the coin itself` : place;
}

/** What an address of the house opens in a room of ours, the other way round: a link to "send" stands at once in the form that sends. */
const ACTS: Readonly<Record<string, Act>> = {
  password: { do: 'change password' },
  passkey: { do: 'add passkey' },
  authenticator: { do: 'add authenticator' },
  keys: { do: 'keys' },
  telling: { do: 'telling' },
  support: { do: 'letters' },
  close: { do: 'close account' },
  compromised: { do: 'someone got in' },
  codes: { do: 'new recovery codes' },
  dollars: { do: 'dollars' },
  data: { do: 'my data' },
  freeze: { do: 'freeze' },
  break: { do: 'freeze', id: 'a break' },
  others: { do: 'sign out the others' },
};
/** The sentence for an address that leads nowhere. */
export const nowherePage = (x: Nowhere): Page => ({ k: 'told', good: true, ...x });
/** Where a place opens. Protected money has a page of its own: what leaves it is asked there, and by no other form. */
export const placePage = (where: Where): Page =>
  where === 'protected' ? { k: 'account', act: { do: 'kept money' } } : { k: 'place', where };
export function pageAt(at: Visit | undefined): Page | null {
  const none = at?.room === 'home' ? nowhereOf(at.part) : null;
  if (none) return nowherePage(none);
  // The desk has no such page of its own, and leads here.
  if (at?.room === 'activity' && at.part?.startsWith('closed:')) {
    const selection = selectionOf(at.part);
    return selection ? { k: 'closed', selection } : null;
  }
  if (at?.room === 'activity' && at.part === 'next') return { k: 'next' };
  if (at?.room === 'account' && at.part?.startsWith('kept:')) {
    const [, what, ...of] = at.part.split(':');
    return { k: 'account', act: { do: what as Act['do'], ...(of.join(':') ? { id: of.join(':') } : {}) } };
  }
  if (at?.room === 'account') return { k: 'account', ...(at.part && ACTS[at.part] ? { act: ACTS[at.part]! } : {}) };
  if (at?.room === 'help') return { k: 'account', act: ACTS['support']! };
  if (at?.room === 'coin' && at.part) return { k: 'coin', id: at.part };
  if (at?.room === 'deal' && at.market) return { k: 'deal', market: at.market, id: at.part ?? null };
  if (at?.room !== 'money') return null;
  if (at.part?.startsWith('safe:')) {
    const [, dest, amount] = at.part.split(':');
    if ((dest === 'wallet' || dest === 'spending') && amount && isDec(amount)) {
      return { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount, from: 'trading', to: dest } };
    }
  }
  return at.part === 'add'
    ? { k: 'add' }
    : at.part === 'send'
      ? { k: 'people' }
      : at.part === 'withdraw'
        ? { k: 'shift', from: 'trading', to: 'wallet' }
        : null;
}

/** What a transfer waits for, as the word on its button. One that waits for nobody is only looked at. */
export function waitsFor(plug: Plug, id: string): string {
  const what = known(plug.money?.moves.read())?.find((m) => m.id === id && !m.endedAt)?.needs?.what;
  return what === 'code' ? 'Enter code' : what === 'signature' ? 'Sign it' : 'Look at it';
}

/** What needs the person, the most pressing first, and the page that repairs it. Home shows these lines, and the first of them is open already. */
export interface Need {
  id: string;
  market: MarketId | null;
  words: string;
  cost: Dec | null;
  /** In what case it costs that, after "$4,094.39": "if it falls 50%". A price can always go farther, so it is never "up to". */
  when?: string;
  /** What stands under it where it costs nothing. */
  says?: string;
  /** What pressing it leads to, in words. */
  act: string;
  page: Page;
  /** Instead of the page: it opens a card that lies over every page. */
  press?: () => void;
}
/** The press behind a Home button can change even when its time and words stay the same. */
export const heldLines = (all: readonly Hold[]): string => JSON.stringify(all.map((x) => [x.market, x.since, x.review, x.words]));
export const toldLines = (all: readonly Told[]): string =>
  JSON.stringify(all.map((x) => [x.market, x.at, x.review, x.words, x.reached, x.whole]));
const answered = (plug: Plug, whole: boolean): readonly Told[] => leftFor(plug).unheard(known(plug.became?.read() ?? NEVER) ?? [], whole);
const about = (
  plug: Plug,
  id: string,
  market: MarketId,
  words: string,
  says: string,
  since: number,
  review: string | undefined,
  waits?: string,
): Need => ({
  id: `need:${id}`,
  market,
  words: `${baseOf(plug, market)}: ${words}`,
  cost: null,
  says,
  act: 'Look at it',
  page: {
    k: 'lost',
    market,
    since,
    ...(waits === undefined ? { words: '', only: true as const } : { words: waits }),
    ...(review === undefined ? {} : { review }),
  },
});
/** An order without an answer, one that never went through, and one of which only a part arrived, also after a reload: whoever sent it may have to do something. */
function sent(plug: Plug): Need[] {
  return [
    ...someRead(plug.holds.read()).map((x) =>
      about(plug, nameHeld(x), x.market, 'no answer yet', 'We are asking the exchange', x.since, x.review, x.words),
    ),
    ...answered(plug, false).map((x) =>
      about(
        plug,
        nameTold(x),
        x.market,
        x.reached ? `an answer came at ${timeWords(x.at, { hour: '2-digit', minute: '2-digit' })}` : 'it didn’t go through',
        'See what became of it',
        x.at,
        x.review,
      ),
    ),
  ];
}
/** What they asked for happened, and their order waits for their yes. It never sends itself, so nothing else may hide it. */
const asksNow = (plug: Plug): Need[] =>
  (known(plug.waits?.read() ?? NEVER) ?? []).filter(isReady).map((w) => ({
    id: `need:wait:${w.id}`,
    market: orderMarket(w),
    words: `${baseOf(plug, orderMarket(w))}: your order is ready`,
    cost: null,
    says: upFirst(w.act),
    act: 'Review',
    page: { k: 'sure', draft: w.draft! },
  }));
export const isAsked = (n: Need): boolean => n.page.k === 'sure' && !!n.page.draft.wait;
/** News of an order whose fate they don't know. It stands before every other sentence, or they may send it again. */
export const isLost = (n: Need): boolean => n.page.k === 'lost';
/** An unanswered order, a transfer waiting on the person's code or signature, an order that asks for their yes, an order of their own wallet that can't trade, or a missed bill: none is spoken by Home's one sentence, so none may be hidden under it. */
export const isStanding = (n: Need): boolean =>
  n.page.k === 'lost' || n.page.k === 'move' || n.page.k === 'fromwallet' || n.page.k === 'account' || isAsked(n);
/** Orders whose answer came late and that did arrive whole. They need nobody, so they are never counted among what does. What each did stands under it: three in one coin are three different orders. */
export const received = (plug: Plug): Need[] =>
  answered(plug, true).map((x) => {
    const did = x.words
      .replace(/^Your order did reach the exchange(?: and|:)? ?/, '')
      // First what matters: the end of a line is cut off on a phone.
      .replace(/^(.+?)\. (?:It no longer waits there\. )?How it (?:stands now|ended) is being checked\./, 'being checked: $1.')
      .replace(/\.$/, '');
    return {
      ...about(
        plug,
        nameTold(x),
        x.market,
        'order received',
        `${timeWords(x.at, { hour: '2-digit', minute: '2-digit' })}, ${did}`,
        x.at,
        x.review,
      ),
      act: 'See',
    };
  });
const NEVER: Known<never> = { is: 'loading' };
/** First what became of an order: until somebody knows it, they may send it again. */
export const needs = (plug: Plug, spoken?: string | null): Need[] => [
  ...sent(plug),
  ...asksNow(plug),
  ...repairs(plug).filter((n) => n.id !== spoken),
];
/**
 * What else waits for them, under a receipt or a review. `but`: the market it is about. `ended`: the market of a trade that the receipt says is closed. What
 * is known of the dangers may be from before the press, and those went with the trade; an order without an answer stays.
 */
export const otherNeeds = (plug: Plug, but: MarketId | null, ended: MarketId | null = null): Need[] =>
  needs(plug).filter((n) => !n.market || (n.market !== but && (n.market !== ended || isLost(n))));
/** The trade row already says when there is no stop. Keep the warning for a partial one even while its shortcut cannot be offered. */
export function coinRisks(
  plug: Plug,
  markets: readonly MarketId[],
  positions: readonly Position[] | null,
  risks: readonly Danger[],
): Danger[] {
  return risks.filter((d) => {
    if (leftFor(plug).isLeft(d) || !d.market || !markets.includes(d.market) || d.draft) return false;
    if (d.kind === 'no stop') return positions?.some((p) => p.market === d.market && isPart(p));
    return !['stop fired', 'stop', 'one way', 'slip', 'away'].includes(d.kind);
  });
}
/** The word on the button that covers the rest of a trade at the price where its stop stands. */
const COVER = 'Cover it';
/**
 * Where a repair leads, and the word on its button. A new stop is looked at in its form first. Where one covers a part already, the same price for all of
 * the trade is one press away from its review.
 */
export function leadsTo(plug: Plug, market: MarketId, fix: Draft): { readonly page: Page; readonly covers: boolean } {
  if (fix.do !== 'protect' || fix.stop === 'keep' || fix.stop === 'none' || fix.stop === 'entry')
    return { page: { k: 'sure', draft: fix }, covers: false };
  return coversRest(currentPosition(plug.positions.read(), market), fix)
    ? { page: { k: 'sure', draft: fix }, covers: true }
    : { page: { k: 'exit', id: idOf(plug, market), market, what: 'stop', at: fix.stop }, covers: false };
}
/** Where a press on a need leads. To cover the rest of a trade is one press, so its review opens; any other ready repair is looked at beside its coin first. */
export const pressOf = (plug: Plug, n: Need): Page =>
  n.page.k === 'sure' && n.market && n.act !== COVER ? coinOf(plug, n.market) : n.page;
/** What can be done about the trades and the money themselves. */
export function repairs(plug: Plug): Need[] {
  const out: Need[] = [],
    /** Of before: neither what it needed then nor what that could cost may stand here as if it were of now. The trade stays, and one press looks at it. */
    at = oldSince(plug.dangers, plug.positions, plug.orders);
  for (const d of someRead(plug.dangers.read())) {
    if (at !== null) {
      const { market } = d;
      if (!market || d.draft || leftFor(plug).isLeft(d) || !(d.fix || d.kind === 'stop fired') || out.some((n) => n.market === market))
        continue;
      const words = `${baseOf(plug, market)}: current risk can’t be confirmed`,
        says = `Last read ${readAt(at)}`;
      out.push({ id: `need:${d.kind}:${market}`, market, words, cost: null, says, act: 'Look at it', page: coinOf(plug, market) });
      continue;
    }
    if (d.kind === 'stop fired' && d.market && !d.draft) {
      // nothing one presses makes that sale surer: the trade itself shows how far it is
      const own = { market: d.market, words: d.title ?? d.words, cost: d.cost, ...(d.cost && d.when ? { when: d.when } : {}) };
      out.push({ id: `need:${d.kind}:${d.market}`, ...own, act: 'Look at it', page: { k: 'deal', market: d.market, id: null } });
      continue;
    }
    if (!d.fix || !d.market || leftFor(plug).isLeft(d)) continue;
    const b = baseOf(plug, d.market),
      { page, covers } = leadsTo(plug, d.market, d.fix),
      posSide = currentPosition(plug.positions.read(), d.market)?.side;
    const words =
      d.kind === 'weekend'
        ? `${b} may jump ${d.until ? `on ${dateWords(d.until, { weekday: 'long' })}` : 'when its market opens'}`
        : (d.title ?? d.words);
    out.push({
      id: `need:${d.kind}:${d.market}`,
      market: d.market,
      words,
      cost: d.cost,
      ...(d.cost && d.when ? { when: d.when } : {}),
      act: covers ? COVER : page.k === 'exit' ? stopAction(false, posSide) : 'Look at it',
      page,
    });
  }
  const money = someRead(plug.money?.moves.read())
    .filter((m) => m.needs && !m.endedAt)
    .map((m): Need => {
      const sum = m.asset === 'USDC' ? `$${bare(carried(m))}` : `${bare(carried(m))} ${m.asset}`;
      return {
        id: `need:${m.id}`,
        market: null,
        cost: null,
        page: { k: 'move', id: m.id },
        words:
          m.needs!.what === 'code'
            ? `${sum} waits for your code`
            : m.needs!.what === 'signature'
              ? `${sum} waits for your signature`
              : // why it waits is a long sentence, and the page behind it says it whole
                `${sum} waits for you`,
        act: waitsFor(plug, m.id),
      };
    });
  // Somebody counts on a stop from their own wallet, and it sells nothing. Nothing else would tell them.
  const wallet = (known(plug.fromWallet?.items.read()) ?? [])
    .filter((x) => x.stuck)
    .sort((a, b) => Number(b.do === 'stop') - Number(a.do === 'stop'))
    .map((x): Need => ({
      id: `need:wallet:${x.id}`,
      market: null,
      words: failsWords(x),
      cost: null,
      says: walletOrder(x),
      act: 'Look at it',
      page: { k: 'fromwallet', id: x.id },
    }));
  // A trade without a stop can cost the most. Then comes money that stands still, then the rest.
  const open = (n: Need): boolean => n.page.k === 'exit' || n.act === COVER;
  return [...out.filter(open), ...wallet, ...money, ...out.filter((n) => !open(n))];
}
/** The coin that holds most of the person's money. Without one: what trades most. */
export function largest(plug: Plug): string {
  const own = (known(plug.holdings.read()) ?? [])
    .filter((h) => h.asset !== 'USDC' && h.value)
    .sort((a, b) => Number(b.value) - Number(a.value))[0];
  const open = (known(plug.positions.read()) ?? [])[0];
  return own?.asset ?? (open ? idOf(plug, open.market) : (known(plug.daily?.assets.read())?.[0]?.id ?? 'BTC'));
}
