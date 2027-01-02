/**
 * Every move of a person's money, once: a transfer between two of their own places stands in the list of each, and is one move here.
 * What a move did is written in amounts, so that going back from today's balance through these moves gives the balance of an earlier day.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import type { VenueOwnMoves } from '@intafaced/contracts/protocol-venue-account';
import { add, dec, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import { cmp } from '../../base/dec.ts';
import { A_LINK, YOUR_LINK } from '../../base/pay-link-names';
import type { Dec, Event, MarketId, Time } from '../../plug';
import type { Move, Where } from '../../plug/money';
import type { VenueFill, VenueFundingPayment } from '../../../features/trade/venue-api';
import { settledOf } from '../fill-result';
import { perObject } from '../store';
import { calledHere, isDollar } from './past';
import type { IdeaMade, IdeaMoves } from './ideas';
import type { ProtectedMoves } from './protected';

export interface Leg {
  readonly where: Where;
  readonly asset: string;
  readonly amount: Scaled;
  /** The network took it for the transaction, from the wallet that sent it. It is a cost, and never a part of what was moved. */
  readonly gas?: true;
}
export interface Moved {
  /** The same id as in `plug.events`. */
  readonly id: string;
  readonly at: Time;
  /**
   * `own`: between the person's own places. `apart`: to or from a sub-account, a vault, their stake or a loan, which is counted in no total.
   * `perp`: a futures trade or funding, whose result the exchange counts itself. `gas`: what a network took where nothing else moved: for a
   * transaction of the wallet such as one that failed, or for opening the account at the exchange.
   */
  readonly kind: 'in' | 'out' | 'own' | 'apart' | 'swap' | 'spot' | 'perp' | 'funding' | 'gas';
  readonly what: Event['what'];
  readonly state: Event['state'];
  readonly words: string;
  readonly more: string | null;
  readonly market: MarketId | null;
  readonly asset: string;
  readonly amount: Dec | null;
  readonly where: Where | null;
  /** What it added to and took from each place, its fee included. Empty for `perp` and `funding`, and for what never happened. */
  readonly legs: readonly Leg[];
  /** The network on which the wallet's part of it moved, where a list says it. */
  readonly on?: string;
  /** What it cost, above zero, and where that was taken. Below zero was given back. */
  readonly fee: Leg | null;
  /** What it cost isn't told. `never answered`: nobody knows either whether it left, and the exchange books nothing until it did. */
  readonly unsaid?: 'cost' | 'never answered';
  /** The wallet paid separately on the network. Its fee is missing, even when the amount delivered is known. */
  readonly networkFeeUnknown?: true;
  /** It left the wallet, and somebody else handed it in: the network took nothing from the wallet. */
  readonly handedIn?: true;
  /** A coin bought or sold: what arrived for it, a fee in the same asset paid. Left out: the exchange's row can't be read whole. */
  readonly arrives?: { readonly asset: string; readonly amount: Scaled };
  /** What a coin was traded for, in dollars: its worth at that moment, better than any candle knows it. */
  readonly each?: { readonly asset: string; readonly price: Scaled };
  /** What closing made before fees, and the funding. In dollars. */
  readonly closed: Scaled;
  readonly funding: Scaled;
  /** Of funding that the exchange tells as one sum for a day: the side that was held, and how many hours are in it. */
  readonly over?: Pick<VenueFundingPayment, 'side' | 'samples'>;
  /** A futures trade: how much was bought, below zero sold, and what that came to at its price. `before`: what was held until then, where the exchange says it. */
  readonly traded?: { readonly market: MarketId; readonly size: Scaled; readonly paid: Scaled; readonly before?: Scaled };
  /** The exchange closed it by force, as it says of the order itself. */
  readonly liquidation?: true;
  /** Where a move between their own places ends. */
  readonly to: Where | null;
  /** The other end when that is somebody else, or nobody knows who: their address. */
  readonly other: string | null;
  /** What the person calls them. */
  readonly name?: string;
  /** A practice credit from us, with no transfer on a network. */
  readonly grant?: true;
  /** The network's own coin that we put into the wallet, so that it can pay the network's fees. It came over the network, as any other. */
  readonly fromUs?: true;
  /** A wallet deposit can be known to have landed before the exchange lists the time of credit. */
  readonly creditedAt?: Time | null;
  /** Paid by name or over a link, or for their own key's fees: `other` is an address that nobody chose, and nobody is offered it to send to. */
  readonly between?: true;
  /** What it paid, out of the wallet: `Move.paid`. */
  readonly paid?: NonNullable<Move['paid']>;
  /** What whoever was paid got in their own money. Null: that isn't known. Left out: they got the very dollars that left. */
  readonly gets?: Move['bankDelivery'] | null;
  /** It left the wallet for good, and whoever was paid doesn't have it: `AtPartner`. The sums go by what left, so `state` is `done` all the same. */
  readonly partner?: AtPartner;
  /** It went to their own main key, which pays the network's fees with it. Still theirs, and counted in no total, as what is `apart`. */
  readonly toOwnKey?: true;
  /**
   * It went to another wallet of theirs, or came from one: theirs before and after, so it came in or went out in neither. Both wallets' lists have it under
   * this same name.
   */
  readonly crosses?: string;
  /** What it bought stands on a page of its own: its place after `/my/`, "passes/<number>". */
  readonly opens?: string;
  /** The row of the service that knows how far it is. */
  readonly row?: { readonly left: Left } | { readonly landing: Landing } | { readonly spending: Own } | { readonly spent: Move };
  readonly proof?: NonNullable<Move['proof']>;
  /** That it came out of their own wallet is what is likely (`walletTo`), and the wallet's list hasn't said so yet. No sum of what came in stands on it. */
  readonly likely?: true;
  /** It arrived in trading while another account of theirs stood there, so nothing of it is in the one that stands there now. */
  readonly elsewhere?: true;
  /** No list has it yet, and not every list that could is read. Nobody can say that it is still on its way. */
  readonly unread?: true;
  /** What an idea has open now: it counts, and nothing happened yet that a list could tell. */
  readonly open?: true;
  /** `apart`: what it went to or came from. */
  readonly beside?: Apart['with'];
}

