/** "You can spend" for the person's own account. The sums are the package's; here is only what they are asked about. */
import { leaves, leaving, mayLeave, spendable, type Way as Leaving } from '@intafaced/spendable';
import { coinName } from '@intafaced/contracts/coin-name';
import { CENT, centsDown, sharedCents, usd } from '../../base/cents.ts';
import { dec, str, ZERO, type Scaled } from '../../../data/decimal';
import { PAR_ASSETS } from '../../../features/money/screen/standing';
import type { WorstDay } from '../../night/rows';
import type { Dec, Known, Live, MarketId } from '../../plug';
import type { Move, Place, Way } from '../../plug/money';
import type { PayNow } from '../../plug/pay';
import type { PaydayPlan } from '../../plug/payday';
import type { Behind, FromTrading, Pocket, SpendNow, SpendPart } from '../../plug/spend';
import { price } from '../../base/format';
import { marginAtStops, stopNoun, stopNouns } from '../../base/stop-words';
import { byNameIn } from '../../base/by-name';
import { knowingOurs } from '../../base/cover';
import { written as asWritten } from '../money/cents';
import type { Have, Network } from '../money/have';
import type { Around } from '../risk/dangers';
import { reading } from '../risk/own';
import { lookAt, walkOf } from '../risk/walk';
import { derive, has, type Get, type Pace, type Store } from '../store';
import { followed } from './follows';

export interface SpendDeps {
  /** Who is signed in with an account of their own that can be traded from here. Null: a visitor, or somebody who looks at another account. */
  readonly mine: Store<string | null>;
  readonly pay: Live<PayNow>;
  /** Whether payments from the wallet are signed here at all. Left out: they aren't, so nothing of it can be promised. */
  readonly signs?: Live<boolean>;
  /** The wallet, network by network. */
  readonly networks?: (get: Get) => readonly Network[];
  readonly plan: Live<PaydayPlan>;
  readonly have: Live<Have>;
  readonly ways: Live<readonly Way[]>;
  /** The address of the wallet we made. Null or left out: there is none, or nobody can say. */
  readonly home?: Store<string | null>;
  /** Opens that one. */
  readonly openOurs?: () => Promise<void>;
  /** What is on its way. Left out: nobody says, and then the account alone counts. */
  readonly moves?: Live<readonly Move[]>;
  /** What the exchange lets go. Null: not read. */
  readonly withdrawable: (get: Get) => Dec | null;
  /** Null: the account isn't read yet. */
  readonly around: (get: Get) => Around | null;
  readonly worstDay: Live<Readonly<Record<MarketId, WorstDay>>>;
  readonly pace: Pace;
}

const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);
/** Down to a cent, so that a payment of what is written goes through. */
const written = (x: Scaled): Dec => str(x > ZERO ? centsDown(x) : ZERO);
const isDollar = (asset: string): boolean => PAR_ASSETS.has(coinName(asset));

/** An older figure is no promise. */
const LATE_MS = 60_000;
const least = (a: Scaled, b: Scaled): Scaled => (a < b ? a : b);
/**
 * What of the wallet's dollars can be paid with. Where the network's own coin is missing, only a payment by name goes, and only as much as its service
 * says. Coins are no money to pay with before they are sold.
 */
function inWallet(place: Place, holdings: Have['holdings'], pay: Known<PayNow>): { readonly goes: Scaled; readonly noFee: Scaled } {
  const dollars = holdings
    .filter((one) => one.where === 'wallet' && !one.onItsWay && isDollar(one.asset))
    .reduce((sum, { amount }) => sum + (dec(amount) ?? ZERO), ZERO);
  const now = valueOf(pay);
  const lacks = place.stuck.flatMap(({ parts }) => (parts ?? []).flatMap((one) => one.lacks ?? []));
  const sumOf = (all: typeof lacks): Scaled => all.reduce((sum, { dollars }) => sum + (dec(dollars) ?? ZERO), ZERO);
  const lacking = sumOf(lacks);
  const byName = dec(byNameIn(place, pay)?.amount) ?? ZERO;
  // What is signed away goes out on the network of payments by name and needs no fee of theirs, so it is named once. Another network's dollars wait.
  const here = sumOf(lacks.filter(({ chainId }) => chainId === now?.chainId));
  const goesAnyway = byName + (dec(now?.promised) ?? ZERO);
  return {
    goes: least(dollars - lacking + byName, (dec(place.mayLeave) ?? ZERO) + byName),
    noFee: lacking - here + (here > goesAnyway ? here - goesAnyway : ZERO),
  };
}
/**
 * What of the wallet's own dollars isn't signed away: for a link nobody collected yet, a payment that repeats and is due, a membership. The network
 * doesn't show those, and the service that keeps them says what is left. Null: nobody can say it right now.
 */
