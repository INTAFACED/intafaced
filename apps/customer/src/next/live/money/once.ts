/**
 * Money on its way between two of the person's own places, counted once. Trading is read every two seconds, the wallet every ten, and the lists that
 * say "on its way" every fifteen. So the money often lies in its new place already, or still in its old one, while its list says that it is between
 * them. What a place shows comes first: the money has left when its old place falls by it, and it is there when its new place rises by it.
 * Only while a list says that it flies does it count without that, once its old place was surely read again.
 */
import { add, compare, dec, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec, Time } from '../../plug';
import type { Where } from '../../plug/money';
import { has, type Answer } from '../store';
import type { Between } from './have';

export interface Way extends Between {
  /** The wallet and block where its own list records the debit. */
  readonly debit?: { readonly id: string; readonly block: number };
  /**
   * The place that isn't the wallet and this list were read together, at this block. `id`: the wallet it goes to or comes from, on that same network. So by the
   * two blocks it is known which of the places has it, also where a payment and what came for it lie between two reads of the wallet, and nothing is seen to move.
   */
  readonly read?: { readonly id: string; readonly block: number };
  /** The very block it is in, where its list says it. */
  readonly block?: number;
  readonly from: Where;
  /** What its old place loses. What arrives (`amount`) can be less, by the fee. */
  readonly takes: Dec;
  /** Its list says that it is there. */
  readonly there?: true;
  /** No list tells it yet: this browser sent it. */
  readonly unsaid?: true;
  /**
   * What the wallet's own lists say of it, where it goes there. They are read apart from the wallet, and can be behind it. A protected account says it
   * together with what lies in it.
   */
  readonly arrival?: Arrival;
  /** For one that this browser sent from the wallet: up to which block the wallet's list is whole. Without a `debit` it doesn't have it yet. */
  readonly departs?: Pick<Arrival, 'whole'>;
  /** When it left its old place and when it reached the new one, as its list says, and when that list was read. */
  readonly leftAt?: Time;
  readonly cameAt?: Time;
  readonly heardAt?: Time;
  /** As its list counts it, its new place can't have it for some time yet. */
  readonly far?: true;
}
export interface Arrival {
  /** The wallet it lies in, and the block it came with. Left out: no list has it, or not with its block. */
  readonly came?: { readonly id: string; readonly block: number };
  /** Up to which block each list is whole, by its wallet. Null: nobody can read it there. Undefined: it is still being read. */
  readonly whole: Readonly<Record<string, number | null | undefined>>;
}
/** What lies in one place now. The wallet is one for each network, because one can be silent while the other answers. */
export interface Lying {
  readonly block?: number;
  /** Savings and protected money: the block they were read at, and the wallet that their money comes from and goes to. */
  readonly read?: Way['read'];
  readonly id: string;
  readonly where: Where;
  /** Null: it didn't answer, and what it said before proves nothing now. */
  readonly coins: readonly { readonly asset: string; readonly amount: Dec }[] | null;
  readonly unread?: readonly string[];
  /** When it was read. */
  readonly at?: number | undefined;
  /** It was asked and didn't answer. Left out: it answered, or is still being read. */
  readonly silent?: boolean;
  /** Trading: what the account is worth, which the total counts. It is another read than its cash, up to two seconds apart. */
  readonly worth?: Dec | null;
  /** It is read less often than others of its kind: after this long it was surely read again. */
  readonly againMs?: number;
}
/**
 * `apart`: only one of trading's two reads knows of a move, or a new place shows it before its old one was read again, so the sum of now would have it
 * twice or not at all.
 * `asks`: reading the lists and places again tells it, so nobody has to wait for their turn. `asksFrom`: no answer from before this moment can tell it.
 * `flying`: every move that its new place doesn't show yet, whatever its list says.
 * `landed`: every move that its list still says is on its way, and that lies in one of its two places already.
 * `unknown`: nobody can tell whether their new place has these already, so they are in no sum and have to be named.
 */
export type Moving = Answer<readonly Between[]> & {
  readonly apart?: true;
  readonly asks?: true;
  readonly asksFrom?: Time;
  readonly flying?: readonly string[];
  readonly landed?: readonly string[];
  readonly unknown?: readonly Between[];
};

