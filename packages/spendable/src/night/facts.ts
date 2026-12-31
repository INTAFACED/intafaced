/**
 * From what the exchange shows of an account to something the sums can work with. When the forced close worked out here isn't the one
 * the exchange shows, we don't understand the margin of this account, and that is a doubt and never a small error.
 */
import type { PublicAccount, PublicBook, PublicOrder, PublicPosition } from '@intafaced/account-reader';
import type { Doubt, Reason } from './answer.js';
import {
  abs,
  dirOf,
  div,
  figures,
  forcedCloseOf,
  min,
  mul,
  must,
  parse,
  shortName,
  sizeStep,
  sum,
  type Amount,
  type Dir,
  type Look,
  type MarketId,
  type Part,
  type Place,
  type Pos,
  type Rules,
  type Time,
} from './sums.js';
import { num, some } from './words.js';
import { THIN, fitsIn, pushOf, type Other } from './worst.js';

/** The exchange may take a moment to pay the funding of an hour that is over. */
const PAYS_WITHIN = 60_000;
/** External: with so many orders waiting the exchange refuses a new stop. */
const MOST_ORDERS = 1000;
/** External: the most it sells in one order at the market, by the highest leverage of the market. */
const AT_ONCE = [[25, '30000000'], [20, '5000000'], [10, '2000000'], [0, '500000']] as const; // prettier-ignore

/** Older than this, a price or a reading is nothing to leave on. */
export const FRESH = 60_000;
/** Somebody else runs a vault or a sub-account, and may let programs trade it. */
export const RUN_BY_OTHERS = 'run by another account';
/** Money or positions stand on sub-accounts, and the person knows it. */
export const SUB_ACCOUNTS = 'sub-accounts';

/** One look at an account and its markets. */
export interface Sight {
  until: Time;
  account: PublicAccount;
  look: Look;
  /** When the price of a market last came. */
  pricedAt(id: MarketId): Time | null;
  /** The order book, a few minutes old at the most. Null: not read. */
  book(id: MarketId): PublicBook | null;
  /** Programs the person knows that may trade the account. */
  known: ReadonlySet<string>;
}

/** A stop or target of a position, as it stands at the exchange. */
export interface Exit {
  id: string;
  kind: 'stop' | 'target';
  price: Amount;
  /** How much of the position it closes. */
  size: Amount;
  /** It only sells at its own price or a better one, so it may never fill. */
  limited: boolean;
  /** One at the market takes no price beyond this. */
  worst: Amount;
  /** It was set together with a smaller target, and goes when that one is hit. */
  hangs: boolean;
}
export interface Open {
  market: MarketId;
  dir: Dir;
  size: Amount;
  value: Amount;
  profit: Amount;
  /** The price the exchange worked with. */
  mark: Amount;
  leverage: number;
  margin: Amount;
  shared: boolean;
  /** The forced close the exchange shows. */
  forced: Amount | null;
  exits: readonly Exit[];
  /** Every other order that can close some of it. */
  other: readonly Other[];
}

export interface Facts {
  now: Time;
  until: Time;
  /** The funding of every hour up to here has left the money that was read. */
  paid: Time;
  /** The oldest price and reading this stands on. */
  seen: Time;
  places: readonly Place[];
  look: Look;
  positions: readonly Open[];
  /** Of each position that is more than the market would take: how much of it would fit. */
  fits: ReadonlyMap<MarketId, Amount>;
  /** Orders that wait. Those for an outcome market count only where they take dollars from behind a position. */
  orders: readonly PublicOrder[];
  /** Orders that are worked off piece by piece and may add to a position. */
  works: readonly { id: string; market: MarketId }[];
  /** So many orders wait that the exchange takes no new stop. */
  crowded: boolean;
  /** An order for a coin is paid out of the dollars behind the positions. */
  shares: boolean;
  /** Dollars that were there a moment ago and don't count behind the positions, because the exchange's forced closes don't confirm them. */
  spare: Amount;
  doubts: readonly Reason<Doubt>[];
  /** Positions or prices are old or missing: then even "not yet" would be a guess. */
  blind: boolean;
  /** The dollars behind the positions are read. Without them no forced close can be worked out, only the one the exchange shows. */
  money: boolean;
}