function notPromised(pay: Known<PayNow>): Scaled | null {
  const now = pay.is === 'old' && Date.now() - pay.at >= LATE_MS ? null : valueOf(pay);
  const most = dec(now?.most);
  return now && most !== null ? most - (dec(now.saved) ?? ZERO) : null;
}
/** Dollars of the wallet that a payment by name can't take: another coin than the one it pays with, or on another network than it goes out on. */
function elsewhere({ holdings, networks }: Seen, pay: Known<PayNow>): Scaled {
  const chainId = valueOf(pay)?.chainId;
  // On a network without its own coin nothing moves, so nothing of it is in what goes either.
  const dollars = networks?.flatMap(({ coins, gas, unread, chainId }) => {
    const there = has(coins) ? coins.value : [];
    const moves =
      gas === null || unread.includes(gas) || there.some((one) => one.sure && one.asset === gas && (dec(one.amount) ?? ZERO) > ZERO);
    return moves ? there.filter((one) => one.sure && isDollar(one.asset)).map(({ asset, amount }) => ({ asset, amount, chainId })) : [];
  });
  const all =
    dollars ?? holdings.filter((one) => one.where === 'wallet' && !one.onItsWay && isDollar(one.asset)).map((one) => ({ ...one, chainId }));
  return all
    .filter((one) => coinName(one.asset) !== 'USDC' || one.chainId !== chainId)
    .reduce((sum, { amount }) => sum + (dec(amount) ?? ZERO), ZERO);
}
/** What of Spending a payment takes: the one dollar that the bank pays with. Another one lies there too, and buys nothing before it is changed. */
function inSpending(place: Place, holdings: Have['holdings']): Scaled {
  const others = holdings
    .filter((one) => one.where === 'spending' && !one.onItsWay && coinName(one.asset) !== 'USDC')
    .reduce((sum, { value }) => sum + (dec(value) ?? ZERO), ZERO);
  const may = dec(place.mayLeave) ?? ZERO;
  // Never below nothing by another coin: that would be a debt, and take it from the wallet.
  return may > ZERO ? (may > others ? may - others : ZERO) : may;
}

/**
 * What a payment by name brings back from the savings by itself, as its own service says it. Null: nobody can say right now. Undefined: they have none, or
 * the first answer is still on its way.
 */
function fromSavings(place: Place | undefined, pay: Known<PayNow>): Scaled | null | undefined {
  if (pay.is === 'loading') return undefined;
  const now = pay.is === 'old' && Date.now() - pay.at >= LATE_MS ? null : valueOf(pay);
  if (now?.off) return place && ZERO;
  if (now?.saved) return dec(now.saved);
  // They were read themselves and nothing lies there: nothing can come from them, whatever the service that pays can't say.
  if (place?.read === 'known' && (dec(place.value) ?? ZERO) === ZERO) return ZERO;
  if (now?.saved === null) return place && null;
  // What they had when they last answered isn't gone because nobody says it now.
  const isUnsaid = place?.read === 'unknown' || (place?.read === 'old' && (dec(place.value) ?? ZERO) > ZERO);
  return place && (now && now.most !== null && !isUnsaid ? ZERO : null);
}

/**
 * What the bank has already laid aside for bills. It isn't in what may leave Spending any more. The bank's own pots say it for every bill, also for one
 * that goes out by a bank within a day. Where they say nothing, the plan does.
 */