/** After this long a place was surely read again. */
const AGAIN_MS: Readonly<Record<Where, number>> = {
  trading: 5_000,
  wallet: 13_000,
  spending: 13_000,
  savings: 11_000,
  protected: 11_000,
  ideas: 9_000,
  orders: 13_000,
};
/**
 * A place that doesn't answer any more gets this long to be read again: as long as it stands with what it said (`stands.ts`). One that never answered
 * stands nowhere with an amount, so what the list says is all that anybody knows of it.
 */
const SLOW_MS = 10 * 60_000;
/** The lists are read at least this often, so money can have moved this long before its list was seen to say so. */
const LIST_MS = 20_000;
const KEEP_MS = 60 * 60_000;
/** So long a page waits to hear whether money had moved before it first looked there. Every list and place is asked again meanwhile. */
const ASKS_MS = 20_000;
/** Whoever is asked for a balance can be this far behind what its list says: a network's node more than a service that keeps both. */
const LAGS_MS = 1_000;
const NODE_LAGS_MS = 3_000;
/** They are asked again this often, and never sooner than the second one. */
const ASKS_EVERY_MS = 2_500;
const ASKS_SOONEST_MS = 500;
/**
 * When the lists and places are asked again after `askedAt`. `from` (`asksFrom`): an answer from before it says nothing, and the first one after it does. So
 * that is when they are asked, and nobody waits out a turn that began too early.
 */
export const asksNext = (askedAt: Time, from?: Time): Time =>
  askedAt + (from !== undefined && from > askedAt ? Math.min(Math.max(from - askedAt, ASKS_SOONEST_MS), ASKS_EVERY_MS) : ASKS_EVERY_MS);
/** What moved longer ago than this is in every balance that is read now. */
const LATELY_MS = 3 * 60_000;
/** So many moves at once are held against one change of trading. */
const MOST_TOGETHER = 6;
/** After this long both of trading's reads came again. What only one of them says then, the other won't. */
const APART_MS = 4_000;

interface Step {
  readonly id: string;
  readonly block: number | undefined;
  readonly where: Where;
  readonly asset: string;
  readonly up: boolean;
  readonly at: number;
  /** As much of it as no move has explained yet. */
  rest: Scaled;
  /** The moves it was last held against, to be one or several of them together. */
  tried?: string;
}
interface Known {
  way: Way;
  readonly first: number;
  /** When this browser sent it, written down before its wallet was asked. Null: another device did, or a list told it first. */
  readonly sentAt: Time | null;
  /** When its list first said that it is on its way. */
  toldAt: number | null;
  left: boolean;
  landed: boolean;
  thereAt: number | null;
  /** What trading was worth before it moved there. Null: not looked at yet. */
  worth: Scaled | null;
  apartAt: number | null;
  /** By the blocks its list was read at: the last one before it moved, and the first one with it. */
  before: number | null;
  landedBy: number | null;
  /** Since when nobody can tell whether the wallet has it already. */
  unsureAt: number | null;
  /** When its new place showed it while its old one still did. */
  twiceAt: number | null;
  /** Both of trading's reads have it, or nobody can tell any more. */
  whole: boolean;
  /** It had left when this page first looked, so nobody saw it leave, and perhaps nobody will see it arrive. */
  readonly met: boolean;
  /** What of its places was looked through for it. Each is once: later a change there is another move's. */
  readonly sought: Set<string>;
}

const FIFTY = dec('50')!;
/** Trades change the dollars in the trading account all the time, so there only the amount itself proves a move. */
const isBy = (where: Where, step: Scaled, amount: Scaled): boolean => {
  if (where !== 'trading') return compare(add(step, step), amount) >= 0;
  const off = compare(step, amount) < 0 ? sub(amount, step) : sub(step, amount);
  return compare(times(off, FIFTY), amount) <= 0;
};

/**
 * Whether a wallet that has more now can have got it from this move, though it isn't just as much: somebody else can have paid them meanwhile, or both came
 * between two reads. The wallet's own list says it, once it is whole up to the block of that read. Null: it isn't yet. Nobody can read it: then yes.
 */
function canBe({ way, sentAt }: Known, step: Step, amount: Scaled): boolean | null {
  if (!step.up) return canLeave(way, sentAt, step);
  const { arrival } = way;
  if (!arrival || step.rest === amount || step.block === undefined) return true;
  const { came, whole } = arrival;
  if (came?.id === step.id) return came.block <= step.block;
  if (!(step.id in whole) || whole[step.id] === null) return true;
  return (whole[step.id] ?? -1) >= step.block ? false : null;
}