type Known = { known: true; value: string } | { known: false };
export interface Arrived {
  readonly arrivalId: string;
  readonly seenOnly?: true;
  readonly kind: 'deposit' | 'transfer_in';
  readonly asset: string;
  readonly amount: string;
  readonly arrivedAt: string;
}
export interface Landing {
  readonly txHash: string;
  readonly asset: string;
  readonly amount: string;
  readonly status: 'confirming' | 'credited' | 'not_credited';
  /** Why it isn't credited. Null: it isn't the amount. */
  readonly reason?: 'below_minimum' | null;
  readonly seenAt: string;
  readonly confirmations?: number;
  readonly required?: number;
  /** When it is credited, if that is known already. */
  readonly arrivesAt?: string | undefined;
}
export interface Left {
  readonly nonce: string;
  readonly asset: string;
  readonly amount: string;
  readonly destination: string | null;
  readonly status: 'pending' | 'done' | 'failed';
  readonly fee: Known;
  readonly networkFee: Known;
  readonly txHash?: string | undefined;
  readonly unanswered?: true | undefined;
  readonly askedAt: string;
  readonly arrivalSeconds?: number | null | undefined;
  readonly arrivedAt?: string | undefined;
}
export interface Departed {
  readonly departureId: string;
  readonly kind: 'withdrawal' | 'transfer_out';
  readonly asset: string;
  readonly amount: string;
  readonly destination: string | null;
  readonly leftAt: string;
  readonly accountFee?: string | undefined;
  readonly accountFeeAsset?: string | undefined;
  readonly nonce?: string | undefined;
}
/** To or from a sub-account, a vault, their stake or a loan, or the exchange itself. `in`: it came into the trading account. */
export interface Apart {
  readonly moveId: string;
  readonly with: VenueOwnMoves['value'][number]['with'];
  readonly direction: 'in' | 'out';
  readonly asset: string;
  readonly amount: string;
  readonly place: string;
  readonly movedAt: string;
  readonly accountFee?: string | undefined;
  /** What it added to the debt that is taken off what lies in trading, or took off it, below zero. */
  readonly debt?: string | undefined;
  /** Of what was lent or borrowed: what of `amount` is interest. What is lent counts as theirs and what is owed doesn't, so the rest changes nothing. */
  readonly interest?: string | undefined;
}
/** One coin that moved in or out of the wallet. `sure`: known by its contract, so it counts in the total. */
export interface Passed {
  readonly token?: string;
  readonly block?: number;
  readonly id: string;
  readonly hash: string;
  /** Who handed the transaction in and paid the network for it, in small letters. Left out: the list doesn't say. */
  readonly by?: string;
  readonly at: Time;
  readonly network: string;
  readonly asset: string;
  readonly amount: Dec;
  readonly way: 'in' | 'out';
  readonly with: string;
  readonly sure: boolean;
  readonly failed: boolean;
  readonly link: string | null;
}
/** What a transaction that the wallet sent cost it on the network, all of it, in the network's own coin. */
export interface Cost {
  readonly hash: string;
  readonly at: Time;
  readonly network: string;
  readonly asset: string;
  /** Null when the network cannot confirm the whole fee. */
  readonly amount: Dec | null;
  readonly failed: boolean;
}
/** Out of Spending into a wallet of theirs, as the bank wrote it down. `in`: it was to go on from there to trading, as a deposit of its own. */
export interface Own {
  readonly id: string;
  readonly direction: 'in' | 'out';
  readonly status: 'opening' | 'sent';
  readonly assetId: string;
  readonly amount: string;
  /** The wallet it goes to, which needn't be the open one. */
  readonly wallet: string;
  readonly partnerFee: string | null;
  readonly deliveryTx: string | null;
  readonly depositTx: string | null;
  readonly createdAt: string;
  readonly sentAt: string | null;
}
export interface Lists {
  readonly address: string;
  readonly fills: readonly VenueFill[];
  readonly funding: readonly VenueFundingPayment[];
  readonly arrivals: readonly Arrived[];
  readonly landings: readonly Landing[];
  readonly left: readonly Left[];
  readonly departed: readonly Departed[];
  /** `departed` is read and has all that ever left the account that stands here, and another one of theirs may have stood here before. */
  readonly others?: true;
  readonly apart: readonly Apart[];
  readonly passed: readonly Passed[];
  readonly costs?: readonly Cost[];
  readonly own: readonly Own[];
  /** What was paid from Spending by card, as a bill or by bank, and what came in there by bank. */
  readonly spent?: readonly Moved[];
  /** What orders from their own wallet traded, on a network of its own that no other list here has (`orders-wallet.ts`). */
  readonly ordered?: readonly Moved[];
  /** Where a deposit into trading is sent, and where a payment into Spending is. */
  readonly door: string | null;
  readonly till?: string | null;
  /** The address that we put a network's own coin into wallets from, in small letters, and that network by name. Left out: nobody does, or it isn't known. */
  readonly feesFrom?: string;
  readonly feesOn?: string;
  /**
   * The wallet's own list says nothing after this moment, and the exchange credits a deposit to the wallet that sent it. So a newer one that the list
   * lacks came out of the wallet, and not from outside.
   */
  readonly walletTo?: Time;
  /** What Spending has seen come in since it last started. */
  readonly credits?: readonly { readonly txHash: string; readonly status: 'pending' | 'available' }[];
  /** The transactions that paid into trading while another account of theirs stood there. No list above has them. */
  readonly elsewhere?: ReadonlySet<string>;
  /** Not everything is read that would say whether a payment into trading arrived. */
  readonly unread?: true;
  /** Where their protected money lies, and what went out of there. */
  readonly protected?: ProtectedMoves;
  /** The accounts their ideas trade in, and what those made. */
  readonly ideas?: IdeaMoves;
  /** Where dollars go that go into savings, and come from, in small letters. */
  readonly savings?: readonly string[];
  /** Their other wallets, by address in small letters, each as a sentence calls it: "your INTAFACED wallet". */
  readonly theirs?: ReadonlyMap<string, string>;
  /** What left the trading account of one of those for this wallet. This wallet's own list only says that the exchange sent it. */
  readonly handed?: readonly Handed[];
}
/** Out of the trading account of another wallet of theirs, to this one. */
export interface Handed {
  /** As the other wallet's own list has it (`Moved.crosses`). */
  readonly key: string;
  readonly from: string;
  readonly tx: string | null;
  readonly asset: string;
  /** What arrives. */
  readonly lands: Scaled;
  readonly at: Time;
}

const of = (value: string | null | undefined): Scaled => dec(value) ?? ZERO;
const known = (one: Known): Scaled => (one.known ? of(one.value) : ZERO);
const low = (value: string | null | undefined) => (value ?? '').toLowerCase();
const TX = /^0x[0-9a-f]{64}$/;
const short = (address: string) => (address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address);
/** How a sentence calls a wallet of theirs that isn't the open one. */
export const calledWallet = ({ address, ours }: { readonly address: string; readonly ours: boolean }): string =>
  ours ? 'your INTAFACED wallet' : `your wallet ${short(address)}`;
/** A withdrawal by the wallet whose trading account it left: numbers of two accounts can be the same one. */
const crossing = (from: string, id: string): string => `${low(from)} ${id}`;
/** What a trading account of theirs sent to this wallet, as its exchange lists what left it. `address`: in small letters. */
export function handedTo(address: string, from: string, left: readonly Left[], departed: readonly Departed[]): Handed[] {
  const signed = new Set(left.map((one) => one.nonce));
  const here = (to: string | null) => to !== null && low(to) === address;
  return [
    ...left
      .filter((one) => here(one.destination) && one.status !== 'failed' && !one.unanswered)
      .map((one) => ({
        key: crossing(from, `withdrawal:${one.nonce}`),
        from,
        tx: one.txHash ? low(one.txHash) : null,
        asset: coinName(one.asset),
        lands: sub(of(one.amount), known(one.networkFee)),
        at: Date.parse(one.askedAt),
      })),
    ...departed
      .filter((one) => here(one.destination) && (one.nonce === undefined || !signed.has(one.nonce)))
      .map((one) => ({
        key: crossing(from, one.departureId),
        from,
        tx: null,
        asset: coinName(one.asset),
        lands: of(one.amount),
        at: Date.parse(one.leftAt),
      })),
  ].sort((a, b) => a.at - b.at);
}
/** Which line of the wallet each of them is: by its transaction, or else by what arrives and when. */
function handedIn(wallet: readonly Passed[], handed: readonly Handed[], isFree: (one: Passed) => boolean): ReadonlyMap<string, Handed> {
  const found = new Map<string, Handed>();
  if (handed.length === 0) return found;
  const lines = wallet.filter((one) => one.sure && one.way === 'in' && isFree(one)).sort((a, b) => a.at - b.at);
  const told = new Set<Handed>();
  for (const isIt of [
    (one: Passed, by: Handed) => one.hash === by.tx,
    (one: Passed, by: Handed) => of(one.amount) === by.lands && one.at >= by.at - HOUR / 12 && one.at <= by.at + 48 * HOUR,
  ])
    for (const by of handed) {
      const line = told.has(by) ? undefined : lines.find((one) => !found.has(one.id) && one.asset === by.asset && isIt(one, by));
      if (!line) continue;
      found.set(line.id, by);
      told.add(by);
    }
  return found;
}
/**
 * Only what they did in one wallet, with its orders, and in its trading account, where that one is added to others. What went on to a place that counts with another wallet,
 * such as their savings, went over to that one.
 */
