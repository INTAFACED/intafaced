/**
 * Everything a person has, added up in one place: what lies in the trading account, in their wallet, in Spending, in protected money and with the ideas
 * that trade by themselves, and what is on its way between those. A part that couldn't be read, or a coin without a price, is left out of the total by name (`gaps`), never as a zero.
 */
import { add, compare, dec, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import { centsDown } from '../../base/cents.ts';
import { lacks } from '../../base/total';
import { dayDate } from '../../../shared/time';
import type { Dec, Draft, Holding, MarketId, Time } from '../../plug';
import type { Because, Gap, Place, Stuck, StuckPart, Where } from '../../plug/money';
import { has, type Answer } from '../store';
import { calledHere } from './past';
import type { InIdeas } from './ideas';
import { HAD_NONE } from './place-memory';
import type { InOrders } from './orders-wallet';
import type { InProtected } from './protected';
import type { InSavings } from './savings';

/** What the exchange keeps beyond the margin of each trade and order. */
export const HELD_BACK = 'Held back by the exchange';
/** Why nobody can say what in the trading account is theirs, although it was read. */
export const LENDING_UNREAD = 'Your lent and borrowed amounts there are unknown right now';
/** Only what the words of the gap don't say already. */
const noneBefore = (why: string): string | undefined => (why === HAD_NONE ? why : undefined);

export interface Coin {
  readonly asset: string;
  readonly amount: Dec;
  /** Known by its contract, or by the exchange that holds it. A name alone is no proof: anybody can call a coin "USDC". */
  readonly sure: boolean;
  /** Its contract, where it lies in a wallet. Null: the network's own coin. */
  readonly token?: string | null;
  /** What one of it counts, where whoever keeps it says so. Left out: its market says it. */
  readonly each?: Dec;
  /** What of it can be sold where it lies (`Holding.free`). Left out: nothing that was said, and in no sum. */
  readonly free?: Dec;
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
  /** Of the dollars: those borrowed on coins that lie there too. They can be spent, and are no money of theirs. */
  readonly owed?: Dec | undefined;
  /** Other coins that are owed there. */
  readonly owes?: readonly Coin[];
  /** What the exchange lent on for them. It is theirs, and lies there only once they take it back. */
  readonly lent?: readonly Coin[];
  /** What of the dollars is interest on what is lent or owed, which no list tells before it is paid. Below zero: it costs them. */
  readonly interest?: Dec;
  /** Play money that can’t leave (`stays`). */
  readonly stays: boolean;
  /** What the exchange holds beside the account and we don't count. Null: whether there is any couldn't be read. */
  readonly apart: readonly { readonly asset: string; readonly amount: Dec }[] | null;
  readonly positions: readonly Kept[];
  readonly orders: readonly Kept[];
  /** Why less may leave than lies free, where the exchange says it. */
  readonly because?: readonly Because[];
}
export interface Network {
  /** Block at which all the listed wallet balances were read. */
  readonly block?: number;
  readonly chainId: number;
  readonly name: string;
  readonly coins: Answer<readonly Coin[]>;
  /** Coins that were asked for there and not answered. */
  readonly unread: readonly string[];
  /** Its own coin, which pays for every move there. */
  readonly gas: string | null;
  /** The dollars there that our service moves for this wallet, by their contract: they need none of that coin. */
  readonly byUs?: string;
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
  /** What of the coins the person set aside for a bill, or paid with by card before the shop collected it. No partner keeps that back. */
  readonly aside?: readonly Aside[];
  readonly day?: Place['day'];
}
export interface Aside {
  readonly id: string;
  readonly for: 'bills' | 'card';
  /** Of a bill, where its own name and day are known. */
  readonly bill?: { readonly name: string; readonly due: Time };
  readonly coin: Coin;
}
/** Money between two of the person's own places: it left one and hasn't reached the other. */
export interface Between {
  readonly id: string;
  readonly from?: Where;
  readonly to: Where;
  readonly asset: string;
  readonly amount: Dec;
}
export interface Seen {
  readonly address: string;
  /** Who keeps the trading account, by name. Empty: the practice exchange, which is no name to a person. Null: the exchange hasn't said it yet. */
  readonly exchange: string | null;
  /** Money leaves that account, and only with a signature of their own wallet. */
  readonly yours?: boolean | undefined;
  readonly trading: Answer<Trading>;
  readonly wallet: readonly Network[];
  /** Null: there is no such account. */
  readonly spending: Answer<Spending> | null;
  /** Dollars of theirs that earn and come back when they pay. Null or left out: there are none. */
  readonly savings?: Answer<InSavings> | null;
  /** Money behind two keys, at an address of its own. Null or left out: there is none. */
  readonly protected?: Answer<InProtected> | null;
  /** With the ideas that trade by themselves, in accounts of their own at the exchange. Null or left out: nothing. */
  readonly ideas?: Answer<InIdeas> | null;
  /** In their wallet, on a network of its own where orders from it trade. Null or left out: nothing that isn't counted in the wallet. */
  readonly orders?: Answer<InOrders> | null;
  readonly between: Answer<readonly Between[]> & {
    readonly flying?: readonly string[];
    readonly landed?: readonly string[];
    readonly unknown?: readonly Between[];
  };
  readonly price: (asset: string, where: Where) => Dec | null;
  readonly change: (asset: string, where: Where) => Dec | null;
  readonly name: (asset: string) => string | null;
  /** The trading account is a copy of somebody's, so it is everything by itself (`copied.ts`). */
  readonly copied?: boolean;
  /** For some time now one of them has a transfer that the other doesn't agree about: each place says what it holds, and nobody knows the sum. */
  readonly undecided?: true;
}
export interface Have {
  readonly holdings: readonly Holding[];
  /** The sum of every holding that has a value and isn't `aside`. Null: nobody knows, because nothing could be read, or a place couldn't be and the others hold nothing. */
  readonly everything: Dec | null;
  readonly places: readonly Place[];
  readonly gaps: readonly Gap[];
  /** The moves between two places that the new one doesn't show yet, by the id of each. */
  readonly flying: readonly string[];
  /** Those whose list is behind: it says that they are on their way, and the money lies in one of their two places already. Left out: none. */
  readonly landed?: readonly string[];
  /** Out of the savings and in the wallet, which was last read before that: it is among what is on its way, and can be paid with. Left out: nothing is. */
  readonly refill?: Dec;
  readonly copied: boolean;
  /** Nobody can tell yet where a transfer lies, so there is no sum of now (`Seen.undecided`). */
  readonly undecided?: true;
  /** Of the dollars in trading: those that are lent out, less those that are owed. The exchange's own worth of the account has neither. Left out: none. */
  readonly beside?: Dec;
  /** Of the dollars in trading: the interest that no list of moves tells yet (`Trading.interest`). Left out: none. */
  readonly interest?: Dec;
  /**
   * The places behind these gaps had answered and don't now. In the rows, and so in `everything`, stands what they said. The sum to show is the last
   * one from before, of this time. `part`: a place was missing in it already, so it is less than they had.
   */
  readonly stands?: { readonly since: Time; readonly everything: Dec | null; readonly without: readonly string[]; readonly part?: true };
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
export const lacksPlace = ({ gaps }: Pick<Have, 'gaps'>): boolean => gaps.some((one) => !one.aside && lacks(one.id));

const positive = (value: Dec): boolean => (dec(value) ?? ZERO) !== ZERO;
const least = (a: Scaled, b: Scaled): Scaled => (compare(a, b) < 0 ? a : b);
const NAMES: Record<Where, string> = {
  trading: 'Trading',
  wallet: 'Your wallet',
  spending: 'Spending',
  savings: 'Savings',
  protected: 'Protected money',
  ideas: 'Ideas and copies',
  orders: 'Wallet for orders',
};

/** Who keeps what is protected: nobody else can move it. */
const KEYS = 'Your two keys';

/** One line for each coin in a place, whatever network it lies on. A coin we only know by name stands apart and has no price. */
function together(coins: readonly Coin[]): Coin[] {
  const sums = new Map<string, Omit<Coin, 'amount'> & { amount: Scaled }>();
  for (const { amount, ...one } of coins) {
    const key = `${one.sure}:${one.asset}`;
    const was = sums.get(key);
    // What is lent or owed beside it says nothing of what is free, and takes nothing from it.
    const free = one.free ?? was?.free;
    sums.set(key, { ...one, ...(free === undefined ? {} : { free }), amount: add(was?.amount ?? ZERO, dec(amount) ?? ZERO) });
  }
  return [...sums.values()].filter((one) => one.amount !== ZERO).map((one) => ({ ...one, amount: str(one.amount) }));
}

/** The things behind an amount, made to add up to it: what they don't explain is a line of its own. */
function parts(amount: Scaled, of: readonly Kept[], rest: string): StuckPart[] {
  let left = amount;
  const out: StuckPart[] = [];
  if (left <= ZERO) return out;
  const ranked = of.map((one) => ({ one, value: dec(one.amount) ?? ZERO }));
  ranked.sort((a, b) => compare(b.value, a.value));
  for (const { one, value } of ranked) {
    if (left === ZERO) break;
    const own = least(left, value);
    if (own <= ZERO) continue;
    out.push({ ...one, amount: str(own) });
    left = sub(left, own);
  }
  if (left > ZERO) out.push({ id: 'rest', words: rest, market: null, amount: str(left), free: null });
  return out;
}

/**
 * What a place keeps back, told apart: what the person set aside for a bill or paid with by card, by its own name, and only the rest as its keeper's.
 * Together they stay what is kept back, also in the moment when one of the two answers is newer than the other.
 */
function setAside(all: readonly Aside[], kept: Stuck, worth: (coin: Coin) => Scaled | null): Stuck[] {
  let unnamed = dec(kept.amount) ?? ZERO;
  const words = ({ bill }: Aside): string => (bill ? `${bill.name}, due ${dayDate(bill.due)}` : 'a bill');
  const due = ({ bill }: Aside): number => bill?.due ?? 9e15;
  const told = (['bills', 'card'] as const).flatMap((why): Stuck[] => {
    const parts: StuckPart[] = [];
    const its = all.filter((one) => one.for === why).sort((a, b) => due(a) - due(b));
    for (const one of its) {
      const amount = least(worth(one.coin) ?? ZERO, unnamed);
      if (amount <= ZERO) continue;
      unnamed = sub(unnamed, amount);
      parts.push({ id: one.id, words: words(one), market: null, amount: str(amount), free: null });
    }
    const [first, second] = parts;
    const bill = its.find(({ id }) => id === first?.id)?.bill;
    return first
      ? [
          {
            why,
            words: why === 'card' ? 'Held for card purchases' : `Set aside for ${second ? `${parts.length} bills` : first.words}`,
            amount: str(sumOf(parts.map(({ amount }) => dec(amount)!))),
            until: null,
            ...(bill ? { bill } : {}),
            ...(why === 'bills' && second ? { parts } : {}),
          },
        ]
      : [];
  });
  return [...told, { ...kept, amount: str(unnamed) }];
}

export function haveOf(seen: Seen, now: number): Have {
  const gaps: Gap[] = [];
  const holdings: Holding[] = [];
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
    why?: string,
  ) =>
    // two networks without a name are one sentence
    void (
      gaps.some((one) => one.where === where && one.words === words) ||
      gaps.push({ id, where, words, asset, amount, since: now, ...(coins ? { coins } : {}), ...(why ? { why } : {}), ...aside(where) })
    );

  const worth = (where: Where, { asset, amount, sure, each }: Coin): { price: Dec | null; value: Scaled | null } => {
    const price = each ?? (sure ? seen.price(asset, where) : null);
    const [many, one] = [dec(amount), dec(price)];
    return { price, value: many === null || one === null ? null : times(many, one) };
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
        ...(coin.free === undefined ? {} : { free: coin.free }),
        ...(onItsWay ? { onItsWay } : {}),
        ...aside(where, onItsWay),
      });
      const words =
        asset === coin.asset
          ? `${amount} ${asset} has no price`
          : `The ${amount} ${coin.asset} in your wallet is a different token with the same name and doesn’t count as dollars`;
      if (value === null) gap(`price-${where}-${asset}${sure ? '' : '-unsure'}`, where, words, asset, amount);
      return value === null ? [] : [{ asset, value }];
    });
  const total = (rows: readonly { value: Scaled }[]) => sumOf(rows.map((one) => one.value));

  const places: Place[] = [];
  const place = (
    where: Where,
    keptBy: string,
    address: string | null,
    value: Scaled,
    stuck: readonly Stuck[],
    read: Place['read'],
    at: number,
    on?: readonly string[],
    because?: readonly Because[],
    day?: Place['day'],
  ) => {
    const shown = stuck.filter((one) => positive(one.amount));
    const held = sumOf(shown.map((one) => dec(one.amount) ?? ZERO));
    const mayLeave = str(sub(value, held));
    places.push({
      where,
      name: NAMES[where],
      keptBy,
      address,
      value: str(value),
      mayLeave,
      stuck: shown,
      read,
      at,
      ...(on ? { on } : {}),
      ...(because?.length ? { because } : {}),
      ...(day ? { day } : {}),
      ...(where === 'trading' && seen.yours ? { yours: true as const } : {}),
      ...aside(where),
    });
  };
  const UNSAID = 'Withdrawable amount unknown';

  // ---- the trading account
  // a stand-in would be another name a moment later, and who keeps somebody's money never changes
  const keeper = seen.exchange ?? '';
  let incomplete = false;
  let beside = ZERO;
  if (has(seen.trading)) {
    const { value: own, at, late } = seen.trading;
    const separate = own.separate ?? [];
    const owed = dec(own.owed ?? '0') ?? ZERO;
    // What is borrowed comes off the dollars it came in as, so no sum here takes it for money of theirs.
    const rows = lies('trading', [
      ...own.coins,
      ...separate,
      ...(owed === ZERO ? [] : [{ asset: 'USDC', amount: str(sub(ZERO, owed)), sure: true }]),
      ...(own.lent ?? []),
      ...(own.owes ?? []).map((one) => ({ ...one, amount: str(sub(ZERO, dec(one.amount) ?? ZERO)) })),
    ]);
    if (owed !== ZERO) {
      const loan = { borrowed: { amount: str(owed), cents: str(sub(ZERO, centsDown(sub(ZERO, owed)))) } };
      const at = holdings.findIndex((one) => one.where === 'trading' && one.asset === 'USDC' && !one.onItsWay);
      // As much borrowed as lies there comes to nothing, and is still both dollars and a debt.
      if (at < 0)
        holdings.push({
          asset: 'USDC',
          name: seen.name('USDC'),
          amount: '0',
          price: '1',
          value: '0',
          change24h: seen.change('USDC', 'trading'),
          where: 'trading',
          ...loan,
        });
      else holdings[at] = { ...holdings[at]!, ...loan };
    }
    if (own.separate === null) gap('dex-equity', 'trading', 'Your separate futures balances couldn’t be valued');
    // A coin without a price is missing from the sum by name. A debt without one would make the sum larger than what they have.
    incomplete = own.separate === null || [...separate, ...(own.owes ?? [])].some((one) => seen.price(one.asset, 'trading') === null);
    // Keep the original withdrawal cap even if another futures account owes more than this one holds.
    const apart = sumOf(separate.filter((one) => seen.price(one.asset, 'trading') === '1').map((one) => dec(one.amount)!));
    const lent = sumOf((own.lent ?? []).filter((one) => seen.price(one.asset, 'trading') === '1').map((one) => dec(one.amount)!));
    const dollars = add(sub(total(rows.filter((one) => seen.price(one.asset, 'trading') === '1')), add(apart, lent)), owed);
    beside = sub(lent, owed);
    const others = rows.filter((one) => seen.price(one.asset, 'trading') !== '1');
    // A coin of which more is owed than lies there is a debt like the dollars that are owed, and no coin of theirs.
    const coins = others.filter((one) => one.value >= ZERO);
    const debt = sub(total(others.filter((one) => one.value < ZERO)), owed);
    const leaves = dec(own.leaves);
    const stuck: Stuck[] = [
      {
        why: 'coins',
        words: 'In coins. Only dollars can be withdrawn',
        amount: str(total(coins)),
        until: null,
        parts: coins.map(({ asset, value }) => ({ id: asset, words: asset, market: null, amount: str(value), free: null })),
      },
    ];
    if (debt !== ZERO)
      stuck.push({
        why: 'loan',
        words: debt === sub(ZERO, owed) ? 'Borrowed on your coins' : 'Borrowed at the exchange',
        amount: str(debt),
        until: null,
      });
    if (lent !== ZERO) stuck.push({ why: 'lent', words: 'Lent out at the exchange', amount: str(lent), until: null });
    if (apart !== ZERO) stuck.push({ why: 'other', words: 'In separate futures accounts', amount: str(apart), until: null });
    const may = leaves === null ? ZERO : least(leaves, dollars);
    // dollars below zero are a debt: they count in the value, and nothing can leave
    let left = sub(dollars, may > ZERO ? may : ZERO);
    const hold = (why: Stuck['why'], words: string, amount: Scaled, list?: StuckPart[]) => {
      if (amount === ZERO) return;
      stuck.push({ why, words, amount: str(amount), until: null, ...(list && list.length > 0 ? { parts: list } : {}) });
      left = sub(left, amount);
    };
    const aside = least(left, dec(own.forCoins ?? '0') ?? ZERO);
    if (!own.stays && leaves !== null && aside > ZERO) hold('other', 'Balance for buying coins. Can’t be withdrawn from there', aside);
    if (own.stays) hold('other', 'Not real money. Can’t be withdrawn', left);
    else if (leaves === null) {
      hold('check', UNSAID, left);
      gap('leaves-trading', 'trading', 'Your withdrawable trading balance couldn’t be read');
    } else {
      const sum = (of: readonly Kept[]) => sumOf(of.map((one) => dec(one.amount) ?? ZERO));
      if (left > ZERO) {
        const behind = least(left, sum(own.positions));
        hold('positions', 'Behind your open positions', behind, parts(behind, own.positions, 'The rest'));
        const waits = least(left, sum(own.orders));
        hold('orders', 'Behind your open orders', waits, parts(waits, own.orders, 'The rest'));
      }
      hold('other', left < ZERO ? 'Owed to the exchange' : HELD_BACK, left);
    }
    if (own.apart === null) gap('vaults', 'trading', 'Your vault balance couldn’t be read');
    for (const { asset, amount } of own.apart ?? [])
      gap(`vault-${asset}`, 'trading', `${amount} ${asset} in vaults at the exchange isn’t counted`, asset, amount);
    place(
      'trading',
      keeper,
      seen.address,
      total(rows),
      stuck,
      incomplete ? 'unknown' : late ? 'old' : 'known',
      at,
      undefined,
      own.stays ? undefined : own.because,
    );
  } else {
    if (seen.trading.missing === 'unread')
      if (seen.trading.unconnected)
        gaps.push({
          id: 'trading',
          where: 'trading',
          words: 'This wallet isn’t connected for trading. Its trading account isn’t shown',
          asset: null,
          amount: null,
          since: now,
          unconnected: true,
        });
      else {
        const why = seen.trading.why === LENDING_UNREAD ? LENDING_UNREAD : undefined;
        gap('trading', 'trading', 'Your trading account couldn’t be read', null, null, undefined, why);
      }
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
    const coins = (has(one.coins) ? one.coins.value : []).filter((coin) => !coin.token || coin.token.toLowerCase() !== one.byUs);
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
            words: `Needs ${one.gas} on ${one.name} for the network fee`,
            market: null,
            amount: str(value),
            free: null,
            lacks: {
              coin: one.gas,
              network: one.name,
              chainId: one.chainId,
              dollars: str(sumOf(coins.filter((coin) => coin.sure && coin.asset === 'USDC').map((coin) => dec(coin.amount) ?? ZERO))),
            },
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
    seen.wallet.map((one) => one.name),
  );

  // ---- Spending, where there is one
  if (seen.spending) {
    if (has(seen.spending)) {
      const { value: own, at, late } = seen.spending;
      const value = total(lies('spending', own.coins));
      const leaves = own.leaves && least(value, sumOf(own.leaves.map((coin) => worth('spending', coin).value ?? ZERO)));
      if (leaves === null && !own.stays) gap('leaves-spending', 'spending', 'Your withdrawable Spending balance couldn’t be read');
      const stuck: Stuck = own.stays
        ? { why: 'other', words: 'In Spending. It can’t be moved from here', amount: str(value), until: null }
        : leaves === null
          ? { why: 'check', words: UNSAID, amount: str(value), until: null }
          : { why: 'other', words: `${own.label} keeps it back`, amount: str(sub(value, leaves)), until: null };
      place(
        'spending',
        own.label,
        null,
        value,
        stuck.why === 'other' && !own.stays ? setAside(own.aside ?? [], stuck, (coin) => worth('spending', coin).value) : [stuck],
        late ? 'old' : 'known',
        at,
        undefined,
        undefined,
        own.day,
      );
    } else {
      if (seen.spending.missing === 'unread') gap('spending', 'spending', 'Spending couldn’t be read');
      place('spending', '', null, ZERO, [], 'unknown', now);
    }
  }

  // ---- dollars that earn until they are needed
  if (seen.savings) {
    if (has(seen.savings)) {
      const { value: own, at, late } = seen.savings;
      const value = total(lies('savings', [{ asset: 'USDC', amount: own.worth, sure: true }]));
      const stuck: Stuck = {
        why: 'other',
        words: 'Withdraw it on its own page. Payments use it automatically',
        amount: str(value),
        until: null,
      };
      place('savings', 'Only you', null, value, [stuck], late ? 'old' : 'known', at);
    } else {
      if (seen.savings.missing === 'unread') gap('savings', 'savings', 'Your savings couldn’t be read', 'USDC');
      // Nobody could say whether something lies there at all, so who keeps it isn't said either.
      place('savings', '', null, ZERO, [], 'unknown', now);
    }
  }

  // ---- behind two keys, at an address of its own
  if (seen.protected) {
    if (has(seen.protected)) {
      const { value: own, at, late } = seen.protected;
      const value = total(lies('protected', own.coins));
      for (const coin of own.unread) gap(`protected-${coin}`, 'protected', `Your protected ${coin} balance couldn’t be read`, coin);
      if (own.unproven.length > 0)
        gap('unproven', 'protected', 'The protected account you named isn’t counted until one of your keys opens it');
      const stuck: Stuck = { why: 'other', words: 'Withdraw it on its own page', amount: str(value), until: null };
      const [only, second] = own.at;
      if (only !== undefined) place('protected', KEYS, second === undefined ? only : null, value, [stuck], late ? 'old' : 'known', at);
    } else {
      if (seen.protected.missing === 'unread')
        gap('protected', 'protected', 'Your protected money couldn’t be read', null, null, undefined, noneBefore(seen.protected.why));
      place('protected', KEYS, null, ZERO, [], 'unknown', now);
    }
  }

  // ---- with the ideas that trade by themselves
  if (seen.ideas) {
    if (has(seen.ideas)) {
      const { value: own, at, late } = seen.ideas;
      const value = total(lies('ideas', [{ asset: 'USDC', amount: own.worth, sure: true }]));
      const stuck: Stuck = {
        why: 'other',
        words: 'In use by your ideas and copies. Withdraw it on their pages',
        amount: str(value),
        until: null,
      };
      if (value !== ZERO) place('ideas', keeper, null, value, [stuck], late ? 'old' : 'known', at);
    } else {
      if (seen.ideas.missing === 'unread')
        gap('ideas', 'ideas', 'The balance of your ideas and copies couldn’t be read', 'USDC', null, undefined, noneBefore(seen.ideas.why));
      place('ideas', keeper, null, ZERO, [], 'unknown', now);
    }
  }

  // ---- in the wallet, on the network of its own where orders from it trade
  if (seen.orders) {
    if (has(seen.orders)) {
      const { value: own, at, late } = seen.orders;
      const value = total(lies('orders', own.coins));
      for (const coin of own.unread)
        gap(`orders-${coin}`, 'orders', `The ${coin} balance of your wallet for orders couldn’t be read`, coin);
      const stuck: Stuck = { why: 'other', words: `On ${own.on}, for orders from your wallet`, amount: str(value), until: null };
      place('orders', 'Only you', own.address, value, [stuck], late ? 'old' : 'known', at, [own.on]);
    } else {
      if (seen.orders.missing === 'unread')
        gap('orders', 'orders', 'Your wallet for orders couldn’t be read', null, null, undefined, seen.orders.why);
      place('orders', 'Only you', null, ZERO, [], 'unknown', now);
    }
  }

  // ---- on its way between two of them
  if (has(seen.between))
    for (const to of ['trading', 'wallet', 'spending', 'savings', 'protected', 'ideas'] as const)
      lies(
        to,
        seen.between.value.filter((one) => one.to === to).map(({ asset, amount }) => ({ asset, amount, sure: true })),
        true,
      );
  const undecided = seen.undecided === true && !copied;
  if (undecided || (!has(seen.between) && seen.between.missing === 'unread'))
    gap('between', null, 'Pending transfers between your accounts couldn’t be read');
  for (const { asset, amount } of seen.between.unknown ?? [])
    gap('between', null, `The arrival of ${amount} ${asset} in your wallet couldn’t be read`, asset, amount);

  const [counted, from] = [holdings.filter((one) => !one.aside), places.filter((one) => !one.aside)];
  const sum = sumOf(counted.flatMap((one) => dec(one.value) ?? []));
  // "$0.00" beside a place that nobody could read looks like money that is gone
  const nobody = from.every((one) => one.read === 'unknown') || (sum === ZERO && from.some((one) => one.read === 'unknown'));
  const refill = has(seen.between)
    ? sumOf(seen.between.value.flatMap(({ from, to, amount }) => (from === 'savings' && to === 'wallet' ? (dec(amount) ?? []) : [])))
    : ZERO;
  return {
    holdings,
    places,
    gaps,
    flying: seen.between.flying ?? [],
    ...(seen.between.landed ? { landed: seen.between.landed } : {}),
    ...(refill > ZERO ? { refill: str(refill) } : {}),
    copied,
    ...(beside === ZERO ? {} : { beside: str(beside) }),
    ...(has(seen.trading) && seen.trading.value.interest ? { interest: seen.trading.value.interest } : {}),
    ...(undecided ? { undecided } : {}),
    everything: incomplete || nobody || undecided ? null : str(sum),
  };
}