/**
 * Whether a wallet that has less now can have lost it to this move. It pays others too: a fall from before this one was sent is another's, and so is one that
 * the wallet's own list has no such payment for. Where that list isn't whole up to that block yet, `isAheadOfList` waits for it first.
 */
function canLeave({ from, debit, departs }: Way, sentAt: Time | null, step: Step): boolean {
  if (from !== 'wallet') return true;
  if (sentAt !== null && step.at < sentAt) return false;
  if (step.block === undefined) return true;
  if (debit) return debit.id !== step.id || debit.block <= step.block;
  const whole = departs?.whole[step.id];
  return typeof whole !== 'number' || whole < step.block;
}

/** Its list was read at this block, and says whether it has moved. */
function heardAt(one: Known, block: number): void {
  if (one.way.there) {
    one.landedBy = one.landedBy === null ? block : Math.min(one.landedBy, block);
    if (one.before !== null && one.before >= one.landedBy) one.before = one.landedBy - 1;
    return;
  }
  one.before = Math.max(one.before ?? block, block);
  // The network took back the block it was in.
  if (one.landedBy !== null && one.landedBy <= one.before) one.landedBy = null;
}

const blockOf = ({ block, read }: Pick<Lying, 'block' | 'read'>): number | undefined => block ?? read?.block;

/** By the block that the list of its new place has it in: whether that place was read with it or before it. Null: these can't tell. */
function byList({ arrival, asset }: Way, places: readonly Lying[]): 'here' | 'flies' | null {
  const came = arrival?.came;
  const place = came && places.find(({ id }) => id === came.id);
  const block = place && blockOf(place);
  if (!came || !place?.coins || block === undefined || place.unread?.includes(asset)) return null;
  return block >= came.block ? 'here' : 'flies';
}

/**
 * On a page that was opened while it moved: whether one of its two places was last read before it can have shown the move, or its list before its new
 * place was first read. Counted then, it would be in the sum twice or not at all. Then from when on an answer of that one is late enough, else null.
 */
function earlyUntil(
  { way, met, first: metAt, thereAt }: Known,
  places: readonly Lying[],
  firstAt: (id: string) => Time | undefined,
): Time | null {
  const { from, to, there, leftAt, heardAt, debit, arrival, far } = way;
  if (!met || leftAt === undefined) return null;
  const cameAt = way.cameAt ?? thereAt ?? metAt;
  const isLong = (since: Time) => metAt - since > LATELY_MS;
  // it was there already when the page was opened, and long ago
  if (there && thereAt === metAt && isLong(way.cameAt ?? leftAt)) return null;
  const lags = (where: Where) => (where === 'wallet' || where === 'protected' ? NODE_LAGS_MS : LAGS_MS);
  const ifBefore = (at: Time | undefined, until: Time) => (at !== undefined && at < until ? until : null);
  const [old, next] = [from, to].map((where) => places.find((one) => one.where === where && one.coins !== null));
  const left = !debit && !isLong(leftAt) ? ifBefore(old?.at, leftAt + lags(from)) : null;
  if (left !== null) return left;
  if (there) return next?.at ? ifBefore(next.at, cameAt + lags(to)) : null;
  const first = next && firstAt(next.id);
  return !arrival && !far && first !== undefined ? ifBefore(heardAt, first + lags(to)) : null;
}

/**
 * Its wallet and that wallet's own list were read up to the same block, and the list has nothing that left: so all of it lies there still. A quiet network
 * makes no new block, so no answer of it is ever later than the move (`earlyUntil`), and this alone tells.
 */
const isStillThere = ({ from, departs, debit, there }: Way, places: readonly Lying[]): boolean =>
  from === 'wallet' &&
  !debit &&
  !there &&
  !!departs &&
  places.some(({ id, block, coins }) => {
    const whole = departs.whole[id];
    return coins !== null && block !== undefined && typeof whole === 'number' && whole >= block;
  });

/** Whether its place that isn't the wallet was read before the very block it is in, so that place doesn't have it yet, whatever a list says. */
const isBehind = ({ read, block }: Way): boolean => read !== undefined && block !== undefined && read.block < block;

