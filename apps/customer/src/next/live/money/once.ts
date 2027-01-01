/**
 * Money on its way between two of the person's own places, counted once. Trading is read every two seconds, the wallet every ten, and the lists that
 * say "on its way" every fifteen. So the money often lies in its new place already, or still in its old one, while its list says that it is between
 * them. What a place shows comes first: the money has left when its old place falls by it, and it is there when its new place rises by it.
 * Only while a list says that it flies does it count without that, once its old place was surely read again.
 */
import { add, compare, dec, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Dec } from '../../plug';
import type { Where } from '../../plug/money';
import { has, LOADING, type Answer } from '../store';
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
  /** Whether it has arrived is still being read from its new place's own list. */
  readonly asks?: true;
}
/** What lies in one place now. The wallet is one for each network, because one can be silent while the other answers. */
export interface Lying {
  readonly block?: number;
  /** Savings: the block they were read at, and the wallet that their money comes from and goes to. */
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
 * `flying`: every move that its new place doesn't show yet, whatever its list says.
 */
export type Moving = Answer<readonly Between[]> & { readonly apart?: true; readonly flying?: readonly string[] };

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
/** So long a page that has just been opened waits to hear whether money had arrived before it looked. */
const ASKS_MS = 5_000;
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
}
interface Known {
  way: Way;
  readonly first: number;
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
}

const FIFTY = dec('50')!;
/** Trades change the dollars in the trading account all the time, so there only the amount itself proves a move. */
const isBy = (where: Where, step: Scaled, amount: Scaled): boolean => {
  if (where !== 'trading') return compare(add(step, step), amount) >= 0;
  const off = compare(step, amount) < 0 ? sub(amount, step) : sub(step, amount);
  return compare(times(off, FIFTY), amount) <= 0;
};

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