const doubt = (what: Doubt, words: string, { todo = null, id = what }: { todo?: string | null; id?: string } = {}): Reason<Doubt> => ({
  id,
  what,
  market: null,
  words,
  todo,
});
/** A coin that is bought and sold outright, and not a position. */
export const outright = (id: MarketId): boolean => /^[@#]|\//.test(id);

const closes = ({ coin, side }: PublicPosition, o: PublicOrder): boolean => o.coin === coin && (o.side === 'sell') === (side === 'long');
function exitsOf(position: PublicPosition, orders: readonly PublicOrder[]): Exit[] {
  const { size } = position;
  const mine = orders.filter((o) => closes(position, o));
  const much = (o: PublicOrder): Amount => (o.size === 0n ? size : min(size, o.size));
  const goes = (o: PublicOrder): boolean =>
    mine.some((x) => x.kind === 'target' && x.placedAtMs === o.placedAtMs && much(x) < size && much(x) < much(o));
  return mine.flatMap((o): Exit[] => {
    const { id, kind, trigger, price } = o;
    if (trigger === null || !o.closesOnly || (kind !== 'stop' && kind !== 'target')) return [];
    return [{ id, kind, price: trigger, size: much(o), limited: o.triggersLimit, worst: price, hangs: kind === 'stop' && goes(o) }];
  });
}
const openOf = (p: PublicPosition, orders: readonly PublicOrder[], exits = exitsOf(p, orders)): Open => ({
  market: p.coin,
  dir: dirOf(p.side),
  size: p.size,
  value: p.value,
  profit: p.profit,
  mark: div(p.value, p.size),
  leverage: p.leverage,
  margin: p.margin,
  shared: !p.marginOwn,
  forced: p.forcedClose,
  exits,
  other: orders
    .filter((o) => closes(p, o) && !exits.some(({ id }) => id === o.id))
    .map(({ kind, size, trigger, price }) => ({
      price: trigger ?? price,
      size: size === 0n ? p.size : min(size, p.size),
      worst: price,
      anywhere: kind === 'unknown',
    })),
});

/** Stops and targets at the market for all of a position stand with it. Those for a part of it stand beside it. */
function placeOf(cash: Amount, open: readonly Open[]): Place {
  const pos: Pos[] = [];
  const parts: Part[] = [];
  for (const { market, dir, size, value, profit, margin, shared, exits } of open) {
    const free = exits.filter((x) => !x.limited);
    const whole = (kind: Exit['kind']): Exit | null => free.find((x) => x.kind === kind && x.size === size) ?? null;
    const [stop, target] = [whole('stop'), whole('target')];
    pos.push({
      market,
      dir,
      size,
      cost: dir === 1 ? value - profit : value + profit,
      iso: shared ? null : margin - profit,
      stop,
      target,
    });
    for (const x of free) {
      if (x === stop || x === target) continue;
      parts.push({ id: x.id, market, dir: dir === 1 ? -1 : 1, size: x.size, price: x.price, up: (x.kind === 'target') === (dir === 1) });
    }
  }
  return { cash, pos, parts };
}

/** The most the exchange sells in one order at the market. Null: not known. */
export const atOnce = (m: Rules | null): Amount | null => {
  const best = m?.steps[0]?.maxLeverage;
  return best === undefined ? null : parse(must(AT_ONCE.find(([from]) => best >= from))[1]);
};

/** In how many orders so much of it has to be closed at this price, and how much each of them closes. Null: one is enough, or nobody knows. */
export function inParts(m: Rules | null, size: Amount, price: Amount): { parts: number; each: Amount } | null {
  const most = atOnce(m);
  if (m === null || most === null || mul(size, price) <= most) return null;
  const step = sizeStep(m);
  for (let parts = mul(size, price) / most; ; parts += 1n) {
    const each = ((size + parts * step - 1n) / (parts * step)) * step;
    if (parts > 1n && (mul(each, price) <= most || each === step)) return { parts: Number(parts), each };
  }
}

/** The exchange shows its own forced closes. Ours have to be the same, at the prices it worked them out with. */
export function odd(place: Place, look: Look, shown: readonly Open[]): Open | null {
  const marks = new Map(shown.map((p) => [p.market, p.mark]));
  const then: Look = { ...look, mark: (id) => marks.get(id) ?? look.mark(id) };
  const sums = figures(place, then);
  const HAIR = parse('0.000001');
  return (
    shown.find((p) => {
      const ours = forcedCloseOf(place, then, { p: must(place.pos.find(({ market }) => market === p.market)), f: sums });
      if (ours === null || p.forced === null) return ours !== p.forced;
      // Two parts in a hundred of the way there: rounding to the market's step fits in, another way of counting margin doesn't.
      return abs(ours - p.forced) * 50n > abs(p.mark - p.forced) + HAIR;
    }) ?? null
  );
}

/** Positions that stand on the same money: those of one list, or all of them when the account shares its dollars. */
interface Pile {
  cash: Amount | null;
  mine: readonly Open[];
}
function pilesOf({ places, orders, terms }: PublicAccount): Pile[] {
  const used = places
    .map(({ equity, positions }) => ({ equity, mine: positions.map((p) => openOf(p, orders)) }))
    .filter(({ mine }) => mine.length > 0);
  if (terms.marginMode === 'one for all') return used.length > 0 ? [{ cash: terms.dollars, mine: used.flatMap(({ mine }) => mine) }] : [];
  return used.map(({ equity, mine }) => {
    const shared = sum(mine.filter((p) => p.shared).map((p) => p.profit));
    const apart = sum(mine.filter((p) => !p.shared).map((p) => p.margin - p.profit));
    return { cash: equity - shared + apart, mine };
  });
}

/** What the exchange says about the account besides its positions, as far as somebody has to know it before leaving. */
function termsDoubts({ atMs, terms }: PublicAccount, open: readonly Open[], known: ReadonlySet<string>): Reason<Doubt>[] {
  const { role, marginMode, tradingKeys, loans, subAccountsInUse, fullMarkets } = terms;
  const out: Reason<Doubt>[] = open
    .filter(({ market }) => fullMarkets?.includes(market))
    .map(({ market, dir }) =>
      doubt('unread', `${shortName(market)} is full. The exchange may turn an ${dir === 1 ? 'auto-sell' : 'auto-close'} down there.`, {
        todo: 'Close it, or stay with it.',
        id: `full:${market}`,
      }),
    );
  const unread = (id: string, words: string): void => {
    out.push(doubt('unread', words, { id }));
  };
  if (marginMode === 'one for all' && terms.dollars === null && open.length > 0)
    unread('dollars', 'I couldn’t read the dollars behind this account.');
  // Where nothing is open, no stop can be turned down and no margin called in.
  if (fullMarkets === null && open.length > 0) unread('full', 'I couldn’t read which markets are full.');
  if (loans === null) unread('loans', 'I couldn’t read whether there is a loan.');
  else if (loans > 0n)
    out.push(
      doubt('margin', 'There is a loan on this account, and that can be called in too.', { todo: 'Check it at the exchange.', id: 'loan' }),
    );
  if (role === null) unread('role', 'I couldn’t read what kind of account this is.');
  if (role === 'unknown') unread('role', 'I don’t know this kind of account.');
  if (role === 'never traded') out.push(doubt('no account', 'This address has never traded there.', { todo: 'Check the address.' }));
  if (role === 'trading key')
    out.push(doubt('no account', 'This address is a trading key, not an account.', { todo: 'Use the address of the account.' }));
  if (marginMode === null && open.length > 0) unread('mode', 'I couldn’t read how this account counts its margin.');
  if ((marginMode === 'portfolio' || marginMode === 'unknown') && open.length > 0) {
    const words =
      marginMode === 'portfolio' ? 'This account uses portfolio margin. I can’t judge that.' : 'I don’t know this kind of margin.';
    out.push(doubt('margin', words, { todo: 'Check it at the exchange.', id: 'mode' }));
  }
  if (tradingKeys === null) unread('programs', 'I couldn’t read which programs may trade this account.');
  else {
    const live = tradingKeys.filter(({ id, untilMs }) => !known.has(id) && (untilMs === null || untilMs > atMs));
    const one = live.length === 1;
    const guardPlural = open.every((p) => p.dir === 1) ? 'auto-sells' : 'auto-closes';
    const might =
      open.length === 0
        ? `${one ? 'It' : 'They'} can open something while you’re away.`
        : `I can’t know what ${one ? 'it does' : 'they do'}, or whether ${one ? 'it cancels' : 'they cancel'} your ${guardPlural} at a set time.`;
    if (live.length > 0)
      out.push(doubt('keys', `${some(live.length, 'program')} may trade this account. ${might}`, { todo: 'Say that you know them.' }));
  }
  if ((role === 'vault' || role === 'sub-account') && !known.has(RUN_BY_OTHERS))
    out.push(
      doubt('keys', `Another account runs this ${role}. I can’t see which programs it lets trade.`, {
        todo: 'Say that you know them.',
        id: 'keys:run',
      }),
    );
  if (subAccountsInUse === null && role === 'person') unread('subs', 'I couldn’t read whether there are sub-accounts.');
  if (subAccountsInUse !== null && subAccountsInUse > 0 && !known.has(SUB_ACCOUNTS))
    out.push(
      doubt(
        'other account',
        `${some(subAccountsInUse, 'sub-account holds', 'sub-accounts hold')} money or positions. Each has an address of its own.`,
        { todo: 'Check each of them.' },
      ),
    );
  return out;
}

export function factsOf({ until, account, look, pricedAt, book, known }: Sight): Facts {
  const { now } = look;
  const unified = account.terms.marginMode === 'one for all';
  const piles = pilesOf(account);
  const positions = piles.flatMap(({ mine }) => mine);
  const money = piles.every(({ cash }) => cash !== null);
  const doubts: Reason<Doubt>[] = [];
  const fits = new Map<MarketId, Amount>();
  let seen = account.atMs;
  let spare = 0n;

  /** A time ahead of now means that this computer's clock was put back, and then nobody knows how old the reading is. */
  const isOld = (at: Time): boolean => Math.abs(now - at) > FRESH;
  const old = isOld(account.atMs);
  if (old)
    doubts.push(
      doubt('old', 'I can’t see the account now.', { todo: 'If this stays, check the clock of this computer.', id: 'old:account' }),
    );
  const stale: string[] = [];
  for (const { market, dir, size, exits } of positions) {
    const name = shortName(market);
    const at = pricedAt(market);
    if (look.market(market) === null) doubts.push(doubt('unread', `${name} isn’t a market I know.`, { id: `unlisted:${market}` }));
    else if (at === null || isOld(at) || look.live(market) === null) stale.push(name);
    if (at !== null) seen = Math.min(seen, at);
    const levels = book(market);
    const mark = look.mark(market);
    const far = levels === null || mark === null ? null : pushOf({ dir, size }, levels, mark);
    if (levels === null) doubts.push(doubt('unread', `I haven’t seen the order book of ${name} yet.`, { id: `book:${market}` }));
    else if (mark !== null && (far === null || far > THIN)) {
      const rules = look.market(market);
      const fit = rules === null ? 0n : fitsIn({ dir, size }, levels, { mark, step: sizeStep(rules) });
      fits.set(market, fit);
      const todo = fit > 0n ? `Make it smaller: ${num(fit)} ${name} at the most.` : 'Close it, or stay with it.';
      doubts.push(doubt('unread', `Your ${name} is more than the market would take right now.`, { todo, id: `thin:${market}` }));
    }
    const [large] = exits.flatMap((x) => (x.kind === 'stop' && !x.limited ? (inParts(look.market(market), x.size, x.price) ?? []) : []));
    if (large !== undefined) {
      const guard = dir === 1 ? 'auto-sell' : 'auto-close';
      doubts.push(
        doubt(
          'unread',
          `One ${guard} for ${name} is bigger than the ${num(must(atOnce(look.market(market))))} the exchange fills in one order. I can’t say whether all of it fills.`,
          { todo: `Split it into ${large.parts} ${guard}s of ${num(large.each)} ${name}.`, id: `large:${market}` },
        ),
      );
    }
  }
  if (stale.length > 0) {
    const words = stale.length === 1 ? `The ${stale[0]} price is old.` : `${stale.length} prices are old.`;
    doubts.push(doubt('old', words, { id: 'old:prices' }));
  }

  const places = piles.map(({ cash, mine }) => {
    const place = placeOf(cash ?? 0n, mine);
    if (unified && mine.some(({ market }) => (look.market(market)?.money ?? 'USDC') !== 'USDC'))
      doubts.push(
        doubt('margin', 'Some of these positions don’t stand on USDC, and I only read the USDC.', {
          todo: 'Check their combined risk at the exchange.',
          id: 'margin:other',
        }),
      );
    if (!mine.every(({ market }) => look.market(market) !== null && look.mark(market) !== null)) return place;
    const bad = odd(place, look, mine);
    if (bad !== null) {
      const words = `I can’t work out the forced close of ${shortName(bad.market)} the way the exchange does.`;
      doubts.push(doubt('margin', words, { todo: 'Check the margin of this account at the exchange.' }));
    } else if (unified && mine.some((p) => p.shared) && mine.every((p) => !p.shared || p.forced === null)) {
      // No forced close at all on what shares one pile: the exchange says that the money covers each of them down to zero, and nothing
      // about money beyond that. So only that much counts.
      let [low, high] = [0n, place.cash];
      while (high - low > parse('0.01')) {
        const half = (low + high) / 2n;
        if (odd({ ...place, cash: half }, look, mine) === null) high = half;
        else low = half;
      }
      // They pay for a waiting order only while they are fresh: nothing else would show that they have been withdrawn.
      if (account.dollarsAtMs !== null && !isOld(account.dollarsAtMs)) spare = place.cash - high;
      place.cash = high;
    }
    return place;
  });

  return {
    now,
    until,
    paid: account.atMs - PAYS_WITHIN,
    seen,
    places,
    look,
    positions,
    fits,
    orders: account.orders.filter(({ coin, side }) => !coin.startsWith('#') || (unified && side === 'buy' && positions.length > 0)),
    works: account.slicedOrders.filter((x) => !x.closesOnly).map(({ id, coin }) => ({ id: `sliced:${id}`, market: coin })),
    crowded: account.orders.length >= MOST_ORDERS,
    shares: unified && positions.length > 0,
    spare,
    doubts: [...doubts, ...termsDoubts(account, positions, known)],
    blind: old || stale.length > 0 || !money,
    money,
  };
}