/** Its old place has a list of its own of what left it, and no block of the wallet's tells that. */
const tellsItself = ({ from }: Pick<Way, 'from'>): boolean => from === 'trading' || from === 'spending';

/** Whether only one of its two places has shown the block yet that this one landed in. */
function isAhead(way: Way, places: readonly Lying[]): boolean {
  const { read, block, asset } = way;
  if (byList(way, places) === 'flies' || isBehind(way)) return true;
  const wallet = read && places.find(({ id }) => id === read.id);
  if (!wallet || block === undefined) return false;
  return !wallet.coins || !!wallet.unread?.includes(asset) || (wallet.block !== undefined && wallet.block < block);
}

/** Whether only one of trading's two reads has this move. */
function isApart(one: Known, worth: Scaled | null, now: number): boolean {
  const { from, to, takes, amount } = one.way;
  const into = to === 'trading';
  if (one.whole || worth === null || (!into && from !== 'trading')) return false;
  one.worth ??= worth;
  const by = into ? sub(worth, one.worth) : sub(one.worth, worth);
  const [cash, all] = [into ? one.landed : one.left, compare(add(by, by), dec(into ? amount : takes) ?? ZERO) >= 0];
  if (!cash && !all) one.worth = worth;
  if (cash === all) {
    one.whole = cash;
    one.apartAt = null;
    return false;
  }
  one.apartAt ??= now;
  one.whole = now - one.apartAt >= APART_MS;
  return !one.whole;
}