/** Whether the wallet hasn't shown the block yet that this one landed in, so that only its other place has it. */
function isAhead({ read, block, asset }: Way, places: readonly Lying[]): boolean {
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
  let opens: number | null = null;

  function look(places: readonly Lying[], now: number): void {
    for (const { id, where, coins, block, unread = [] } of places) {
      if (coins === null) continue;
      const [was, is] = [lay.get(id), new Map<string, Scaled>()];
      for (const { asset, amount } of coins) is.set(asset, add(is.get(asset) ?? ZERO, dec(amount) ?? ZERO));
      for (const asset of unread) if (!is.has(asset) && was?.has(asset)) is.set(asset, was.get(asset)!);
      lay.set(id, is);
      if (!was) continue;
      for (const asset of new Set([...was.keys(), ...is.keys()])) {
        const by = sub(is.get(asset) ?? ZERO, was.get(asset) ?? ZERO);
        if (by !== ZERO) steps.push({ id, block, where, asset, up: by > ZERO, at: now, rest: by > ZERO ? by : -by });
      }
    }
    steps = steps.filter((one) => now - one.at < KEEP_MS);
  }
  /** Whether a place changed by this move. What explains one move explains no other. */
  function moved(one: Known, where: Where, up: boolean, amount: Scaled): boolean {
    const step = steps.find(
      (each) =>
        each.where === where &&
        each.asset === one.way.asset &&
        each.up === up &&
        each.at >= one.first - LIST_MS &&
        each.rest > ZERO &&
        isBy(where, each.rest, amount),
    );
    if (!step) return false;
    step.rest = compare(step.rest, amount) > 0 ? sub(step.rest, amount) : ZERO;
    return true;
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
   * Where a move lies whose list and wallet both say their block. Its other place has it exactly when the list says so. `unsure`: the wallet's block is between
   * the two that tell, or it has yet to show what the other place shows already. Null: these blocks can't tell, or not for so long that nothing waits for it.
   */
  function byBlock(one: Known, places: readonly Lying[], now: number): 'nothing' | 'flies' | 'here' | 'unsure' | null {
    const { read, to, amount, asset, there, block } = one.way;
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
    if (has === null || (there && !has && !into)) {
      one.unsureAt ??= now;
      return now - one.unsureAt < AGAIN_MS.wallet ? 'unsure' : null;
    }
    one.unsureAt = null;
    if (!has) {
      if (!there) return 'nothing';
      one.left = true;
      return 'flies';
    }
    // What explains this one explains no other.
    if (!one.landed) moved(one, 'wallet', into, dec(amount) ?? ZERO);
    one.left = one.landed = true;
    return 'here';
  }

  return (whose, places, ways) => {
    const now = Date.now();
    if (person !== whose) [person, lay, steps, known, settled, opens] = [whose, new Map(), [], null, new Set(), null];
    look(places, now);
    if (!has(ways)) return ways;
    // Nobody saw the wallet rise, so only its list can tell. Counted before that answers, the money would stand there twice.
    if (known === null && ways.value.some((one) => one.asks) && now - (opens ??= now) < ASKS_MS) return LOADING;
    const opened = known === null;
    const before = known ?? new Map<string, Known>();
    known = new Map();
    for (const way of ways.value) {
      const had = before.get(way.id);
      if (!had && way.there && opened && !isAhead(way, places)) settled.add(way.id);
      if (settled.has(way.id)) continue;
      const one = had ?? {
        way,
        first: now,
        toldAt: null,
        left: opened && !way.unsaid && !way.there,
        landed: false,
        thereAt: null,
        worth: null,
        apartAt: null,
        twiceAt: null,
        whole: false,
        before: null,
        landedBy: null,
        unsureAt: null,
      };
      known.set(way.id, one);
      one.way = one.way.debit && !way.debit ? { ...way, debit: one.way.debit } : way;
      if (!way.there && !way.unsaid) one.toldAt ??= now;
      one.thereAt = way.there ? (one.thereAt ?? now) : null;
      if (way.read) heardAt(one, way.read.block);
    }
    const worth = dec(places.find((one) => one.where === 'trading')?.worth ?? null);
    const againMs = (where: Where) => places.find((one) => one.where === where)?.againMs ?? AGAIN_MS[where];
    let apart = false;
    const flying: string[] = [];
    const counted = [...known.values()].filter((one) => {
      const { from, to, takes, amount } = one.way;
      const told = byBlock(one, places, now);
      if (told !== null) {
        if (told === 'unsure') apart = true;
        if (told !== 'here') flying.push(one.way.id);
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
          one.landed ||= moved(one, to, true, dec(amount) ?? ZERO);
          if (isApart(one, worth, now) || one.landed || one.way.there) apart = true;
          if (!one.landed && !one.way.there) flying.push(one.way.id);
          return false;
        }
        if (!over && !one.left) {
          moved(one, from, false, dec(takes) ?? ZERO);
          one.left = true;
        }
      }
      one.left ||= !over && moved(one, from, false, dec(takes) ?? ZERO);
      const late = !one.left && answers && one.toldAt !== null && now - one.toldAt >= againMs(from);
      one.left ||= late;
      // the exchange can also put it back, before its list says that it didn't go
      const back = () => from === 'trading' && moved(one, from, true, dec(takes) ?? ZERO);
      one.landed ||= one.left && (moved(one, to, true, dec(amount) ?? ZERO) || back());
      // no list tells the block of a move to or from one of these, so its new place can show it before its old one was read again
      if (
        [to, from].some((one) => one === 'protected' || one === 'ideas' || one === 'savings') &&
        !one.left &&
        !one.landed &&
        moved(one, to, true, dec(amount) ?? ZERO)
      ) {
        one.landed = true;
        one.twiceAt = now;
      }
      if (one.left) one.twiceAt = null;
      if (one.twiceAt !== null && now - one.twiceAt < againMs(from)) apart = true;
      // it had moved before anybody could compare the two
      if (from === 'trading' && one.left && (late || one.worth === null)) one.whole = true;
      if (isApart(one, worth, now)) apart = true;
      if (!one.landed && !over) flying.push(one.way.id);
      return one.left && !one.landed && !over;
    });
    if (mayBeTheirs(places, now)) apart = true;
    return {
      ...ways,
      value: counted.map(({ way: { id, from, to, asset, amount } }) => ({ id, from, to, asset, amount })),
      ...(apart ? { apart } : {}),
      flying,
    };
  };
}