export function billsOf(plan: Known<PaydayPlan>, places: Have['places'] = []): SpendNow['bills'] {
  const pots = places.find((one) => one.where === 'spending' && !one.aside)?.stuck.find(({ why }) => why === 'bills');
  if (pots?.bill) return { amount: pots.amount, many: pots.parts?.length ?? 1, ...pots.bill };
  const there = (valueOf(plan)?.bills ?? []).filter(({ stage }) => stage === 'reserved' || stage === 'cancelling');
  const amount = there.reduce((sum, one) => sum + (dec(one.amount) ?? ZERO), ZERO);
  return amount > ZERO ? { amount: str(amount), many: there.length, name: there[0]!.name, due: Date.parse(there[0]!.dueAt) } : null;
}

type Seen = Pick<Have, 'places' | 'holdings' | 'refill'> & {
  readonly networks?: readonly Network[] | undefined;
  /** `holdings` with the cents that Home writes for them. */
  readonly onHome?: Have['holdings'];
};
/** What is counted, as Home writes it. Only a place of which all dollars count has its figure there, and the sum is never less than what can be paid with. */
function thereOf(onHome: Have['holdings'], parts: readonly { pocket: Pocket; amount: Scaled | null }[], now: Scaled): SpendNow['there'] {
  const sumOf = (all: readonly (Dec | null | undefined)[]): Scaled => all.reduce((sum, one) => sum + (dec(one) ?? ZERO), ZERO);
  const each = parts.map(({ pocket, amount }) => {
    if (amount === null) return { pocket, amount };
    const rows = onHome.filter((one) => one.where === pocket && !one.onItsWay && !one.aside && isDollar(one.asset));
    const same = rows.every(({ cents }) => cents !== undefined) && sumOf(rows.map(({ value }) => value)) === amount;
    return { pocket, amount: same ? str(sumOf(rows.map(({ cents }) => cents))) : written(amount) };
  });
  const all = sumOf(each.map(({ amount }) => amount));
  const differs = each.some(({ amount }, i) => amount !== null && amount !== written(parts[i]!.amount!));
  return differs && all >= centsDown(now) ? { all: str(all), parts: each } : undefined;
}
/**
 * The places in the cents that come to what can be spent. Each written down for itself, two halves of a cent would be missing under a figure that has them.
 * Where Home's cents come to it, they are the ones.
 */
function splitOf(parts: readonly { pocket: Pocket; amount: Scaled | null }[], now: Scaled, there: SpendNow['there']): SpendNow['split'] {
  // What is owed in one place is written as nothing there.
  const lies = parts.map(({ amount }) => (amount !== null && amount > ZERO ? amount : ZERO)),
    whole = centsDown(now);
  if (lies.reduce((sum, one) => sum + centsDown(one), ZERO) >= whole) return undefined;
  if (there && dec(there.all) === whole) return there.parts;
  const cents = sharedCents(
    lies.map((of) => ({ of, last: 0 })),
    whole,
  );
  return parts.map(({ pocket, amount }, i) => ({ pocket, amount: amount === null ? null : str(cents[i]!) }));
}
/**
 * Whether dollars lie in the wallet, as the networks themselves say it. `none` only where each of them answered for its dollars: then the wallet pays
 * nobody, whatever its service can't say. Somebody new has a wallet before that service knows of it. `unread`: none is seen, and one of them didn't answer.
 */