export const aloneIn = perObject((moved: readonly Moved[]): readonly Moved[] => {
  const isIn = (where: Leg['where'] | null) => where === 'wallet' || where === 'trading' || where === 'orders';
  const isHere = ({ where }: Pick<Leg, 'where'>) => isIn(where);
  return moved.flatMap((one): Moved[] => {
    // a trade of futures moves no coin, and says only where it was
    if (one.legs.length === 0 && !one.fee) return one.where === null || isIn(one.where) ? [one] : [];
    if (one.legs.every(isHere) && (!one.fee || isHere(one.fee))) return [one];
    const [legs, fee] = [one.legs.filter(isHere), one.fee && isHere(one.fee) ? one.fee : null];
    return legs.length === 0 && !fee ? [] : [{ ...one, legs, fee, crosses: one.crosses ?? one.id }];
  });
});
/** Whether we put it there for the network's fees: the network's own coin, out of the one address we do that from. What anybody else sent never is. */
export const isFromUs = (one: Passed, { feesFrom, feesOn }: Pick<Lists, 'feesFrom' | 'feesOn'>): boolean =>
  feesFrom !== undefined &&
  one.way === 'in' &&
  one.sure &&
  !one.failed &&
  one.token === undefined &&
  one.network === feesOn &&
  low(one.with) === feesFrom;
/** The same moves, each saying the name this person gave to whoever stands at the other end. Its second line keeps the address. */
export const namedIn = (moved: readonly Moved[], names: ReadonlyMap<string, string>): readonly Moved[] =>
  names.size === 0
    ? moved
    : moved.map((one) => {
        const name = one.other === null || one.crosses !== undefined || one.fromUs ? undefined : names.get(low(one.other));
        return one.other === null || name === undefined
          ? one
          : { ...one, name, words: `${one.asset} ${one.kind === 'in' ? 'received from' : 'sent to'} ${name}` };
      });
/** Payments between people, by the transaction in small letters: "@bee", or `YOUR_LINK`. That one also by the address that holds the money of all links. */
export type Between = Readonly<Record<string, string | Sold>>;
/**
 * How far a payment is that a partner of ours makes with the dollars that left the wallet: it `waits` to be made, nobody can see whether it was (`unseen`),
 * the dollars are `back` in the wallet, or it is `not paid` and they aren't back. `words`: where the money is.
 */
export interface AtPartner {
  readonly is: 'waits' | 'unseen' | 'back' | 'not paid';
  readonly words: string;
}
/** What was sold or bought by a link of Get paid, and with whom. Null: they said no name. */
export interface Sold {
  readonly did: 'sold' | 'bought' | 'gave_back' | 'got_back' | 'paid' | 'came_back' | 'got_from';
  readonly who: string | null;
  readonly for: string;
  /** What stands under it instead of who it went to. */
  readonly under?: string;
  /** `Moved.opens` */
  readonly opens?: string;
  /** The partner paid it as a bill, or a card did. Left out: somebody else was paid. */
  readonly as?: 'bill' | 'card';
  /** `Moved.gets` */
  readonly gets?: Moved['gets'];
  /** `Moved.partner` */
  readonly partner?: AtPartner;
  /** Whose shared card paid it. Its dollars came through this person's wallet in the same step, so they stand in the list twice: in, and out again. */
  readonly card?: string;
  /** What it is called when it comes in: a part of what this transaction paid out that came back in the same step. */
  readonly cameBack?: string;
  /** How much of it came back. Null: nothing did. Another amount that comes in is a payment to a wallet of their own, and is called `comesIn`. */
  readonly returned?: Dec | null;
  readonly comesIn?: string;
}
const DID: Readonly<Record<Sold['did'], string>> = {
  sold: 'Got paid for',
  bought: 'Paid for',
  gave_back: 'Gave back for',
  got_back: 'Got back for',
  /** Through a partner who paid them: `for` is whoever was paid. */
  paid: 'Paid',
  came_back: 'Came back from',
  /** A firm paid its people: `for` is the firm. */
  got_from: 'Got paid by',
};
/** Nothing is called paid before whoever is paid has it. */
const notThere = (to: string, { is }: AtPartner): string =>
  `Payment to ${to}${is === 'back' ? ' came back' : is === 'not paid' ? ' wasn’t made' : ''}`;
/**
 * The same moves, those between people saying who it was: whoever pays by name never saw an address. `between`: by the transaction. A link's money goes
 * over one address for all of them, so another move there was a link of theirs, too.
 */
export function betweenIn(moved: readonly Moved[], between: Between): readonly Moved[] {
  const by = (one: Moved): string | Sold | undefined => (one.other !== null && one.proof ? between[low(one.proof.value)] : undefined),
    links = new Set(moved.flatMap((one) => (by(one) === YOUR_LINK ? [low(one.other)] : []))),
    isLinks = (one: Moved): boolean => one.other !== null && (links.has(low(one.other)) || between[low(one.other)] === YOUR_LINK);
  return moved.map((one) => {
    if (one.crosses !== undefined) return one;
    // What comes from there is theirs again or somebody's gift, and only the transaction says which.
    const name = by(one) ?? (isLinks(one) ? (one.kind === 'in' ? A_LINK : YOUR_LINK) : undefined);
    if (name === undefined) return one;
    if (typeof name === 'object') {
      const { did, who, card, as = 'name', cameBack, returned, comesIn } = name;
      if (cameBack !== undefined && one.kind === 'in') {
        const isBack = comesIn === undefined || (!!returned && one.amount !== null && cmp(one.amount, returned) === 0);
        return { ...one, more: name.under ?? null, between: true, words: isBack ? cameBack : comesIn };
      }
      if (card !== undefined && one.kind === 'in')
        return { ...one, name: `@${card}`, more: `For ${name.for}`, between: true, words: `Came from @${card}’s card` };
      return {
        ...one,
        ...(who === null ? {} : { name: who, more: name.under ?? `${one.kind === 'in' ? 'From' : 'To'} ${who}` }),
        between: true,
        ...(one.kind === 'out' && (did === 'paid' || did === 'bought') ? { paid: as } : {}),
        ...(name.opens === undefined ? {} : { opens: name.opens }),
        ...(one.kind === 'out' && name.gets !== undefined ? { gets: name.gets } : {}),
        ...(one.kind === 'out' && name.partner ? { partner: name.partner } : {}),
        words: one.kind === 'out' && name.partner ? notThere(name.for, name.partner) : `${DID[did]} ${name.for}`,
      };
    }
    const said = name === YOUR_LINK || name === A_LINK ? name.toLowerCase() : name;
    return {
      ...one,
      name,
      between: true,
      // What lies in a link nobody has yet, and it can come back.
      ...(one.kind === 'out' && name !== YOUR_LINK ? { paid: 'name' as const } : {}),
      words: `${one.asset} ${one.kind === 'in' ? 'received from' : 'sent to'} ${said}`,
      // The line has named them already.
      more: null,
    };
  });
}
const isPerp = (symbol: string) => /-PERP$/i.test(symbol);
const HOUR = 3_600_000;
/** By then a withdrawal stands in the exchange's own list too. */
const LISTED_BY = HOUR / 6;
const plain = { market: null, fee: null, closed: ZERO, funding: ZERO, other: null, to: null } as const;
/**
 * External: where Hyperliquid's coins go on their way to a network ("System addresses" in its docs): `0x20` and the number of the coin, or
 * HYPE's own. That is the way out of the exchange, never a person. The list doesn't say where it ended.
 */