/** Remembers for one person at a time, and only while the page is open. */
export function createOnce(): (whose: string, places: readonly Lying[], ways: Answer<readonly Way[]>) => Moving {
  let person: string | null = null;
  let lay = new Map<string, Map<string, Scaled>>();
  let steps: Step[] = [];
  let known: Map<string, Known> | null = null;
  /** What had arrived before anybody looked: it lies in its place. */
  let settled = new Set<string>();
  /**
   * On a page just opened this browser says that it sent something, and no list does yet. Nobody saw it leave, so either it lies in its old place still, or
   * it is in no sum. The wallet's list tells it once it is whole up to the wallet's own block. For another place the next answer of its list does.
   */
  function isUnsaid({ way, met, left }: Known, places: readonly Lying[]): boolean {
    if (!met || left || !way.unsaid || way.leftAt === undefined) return false;
    if (!way.departs) return tellsItself(way);
    return places.some(({ id, block, coins }) => {
      if (coins === null || !(id in way.departs!.whole)) return false;
      const whole = way.departs!.whole[id];
      return whole === undefined || whole === null || (block !== undefined && whole < block);
    });
  }

  /** The first answer of each place on this page. What lay in it was never seen to arrive. */
  let firsts = new Map<string, Pick<Lying, 'at' | 'block' | 'coins'>>();
  const firstAt = (id: string) => firsts.get(id)?.at;

  /**
   * Whether its new place can have had it when this page first read it: no list has it, and none is whole up to that block. From then on it is seen to
   * rise. `unknown`: nobody can read such a list, and enough of that coin lay there.
   */
  function byFirst({ way: { arrival, asset, amount, to } }: Known, places: readonly Lying[]): 'unsure' | 'unknown' | null {
    if (!arrival || arrival.came) return null;
    let says: 'unknown' | null = null;
    for (const { id, where } of places) {
      const first = where === to && id in arrival.whole ? firsts.get(id) : undefined;
      if (!first) continue;
      const whole = arrival.whole[id];
      if (whole === undefined || (whole !== null && first.block !== undefined && whole < first.block)) return 'unsure';
      const had = first.coins?.find((one) => one.asset === asset)?.amount;
      if (whole === null && compare(dec(had ?? null) ?? ZERO, dec(amount) ?? ZERO) >= 0) says = 'unknown';
    }
    return says;
  }

  function look(places: readonly Lying[], now: number): void {
    for (const { id, where, coins, block, read, at, unread = [] } of places) {
      if (coins === null) continue;
      if (!firsts.has(id)) firsts.set(id, { at, block: block ?? read?.block, coins });
      const [was, is] = [lay.get(id), new Map<string, Scaled>()];
      for (const { asset, amount } of coins) is.set(asset, add(is.get(asset) ?? ZERO, dec(amount) ?? ZERO));
      for (const asset of unread) if (!is.has(asset) && was?.has(asset)) is.set(asset, was.get(asset)!);
      lay.set(id, is);
      if (!was) continue;
      for (const asset of new Set([...was.keys(), ...is.keys()])) {
        const by = sub(is.get(asset) ?? ZERO, was.get(asset) ?? ZERO);
        if (by !== ZERO) steps.push({ id, block: block ?? read?.block, where, asset, up: by > ZERO, at: now, rest: by > ZERO ? by : -by });
      }
    }
    steps = steps.filter((one) => now - one.at < KEEP_MS);
  }
  /** The changes of a place that can be this move, the one by just its amount first. */
  const changes = (one: Known, where: Where, up: boolean, amount: Scaled): Step[] =>
    steps
      .filter(
        (each) =>
          each.where === where &&
          each.asset === one.way.asset &&
          each.up === up &&
          each.at >= one.first - LIST_MS &&
          each.rest > ZERO &&
          isBy(where, each.rest, amount) &&
          canBe(one, each, amount) !== false,
      )
      .sort((a, b) => Number(b.rest === amount) - Number(a.rest === amount));
  /**
   * The wallet changed since this was sent, and its own list isn't whole up to that block yet. That can be this one or another payment, and where something
   * came in between the same two reads no fall is seen at all. So nobody can tell where it lies until the list is read again.
   */
  const isAheadOfList = ({ way: { from, asset, debit, departs }, first, sentAt }: Known): boolean =>
    from === 'wallet' &&
    !debit &&
    !!departs &&
    steps.some((each) => {
      const whole = departs.whole[each.id];
      if (!(each.id in departs.whole) || whole === null || each.block === undefined || each.asset !== asset) return false;
      return each.at >= (sentAt ?? first - LIST_MS) && (whole ?? -1) < each.block;
    });
  /**
   * Trading is read every two seconds, so two moves can lie in one change of it. That is as much as neither of them, and there only the amount proves a move.
   * So a change that several moves fit better together than any one by itself becomes one change for each of them.
   */
  function parts(all: readonly Known[]): void {
    for (const up of [true, false]) {
      const open = all
        .filter(({ way, landed, left }) => (up ? way.to === 'trading' && !landed : way.from === 'trading' && !left))
        .slice(-MOST_TOGETHER)
        .map((one) => ({ one, amount: dec(up ? one.way.amount : one.way.takes) ?? ZERO }));
      if (open.length < 2) continue;
      for (const step of [...steps]) {
        if (step.where !== 'trading' || step.up !== up || step.rest <= ZERO) continue;
        const can = open.filter(({ one, amount }) => one.way.asset === step.asset && amount > ZERO && step.at >= one.first - LIST_MS);
        const key = can.map(({ one }) => one.way.id).join(' ');
        if (can.length < 2 || step.tried === key) continue;
        step.tried = key;
        let best: { readonly off: Scaled; readonly of: readonly Scaled[] } | null = null;
        for (let set = 1; set < 1 << can.length; set += 1) {
          const of = can.filter((_, i) => set & (1 << i)).map(({ amount }) => amount);
          const sum = of.reduce((a, b) => add(a, b), ZERO);
          const off = compare(step.rest, sum) < 0 ? sub(sum, step.rest) : sub(step.rest, sum);
          if (!isBy('trading', step.rest, sum)) continue;
          if (!best || compare(off, best.off) < 0 || (off === best.off && of.length < best.of.length)) best = { off, of };
        }
        if (!best || best.of.length < 2) continue;
        steps.push(...best.of.map((rest) => ({ ...step, rest })));
        step.rest = ZERO;
      }
    }
  }
  /** Whether a place changed by this move. What explains one move explains no other. */
  function moved(one: Known, where: Where, up: boolean, amount: Scaled): boolean {
    const step = changes(one, where, up, amount)[0];
    if (!step) return false;
    step.rest = compare(step.rest, amount) > 0 ? sub(step.rest, amount) : ZERO;
    one.sought.add(`${where} ${up}`);
    return true;
  }
  /** The blocks say that this place has changed by it. What explains this one explains no other. */
  function explains(one: Known, where: Where, up: boolean): void {
    const key = `${where} ${up}`;
    if (!one.sought.has(key)) moved(one, where, up, dec(one.way.amount) ?? ZERO);
    one.sought.add(key);
  }

  /**
   * The wallet has more than before, no list says why, and the savings were last read before that block. So it can have come from there and still be counted
   * there. Their next answer is of that block or later, and says it.
   */
  const mayBeTheirs = (places: readonly Lying[], now: number): boolean =>
    places.some(({ read, coins }) =>
      steps.some(
        (one) =>
          read !== undefined &&
          one.up &&
          one.id === read.id &&
          one.block !== undefined &&
          one.block > read.block &&
          now - one.at < AGAIN_MS.savings &&
          one.rest > ZERO &&
          coins?.some(({ asset, amount }) => asset === one.asset && compare(dec(amount) ?? ZERO, one.rest) >= 0),
      ),
    );

  /**
   * Another device sent it and no list tells it yet. Protected money shows more than before and the wallet was last read before that, so it can lie in both.
   * Or the wallet shows less and protected money was last read before that, so it can lie in neither. The next answer of the one that is behind says it.
   */
  const mayBeProtected = (places: readonly Lying[], now: number): boolean =>
    places.some(({ id, where, read, coins }) => {
      const wallet = where === 'protected' && coins && read ? places.find((one) => one.id === read.id) : undefined;
      const [next, block] = [read?.block, wallet?.block];
      if (!wallet?.coins || next === undefined || block === undefined) return false;
      const holds = (asset: string) => dec(wallet.coins!.find((one) => one.asset === asset)?.amount ?? null) ?? ZERO;
      return steps.some((one) => {
        if (one.rest <= ZERO || one.block === undefined) return false;
        if (one.id === id) return one.up && one.block > block && now - one.at < AGAIN_MS.wallet && compare(holds(one.asset), one.rest) >= 0;
        return one.id === wallet.id && !one.up && one.block > next && now - one.at < AGAIN_MS.protected;
      });
    });

  /**
   * Where a move lies whose list and wallet both say their block. Its other place has it exactly when the list says so. `unsure`: the wallet's block is between
   * the two that tell, or it has yet to show what the other place shows already. Null: these blocks can't tell, or not for so long that nothing waits for it.
   */
  function byBlock(one: Known, places: readonly Lying[], now: number): 'nothing' | 'flies' | 'here' | 'unsure' | null {
    const { read, from, to, asset, there, block } = one.way;
    const wallet = read && places.find(({ id }) => id === read.id);
    if (!wallet?.coins || wallet.block === undefined || wallet.unread?.includes(asset)) return null;
    const into = to === 'wallet';
    const has =
      block !== undefined
        ? wallet.block >= block
        : one.landedBy !== null && wallet.block >= one.landedBy
          ? true
          : one.before !== null && wallet.block <= one.before
            ? false
            : null;
    const other = into ? from : to;
    const behind = isBehind(one.way);
    // Its new place shows it, and its old one was read before it: in both.
    const isTwice = into ? has === true && behind : !has && there === true && !behind;
    if (has === null || isTwice) {
      one.unsureAt ??= now;
      // Where its very block is known, it is in both for as long as the one that is behind isn't read again.
      return block !== undefined || now - one.unsureAt < AGAIN_MS.wallet ? 'unsure' : null;
    }
    one.unsureAt = null;
    if (has) explains(one, 'wallet', into);
    if (!has && (!there || behind)) return 'nothing';
    one.left = true;
    if (!has || behind) return 'flies';
    explains(one, other, !into);
    one.landed = true;
    return 'here';
  }

  return (whose, places, ways) => {
    const now = Date.now();
    if (person !== whose) [person, lay, steps, known, settled, firsts] = [whose, new Map(), [], null, new Set(), new Map()];
    look(places, now);
    if (!has(ways)) return ways;
    const opened = known === null;
    const before = known ?? new Map<string, Known>();
    known = new Map();
    for (const way of ways.value) {
      const last = before.get(way.id);
      // One transaction can carry two payments. What leaves the wallet arrives whole, so another amount is another payment.
      const had =
        last && (way.from !== 'wallet' || last.way.from !== 'wallet' || dec(last.way.amount) === dec(way.amount)) ? last : undefined;
      if (settled.has(way.id)) continue;
      // By its block the wallet had lost it when this page first read it. The wallet's own list often comes after that first look.
      const debitAt = way.debit && firsts.get(way.debit.id)?.block;
      const met = opened || (!!way.debit && debitAt !== undefined && debitAt >= way.debit.block);
      const one: Known = had ?? {
        way,
        first: now,
        sentAt: (way.unsaid && way.from === 'wallet' && way.leftAt) || null,
        toldAt: null,
        left: met && !way.unsaid,
        landed: false,
        thereAt: way.there ? now : null,
        worth: null,
        apartAt: null,
        twiceAt: null,
        whole: false,
        before: null,
        landedBy: null,
        unsureAt: null,
        met,
        sought: new Set(),
      };
      if (!had && way.there && opened && !isAhead(way, places) && earlyUntil(one, places, firstAt) === null) {
        settled.add(way.id);
        continue;
      }
      known.set(way.id, one);
      // Its list says now that it left. Nobody saw that on a page just opened, and `earlyUntil` waits until its old place was read after it.
      if (one.met && one.way.unsaid && !way.unsaid && tellsItself(way)) one.left = true;
      one.way = one.way.debit && !way.debit ? { ...way, debit: one.way.debit } : way;
      if (!way.there && !way.unsaid) one.toldAt ??= now;
      one.thereAt = way.there ? (one.thereAt ?? now) : null;
      if (way.read) heardAt(one, way.read.block);
    }
    const worth = dec(places.find((one) => one.where === 'trading')?.worth ?? null);
    const againMs = (where: Where) => places.find((one) => one.where === where)?.againMs ?? AGAIN_MS[where];
    let [apart, asks] = [false, false];
    /** From when on the answers can tell each move that is asked for. Null: nobody knows, so perhaps the next one does. */
    const froms: (Time | null)[] = [];
    const [flying, landed, unknown]: [string[], string[], Way[]] = [[], [], []];
    /** The wallet still counts it, so it isn't on its way as well. Where its new place has it already, the wallet has to be read again first. */
    const staysThere = (one: Known): false => {
      one.landed ||= moved(one, one.way.to, true, dec(one.way.amount) ?? ZERO);
      if (isApart(one, worth, now) || one.landed || one.way.there) {
        apart = asks = true;
        froms.push(null);
      }
      // its list can say that it is there before the wallet is read again
      if (one.landed) one.twiceAt = now;
      if (!one.landed && !one.way.there) flying.push(one.way.id);
      return false;
    };
    parts([...known.values()]);
    const counted = [...known.values()].filter((one) => {
      const { from, to, takes, amount } = one.way;
      const told = byBlock(one, places, now);
      if (told !== null) {
        if (told === 'unsure') apart = true;
        // the one that is behind tells it, so nobody waits for its turn
        if (told === 'unsure' && one.way.block !== undefined) {
          asks = true;
          froms.push(null);
        }
        if (told !== 'here') flying.push(one.way.id);
        else if (!one.way.there) landed.push(one.way.id);
        return told === 'flies';
      }
      const answers = places.some((place) => place.where === from && place.coins !== null);
      // its list says that it is there: it goes on counting as on its way until the new place was read after that
      const gone = one.thereAt === null ? 0 : now - one.thereAt;
      // the wallet's first network is the exchange's own, where it pays out
      const there = places.find((place) => place.where === to);
      const again =
        !there || (there.coins === null ? there.silent && !lay.has(there.id) : there.at === undefined || there.at >= (one.thereAt ?? 0));
      const over = one.thereAt !== null && gone >= againMs(to) && (again || gone >= SLOW_MS);
      const debit = one.way.debit;
      const source = debit && places.find((place) => place.where === 'wallet' && place.id === debit.id);
      if (debit && source?.coins && !source.unread?.includes(one.way.asset) && source.block !== undefined) {
        // The wallet still includes it, even if trading has already credited it. A timeout cannot settle that disagreement.
        if (source.block < debit.block) {
          return staysThere(one);
        }
        if (!over && !one.left) {
          moved(one, from, false, dec(takes) ?? ZERO);
          one.left = true;
        }
      }
      // That list is surer than any fall seen before, which was another payment's then.
      if (isStillThere(one.way, places)) {
        one.left = false;
        one.unsureAt = null;
        return staysThere(one);
      }
      if (!one.left && !over && isAheadOfList(one) && now - (one.unsureAt ??= now) < ASKS_MS) {
        apart = asks = true;
        froms.push(null);
        flying.push(one.way.id);
        return false;
      }
      one.left ||= !over && moved(one, from, false, dec(takes) ?? ZERO);
      const late = !one.left && answers && one.toldAt !== null && now - one.toldAt >= againMs(from);
      one.left ||= late;
      // The wallet has more, and its own list can't say yet whether that is this one or somebody else's.
      const other = one.left && !one.landed ? changes(one, to, true, dec(amount) ?? ZERO)[0] : undefined;
      if (other && canBe(one, other, dec(amount) ?? ZERO) === null) {
        one.unsureAt ??= now;
        if (now - one.unsureAt < ASKS_MS) {
          apart = asks = true;
          froms.push(null);
          flying.push(one.way.id);
          return false;
        }
      }
      // the exchange can also put it back, before its list says that it didn't go
      const back = () => from === 'trading' && moved(one, from, true, dec(takes) ?? ZERO);
      one.landed ||= one.left && (moved(one, to, true, dec(amount) ?? ZERO) || back());
      // No list tells the block of a move to or from one of these, and Spending is read as seldom as the wallet. So its new place can show it before its
      // old one was read again. So can trading, where nothing says yet with which block a deposit left the wallet: it is read five times as often.
      if (
        (from === 'spending' ||
          (from === 'wallet' && to === 'trading') ||
          [to, from].some((one) => one === 'protected' || one === 'ideas' || one === 'savings')) &&
        !one.left &&
        !one.landed &&
        moved(one, to, true, dec(amount) ?? ZERO)
      ) {
        one.landed = true;
        one.twiceAt = now;
      }
      if (one.left) one.twiceAt = null;
      if (one.twiceAt !== null && now - one.twiceAt < againMs(from)) {
        apart = asks = true;
        froms.push(null);
      }
      // it had moved before anybody could compare the two
      if (from === 'trading' && one.left && (late || one.worth === null)) one.whole = true;
      if (isApart(one, worth, now)) apart = true;
      const listed = byList(one.way, places);
      if (listed === 'here') {
        // what explains this one explains no other
        if (!one.landed) moved(one, to, true, dec(amount) ?? ZERO);
        one.landed = true;
        // the wallet has it, and its old place wasn't read again yet
        if (!one.left && now - (one.unsureAt ??= now) < againMs(from)) {
          apart = asks = true;
          froms.push(null);
        }
      }
      if (!one.landed && listed === null) {
        const first = byFirst(one, places);
        const unsure = first === 'unsure' || isUnsaid(one, places),
          until = earlyUntil(one, places, firstAt);
        if (unsure || until !== null) {
          one.unsureAt ??= now;
          if (now - one.unsureAt < ASKS_MS) {
            apart = asks = true;
            froms.push(unsure ? null : until);
            flying.push(one.way.id);
            return false;
          }
        } else one.unsureAt = null;
        // both of its places were surely read since, so its new one has it, whether anybody saw that or not
        if (one.met && one.way.there && one.way.leftAt !== undefined) one.landed = true;
        else if (first && !over) {
          flying.push(one.way.id);
          unknown.push(one.way);
          return false;
        }
      }
      const flies = !one.landed && (listed === 'flies' || !over);
      if (flies) flying.push(one.way.id);
      else if (one.landed && !one.way.there) landed.push(one.way.id);
      return one.left && flies;
    });
    if (mayBeTheirs(places, now)) apart = true;
    if (mayBeProtected(places, now)) {
      apart = asks = true;
      froms.push(null);
    }
    // The sum waits for all of them, so the last one counts.
    const asksFrom = froms.reduce((last, one) => (last === null || one === null ? null : Math.max(last, one)), 0);
    const only = ({ id, from, to, asset, amount }: Way): Between => ({ id, from, to, asset, amount });
    return {
      ...ways,
      value: counted.map(({ way }) => only(way)),
      ...(apart ? { apart } : {}),
      ...(asks ? { asks } : {}),
      ...(asks && asksFrom ? { asksFrom } : {}),
      flying,
      ...(landed.length > 0 ? { landed } : {}),
      ...(unknown.length > 0 ? { unknown: unknown.map(only) } : {}),
    };
  };
}