function dollarsIn({ holdings, networks }: Seen): 'some' | 'none' | 'unread' | null {
  if (holdings.some((one) => one.where === 'wallet' && !one.onItsWay && isDollar(one.asset) && (dec(one.amount) ?? ZERO) > ZERO))
    return 'some';
  if (!networks?.length || networks.some(({ coins }) => !has(coins) && coins.missing === 'loading')) return null;
  return networks.some(({ coins, unread }) => !has(coins) || unread.some(isDollar)) ? 'unread' : 'none';
}
/** Spending as its own partner tells it, and the dollars in the own wallet. */
export function pocketsOf(seen: Seen, pay: Known<PayNow>, bills: SpendNow['bills'] = null, signs = false): SpendNow | null {
  const { places, holdings } = seen;
  // Where what may leave couldn't be read, all of it waits for that check: its zero is no figure.
  const silent = (one: Place): boolean =>
    one.read === 'unknown' || (one.read === 'old' && Date.now() - one.at >= LATE_MS) || one.stuck.some(({ why }) => why === 'check');
  const at = (where: Pocket) => places.find((one) => one.where === where && !one.aside);
  const [spending, wallet] = [at('spending'), at('wallet')];
  const brought = valueOf(pay)?.brought;
  // Then nothing of either wallet can be paid with, and what lies in the open one is only told.
  const other = valueOf(pay)?.cant ? brought : undefined;
  const onItsWay = holdings
    .filter((one) => ((one.where === 'wallet' && !other) || one.where === 'spending') && one.onItsWay && isDollar(one.asset))
    .reduce((sum, { amount }) => sum + (dec(amount) ?? ZERO), ZERO);
  // Savings fill the wallet we made, and pay beside no other one.
  const saved = brought ? undefined : fromSavings(at('savings'), pay);
  const left = notPromised(pay);
  const promised = dec(valueOf(pay)?.promised) ?? ZERO;
  const dollars = dollarsIn(seen);
  const isUnread = dollars === 'unread' || (left === null && signs && dollars !== 'none' && !other);
  const isSilent = !wallet || silent(wallet) || isUnread;
  const inIt = isSilent || other ? null : inWallet(wallet, holdings, pay);
  // Where payments go by name, the figure is what such a payment takes. The rest is named, and never lost without a word.
  const beside = inIt === null || left === null ? ZERO : least(elsewhere(seen, pay), inIt.goes);
  const read = inIt === null ? null : inIt.goes - beside;
  // Savings brought it back after the wallet was read. The service that pays knows of it, so it counts as far as that says so.
  const back = dec(seen.refill) ?? ZERO,
    here = read === null || left === null || left <= read ? ZERO : least(back, left - read);
  const own = other && !isSilent ? ZERO : read === null ? null : read + here;
  const stillComing = onItsWay - here;
  const { now, card, parts } = spendable({
    // What waits for a shop or a check already stands apart from what may leave.
    spending: !spending || silent(spending) ? null : { balance: inSpending(spending, holdings), held: ZERO, bills: ZERO },
    ...(saved === undefined ? {} : { savings: saved }),
    ...(wallet ? { wallet: own === null ? null : { balance: own, promised: left === null || left > own ? ZERO : own - left } } : {}),
  });
  const told = own !== null && left !== null && !other ? promised : ZERO;
  const noFee = inIt?.noFee ?? ZERO;
  // Up to so much of it goes to others before the limit for 24 hours says no: of Spending alone, or of everything together. Somebody without Spending has
  // one too, and hears of it from the wallet's own service. Whoever says less is right.
  const room = dec(spending?.day?.left),
    paid = dec(valueOf(pay)?.today?.left),
    over = (of: Scaled, left: Scaled | null) => (left === null || left >= of ? ZERO : of - left),
    beyond = now === null ? ZERO : now - (card ?? ZERO),
    // A stop of their own holds the wallet and what comes back into it from the savings, and never Spending.
    halted = valueOf(pay)?.stopped ? beyond : ZERO,
    most = (one: Scaled, other: Scaled): Scaled => (one > other ? one : other),
    // Where one limit counts everything, or there is no Spending, whatever holds most says how much stays. Where Spending has its own, each part keeps its own.
    stays =
      now === null
        ? ZERO
        : !spending || spending.day?.everything
          ? most(most(over(now, room), over(now, paid)), halted)
          : over(card ?? ZERO, room) + most(over(beyond, paid), halted);
  // In the cents both are written in: a millionth that stays can take the last one, and a payment of what stood there would be refused.
  const goes = now === null ? null : written(now - stays);
  const today = now === null || goes === written(now) ? null : goes;
  // Somebody without Spending has none that could be unread.
  const theirs = parts.filter(({ pocket }) => spending || pocket !== 'spending');
  const there = now === null || !seen.onHome ? undefined : thereOf(seen.onHome, theirs, now);
  const split = now === null ? undefined : splitOf(theirs, now, there);
  return now === null
    ? null
    : {
        now: written(now),
        ...(split ? { split } : {}),
        ...(there ? { there } : {}),
        ...(today === null ? {} : { today }),
        ...(halted >= CENT || (halted > ZERO && today !== null) ? { stopped: true as const } : {}),
        atShop: spending && card !== null ? written(room === null ? card : least(card, room)) : null,
        stillComing: written(stillComing),
        ...(noFee >= CENT ? { noFee: written(noFee) } : {}),
        ...(told > ZERO ? { promised: str(told) } : {}),
        ...(beside >= CENT ? { elsewhere: written(beside) } : {}),
        ...(brought
          ? { brought: { ...besides(brought, isSilent ? null : holdings, pay), ...(other ? {} : { pays: true as const }) } }
          : {}),
        bills: spending ? bills : null,
        parts: theirs.map(({ pocket, amount }) => ({ pocket, amount: amount === null ? null : written(amount) })),
      };
}

