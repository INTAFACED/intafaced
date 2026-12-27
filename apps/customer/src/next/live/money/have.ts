/**
 * Everything a person has, added up in one place: what lies in the trading account, in their wallet and in Spending, and what is on its
 * way between those. A part that couldn't be read, or a coin without a price, is left out of the total by name (`gaps`), never as a zero.
 */
import { add, compare, dec, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec, Draft, Holding, MarketId, Time } from '../../plug';
import type { Gap, Place, Stuck, StuckPart, Where } from '../../plug/money';
import { has, type Answer } from '../store';
import { calledHere } from './past';

export interface Coin {
  readonly asset: string;
  readonly amount: Dec;
  /** Known by its contract, or by the exchange that holds it. A name alone is no proof: anybody can call a coin "USDC". */
  readonly sure: boolean;
}
/** What the exchange keeps a part of the dollars back for. */
export interface Kept {
  readonly id: string;
  readonly words: string;
  readonly market: MarketId;
  readonly amount: Dec;
  readonly free: { readonly words: string; readonly draft: Draft };
}
export interface Trading {
  readonly coins: readonly Coin[];
  /** Value only. These futures accounts can never supply dollars for a main account withdrawal. Null means the set is incomplete. */
  readonly separate?: readonly Coin[] | null;
  /** What may leave today. Null: that couldn't be read. */
  readonly leaves: Dec | null;
  /** Of the dollars: those on the exchange's side for coins, where it keeps two sides apart. They buy coins, and leave only from the other side. */
  readonly forCoins?: Dec | undefined;
  /** Play money that can’t leave (`stays`). */
  readonly stays: boolean;
  /** What the exchange holds beside the account and we don't count. Null: whether there is any couldn't be read. */
  readonly apart: readonly { readonly asset: string; readonly amount: Dec }[] | null;
  /** What is lent out and owed at the exchange, which `coins` don't have: what was borrowed lies in them like the rest. Null: that couldn't be read. */
  readonly loans?: readonly { readonly asset: string; readonly lent: Dec; readonly owed: Dec }[] | null;
  readonly positions: readonly Kept[];
  readonly orders: readonly Kept[];
}
export interface Network {
  readonly chainId: number;
  readonly name: string;
  readonly coins: Answer<readonly Coin[]>;
  /** Coins that were asked for there and not answered. */
  readonly unread: readonly string[];
  /** Its own coin, which pays for every move there. */
  readonly gas: string | null;
  /** Play money lies on a test network, whose name tells nobody anything. */
  readonly play?: boolean;
}
export interface Spending {
  readonly label: string;
  readonly coins: readonly Coin[];
  /** What may leave, coin by coin. Null: that couldn't be read. */
  readonly leaves: readonly Coin[] | null;
  /** Nothing leads out of it from here, whatever the partner would let go. */
  readonly stays?: boolean;
}
/** Money between two of the person's own places: it left one and hasn't reached the other. */
export interface Between {
  readonly id: string;
  readonly to: Where;
  readonly asset: string;
  readonly amount: Dec;
}
export interface Seen {
  readonly address: string;
  /** Who keeps the trading account, by name. Null: the exchange hasn't said it yet. */
  readonly exchange: string | null;
  readonly trading: Answer<Trading>;
  readonly wallet: readonly Network[];
  /** Null: there is no such account. */
  readonly spending: Answer<Spending> | null;
  readonly between: Answer<readonly Between[]> & { readonly flying?: readonly string[] };
  readonly price: (asset: string, where: Where) => Dec | null;
  readonly change: (asset: string, where: Where) => Dec | null;
  readonly name: (asset: string) => string | null;
  /** The trading account is a copy of somebody's, so it is everything by itself (`copied.ts`). */
  readonly copied?: boolean;
}
export interface Have {
  /** What is at hand, and what is on its way. */
  readonly holdings: readonly Holding[];
  /** What is lent out of each coin at the exchange, and in a row of its own below zero what is owed of it. */
  readonly loans?: readonly Holding[];
  /** The sum of every holding and loan that has a value and isn't `aside`. Null: nobody knows, because nothing could be read, or a place couldn't be and the others hold nothing. */
  readonly everything: Dec | null;
  readonly places: readonly Place[];
  readonly gaps: readonly Gap[];
  /** The moves between two places that the new one doesn't show yet, by the id of each. */
  readonly flying: readonly string[];
  readonly copied: boolean;
  /**
   * The places behind these gaps had answered and don't now. In the rows, and so in `everything`, stands what they said. The sum to show is the last
   * whole one, of this time.
   */
  readonly stands?: { readonly since: Time; readonly everything: Dec | null; readonly without: readonly string[] };
}