const EXIT = /^0x(20{31}[0-9a-f]{8}|2{40})$/;
/** Dollars that come out of an exit are made anew on the network, and come from nobody. A bigger gap than this isn't its fee. */
const [MADE_ANEW, EXIT_COSTS] = [`0x${'0'.repeat(40)}`, dec('2')!];
/** Each place as a move says that something went there. */
const NAMED: Readonly<Record<Where, string>> = {
  trading: 'trading',
  wallet: 'your wallet',
  spending: 'Spending',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
};
/** A leg for each amount that isn't zero. */
const legs = (...all: readonly Leg[]): Leg[] => all.filter((one) => one.amount !== ZERO);
/** What went to a place beside the trading account, or came back from it. */
const besideWords = (place: Apart['with'], back: boolean, asset: string): string => {
  if (place === 'loan') return `${asset} ${back ? 'borrowed' : 'paid back'}`;
  if (place === 'lending') return `${asset} ${back ? 'back from lending' : 'lent out'}`;
  return `${asset} moved ${back ? 'from' : 'to'} ${place === 'vault' ? 'a vault' : place === 'staking' ? 'staking' : 'a sub-account'}`;
};

/** The coin a future's result came in. External: Hyperliquid takes the fee in the coin that market settles in, which is another dollar (`USDH`) on some. */
const settledIn = ({ feeAsset }: VenueFill): string => (feeAsset.startsWith('USD') ? coinName(feeAsset) : 'USDC');