/** The same places, and nobody can say of any what lies there now. */
const silentOf = ({ parts }: SpendNow): SpendNow => ({
  now: '0',
  atShop: null,
  stillComing: '0',
  bills: null,
  parts: parts.map(({ pocket }) => ({ pocket, amount: null })),
});

/** What lies in the open wallet, which they brought, and in the one that Pay uses instead. `holdings`: null where the open one couldn't be read. */
function besides(name: string, holdings: Have['holdings'] | null, pay: Known<PayNow>): NonNullable<SpendNow['brought']> {
  const now = pay.is === 'old' && Date.now() - pay.at >= LATE_MS ? null : valueOf(pay);
  const ours = now?.off ? ZERO : (dec(now?.ours) ?? ZERO);
  const dollars = holdings
    ?.filter((one) => one.where === 'wallet' && !one.onItsWay && isDollar(one.asset))
    .reduce((sum, { amount }) => sum + (dec(amount) ?? ZERO), ZERO);
  return { name, amount: dollars === undefined ? null : written(dollars), ...(ours >= CENT ? { ours: written(ours) } : {}) };
}
/** The same with what of it can go into Spending, and else into the wallet we made (`home`), each by the way that is there. */
function withMove(of: SpendNow, ways: readonly Way[] | null, home: string | null): SpendNow {
  const { brought } = of;
  if (!brought?.amount || brought.pays) return of;
  const most = (to: Way['to']): Scaled =>
    dec(ways?.find((one) => one.from === 'wallet' && one.to === to && isDollar(one.asset) && !one.off)?.most) ?? ZERO;
  const [into, out] = [most('spending'), most('somebody')];
  if (into >= CENT) return { ...of, brought: { ...brought, move: written(into) } };
  return home !== null && out >= CENT ? { ...of, brought: { ...brought, home: { to: home, amount: written(out) } } } : of;
}

/** The way out that ends in Spending, or the one to the own wallet. */
interface Out {
  readonly way: Leaving;
  readonly to: 'spending' | 'wallet';
}
/**
 * One that is shut for good says why. One that only waits for more free money is still the way: what holds that money is exactly what is asked here.
 * Null: none could be read.
 */
function outOf(ways: readonly Way[] | null, free: Dec | null): Out | { readonly shut: string } | null {
  const all = ways?.filter((one) => one.from === 'trading' && isDollar(one.asset)) ?? [];
  for (const to of ['spending', 'wallet'] as const) {
    const way = all.find((one) => one.to === to && !one.off?.closed);
    const fee = dec(way?.fee);
    if (way && fee !== null) return { to, way: { free: dec(free), fee, least: dec(way.least), most: null } };
  }
  const shut = all.length > 0 && all.every((one) => one.off?.closed) ? all[0]?.off : null;
  return shut ? { shut: shut.words } : null;
}
/** A stop that has fired and still sells is "Not yet" only there. What it leaves nobody knows, and then nothing is offered. */
const sells = (walk: ReturnType<typeof walkOf>, sight: ReturnType<typeof lookAt>['sight']): boolean =>
  walk.is === 'not yet' && leaving(sight, ZERO).is !== 'missing';
/** The account is read every few seconds, and can be this far behind the exchange's own list of what left. */
const SHOWS_MS = 1_000;
/** After this long it was surely read again, whatever the two clocks say. */
const LEFT_LATELY_MS = 60_000;
/** When it last went a step further: it is prepared first, then signed, and only then does it leave. */
const wentAt = ({ startedAt, steps }: Move): number => Math.max(startedAt, ...steps.flatMap(({ at }) => at ?? []));
/** Money has just left trading, and this reading of the account is from before that. */
const leftSince = (moves: readonly Move[] | null, at: number): boolean =>
  (moves ?? []).some(
    (one) =>
      one.from.where === 'trading' &&
      (one.state === 'moving' || one.state === 'asking') &&
      at < wentAt(one) + SHOWS_MS &&
      Date.now() - wentAt(one) < LEFT_LATELY_MS,
  );