/**
 * Trading has answered nobody since the page began, so its rows aren't in the list. The sum of everything is the last whole one then, and a list or
 * a share that is drawn beside it has to be the last whole one too.
 */
export const lacksTrading = ({ gaps, stands }: Pick<Have, 'gaps' | 'stands'>): boolean =>
  gaps.some((one) => one.id === 'trading') && !stands?.without.includes('trading');
/**
 * A place that counts couldn't be read, so `everything` is less than they have. The screen names the gap beside it. Kept for the next visit it would
 * stand there without the gap, as all they have.
 */
export const lacksPlace = ({ gaps }: Pick<Have, 'gaps'>): boolean =>
  gaps.some((one) => !one.aside && /^(trading|spending|between)$|^wallet-/.test(one.id));

const positive = (value: Dec): boolean => (dec(value) ?? ZERO) !== ZERO;
const least = (a: Scaled, b: Scaled): Scaled => (compare(a, b) < 0 ? a : b);
const NAMES: Record<Where, string> = { trading: 'Trading', wallet: 'Your wallet', spending: 'Spending' };

/** One line for each coin in a place, whatever network it lies on. A coin we only know by name stands apart and has no price. */
function together(coins: readonly Coin[]): Coin[] {
  const sums = new Map<string, { asset: string; sure: boolean; amount: Scaled }>();
  for (const { asset, sure, amount } of coins) {
    const key = `${sure}:${asset}`;
    const was = sums.get(key);
    sums.set(key, { asset, sure, amount: add(was?.amount ?? ZERO, dec(amount) ?? ZERO) });
  }
  return [...sums.values()].filter((one) => one.amount !== ZERO).map((one) => ({ ...one, amount: str(one.amount) }));
}

/** The things behind an amount, made to add up to it: what they don't explain is a line of its own. */
function parts(amount: Scaled, of: readonly Kept[], rest: string): StuckPart[] {
  let left = amount;
  const out: StuckPart[] = [];
  for (const one of [...of].sort((a, b) => compare(dec(b.amount) ?? ZERO, dec(a.amount) ?? ZERO))) {
    const own = least(left, dec(one.amount) ?? ZERO);
    if (own <= ZERO) continue;
    out.push({ ...one, amount: str(own) });
    left = sub(left, own);
  }
  if (left > ZERO) out.push({ id: 'rest', words: rest, market: null, amount: str(left), free: null });
  return out;
}