// What one row of the exchange says never changes, so it is worked out once for that row: months of trades are thousands of them.
const tradeOf = perObject((one: VenueFill): Moved => {
  const amount = dec(one.amount);
  const each = dec(one.price);
  const venueFee = dec(one.venueFee);
  const builderFee = dec(one.builderFee);
  const size = amount ?? ZERO;
  const price = each ?? ZERO;
  const cost = add(venueFee ?? ZERO, builderFee ?? ZERO);
  const fee: Leg | null = cost === ZERO ? null : { where: 'trading', asset: coinName(one.feeAsset), amount: cost };
  const buys = one.side === 'buy';
  const worth = times(size, price);
  const got = buys ? size : -size;
  const gave = buys ? -worth : worth;
  const perp = isPerp(one.symbol);
  const words = `${one.symbol} ${buys ? 'bought' : 'sold'}`;
  const more = `${one.amount} at ${one.price}`;
  if (perp) {
    const before = dec(one.positionBefore);
    const paid = -gave;
    const settled = settledOf(one);
    return {
      id: one.fillId,
      at: Date.parse(one.filledAt),
      kind: 'perp',
      what: 'trade',
      state: 'done',
      words,
      more,
      market: one.symbol,
      asset: settledIn(one),
      amount: one.settlementAdjustment === undefined ? one.realisedPnl : settled === null ? null : str(settled),
      where: 'trading',
      legs: [],
      fee,
      closed: settled ?? ZERO,
      funding: ZERO,
      ...(one.origin === 'liquidation' ? { liquidation: true as const } : {}),
      traded: before === null ? { market: one.symbol, size: got, paid } : { market: one.symbol, size: got, paid, before },
      other: null,
      to: null,
    };
  }
  const [first = one.symbol, second = 'USDC'] = one.symbol.split('-');
  // External: Hyperliquid trades one side of a prediction as `#14881` and lists what is held of it as `+14881`.
  const [base, quote] = [coinName(first).replace(/^#(?=\d+$)/, '+'), coinName(second)];
  const [came, into] = buys ? [got, base] : [gave, quote];
  // A fee in another asset leaves what arrived as it is. An unread figure is no zero here: it would tell more than arrived.
  const whole = amount !== null && each !== null && venueFee !== null && builderFee !== null;
  return {
    id: one.fillId,
    at: Date.parse(one.filledAt),
    kind: 'spot',
    what: 'trade',
    state: 'done',
    words,
    more,
    market: one.symbol,
    asset: base,
    amount: one.realisedPnl,
    where: 'trading',
    legs: legs(
      { where: 'trading', asset: base, amount: got },
      { where: 'trading', asset: quote, amount: gave },
      ...(fee ? [{ ...fee, amount: -fee.amount }] : []),
    ),
    fee,
    ...(whole ? { arrives: { asset: into, amount: fee?.asset === into ? sub(came, cost) : came } } : {}),
    ...(isDollar(quote) && price > ZERO ? { each: { asset: base, price } } : {}),
    // what a coin made by its price is told by the coins, not a second time by the trade
    closed: ZERO,
    funding: ZERO,
    other: null,
    to: null,
  };
});
const fundingOf = perObject((one: VenueFundingPayment): Moved => ({
  ...plain,
  id: one.paymentId,
  at: Date.parse(one.periodAt),
  kind: 'funding',
  what: 'funding',
  state: 'done',
  words: `${one.symbol} funding`,
  more: null,
  market: one.symbol,
  asset: coinName(one.asset),
  amount: one.amount,
  where: 'trading',
  legs: [],
  funding: of(one.amount),
  ...(one.samples !== undefined ? { over: { side: one.side, samples: one.samples } } : {}),
}));

/** What an idea made. Its account has no record at the exchange that the past is counted from, so what it made is written in the dollars of its place. */
const ideaOf = perObject((one: IdeaMade): Moved => {
  const [net, cost] = [of(one.net), of(one.fee)];
  return {
    ...plain,
    id: one.id,
    at: one.at,
    kind: 'perp',
    what: 'trade',
    state: 'done',
    words: one.market === null ? 'What it traded' : `${one.market} closed`,
    more: one.copies ? `By your copy “${one.name}”` : `By your idea “${one.name}”`,
    market: one.market,
    asset: 'USDC',
    amount: str(add(net, cost)),
    where: 'ideas',
    legs: legs({ where: 'ideas', asset: 'USDC', amount: net }),
    fee: cost === ZERO ? null : { where: 'ideas', asset: 'USDC', amount: cost },
    closed: add(net, cost),
    ...(one.open ? { open: true as const } : {}),
  };
});

export function movedOf(all: Lists): Moved[] {
  const out: Moved[] = [
    ...all.fills.map(tradeOf),
    ...all.funding.map(fundingOf),
    ...(all.ideas?.made ?? []).map(ideaOf),
    ...(all.spent ?? []),
    ...(all.ordered ?? []),
  ];
  const used = new Set<string>();
  const isProtected = (address: string | null): boolean => all.protected?.at.includes(low(address)) === true;
  const isSavings = (address: string): boolean => all.savings?.includes(low(address)) === true;
  const wallet = all.passed.filter((one) => !one.failed);
  // A wallet can hold thousands of transfers. Index them only if we need to trace a payment.
  let walletByHash: Map<string, Passed[]> | undefined;
  const byHash = (hash: string, way: Passed['way']) => {
    if (!walletByHash) {
      walletByHash = new Map();
      for (const one of wallet) {
        if (!one.sure) continue;
        const key = `${one.way}\0${one.hash}`;
        const list = walletByHash.get(key);
        if (list) list.push(one);
        else walletByHash.set(key, [one]);
      }
    }
    const list = walletByHash.get(`${way}\0${low(hash)}`);
    if (!list) return undefined;
    for (const one of list) if (!used.has(one.id)) return one;
    return undefined;
  };
  const net = (one: Passed | undefined) => (one ? { on: one.network } : {});
  const proof = (one: Passed | undefined, value?: string) =>
    one
      ? { proof: { words: `On ${one.network}`, value: one.hash, link: one.link } }
      : value
        ? { proof: { words: 'Reference', value, link: null } }
        : {};

  // ---- into the trading account
  const landed = new Set<string>();
  /** Paid into Spending, which doesn't let it be spent yet. */
  const waiting = new Set((all.credits ?? []).flatMap((one) => (one.status === 'pending' ? [low(one.txHash)] : [])));
  for (const one of all.arrivals) {
    /** From us, where the money isn't real. It's no deposit, and nobody else sent it. */
    const granted = one.kind === 'transfer_in' && one.arrivalId.startsWith('granted:');
    // an exchange may count behind the transaction, when one of them paid in more than once: "…:0x12ab/1" or "…:0x12ab:0"
    const hash = low(
      one.arrivalId
        .replace(/[/:]\d+$/, '')
        .split(':')
        .at(-1),
    );
    const [asset, amount] = [coinName(one.asset), of(one.amount)];
    const from = one.kind === 'deposit' ? byHash(hash, 'out') : undefined;
    if (one.kind === 'deposit') landed.add(hash);
    if (from) used.add(from.id);
    // what was kept on the way, as Circle does
    const less = from ? sub(of(from.amount), amount) : ZERO;
    const kept = from && less > ZERO ? { fee: { where: 'wallet' as const, asset: from.asset, amount: less } } : {};
    const own = from !== undefined || (one.kind === 'deposit' && TX.test(hash) && Date.parse(one.arrivedAt) > (all.walletTo ?? Infinity));
    out.push({
      ...plain,
      id: one.arrivalId,
      ...(one.kind === 'deposit' ? { creditedAt: one.seenOnly ? null : Date.parse(one.arrivedAt) } : {}),
      ...(granted ? { grant: true as const, name: 'INTAFACED' } : {}),
      at: from ? Math.min(from.at, Date.parse(one.arrivedAt)) : Date.parse(one.arrivedAt),
      kind: own ? 'own' : 'in',
      to: own ? 'trading' : null,
      what: own ? 'transfer' : 'deposit',
      state: 'done',
      words: `${asset} ${granted ? 'added' : own ? 'moved to trading' : one.kind === 'deposit' ? 'deposited' : 'received'}`,
      more: granted ? 'From us. Not real money' : own ? 'From your wallet' : null,
      asset,
      amount: one.amount,
      where: 'trading',
      legs: legs(
        { where: 'trading', asset, amount },
        ...(own ? [{ where: 'wallet' as const, asset: from?.asset ?? asset, amount: from ? -of(from.amount) : -amount }] : []),
      ),
      ...net(from),
      ...kept,
      ...proof(from, one.kind === 'deposit' ? hash : undefined),
      ...(own && !from ? { likely: true as const } : {}),
    });
  }
  /** Credited, though the list of what arrived doesn't show it yet: it is read apart, some seconds later. The receipt says "Arrived" by then. */
  const credited = new Set(all.landings.flatMap((one) => (one.status === 'credited' ? [low(one.txHash)] : [])));
  for (const one of all.landings) {
    if (landed.has(low(one.txHash)) || one.status === 'credited') continue;
    landed.add(low(one.txHash));
    const from = byHash(one.txHash, 'out');
    if (from) used.add(from.id);
    const [asset, amount, lost] = [coinName(one.asset), of(one.amount), one.status === 'not_credited'];
    out.push({
      ...plain,
      id: `deposit:${low(one.txHash)}`,
      at: from ? Math.min(from.at, Date.parse(one.seenAt)) : Date.parse(one.seenAt),
      kind: from ? (lost ? 'out' : 'own') : 'in',
      to: from && !lost ? 'trading' : null,
      what: from && !lost ? 'transfer' : 'deposit',
      state: lost ? 'failed' : 'on its way',
      words: lost ? `${asset} not credited` : `${asset} on its way`,
      more: !lost
        ? 'To trading'
        : one.reason === null
          ? 'The account it was sent for isn’t yours, and it doesn’t come back'
          : 'It was under the smallest amount and doesn’t come back',
      asset,
      amount: one.amount,
      where: 'trading',
      // what isn't credited is gone from the wallet; what comes from outside counts when it is here
      legs: legs(
        ...(from ? [{ where: 'wallet' as const, asset: from.asset, amount: -of(from.amount) }] : []),
        ...(from && !lost ? [{ where: 'trading' as const, asset, amount }] : []),
      ),
      row: { landing: one },
      ...net(from),
      ...proof(from, low(one.txHash)),
    });
  }

  // ---- out of the trading account. One signed here stands in both lists once the exchange has it.
  const signed = new Map(all.left.map((one) => [one.nonce, one]));
  const leftHere = new Set(all.departed.map((one) => one.nonce));
  /**
   * It left another account of theirs that stood here then, so the one of now never had it. Counted in it, $10 withdrawn the day before an account was
   * copied said "The exchange's history doesn't match your balance" for good (the beta, 1 Jan 2027).
   */
  const fromAnother = ({ nonce, status, askedAt }: Left): boolean =>
    all.others === true && status === 'done' && !leftHere.has(nonce) && Date.parse(askedAt) < Date.now() - LISTED_BY;
  const both = [
    ...all.left.map((one) => ({
      id: `withdrawal:${one.nonce}`,
      asset: coinName(one.asset),
      gross: of(one.amount),
      // what the account paid for it, as its own receipt says: the exchange's fee lies on top of what was asked for
      cost: add(of(one.amount), known(one.fee)),
      lands: one.networkFee.known ? sub(of(one.amount), of(one.networkFee.value)) : null,
      fee: { asset: coinName(one.asset), inside: known(one.networkFee), beside: known(one.fee) },
      to: one.destination,
      at: Date.parse(one.askedAt),
      state: one.status,
      asking: one.unanswered === true && one.status === 'pending',
      ref: one.txHash ?? null,
      exits: false,
      another: fromAnother(one),
      row: { row: { left: one } },
    })),
    ...all.departed
      .filter((one) => one.nonce === undefined || !signed.has(one.nonce))
      .map((one) => {
        const [asset, lands, paid] = [coinName(one.asset), of(one.amount), of(one.accountFee)];
        const paidIn = coinName(one.accountFeeAsset ?? one.asset);
        // a withdrawal's fee came out of what was asked for, as it does for one signed here; a transfer's was taken on top
        const inside = one.kind === 'withdrawal' && paidIn === asset ? paid : ZERO;
        const exits = EXIT.test(low(one.destination));
        return {
          id: one.departureId,
          asset,
          gross: add(lands, inside),
          cost: add(lands, inside),
          lands,
          fee: { asset: paidIn, inside, beside: sub(paid, inside) },
          to: exits ? null : one.destination,
          at: Date.parse(one.leftAt),
          state: 'done' as const,
          asking: false,
          ref: null,
          exits,
          another: false,
          row: {},
        };
      }),
  ];
  type Out = (typeof both)[number];
  // the network's fee of an exit isn't in the exchange's list, so there a little less may come than left. A move tells one fee, so where
  // the exchange took its own in another coin the two stay apart: gone out, and come in
  const less = (one: Out) => one.exits && isDollar(one.asset) && one.fee.asset === one.asset;
  /**
   * What arrived of each. The newest that left takes the first arrival after it: that way a withdrawal that went to somebody else, or is still
   * on its way, never takes the arrival of a later one. The amounts can't tell two withdrawals apart, because what the network keeps differs by
   * a cent from one to the next. Only what is left over then may have come a little before, by a clock that is behind. Last comes one whose fee the
   * exchange hasn't told yet: until it lists the payment as made, what lies in the wallet is all that says so.
   */
  interface Incoming {
    readonly line: Passed;
    readonly amount: Scaled;
  }
  const exactIn = new Map<string, Incoming[]>();
  const anyIn = new Map<string, Incoming[]>();
  const mintIn = new Map<string, Incoming[]>();
  const newestOut = [...both].sort((a, b) => b.at - a.at);
  const untold = (one: Out) => one.lands === null && one.state === 'pending' && !one.asking && isDollar(one.asset);
  const eligible = newestOut.filter((one) => (one.lands !== null || untold(one)) && (one.to === null || low(one.to) === all.address));
  // A wallet with no matching withdrawal needs no index of its incoming transfers.
  const firstIn = eligible.length ? wallet.filter((one) => one.sure && one.way === 'in').sort((a, b) => a.at - b.at) : [];
  for (const line of firstIn) {
    const amount = of(line.amount);
    const entry: Incoming = { line, amount };
    const exactKey = `${line.asset}\0${amount}`;
    const exactList = exactIn.get(exactKey);
    if (exactList) exactList.push(entry);
    else exactIn.set(exactKey, [entry]);
    const anyList = anyIn.get(line.asset);
    if (anyList) anyList.push(entry);
    else anyIn.set(line.asset, [entry]);
    if (low(line.with) === MADE_ANEW) {
      const mintList = mintIn.get(line.asset);
      if (mintList) mintList.push(entry);
      else mintIn.set(line.asset, [entry]);
    }
  }
  const firstAtOrAfter = (list: readonly Incoming[], minAt: Time): number => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid]!.line.at < minAt) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const arrived = new Map<Out, Incoming>();
  for (const exactly of [true, false])
    for (const early of [0, HOUR / 12])
      for (const one of eligible) {
        if (arrived.has(one)) continue;
        if (exactly ? one.lands === null : !less(one) && !untold(one)) continue;
        const lands = one.lands ?? one.gross;
        const list = exactly ? exactIn.get(`${one.asset}\0${lands}`) : (untold(one) ? anyIn : mintIn).get(one.asset);
        if (!list) continue;
        const maxAt = one.at + 48 * HOUR;
        for (let i = firstAtOrAfter(list, one.at - early); i < list.length; i += 1) {
          const entry = list[i]!;
          if (entry.line.at > maxAt) break;
          if (used.has(entry.line.id)) continue;
          if (!exactly) {
            const diff = sub(lands, entry.amount);
            if (diff < ZERO || (diff === ZERO && !untold(one)) || diff > EXIT_COSTS) continue;
          }
          arrived.set(one, entry);
          used.add(entry.line.id);
          break;
        }
      }
  for (const one of both) {
    const came = arrived.get(one);
    const spent = !!all.till && low(one.to) === low(all.till);
    const behind = isProtected(one.to);
    const own = spent || behind || came !== undefined || low(one.to) === all.address;
    const end: Where = spent ? 'spending' : behind ? 'protected' : 'wallet';
    const whose = own ? undefined : all.theirs?.get(low(one.to));
    const never = one.state === 'failed' || one.asking;
    const paid = add(
      add(one.fee.inside, one.fee.beside),
      came && (less(one) || untold(one)) ? sub(one.lands ?? one.gross, came.amount) : ZERO,
    );
    const lands = came ? came.amount : (one.lands ?? one.gross);
    const state =
      one.state === 'failed'
        ? 'failed'
        : // the wallet shows it before the exchange says so
          (one.state === 'pending' && !came) || (spent && waiting.has(low(one.ref)))
          ? 'on its way'
          : 'done';
    const place = NAMED[end];
    out.push({
      ...plain,
      id: one.id,
      at: one.at,
      kind: own ? 'own' : 'out',
      to: own ? end : null,
      what: own || whose ? 'transfer' : 'withdrawal',
      state,
      // named after where it went, as every other move between the person's own places is
      words:
        state === 'failed'
          ? `${str(one.gross)} ${one.asset} didn’t leave trading`
          : `${one.asset} ${(own || whose) && state === 'done' ? `moved to ${whose ?? place}` : 'withdrawn'}`,
      more:
        own || whose
          ? state === 'done'
            ? one.another
              ? 'From the account you had then'
              : 'From trading'
            : state === 'failed'
              ? `To ${whose ?? place}`
              : `From trading to ${whose ?? place}`
          : one.to
            ? `To ${short(one.to)}`
            : null,
      asset: one.asset,
      amount: str(own || whose ? lands : -one.cost),
      where: 'trading',
      legs: never
        ? []
        : legs(
            ...(one.another
              ? []
              : [
                  { where: 'trading' as const, asset: one.asset, amount: -one.gross },
                  { where: 'trading' as const, asset: one.fee.asset, amount: -one.fee.beside },
                ]),
            ...(own ? [{ where: end, asset: one.asset, amount: lands }] : []),
          ),
      ...(one.lands === null && !came && one.state !== 'failed' ? { unsaid: one.asking ? 'never answered' : 'cost' } : {}),
      fee: never || one.another || paid === ZERO ? null : { where: 'trading', asset: one.fee.asset, amount: paid },
      other: own ? null : one.to,
      ...(whose ? { name: whose, crosses: crossing(all.address, one.id) } : {}),
      ...one.row,
      ...net(came?.line),
      ...proof(came?.line, one.ref ?? undefined),
    });
  }

  // ---- between the trading account and what lies beside it
  for (const one of all.apart) {
    const [asset, amount, paid] = [coinName(one.asset), of(one.amount), of(one.accountFee)];
    const back = one.direction === 'in';
    const did = back ? amount : -amount;
    const line = {
      ...plain,
      id: one.moveId,
      at: Date.parse(one.movedAt),
      state: 'done' as const,
      asset,
      amount: str(did),
      where: 'trading' as const,
    };
    if (one.with === 'opening' || one.with === 'auction') {
      // a cost and nothing else, like the network's fee of a wallet
      const [words, more] =
        one.with === 'opening' ? ['Fee for opening your account', 'Taken once'] : ['Paid at an auction', 'To the exchange'];
      const took: Leg = { where: 'trading', asset, amount, gas: true };
      out.push({ ...line, kind: 'gas', what: 'fee', words, more, legs: [{ ...took, amount: did }], fee: took });
      continue;
    }
    if (one.with === 'reward' || one.with === 'airdrop') {
      const [words, more] =
        one.with === 'reward'
          ? [`${asset} reward claimed`, 'From the exchange']
          : back
            ? [`${asset} airdrop received`, 'Given out before anybody could trade it']
            : [`${asset} put into a new coin`, 'When the coin started'];
      out.push({
        ...line,
        kind: back ? 'in' : 'out',
        what: back ? 'deposit' : 'withdrawal',
        words,
        more,
        legs: legs({ where: 'trading', asset, amount: did }),
        fee: null,
        // External: Hyperliquid counts it for nothing at that moment too, and all that it is worth later as what it made
        ...(one.with === 'airdrop' && !isDollar(asset) ? { each: { asset, price: ZERO } } : {}),
      });
      continue;
    }
    if (one.with === 'interest' || (one.with === 'loan' && one.debt !== undefined)) {
      const owes = -of(one.debt);
      const isCost = one.with === 'interest';
      const isDollars = isDollar(asset);
      out.push({
        ...line,
        // Borrowed dollars are owed in the same moment, so the total stays, and interest is a cost like a fee. A coin that was sold for the debt became
        // dollars that are owed no more.
        kind: isDollars ? 'apart' : 'swap',
        what: isCost ? 'fee' : 'transfer',
        words: isCost ? 'Borrow interest' : isDollars ? besideWords('loan', back, asset) : `${asset} sold to pay back your loan`,
        more: isCost ? 'Added to what you owe' : isDollars ? null : 'Its price had fallen too far, and the exchange pays less than that',
        legs: isDollars
          ? legs({ where: 'trading', asset, amount: isCost ? owes : add(did, owes) })
          : legs({ where: 'trading', asset, amount: did }, { where: 'trading', asset: 'USDC', amount: owes }),
        fee: isCost ? { where: 'trading', asset, amount } : null,
      });
      continue;
    }
    // an account of one of their ideas is a place of theirs, and what lies there is in the total
    if (one.with === 'sub_account' && all.ideas?.at.includes(low(one.place))) {
      out.push({
        ...line,
        kind: 'own',
        to: back ? 'trading' : 'ideas',
        what: 'transfer',
        words: `${asset} moved to ${back ? 'trading' : NAMED.ideas}`,
        more: back ? 'From your ideas and copies' : 'From trading',
        amount: str(amount),
        where: back ? 'ideas' : 'trading',
        legs: legs(
          { where: 'trading', asset, amount: did },
          { where: 'trading', asset, amount: -paid },
          { where: 'ideas', asset, amount: -did },
        ),
        fee: paid === ZERO ? null : { where: 'trading', asset, amount: paid },
      });
      continue;
    }
    if ((one.with === 'lending' || one.with === 'loan') && one.interest !== undefined) {
      const interest = of(one.interest);
      const leg: Leg = { where: 'trading', asset, amount: interest };
      const costs = one.with === 'loan' && interest > ZERO;
      out.push({
        ...line,
        kind: 'apart',
        what: 'transfer',
        words: besideWords(one.with, back, asset),
        more: interest === ZERO ? null : costs ? 'With its interest' : 'With what it earned',
        legs: legs(costs ? { ...leg, amount: -interest } : leg),
        fee: costs ? leg : null,
      });
      continue;
    }
    out.push({
      ...line,
      kind: 'apart',
      what: 'transfer',
      words: besideWords(one.with, back, asset),
      more:
        one.with === 'vault' || one.with === 'sub_account' ? `${one.with === 'vault' ? 'Vault' : 'Sub-account'} ${short(one.place)}` : null,
      legs: legs({ where: 'trading', asset, amount: did }, { where: 'trading', asset, amount: -paid }),
      fee: paid === ZERO ? null : { where: 'trading', asset, amount: paid },
      beside: one.with,
    });
  }

  // ---- out of Spending into a wallet of theirs. What went to another one than the open one never came into this one
  for (const one of all.own) {
    const into = low(one.wallet);
    const whose =
      all.address === '' || into === low(all.address) ? undefined : (all.theirs?.get(into) ?? calledWallet({ address: into, ours: false }));
    const line = one.deliveryTx && !whose ? byHash(one.deliveryTx, 'in') : undefined;
    if (line) used.add(line.id);
    const amount = of(one.amount);
    // what reached the wallet says best what the partner kept
    const kept = line ? sub(amount, of(line.amount)) : dec(one.partnerFee);
    const paid = kept ?? ZERO;
    const sent = one.sentAt !== null || line !== undefined;
    out.push({
      ...plain,
      id: `spending:${one.id}`,
      at: line ? line.at : Date.parse(one.sentAt ?? one.createdAt),
      kind: whose ? 'out' : 'own',
      to: whose ? null : 'wallet',
      what: 'transfer',
      // the bank calls it sent once it has the transaction it went in
      state: line || (one.status === 'sent' && one.deliveryTx) ? 'done' : 'on its way',
      words: whose ? `${one.assetId} moved to ${whose}` : `${one.assetId} moved to your wallet`,
      more: 'From Spending',
      asset: one.assetId,
      amount: str(sub(amount, paid)),
      where: 'spending',
      legs: sent
        ? legs(
            { where: 'spending', asset: one.assetId, amount: -amount },
            ...(whose ? [] : [{ where: 'wallet' as const, asset: one.assetId, amount: sub(amount, paid) }]),
          )
        : [],
      ...(sent && kept === null ? { unsaid: 'cost' as const } : {}),
      fee: sent && paid !== ZERO ? { where: 'spending', asset: one.assetId, amount: paid } : null,
      ...(whose ? { other: into, name: whose, crosses: `spending:${one.id}` } : {}),
      row: { spending: one },
      ...net(line),
      ...proof(line, one.deliveryTx ?? undefined),
    });
  }

  // ---- out of a protected account. What went to the wallet stands in the wallet's own list too, if that one is read
  for (const one of all.protected?.paid ?? []) {
    const toWallet = one.to === all.address;
    if (toWallet && all.passed.some((row) => row.hash === one.tx && row.way === 'in')) continue;
    const [amount, own] = [of(one.amount), toWallet || isProtected(one.to)];
    const end: Where = toWallet ? 'wallet' : 'protected';
    out.push({
      ...plain,
      id: `protected:${one.tx}`,
      at: one.at,
      kind: own ? 'own' : 'out',
      to: own ? end : null,
      what: own ? 'transfer' : 'withdrawal',
      state: 'done',
      words: own ? `${one.asset} moved to ${NAMED[end]}` : `${one.asset} sent`,
      more: own ? 'From protected money' : `To ${short(one.to)}`,
      asset: one.asset,
      amount: str(own ? amount : -amount),
      where: 'protected',
      legs: legs({ where: 'protected', asset: one.asset, amount: -amount }, ...(own ? [{ where: end, asset: one.asset, amount }] : [])),
      other: own ? null : one.to,
      on: one.network,
      proof: { words: `On ${one.network}`, value: one.tx, link: null },
    });
  }

  // ---- what is left happened in the wallet alone
  const handed = handedIn(wallet, all.handed ?? [], (one) => !used.has(one.id));
  const alone = new Map<string, Passed[]>();
  for (const one of all.passed) {
    // what the pool writes down as theirs is no coin that came or went: the dollars that moved for it stand beside it
    if (used.has(one.id) || (one.token && isSavings(one.token))) continue;
    const list = alone.get(one.hash);
    if (list) list.push(one);
    else alone.set(one.hash, [one]);
  }
  for (const rows of alone.values()) {
    // one coin went and another came in the same transaction: an exchange of one for the other. The same coin both ways isn't: a part out of savings that
    // paid at once
    const swap =
      rows.every((one) => one.sure && !one.failed) &&
      new Set(rows.map((one) => one.way)).size === 2 &&
      new Set(rows.map((one) => one.asset)).size > 1;
    for (const one of rows) {
      const [asset, amount] = [calledHere(one.asset, one.sure), one.way === 'in' ? of(one.amount) : -of(one.amount)];
      const leads = (address: string | null | undefined) => one.way === 'out' && !!address && low(one.with) === low(address);
      const own: Where | null = swap || !one.sure ? null : isProtected(one.with) ? 'protected' : isSavings(one.with) ? 'savings' : null;
      const back = own !== null && one.way === 'in';
      const to: Where | null = leads(all.door) ? 'trading' : leads(all.till) && one.sure ? 'spending' : back ? 'wallet' : own;
      const door = to !== null;
      const place = NAMED[to ?? 'wallet'];
      const forFees = one.way === 'out' && all.protected?.keys.includes(low(one.with)) === true;
      const elsewhere = to === 'trading' && all.elsewhere?.has(low(one.hash)) === true;
      const by = handed.get(one.id);
      /** The wallet of theirs at the other end, as a sentence calls it. */
      const whose = swap || door || forFees || !one.sure ? undefined : all.theirs?.get(by?.from ?? low(one.with));
      const ours = !swap && !door && !whose && isFromUs(one, all);
      const flies = to === 'trading' ? !elsewhere && !credited.has(low(one.hash)) : door && waiting.has(one.hash);
      out.push({
        ...plain,
        id: one.id,
        at: one.at,
        ...(to === 'trading' ? { creditedAt: null } : {}),
        kind: swap ? 'swap' : door ? 'own' : one.way,
        to,
        what: swap || door || forFees || whose ? 'transfer' : one.way === 'in' ? 'deposit' : 'withdrawal',
        state: one.failed ? 'failed' : flies ? 'on its way' : 'done',
        words: one.failed
          ? `${one.amount} ${asset} didn’t leave your wallet`
          : ours
            ? `${asset} for network fees`
            : `${asset} ${flies ? 'on its way' : door ? `moved to ${place}` : swap ? (one.way === 'in' ? 'got' : 'given') : whose ? `moved ${one.way === 'in' ? 'from' : 'to'} ${whose}` : one.way === 'in' ? 'received' : 'sent'}${forFees ? ' to your main key' : ''}`,
        more: !one.sure
          ? 'It has no price, so it isn’t in your total'
          : swap
            ? 'Exchanged in your wallet'
            : door
              ? flies
                ? `To ${place}`
                : elsewhere
                  ? 'To the account you had then'
                  : back
                    ? `From ${NAMED[own ?? 'wallet']}`
                    : 'From your wallet'
              : whose
                ? by
                  ? 'From its trading account'
                  : one.way === 'in'
                    ? 'To your wallet'
                    : 'From your wallet'
                : forFees
                  ? 'It pays the network’s fees there'
                  : ours
                    ? 'From INTAFACED'
                    : `${one.way === 'in' ? 'From' : 'To'} ${short(one.with)}`,
        asset,
        // a move between one's own places takes nothing away, so it has no minus
        amount: str((whose || (door && !swap)) && amount < ZERO ? -amount : amount),
        where: (back ? own : null) ?? 'wallet',
        other: door || swap ? null : (by?.from ?? one.with),
        ...(whose ? { name: whose, crosses: by?.key ?? `${one.hash} ${asset} ${one.amount}` } : {}),
        ...(ours ? { name: 'INTAFACED', fromUs: true as const } : {}),
        ...(forFees ? { name: 'your main key', between: true as const, toOwnKey: true as const } : {}),
        // a deposit the exchange hasn't seen yet is still the person's, and is counted as on its way
        legs:
          one.failed || !one.sure
            ? []
            : legs(
                { where: 'wallet', asset: one.asset, amount },
                ...(to && !elsewhere ? [{ where: (back ? own : null) ?? to, asset: one.asset, amount: -amount }] : []),
              ),
        ...(elsewhere ? { elsewhere } : {}),
        ...(flies && to === 'trading' && all.unread ? { unread: true as const } : {}),
        ...(one.way === 'out' && one.by && one.by !== low(all.address) ? { handedIn: true as const } : {}),
        ...net(one),
        ...proof(one),
      });
    }
  }
  // ---- what the network took. It belongs to what the transaction moved, once, however many lines that is
  const sent = new Map<string, number[]>();
  if (all.costs?.length)
    out.forEach(({ on, fee, proof: its }, i) => {
      if (on === undefined || fee !== null || !its) return;
      const list = sent.get(its.value);
      if (list) list.push(i);
      else sent.set(its.value, [i]);
    });
  for (const one of all.costs ?? []) {
    const fee: Leg | null = one.amount === null ? null : { where: 'wallet', asset: one.asset, amount: of(one.amount), gas: true };
    const took = fee && { ...fee, amount: -fee.amount };
    const lines = sent.get(one.hash) ?? [];
    const i = lines.find((k) => out[k]!.legs.some((leg) => leg.where === 'wallet' && leg.amount < ZERO)) ?? lines[0];
    if (i !== undefined) {
      out[i] = took ? { ...out[i]!, legs: [...out[i]!.legs, took], fee } : { ...out[i]!, networkFeeUnknown: true };
      continue;
    }
    out.push({
      ...plain,
      id: `fee:${one.hash}`,
      at: one.at,
      kind: 'gas',
      what: 'fee',
      state: 'done',
      words: 'Network fee',
      more: one.failed ? 'For a transaction that didn’t go through' : 'For a transaction of your wallet',
      asset: one.asset,
      amount: took ? str(took.amount) : null,
      where: 'wallet',
      legs: took ? [took] : [],
      ...(!took ? { networkFeeUnknown: true as const } : {}),
      fee,
      on: one.network,
      proof: { words: `On ${one.network}`, value: one.hash, link: null },
    });
  }
  return out.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
}