const NOBODY = { is: 'known', value: null, at: 0 } as const;
const UNREAD: FromTrading = { most: null, arrives: null, fee: null, to: null, held: 'unread', reaches: false, words: null, next: null };

export function createSpend({
  mine,
  pay,
  signs,
  networks,
  plan,
  have,
  ways,
  home,
  openOurs,
  moves,
  withdrawable,
  around,
  worstDay,
  pace,
}: SpendDeps): SpendPart & { behind(out: Dec): Behind | null } {
  /** Undefined: a part of it is on its way for the first time. */
  const asked = (get: Get) => {
    const about = around(get);
    const own = about && reading(get, about);
    // A loan stands on the coins behind it and on nothing else: a forced sale takes those and never a dollar, so it holds none back here. What it is and
    // that it goes on says "Can I walk away?".
    return own
      ? {
          own: own.loans === null ? own : { ...own, loans: '0' },
          out: outOf(valueOf(get(ways)), withdrawable(get)),
          days: valueOf(get(worstDay)),
        }
      : undefined;
  };
  // What the exchange lets go stands beside this on the Trading card, which follows every reading of the account. Judged only at its own pace, this said
  // $5,483.32 under a card of $5,483.41 (#22837). That figure changes with a reading of the account and not with every price, so it is heard of at once.
  const paced: Pace = { ...pace, but: derive((get): readonly unknown[] => [get(pace.but), withdrawable(get)]) };
  const trading = derive((get): Known<FromTrading | null> => {
    if (get(mine) === null) return NOBODY;
    const now = asked(get);
    if (!now) return { is: 'loading' };
    const { own, out, days } = now;
    if (moves && leftSince(valueOf(get(moves)), own.at ?? own.now)) return { is: 'loading' };
    const known = (value: FromTrading): Known<FromTrading> => ({ is: 'known', value, at: own.at ?? own.now });
    if (!out) return known({ ...UNREAD, words: 'I can’t read right now how money leaves trading.' });
    if ('shut' in out) return known({ ...UNREAD, most: '0', arrives: '0', held: 'shut', words: out.shut });
    const walk = walkOf(own, days);
    // Alone its reason, such as a program that may trade here, reads as if it had nothing to do with what can be spent.
    if (walk.is === 'cant tell') return known({ ...UNREAD, words: `Available transfer from Trading unknown. ${walk.line}` });
    const { sight, marketOf } = lookAt(own);
    const { amount, arrives, held, reason, kept, next } = leaves(sight, out.way, { worstDay: days });
    if (sells(walk, sight))
      return known({ ...UNREAD, most: '0', arrives: '0', fee: str(out.way.fee), to: out.to, held: 'missing', words: walk.line });
    // What the exchange lets go can be less than what the trades could spare, and then nothing is held back for one without a stop. It still has none.
    const after = leaving(sight, amount ?? ZERO);
    const words = {
      // Where something can still leave, each part that stays says why. Where nothing can, it is the line of "Can I walk away?".
      missing:
        amount !== ZERO && kept.length > 0
          ? kept.map((one) => knowingOurs(one.words, own.covers.get(marketOf(one.market)))).join(' ')
          : walk.line,
      unread: `Available transfer from Trading unknown.${reason ? ` ${reason.words}` : ''}`,
    };
    return known({
      most: amount === null ? null : str(amount),
      arrives: arrives === null ? null : str(arrives),
      fee: str(out.way.fee),
      to: out.to,
      held,
      reaches: after.is === 'holds' && after.open,
      words: held === 'missing' || held === 'unread' ? words[held] : after.is === 'missing' ? walk.line : null,
      next: next && { market: marketOf(next.market), stop: str(next.price), first: next.first, more: written(next.more) },
    });
  }, paced);
  let last: { readonly whose: string; readonly wallet: string | null; readonly at: number; readonly of: SpendNow } | null = null;
  const now = derive((get): Known<SpendNow | null> => {
    const whose = get(mine);
    if (last?.whose !== whose) last = null;
    if (whose === null) return NOBODY;
    const all = get(have);
    if (!('value' in all)) return all;
    if (all.value.copied) return NOBODY;
    const [paying, signing] = [get(pay), signs !== undefined && valueOf(get(signs)) === true];
    // The wallet alone would be said for a moment with what is promised in it.
    if (signing && paying.is === 'loading') return { is: 'loading' };
    const pockets = pocketsOf(
      { ...all.value, networks: networks?.(get), onHome: asWritten(all.value).holdings },
      paying,
      billsOf(get(plan), all.value.places),
      signing,
    );
    const wallet = all.value.places.find((one) => one.where === 'wallet' && !one.aside)?.address?.toLowerCase() ?? null;
    const value = pockets?.brought ? withMove(pockets, valueOf(get(ways)), home ? get(home) : null) : pockets;
    const pays = paying.is === 'known' ? paying.value.off === null : paying.is !== 'old' && !signing;
    if (value && all.is === 'known' && pays && value.parts.every(({ amount }) => amount !== null))
      last = { whose, wallet, at: all.at, of: value };
    if (value && (all.is === 'old' || !pays) && last) return { ...all, value: { ...value, earlier: { at: last.at, of: last.of } } };
    const other = valueOf(paying)?.brought;
    // Every place went silent. What was there in this same wallet stays told, with its time.
    if (
      !value &&
      last &&
      last.wallet === wallet &&
      last.of.brought?.name === (valueOf(paying) ? other : last.of.brought?.name) &&
      last.of.now !== '0'
    )
      return { is: 'old', at: last.at, value: { ...silentOf(last.of), earlier: { at: last.at, of: last.of } } };
    return value ? { ...all, value } : { is: 'unknown', why: `${other ?? 'What you can spend'} can’t be read right now.` };
  });
  const keysOf =
    (...names: string[]) =>
    (): readonly string[] => {
      const user = mine.read();
      return user === null ? [] : names.map((name) => `next-${name}:${user}`);
    };
  return {
    now: followed(now, keysOf('money-partner-holds', 'money-spaces', 'people-pay'), {
      part: (one) => ('value' in one ? (one.value?.parts.find(({ pocket }) => pocket === 'spending')?.amount ?? null) : null),
      tells: keysOf('money-pay-yourself'),
    }),
    trading,
    behind(out) {
      const now = asked((one) => one.read());
      const amount = dec(out);
      if (!now || amount === null) return null;
      const { own, days, out: way } = now;
      const walk = walkOf(own, days);
      const { sight, marketOf } = lookAt(own);
      const does = leaving(sight, amount);
      if (does.is === 'unread' || walk.is === 'cant tell') return null;
      if (does.is === 'missing' && way && !('shut' in way) && mayLeave(sight, way.way, amount))
        return { holds: true, words: 'Remaining funds cover potential losses on positions and open orders.' };
      if (does.is === 'missing' || walk.is === 'not yet')
        return { holds: false, words: `${walk.line} A larger transfer increases liquidation risk.` };
      const sides = own.positions.map(({ side }) => side);
      if (does.is === 'holds') return does.open ? { holds: true, words: `${marginAtStops(stopNouns(sides))}.` } : null;
      const { over, late } = does;
      const trade = late && own.positions.find(({ symbol }) => symbol === marketOf(late.market));
      const first =
        trade && late
          ? `The exchange could liquidate your ${late.market} ${trade.side} before its ${stopNoun(trade.side)}${late.stop === null ? '' : ` at ${price(str(late.stop), str(late.stop))}`}.`
          : `If the price reaches every ${stopNouns(sides)} at once, the exchange could liquidate a position first.`;
      return { holds: false, words: `That’s ${usd(written(over))} above the estimated transfer limit. ${first}` };
    },
    savesOn: () => valueOf(pay.read())?.chainId ?? null,
    openOurs: async () => void (await openOurs?.()),
    mayLeave(out) {
      const now = asked((one) => one.read());
      const amount = dec(out);
      if (!now?.out || 'shut' in now.out || amount === null) return false;
      const walk = walkOf(now.own, now.days);
      const { sight } = lookAt(now.own);
      if (walk.is === 'cant tell' || sells(walk, sight)) return false;
      return mayLeave(sight, now.out.way, amount);
    },
  };
}