export function haveOf(seen: Seen, now: number): Have {
  const gaps: Gap[] = [];
  const holdings: Holding[] = [];
  const loans: Holding[] = [];
  const copied = seen.copied === true;
  /** Beside a copy lies all that isn't in it yet, also what is on its way there. */
  const aside = (where: Where | null, onItsWay = false): { aside?: true } =>
    copied && (where !== 'trading' || onItsWay) ? { aside: true } : {};
  const gap = (
    id: string,
    where: Where | null,
    words: string,
    asset: string | null = null,
    amount: Dec | null = null,
    coins?: readonly string[],
  ) =>
    // two networks without a name are one sentence
    void (
      gaps.some((one) => one.where === where && one.words === words) ||
      gaps.push({ id, where, words, asset, amount, since: now, ...(coins ? { coins } : {}), ...aside(where) })
    );

  const worth = (where: Where, { asset, amount, sure }: Coin): { price: Dec | null; value: Scaled | null } => {
    const price = sure ? seen.price(asset, where) : null;
    const [many, each] = [dec(amount), dec(price)];
    return { price, value: many === null || each === null ? null : times(many, each) };
  };
  /** Writes down the coins of one place and says what they are worth together. */
  const lies = (where: Where, coins: readonly Coin[], onItsWay = false): { asset: string; value: Scaled }[] =>
    together(coins).flatMap((coin) => {
      const { amount, sure } = coin;
      const asset = calledHere(coin.asset, sure);
      const { price, value } = worth(where, coin);
      holdings.push({
        asset,
        name: sure ? seen.name(asset) : null,
        amount,
        price,
        value: value === null ? null : str(value),
        change24h: sure ? seen.change(asset, where) : null,
        where,
        ...(onItsWay ? { onItsWay } : {}),
        ...aside(where, onItsWay),
      });
      const words =
        asset === coin.asset
          ? `${amount} ${asset} has no price`
          : `The ${amount} ${coin.asset} in your wallet are another coin with the same name, so they don’t count as dollars`;
      if (value === null) gap(`price-${where}-${asset}${sure ? '' : '-unsure'}`, where, words, asset, amount);
      return value === null ? [] : [{ asset, value }];
    });
  const total = (rows: readonly { value: Scaled }[]) => sumOf(rows.map((one) => one.value));
  /** Writes down what is lent out, or what is owed, as an amount below zero. */
  const beside = (what: 'lent' | 'owed', all: NonNullable<Trading['loans']>): readonly Holding[] => {
    const rows = all.flatMap((one): Holding[] => {
      const amount = dec(one[what]) ?? ZERO;
      if (amount === ZERO) return [];
      const { asset } = one;
      const coin: Coin = { asset, amount: str(what === 'owed' ? -amount : amount), sure: true };
      const { price, value } = worth('trading', coin);
      if (value === null)
        gap(
          `price-trading-${asset}-${what}`,
          'trading',
          `${str(amount)} ${asset} you ${what === 'owed' ? 'owe' : 'lend out'} has no price`,
          asset,
          coin.amount,
        );
      return [
        {
          asset,
          name: seen.name(asset),
          amount: coin.amount,
          price,
          value: value === null ? null : str(value),
          change24h: seen.change(asset, 'trading'),
          where: 'trading',
        },
      ];
    });
    loans.push(...rows);
    return rows;
  };
  const worthOf = (rows: readonly Holding[]) => sumOf(rows.map((one) => dec(one.value) ?? ZERO));

  const places: Place[] = [];
  const place = (
    where: Where,
    keptBy: string,
    address: string | null,
    value: Scaled,
    stuck: readonly Stuck[],
    read: Place['read'],
    at: number,
  ) => {
    const shown = stuck.filter((one) => positive(one.amount));
    const held = sumOf(shown.map((one) => dec(one.amount) ?? ZERO));
    const mayLeave = str(sub(value, held));
    places.push({ where, name: NAMES[where], keptBy, address, value: str(value), mayLeave, stuck: shown, read, at, ...aside(where) });
  };
  const UNSAID = 'We couldn’t read what may leave';

  // ---- the trading account
  // a stand-in would be another name a moment later, and who keeps somebody's money never changes
  const keeper = seen.exchange ?? '';
  let incomplete = false;
  if (has(seen.trading)) {
    const { value: own, at, late } = seen.trading;
    const separate = own.separate ?? [];
    const rows = lies('trading', [...own.coins, ...separate]);
    if (own.separate === null) gap('dex-equity', 'trading', 'Your separate futures balances couldn’t be valued');
    incomplete = own.separate === null || separate.some((one) => seen.price(one.asset, 'trading') === null);
    // Keep the original withdrawal cap even if another futures account owes more than this one holds.
    const apart = sumOf(separate.filter((one) => seen.price(one.asset, 'trading') === '1').map((one) => dec(one.amount)!));
    const dollars = sub(total(rows.filter((one) => seen.price(one.asset, 'trading') === '1')), apart);
    const coins = rows.filter((one) => seen.price(one.asset, 'trading') !== '1');
    const leaves = dec(own.leaves);
    if (own.loans === null) gap('loans', 'trading', 'What you lend out and owe at the exchange couldn’t be read');
    const lent = beside('lent', own.loans ?? []);
    const owed = beside('owed', own.loans ?? []);
    // without that answer borrowed dollars would count as their own, and without its price a debt would be left out
    incomplete ||= own.loans === null || owed.some((one) => one.value === null);
    const stuck: Stuck[] = [
      {
        why: 'coins',
        words: 'In coins. Only dollars can leave the trading account',
        amount: str(total(coins)),
        until: null,
        parts: coins.map(({ asset, value }) => ({ id: asset, words: asset, market: null, amount: str(value), free: null })),
      },
    ];
    if (apart !== ZERO) stuck.push({ why: 'other', words: 'In separate futures accounts', amount: str(apart), until: null });
    for (const [why, words, of] of [
      ['lent', 'Lent out at the exchange', lent],
      ['owed', 'Borrowed from the exchange', owed],
    ] as const)
      stuck.push({
        why,
        words,
        amount: str(worthOf(of)),
        until: null,
        parts: of.flatMap(({ asset, amount, value }) =>
          value === null
            ? []
            : [{ id: `${why}-${asset}`, words: `${amount.replace('-', '')} ${asset}`, market: null, amount: value, free: null }],
        ),
      });
    const may = leaves === null ? ZERO : least(leaves, dollars);
    // dollars below zero are a debt: they count in the value, and nothing can leave
    let left = sub(dollars, may > ZERO ? may : ZERO);
    const hold = (why: Stuck['why'], words: string, amount: Scaled, list?: StuckPart[]) => {
      if (amount === ZERO) return;
      stuck.push({ why, words, amount: str(amount), until: null, ...(list && list.length > 0 ? { parts: list } : {}) });
      left = sub(left, amount);
    };
    const aside = least(left, dec(own.forCoins ?? '0') ?? ZERO);
    if (!own.stays && leaves !== null && aside > ZERO)
      hold('other', 'On the side for coins: it buys coins, and can’t leave from there', aside);
    if (own.stays) hold('other', 'It isn’t real money, so it stays in INTAFACED', left);
    else if (leaves === null) {
      hold('check', UNSAID, left);
      gap('leaves-trading', 'trading', 'What may leave your trading account couldn’t be read');
    } else {
      const sum = (of: readonly Kept[]) => sumOf(of.map((one) => dec(one.amount) ?? ZERO));
      if (left > ZERO) {
        const behind = least(left, sum(own.positions));
        hold('positions', 'Behind your open positions', behind, parts(behind, own.positions, 'The rest'));
        const waits = least(left, sum(own.orders));
        hold('orders', 'Behind your open orders', waits, parts(waits, own.orders, 'The rest'));
      }
      hold('other', left < ZERO ? 'You owe it to the exchange' : 'The exchange keeps it back', left);
    }
    if (own.apart === null) gap('vaults', 'trading', 'Whether you have money in a vault couldn’t be read');
    for (const { asset, amount } of own.apart ?? [])
      gap(`vault-${asset}`, 'trading', `${amount} ${asset} in vaults at the exchange isn’t counted`, asset, amount);
    place(
      'trading',
      keeper,
      seen.address,
      sumOf([total(rows), worthOf(lent), worthOf(owed)]),
      stuck,
      incomplete ? 'unknown' : late ? 'old' : 'known',
      at,
    );
  } else {
    if (seen.trading.missing === 'unread') gap('trading', 'trading', 'Your trading account couldn’t be read');
    place('trading', keeper, seen.address, ZERO, [], 'unknown', now);
  }

  // ---- the wallet, on every network it uses
  const read = seen.wallet.filter((one) => has(one.coins));
  for (const one of seen.wallet) {
    const [on, there] = one.play ? ['', 'in your wallet'] : [` on ${one.name}`, `on ${one.name}`];
    if (!has(one.coins)) gap(`wallet-${one.name}`, 'wallet', `Your wallet${on} couldn’t be read`);
    if (one.unread.length > 2)
      gap(`wallet-${one.name}-coins`, 'wallet', `${one.unread.length} coins ${there} couldn’t be read`, null, null, one.unread);
    else for (const coin of one.unread) gap(`wallet-${one.name}-${coin}`, 'wallet', `${coin} ${there} couldn’t be read`, coin);
  }
  const lying = read.flatMap((one) => (has(one.coins) ? one.coins.value : []));
  const inWallet = total(lies('wallet', lying));
  // a coin can't leave a network where nothing pays for the move
  const dry = read.flatMap((one): StuckPart[] => {
    const coins = has(one.coins) ? one.coins.value : [];
    if (
      one.gas === null ||
      one.unread.includes(one.gas) ||
      coins.some((coin) => coin.sure && coin.asset === one.gas && positive(coin.amount))
    )
      return [];
    const value = sumOf(coins.map((coin) => worth('wallet', coin).value ?? ZERO));
    return value > ZERO
      ? [
          {
            id: `gas-${one.name}`,
            words: `You need ${one.gas} on ${one.name} for the network’s fee`,
            market: null,
            amount: str(value),
            free: null,
          },
        ]
      : [];
  });
  const stays = sumOf(dry.map((one) => dec(one.amount) ?? ZERO));
  const ages = read.flatMap((one) => (has(one.coins) ? [one.coins.at] : []));
  // a network that answers for itself and not for a coin on it says nothing about that coin: what was read is then no empty wallet
  const silent = seen.wallet.some((one) => !has(one.coins) || one.unread.length > 0);
  place(
    'wallet',
    'Only you',
    seen.address,
    inWallet,
    [{ why: 'other', words: 'Waiting for the network’s fee', amount: str(stays), until: null, parts: dry }],
    read.length === 0 || (silent && inWallet === ZERO) ? 'unknown' : read.some((one) => has(one.coins) && one.coins.late) ? 'old' : 'known',
    ages.length > 0 ? Math.min(...ages) : now,
  );

  // ---- Spending, where there is one
  if (seen.spending) {
    if (has(seen.spending)) {
      const { value: own, at, late } = seen.spending;
      const value = total(lies('spending', own.coins));
      const leaves = own.leaves && least(value, sumOf(own.leaves.map((coin) => worth('spending', coin).value ?? ZERO)));
      if (leaves === null && !own.stays) gap('leaves-spending', 'spending', 'What may leave Spending couldn’t be read');
      const stuck: Stuck = own.stays
        ? { why: 'other', words: 'In Spending. It can’t be moved from here', amount: str(value), until: null }
        : leaves === null
          ? { why: 'check', words: UNSAID, amount: str(value), until: null }
          : { why: 'other', words: `${own.label} keeps it back`, amount: str(sub(value, leaves)), until: null };
      place('spending', own.label, null, value, [stuck], late ? 'old' : 'known', at);
    } else {
      if (seen.spending.missing === 'unread') gap('spending', 'spending', 'Spending couldn’t be read');
      place('spending', '', null, ZERO, [], 'unknown', now);
    }
  }

  // ---- on its way between two of them
  if (has(seen.between))
    for (const to of ['trading', 'wallet', 'spending'] as const)
      lies(
        to,
        seen.between.value.filter((one) => one.to === to).map(({ asset, amount }) => ({ asset, amount, sure: true })),
        true,
      );
  else if (seen.between.missing === 'unread') gap('between', null, 'What is on its way between your places couldn’t be read');

  const [counted, from] = [[...holdings, ...loans].filter((one) => !one.aside), places.filter((one) => !one.aside)];
  const sum = sumOf(counted.flatMap((one) => dec(one.value) ?? []));
  // "$0.00" beside a place that nobody could read looks like money that is gone
  const nobody = from.every((one) => one.read === 'unknown') || (sum === ZERO && from.some((one) => one.read === 'unknown'));
  return {
    holdings,
    ...(loans.length > 0 ? { loans } : {}),
    places,
    gaps,
    flying: seen.between.flying ?? [],
    copied,
    everything: incomplete || nobody ? null : str(sum),
  };
}
