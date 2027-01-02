import type { DayAnswer, DayLeft, Held, TakeNo } from './door.js';
import type { MoneyPromise, Purse, Receipt, Room, Take, Terms, Ward } from './schemas.js';
import { toAmount, toInstant, toSeconds, toUnits } from './units.js';

/** THE ONE PLACE THAT DECIDES whether a promise can be taken. No network, no database and no clock: whoever asks brings what they saw. */

/** A promise as it is kept. */
export interface Kept {
  readonly room: Room;
  readonly userId: string;
  readonly wallet: string;
  /** As they were signed last. */
  readonly terms: Terms;
  /** Every amount that was signed under its number. Each signature stays good at the token, so the highest is what can leave the wallet. */
  readonly signed: readonly bigint[];
  /** Null: nothing of it is certain yet. */
  readonly end: 'final' | 'stopped' | 'ran_out' | null;
  /** The savings service has said that nobody can hand it in any more. The network keeps the last word: if it moved after all, this says nothing. */
  readonly letGo: boolean;
  /** The transfer, as long as its block stands. `units`: what really moved. */
  readonly fact: { readonly id: string; readonly at: bigint; readonly block: bigint; readonly units: bigint } | null;
  /** The wallet signed its number for somebody else too, and the token took that one. So this never moves, and what did leave counts for the day. */
  readonly instead: { readonly to: string; readonly units: bigint; readonly at: bigint } | null;
  readonly takenAt: string;
  /** What a contract of ours sent back of it. `sure`: for good. Left out: nothing that anybody has said. */
  readonly back?: readonly CameBackOf[];
}
export interface CameBackOf {
  readonly id: string;
  readonly at: bigint;
  readonly units: bigint;
  readonly sure: boolean;
}
/** What the network showed at one block. */
export interface Seen {
  readonly has: bigint;
  readonly block: bigint;
  /** The time of that block, in seconds. */
  readonly time: bigint;
  /** The latest time that anybody has seen on the network. A node that is behind shows an old block, and what began since then can go all the same. */
  readonly now: bigint;
}

/** What begins within half a day counts already: whoever spends that money now can't pay tonight. One a day never has to be there twice. */
const SOON = 43_200n;
const counts = ({ validFrom }: Terms, time: bigint): boolean => validFrom === null || toSeconds(validFrom) <= time + SOON;
const released = ({ end, fact, letGo }: Kept): boolean => (end === null ? letGo && fact === null : end !== 'final');
/** It can still leave, and what the wallet had at that block doesn't show it: it moved in no block, or in a later one. */
const stillToGo = (one: Kept, block: bigint): boolean => !released(one) && (one.fact === null ? one.end === null : one.fact.block > block);
const sum = (all: readonly bigint[]): bigint => all.reduce((a, b) => a + b, 0n);
const most = ({ signed }: Pick<Kept, 'signed'>): bigint => signed.reduce((a, b) => (a > b ? a : b), 0n);
const fromSavings = ({ beside }: Terms): bigint => (beside === undefined ? 0n : toUnits(beside));
/** What of it the wallet itself needs. The rest comes out of savings in the same transaction. */
const ownPart = (one: Kept): bigint => {
  const [all, other] = [most(one), fromSavings(one.terms)];
  return all > other ? all - other : 0n;
};

/** What can still leave this wallet now and hasn't in what it had at that block. */
export const promisedNow = (kept: readonly Kept[], { block, now }: Pick<Seen, 'block' | 'now'>): bigint =>
  sum(kept.filter((one) => stillToGo(one, block) && counts(one.terms, now)).map(ownPart));

const second = (at: string | null): bigint | null => (at === null ? null : toSeconds(at));
const sameButTheAmount = (a: Terms, b: Terms): boolean =>
  a.to === b.to &&
  a.toUser === b.toUser &&
  a.nonce === b.nonce &&
  a.by === b.by &&
  second(a.validFrom) === second(b.validFrom) &&
  toSeconds(a.diesAt) === toSeconds(b.diesAt) &&
  a.refunds === b.refunds;

/**
 * The same business with the same terms is the same promise. Its words don't count: somebody can have another name by now. A smaller amount under the same
 * number is the same business for less: only one of the two signatures can ever be taken. An amount that was signed before says nothing new.
 */
export function again(kept: Kept, asked: { userId: string; wallet: string; terms: Terms }): 'same' | 'lower' | TakeNo {
  if (kept.userId !== asked.userId || kept.wallet !== asked.wallet || !sameButTheAmount(kept.terms, asked.terms)) return 'money.key_used';
  // With another part out of savings the wallet would need something else than what is kept free for it.
  if (fromSavings(kept.terms) !== fromSavings(asked.terms)) return 'money.key_used';
  const units = toUnits(asked.terms.amount);
  if (kept.signed.includes(units)) return 'same';
  if (units > toUnits(kept.terms.amount)) return 'money.key_used';
  return kept.end === null && kept.fact === null && !kept.letGo ? 'lower' : 'money.over';
}

/**
 * Something that was signed before anybody asked here, held against what stands under its key and under its number. Each amount that was signed counts, also
 * a higher one. `held`: it contradicts what stands, so nobody can say what will leave this wallet.
 */
export function carried(
  asked: { readonly userId: string; readonly wallet: string; readonly terms: Terms },
  { key, number, owner }: { readonly key: Kept | undefined; readonly number: Kept | undefined; readonly owner: string | null },
): 'fresh' | 'same' | 'amount' | { readonly held: Held['why'] } {
  if (owner !== null && owner !== asked.userId) return { held: 'other_owner' };
  if (key === undefined) return number === undefined ? 'fresh' : { held: 'number_used' };
  if (key.userId !== asked.userId || key.wallet !== asked.wallet || !sameButTheAmount(key.terms, asked.terms))
    return { held: 'other_terms' };
  return key.signed.includes(toUnits(asked.terms.amount)) ? 'same' : 'amount';
}

/** What the payer has said about everything that leaves their wallet. */
export interface Said {
  readonly offSince: string | null;
  /** The most in 24 hours. Null: nobody has set one. */
  readonly day: bigint | null;
  /** A higher one that they asked for. It counts from then on at the earliest, and only once `ripe` has made it `day`. */
  readonly next: {
    readonly day: bigint | null;
    readonly from: string;
    /** Left out: a day before `from`. */ readonly asked?: string;
  } | null;
}
export const NOTHING_SAID: Said = { offSince: null, day: null, next: null };
export const DAY_MS = 86_400_000;
/** What the app lets go for anybody. Null: it says nothing about it. */
export interface Most {
  /** What everybody has who has said nothing. */
  readonly day: bigint | null;
  /** How far somebody can raise their own, a day after they ask. Left out or null: nobody gets above `day`. */
  readonly raised?: bigint | null;
  /** Money that is set aside for a bill counts for itself. */
  readonly bills: bigint | null;
}
export const ANY: Most = { day: null, bills: null };
/** When something is asked, and what the app lets go at most. */
export interface When {
  readonly now: number;
  readonly most: Most;
  /** A device or an address on which its owner would have heard of a raise went just before. So it waits two days and not one. */
  readonly unheard?: boolean;
}
const lowest = (a: bigint | null, b: bigint | null): bigint | null => (a === null ? b : b === null || a < b ? a : b);
/** Nobody gets above this, however long they wait. */
export const ceilingOf = ({ day, raised }: Most): bigint | null => (day === null ? null : (raised ?? day));
/** What one that somebody said, or nothing, comes to. */
const comesTo = (day: bigint | null, most: Most): bigint | null => (day === null ? most.day : lowest(day, ceilingOf(most)));
/** The limit that holds now: theirs, or what everybody has. */
export const dayNow = ({ day }: Said, { most }: Pick<When, 'most'>): bigint | null => comesTo(day, most);
/** Another limit: less holds at once, and more, or none, has to wait a day. Nobody gets above the app's own. */
export function withDay(said: Said, asked: bigint | null, { now, most, unheard = false }: When): Said {
  const [will, holds] = [comesTo(asked, most), dayNow(said, { most })];
  const day = will === most.day ? null : will;
  if (will === holds || (will !== null && (holds === null || will < holds))) return { ...said, day, next: null };
  // Asked for again it doesn't begin to wait anew. Another one does, also one that is lower than the one that waits.
  if (said.next !== null && comesTo(said.next.day, most) === will) return said;
  return { ...said, next: { day, from: new Date(now + (unheard ? 2 : 1) * DAY_MS).toISOString(), asked: new Date(now).toISOString() } };
}
/** When a raise that waits was asked for. */
export const askedAt = ({ from, asked }: NonNullable<Said['next']>): number =>
  asked === undefined ? Date.parse(from) - DAY_MS : Date.parse(asked);
/** Whatever stops an account, as svc-identity says it: whether it does now, and when it began or when the last one ended. In milliseconds. */
export interface Stopped {
  readonly now: boolean;
  readonly changedAt: number | null;
}
/**
 * THE ONE WAY A HIGHER LIMIT BEGINS TO COUNT: its day is over, and somebody has said that nothing stopped the account since it was asked for. A freeze ends
 * it, also one that was over again before anybody looked. Without an answer the lower one goes on, so whoever can't ask leaves it as it is.
 */
export function ripe(said: Said, now: number, stopped: Stopped): Said {
  const { next } = said;
  if (next === null) return said;
  const from = Date.parse(next.from);
  if (stopped.now || (stopped.changedAt !== null && stopped.changedAt >= askedAt(next))) return { ...said, next: null };
  return from <= now ? { ...said, day: next.day, next: null } : said;
}

/** Money that left somebody's Spending, by the key of the move there. `back`: all of it that has come back so far. */
export interface Elsewhere {
  readonly counts: 'day' | 'bill';
  readonly units: bigint;
  readonly back: bigint;
  readonly at: string;
  /** The last moment at which it can still go. Left out: it went at `at`. */
  readonly until?: string;
}
/** It goes once, at any moment from `at` to `last`, and nobody but the network knows at which. Both are the same for what has gone. */
export interface Counted {
  readonly at: number;
  readonly last: number;
  readonly units: bigint;
  /** It has no end of its own: only the network ends it, and nobody knows when. It can go on any day until then. */
  readonly hangs?: boolean;
}
/**
 * Until when it counts: a day after the last moment at which it can have gone. There is no midnight: around one, twice the limit could leave in a minute.
 * Of one without an end nobody can name the day, so it counts beside everything that is agreed to for later too.
 */
const overAt = ({ last, hangs }: Counted): number => (hangs ? Infinity : last + DAY_MS);
/** Also what is agreed to and only begins later. The first to be over comes first. */
const notOver = (all: readonly Counted[], now: number): Counted[] =>
  all.filter((one) => overAt(one) > now && one.units > 0n).sort((a, b) => a.last - b.last);
const beside = (elsewhere: readonly Elsewhere[], which: Elsewhere['counts']): Counted[] =>
  elsewhere
    .filter(({ counts }) => counts === which)
    .map(({ at, until, units, back }) => ({ at: Date.parse(at), last: Date.parse(until ?? at), units: units - back }));
/** When a signed payment can go: the token takes it only after its first second and before its last. */
export const canGo = ({ validFrom, diesAt }: Pick<Terms, 'validFrom' | 'diesAt'>, now: number): Omit<Counted, 'units'> => ({
  at: validFrom === null ? now : Math.max(now, Date.parse(validFrom) + 1_000),
  last: Date.parse(diesAt) - 1_000,
});

/**
 * A card that its owner shared. Whoever holds it can take `limit` in any 24 hours out of the owner's wallet without anybody here, and its contract counts them as
 * everything here does, to the second. So for as long as it lives, what it can still take counts as if it went now, and what it took counts as what it is.
 */
export interface SharedCard {
  /** Its owner's, out of which it pays. */
  readonly wallet: string;
  readonly limit: bigint;
  /** What it took by itself, just as that counts. What its owner said yes to isn't in here: the contract counts that for no limit. */
  readonly took: readonly Counted[];
}
/** A payment that such a card makes: promised, and not in a block that we have seen. */
export interface WithCard extends Counted {
  /** Whose dollars it takes. */
  readonly wallet: string;
}
/**
 * What shared cards can take beside what counts by itself: all of their limits, without what they took and what is promised with them and on its way. A
 * promise doesn't say with which card of that wallet it goes, so it is taken off once, and the sum is right whichever it is. Each of those gives the card
 * its part back in the very moment in which it stops counting, so this is a row of steps, and the last one has no end.
 */
export function cardsPart(cards: readonly SharedCard[], going: readonly WithCard[], now: number): Counted[] {
  const turns = [...cards.flatMap(({ took }) => took), ...going].flatMap((one) => [one.at, overAt(one)]);
  const starts = [now, ...new Set(turns.filter((at) => at > now && Number.isFinite(at)))].sort((a, b) => a - b);
  return [...new Set(cards.map(({ wallet }) => wallet))].flatMap((wallet) => {
    const [mine, its] = [cards.filter((card) => card.wallet === wallet), going.filter((one) => one.wallet === wallet)];
    const [goes, days] = [dayOf(its), mine.map(({ limit, took }) => ({ limit, took: dayOf(took) }))];
    return starts.flatMap((at, i): Counted[] => {
      const units = atLeastNone(sum(days.map(({ limit, took }) => atLeastNone(limit - took.by(at)))) - goes.by(at));
      const end = starts[i + 1];
      if (units === 0n) return [];
      return [end === undefined ? { at, last: at, units, hangs: true } : { at, last: end - DAY_MS, units }];
    });
  });
}
const atLeastNone = (units: bigint): bigint => (units > 0n ? units : 0n);

/** Something that was signed under a number of a wallet, and that whoever has it can still hand in. */
export interface Way extends Counted {
  /** Null: it was asked for before anybody wrote that down. */
  readonly to: string | null;
}
/**
 * A payment that counts for no limit: money that somebody paid in a shop and that goes back to them, said before it is signed and proven by what came in, or
 * money that goes into its person's own protected account, as whoever keeps the wallets has looked up.
 */
export interface GoesBack {
  readonly to: string;
  readonly units: bigint;
  /** In milliseconds. From then on the token doesn't take it. */
  readonly diesAt: number;
}
/**
 * ONE NUMBER OF A WALLET. However much was signed under it, and whoever keeps those signatures, the network takes it once. So this is what counts, whether
 * a part of the app promised it, the wallet signed it for others to hand in, or the wallet sends it itself.
 */
export interface Numbered {
  readonly ways: readonly Way[];
  readonly back: GoesBack | null;
  /** What really left under it, for good. Nothing else can any more. */
  readonly went: { readonly to: string | null; readonly units: bigint; readonly at: number } | null;
}
export const NO_WAY: Numbered = { ways: [], back: null, went: null };
/** No more than what was announced, to nobody else and not for longer. Whatever is signed beyond that under the same number is a payment. */
export const onlyBack = (back: GoesBack | null, { to, units, last }: Pick<Way, 'to' | 'units' | 'last'>): boolean =>
  back !== null && to === back.to && units <= back.units && last < back.diesAt;
/** What one number counts: what left under it, or the dearest that still can, at any moment at which one of them can. Null: nothing. */
export function countOf({ ways, back, went }: Numbered): Counted | null {
  if (went !== null)
    return back !== null && went.to === back.to && went.units <= back.units ? null : { at: went.at, last: went.at, units: went.units };
  const all = ways.filter((way) => !onlyBack(back, way));
  if (all.length === 0) return null;
  return {
    at: Math.min(...all.map(({ at }) => at)),
    last: Math.max(...all.map(({ last }) => last)),
    units: most({ signed: all.map(({ units }) => units) }),
    ...(all.some(({ hangs }) => hangs) && { hangs: true }),
  };
}
/** What a promise says about its number. Nothing about one that goes into their own savings: that has numbers of another contract, and is still theirs. */
export function numberOf(one: Kept, now: number): Numbered {
  if (one.room === 'save') return NO_WAY;
  const gone = one.end === 'final' && one.fact !== null ? { to: one.terms.to, ...one.fact } : one.end === 'stopped' ? one.instead : null;
  // What has come back for good left nobody.
  const back = sum((one.back ?? []).filter(({ sure }) => sure).map(({ units }) => units));
  if (gone !== null)
    return {
      ...NO_WAY,
      went: { to: gone.to, units: gone.units > back ? gone.units - back : 0n, at: Math.min(now, Number(gone.at) * 1000) },
    };
  if (released(one)) return NO_WAY;
  const mine: Way = { ...canGo(one.terms, now), to: one.terms.to, units: most(one) };
  // The network could still take that back.
  return { ...NO_WAY, ways: one.instead === null ? [mine] : [mine, { at: now, last: now, to: one.instead.to, units: one.instead.units }] };
}
/** All that is known of one number, from everybody who knows something of it. */
export const joined = (all: readonly Numbered[]): Numbered => ({
  ways: all.flatMap(({ ways }) => ways),
  back: all.find(({ back }) => back !== null)?.back ?? null,
  went: all.find(({ went }) => went !== null)?.went ?? null,
});
/** What left, or can, from the wallet and from Spending. What is final counts when it went, and everything else for as long as it can still go. */
export const countedOf = (numbers: readonly Numbered[], elsewhere: readonly Elsewhere[], now: number): Counted[] =>
  notOver([...numbers.flatMap((one) => countOf(one) ?? []), ...beside(elsewhere, 'day')], now);
export const billsOf = (elsewhere: readonly Elsewhere[], now: number): Counted[] => notOver(beside(elsewhere, 'bill'), now);
/** What counts at every moment at which that changes, worked out once for everything that is asked about it. So an answer takes as long for a full day as for an empty one. */
function dayOf(counted: readonly Counted[]) {
  const by = new Map<number, bigint>();
  const turn = (at: number, units: bigint) => by.set(at, (by.get(at) ?? 0n) + units);
  for (const one of counted)
    if (overAt(one) > one.at) {
      turn(one.at, one.units);
      turn(overAt(one), -one.units);
    }
  let all = 0n;
  const turns = [...by].sort(([a], [b]) => a - b).map(([at, units]) => ({ at, used: (all += units) }));
  /** The last turn that is not after `at`. */
  const until = (at: number): number => {
    let [low, high] = [0, turns.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((turns[middle]?.at ?? Infinity) <= at) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  };
  const during = (at: number): bigint => turns[until(at)]?.used ?? 0n;
  const around = (at: number, last = at): bigint => {
    let most = during(at);
    for (let i = until(at) + 1; i < turns.length; i++) {
      const one = turns[i];
      if (one === undefined || one.at >= last + DAY_MS) break;
      if (one.used > most) most = one.used;
    }
    return most;
  };
  return { by: during, around };
}
/** The most that can go in the 24 hours that end at `at`. */
export const usedBy = (counted: readonly Counted[], at: number): bigint => dayOf(counted).by(at);
/**
 * The most in any 24 hours that a payment lies in which can go from `at` to `last`. So nobody gets around their limit with payments that all begin later or
 * that wait for each other, and what is agreed to for tonight is kept free until then.
 */
export const usedAround = (counted: readonly Counted[], at: number, last = at): bigint => dayOf(counted).around(at, last);
/** Something that is about to count. `limit` null: there is none. */
export interface Asking {
  readonly limit: bigint | null;
  readonly counted: readonly Counted[];
  readonly units: bigint;
  /** It has left already. */
  readonly happened: boolean;
  readonly now: number;
  /** When it can go. Left out: now, or never. */
  readonly goes?: Omit<Counted, 'units'>;
}
const oversOf = (counted: readonly Counted[]): number[] =>
  counted
    .map(overAt)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
/** From when on so much more fits, if nothing else leaves until then. Null: nobody can say, or never, because it is more than a whole day. */
function fitsFrom(limit: bigint, asking: Asking): string | null {
  const { counted, units, now } = asking;
  if (units > limit) return null;
  const day = dayOf(counted);
  const from = [now, ...oversOf(counted)].find((at) => day.around(at) + units <= limit);
  return from === undefined ? null : new Date(from).toISOString();
}

/** Whether so much more may leave Spending. */
export function takeElsewhere(asking: Asking): DayAnswer {
  const { limit, counted, units, happened } = asking;
  if (limit === null) return { ok: true, limited: false, left: null, again: null };
  const used = usedAround(counted, asking.goes?.at ?? asking.now, asking.goes?.last);
  const ok = happened || used + units <= limit;
  const after = limit - used - (ok ? units : 0n);
  return { ok, limited: true, left: toAmount(after > 0n ? after : 0n), again: ok ? null : fitsFrom(limit, asking) };
}
/** All that counts at one time, and that without what is promised with cards: `able` is what the cards can take by then, whatever is promised with them. */
export interface AllOf {
  readonly counted: readonly Counted[];
  readonly able: readonly Counted[];
}
/**
 * Whether a word of theirs may hold that changes more than itself, as a card does and a yes to a payment with one. So it is judged by all that counts
 * `before` and `after` it, now and on every later day: nowhere more than the limit, or nowhere more that can really go than before. A payment that a card has
 * no room for any more still counts, and a word that makes it possible again is one for more.
 */
export function takeChange({
  limit,
  before,
  after,
  now,
  stays,
}: {
  readonly limit: bigint | null;
  readonly before: AllOf;
  readonly after: AllOf;
  readonly now: number;
  /** It has no end of its own, as a card. */
  readonly stays: boolean;
}): DayAnswer {
  if (limit === null) return { ok: true, limited: false, left: null, again: null };
  // Only where something begins can there be more, and only where something ends can there have been less before.
  const turns = [...after.counted.map(({ at }) => at), ...after.able.map(({ at }) => at), ...before.able.map(overAt)].filter(
    Number.isFinite,
  );
  const [all, able, could] = [dayOf(after.counted), dayOf(after.able), dayOf(before.able)];
  const fits = (at: number): boolean => all.by(at) <= limit || able.by(at) <= could.by(at);
  // After the last moment with no room there is room for good, so that one is looked for once.
  const over = [now, ...turns.filter((at) => at > now)].reduce((last, at) => (at > last && !fits(at) ? at : last), -Infinity);
  const ok = over === -Infinity;
  const left = atLeastNone(limit - usedAround((ok ? after : before).counted, now, stays ? Infinity : now));
  // Where it has an end, it counts for a day at least, so up to then only something else can be over.
  const from = ok ? undefined : oversOf(before.counted).find((at) => at > over && (stays || at < now + DAY_MS) && fits(at));
  return { ok, limited: true, left: toAmount(left), again: from === undefined ? null : new Date(from).toISOString() };
}
/** What fits now, and how much more later. Whoever used more than their limit, because they lowered it since, waits until enough of it is a day old. */
export function leftIn(limit: bigint | null, counted: readonly Counted[], now: number): DayLeft {
  if (limit === null) return { limited: false, left: null, frees: [] };
  const day = dayOf(counted);
  const fits = (at: number): bigint => {
    const used = day.around(at);
    return used < limit ? limit - used : 0n;
  };
  const left = fits(now);
  const frees: { from: string; amount: string }[] = [];
  let most = left;
  for (const from of oversOf(counted)) {
    const then = fits(from);
    if (then <= most) continue;
    frees.push({ from: new Date(from).toISOString(), amount: toAmount(then - most) });
    most = then;
  }
  return { limited: true, left: toAmount(left), limit: toAmount(limit), frees };
}
const text = (units: bigint | null): string | null => (units === null ? null : toAmount(units));
const nextOf = ({ next }: Said, most: Most): Ward['next'] => next && { day: text(comesTo(next.day, most)), from: next.from };
/** How far they can raise their limit, and the raise that waits already. Left out: they can't, because nobody can or because they have. */
function raiseOf(said: Said, { most }: Pick<When, 'most'>): Pick<DayLeft, 'raise'> {
  const [to, holds] = [ceilingOf(most), dayNow(said, { most })];
  return to === null || holds === null || holds >= to || to === most.day ? {} : { raise: { to: toAmount(to), next: nextOf(said, most) } };
}
/** What is left of their day, for words on a page. */
export const dayLeftOf = (said: Said, counted: readonly Counted[], when: When): DayLeft => ({
  ...leftIn(dayNow(said, when), counted, when.now),
  ...(said.offSince !== null && { off: true }),
  ...(when.most.day !== null && dayNow(said, when) === when.most.day && { everybodys: true }),
  ...raiseOf(said, when),
});
export const wardOf = (said: Said, counted: readonly Counted[], when: When): Ward => {
  const { now, most } = when;
  const day = dayNow(said, when);
  const { left, frees } = leftIn(day, counted, now);
  return {
    off: said.offSince !== null,
    offSince: said.offSince,
    day: text(day),
    start: text(most.day),
    most: text(ceilingOf(most)),
    used: toAmount(usedAround(counted, now)),
    left,
    frees,
    next: nextOf(said, most),
  };
};

/** What a shop says before the wallet signs that money goes back. `came`: the payment that brought it, by its payer and the number they paid it with. */
export interface Announced {
  readonly nonce: string;
  readonly to: string;
  readonly units: bigint;
  readonly diesAt: bigint;
  readonly came: { readonly from: string; readonly nonce: string };
}
/**
 * Whether it is money that goes back: only to the wallet that paid, only from the one that was paid, and all of it together never more than what came.
 * `before` was said under this number already, and `others` is what else gives back the same payment: what went, or can still go. One that nobody has
 * asked for yet is no more than a draft: where the room it holds is needed, the newest one stands `instead`, and the same words again bring it back.
 */
export function goesBack(
  asked: Announced & { readonly wallet: string },
  known: {
    readonly before: (Announced & { readonly isAway: boolean }) | null;
    /** What that number really brought, to whom. Null: nothing came with it. */
    readonly came: {
      readonly to: string;
      readonly units: bigint;
      /** Whose dollars they were, where somebody else signed: of a card's owner. */ readonly paidBy?: string;
    } | null;
    readonly others: readonly { readonly units: bigint; readonly isAsked: boolean }[];
  },
): 'same' | 'fresh' | 'instead' | { readonly no: 'money.refund_unknown' | 'money.refund_too_much' } {
  const { wallet, to, units, diesAt, came } = asked;
  const { before } = known;
  if (before !== null) {
    const isSame =
      before.to === to &&
      before.units === units &&
      before.diesAt === diesAt &&
      before.came.from === came.from &&
      before.came.nonce === came.nonce;
    if (!isSame) return { no: 'money.refund_unknown' };
    if (!before.isAway) return 'same';
  }
  if (known.came === null || known.came.to !== wallet || to !== (known.came.paidBy ?? came.from) || to === wallet)
    return { no: 'money.refund_unknown' };
  const rest = known.came.units - units;
  const of = (all: typeof known.others): bigint => sum(all.map((one) => one.units));
  if (of(known.others) <= rest) return 'fresh';
  return of(known.others.filter(({ isAsked }) => isAsked)) <= rest ? 'instead' : { no: 'money.refund_too_much' };
}

/** What this part of the app was told for this key before. */
export interface Refused {
  readonly key: string;
  readonly code: TakeNo;
}
type Asks = Terms & Pick<Take['takes'][number], 'signedAt'>;
export interface Asked {
  readonly room: Room;
  readonly userId: string;
  readonly wallet: string;
  /** Whose wallet it is here. Null: nobody has paid from it yet. */
  readonly owner: string | null;
  /** Something that was signed for this wallet contradicts what stands here. */
  readonly held: boolean;
  /** They have frozen everything of theirs. */
  readonly frozen: boolean;
  readonly refused: readonly Refused[];
  readonly takes: readonly Asks[];
  /** Every promise of this wallet that isn't certain, or whose transfer is newer than the block of `seen`. */
  readonly open: readonly Kept[];
  /** Whatever stands under one of these keys in this part of the app already, over or not. */
  readonly known: readonly Kept[];
  /** Whatever stands under one of these numbers of this wallet already, in any part of the app. */
  readonly numbers: readonly Kept[];
  /** For each key that something here gives back: that payment, and all that was given back of it before. */
  readonly refunded: ReadonlyMap<string, { readonly paid: Kept; readonly back: readonly Kept[] }>;
  readonly seen: Seen;
  /** What was said to go back under these numbers. `sure`: what it gives back came in for good. */
  readonly announced: ReadonlyMap<string, GoesBack & { readonly sure: boolean }>;
  /** What the payer allows at all, and what of theirs counts at `now`. `under`: what stands already under the numbers that are asked about, and `counted`: all the rest. */
  readonly ward: {
    readonly off: boolean;
    /** When they last let payments go again. */
    readonly onSince: number | null;
    readonly day: bigint | null;
    readonly counted: readonly Counted[];
    readonly under: ReadonlyMap<string, Numbered>;
    readonly now: number;
  };
}
/** From the very wallet that was paid back to the very one that paid, each with the person it belongs to. */
const givesBack = (back: { userId: string; wallet: string; terms: Terms }, paid: Kept): boolean =>
  paid.terms.to === back.wallet &&
  paid.wallet === back.terms.to &&
  paid.wallet !== back.wallet &&
  (paid.terms.toUser === null || paid.terms.toUser === back.userId) &&
  (back.terms.toUser === null || back.terms.toUser === paid.userId);
/** `fresh`: the ones to write down. `lower`: those that stand already, and are for less from now on. */
export function decide(asked: Asked): { readonly fresh: readonly Asks[]; readonly lower: readonly Asks[] } | { readonly no: TakeNo } {
  const { room, userId, wallet, takes, open, known, numbers, refunded, announced, seen, ward } = asked;
  const wayOf = (terms: Terms): Way => ({ ...canGo(terms, ward.now), to: terms.to, units: toUnits(terms.amount) });
  if (asked.owner !== null && asked.owner !== userId) return { no: 'money.other_owner' };
  // Whoever heard a no has thrown the signature away. The same question that was on its way for longer finds the same answer.
  const before = asked.refused.find(({ key }) => !known.some((one) => one.terms.key === key));
  if (before !== undefined) return { no: before.code };
  const [fresh, lower]: [Asks[], Asks[]] = [[], []];
  let [stand, ended] = [false, false];
  const back = new Map<string, bigint>();
  for (const terms of takes) {
    const same = known.find((one) => one.terms.key === terms.key);
    if (same !== undefined) {
      const is = again(same, { userId, wallet, terms });
      if (is !== 'same' && is !== 'lower') return { no: is };
      if (released(same)) ended = true;
      else stand = true;
      if (is === 'lower') lower.push(terms);
      continue;
    }
    if (numbers.some((one) => one.terms.nonce === terms.nonce && !(one.room === room && one.terms.key === terms.key)))
      return { no: 'money.number_used' };
    if (toSeconds(terms.diesAt) <= seen.now) return { no: 'money.over' };
    if (terms.refunds !== null) {
      const of = refunded.get(terms.refunds);
      if (of === undefined || !givesBack({ userId, wallet, terms }, of.paid)) return { no: 'money.refund_unknown' };
      if (of.paid.fact === null || of.paid.end !== 'final')
        return { no: of.paid.fact === null ? 'money.refund_unknown' : 'money.refund_early' };
      const before = back.get(terms.refunds) ?? sum(of.back.filter((one) => !released(one)).map((one) => one.fact?.units ?? most(one)));
      const all = before + toUnits(terms.amount);
      if (all > of.paid.fact.units) return { no: 'money.refund_too_much' };
      back.set(terms.refunds, all);
    }
    const goesBack = announced.get(terms.nonce);
    if (goesBack && !goesBack.sure && onlyBack(goesBack, wayOf(terms))) return { no: 'money.refund_early' };
    fresh.push(terms);
  }
  // A no is about all of it, and whoever hears one throws every signature away. What still stands would then be kept free for nobody, so the answer says of
  // each what became of it.
  if (ended && !stand) return { no: 'money.over' };
  if (fresh.length > 0 && asked.held) return { no: 'money.wallet_held' };
  if (fresh.length > 0 && asked.frozen) return { no: 'money.frozen' };
  if (fresh.length > 0 && ward.off) return { no: 'money.off' };
  // Whoever let payments go again meant new ones, and nothing that was signed before and kept back.
  const { onSince } = ward;
  if (onSince !== null && fresh.some(({ signedAt }) => signedAt !== undefined && Date.parse(signedAt) <= onSince))
    return { no: 'money.off' };
  // What gives money back goes only to whoever paid it, and never more than that, so no limit stands in its way.
  const paying = room === 'save' ? [] : fresh.filter((terms) => !onlyBack(announced.get(terms.nonce) ?? null, wayOf(terms)));
  if (ward.day !== null) {
    const { day, counted } = ward;
    // A number counts for the dearest that can go under it, and somebody can hold a signature for more than is asked for here.
    const under = new Map(ward.under);
    for (const terms of paying) {
      const before = under.get(terms.nonce) ?? NO_WAY;
      under.set(terms.nonce, { ...before, ways: [...before.ways, wayOf(terms)] });
    }
    const more = new Map([...under].map(([nonce, one]) => [nonce, countOf(one)] as const));
    const all = [...counted, ...[...more.values()].flatMap((one) => one ?? [])];
    const isOver = ({ nonce }: Asks): boolean => {
      const one = more.get(nonce);
      return !!one && usedAround(all, one.at, one.last) > day;
    };
    if (paying.some(isOver)) return { no: 'money.over_day' };
  }
  const now = sum(fresh.filter((terms) => counts(terms, seen.now)).map((terms) => toUnits(terms.amount) - fromSavings(terms)));
  // What only goes on a later day is agreed to whatever the wallet has today.
  if (now > 0n && seen.has - promisedNow(open, seen) < now) return { no: 'money.not_enough' };
  return { fresh, lower };
}

export function promiseOf(one: Kept, time: bigint): MoneyPromise {
  const { room, userId, wallet, terms, end, fact, takenAt } = one;
  const over = released(one);
  return {
    room,
    userId,
    wallet,
    ...terms,
    state: over ? 'released' : end === 'final' ? 'final' : fact !== null ? 'arrived' : counts(terms, time) ? 'taken' : 'later',
    why: !over || end === 'final' ? null : (end ?? 'let_go'),
    fact: fact === null || over ? null : { id: fact.id, at: toInstant(fact.at), amount: toAmount(fact.units) },
    takenAt,
  };
}

export const unseenPurse = (day: DayLeft): Purse => ({ asOf: null, has: null, promised: null, free: null, later: [], day });
export function purseOf(open: readonly Kept[], seen: Seen, day: DayLeft): Purse {
  const promised = promisedNow(open, seen);
  const later = open
    .filter((one) => stillToGo(one, seen.block) && !counts(one.terms, seen.now))
    // The highest that was signed: each of the signatures stays good at the token.
    .flatMap((one) =>
      one.terms.validFrom === null ? [] : { from: one.terms.validFrom, amount: toAmount(most(one)), what: one.terms.what },
    )
    .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
  return {
    asOf: toInstant(seen.time),
    has: toAmount(seen.has),
    promised: toAmount(promised),
    free: toAmount(seen.has > promised ? seen.has - promised : 0n),
    later,
    day,
  };
}

/**
 * Which of these payment numbers need nothing kept free any more. `gone`: whether the token had taken a number by the block that the balance is of. One that
 * is promised is in `promised` from now on, unless it only goes on a later day.
 */
export const settledOf = (
  numbers: readonly string[],
  { gone, kept, now }: { readonly gone: (number: string) => boolean; readonly kept: readonly Kept[] } & Pick<Seen, 'now'>,
): string[] =>
  numbers.filter(
    (number) =>
      gone(number) || kept.some((one) => one.terms.nonce === number && (released(one) || one.end === 'final' || counts(one.terms, now))),
  );

/** `back`: everything that gives back something of it. */
export function receiptOf(one: Kept, back: readonly Kept[], time: bigint): Receipt {
  const { room, wallet, amount, to, nonce, validFrom, diesAt, what, state, why, fact, takenAt } = promiseOf(one, time);
  const came = [...back.filter((it) => !released(it)).flatMap((it) => (it.fact === null ? [] : [it.fact])), ...(one.back ?? [])];
  return {
    id: `${room}/${one.terms.key}`,
    room,
    wallet,
    amount,
    to,
    nonce,
    validFrom,
    diesAt,
    what,
    state,
    why,
    fact,
    takenAt,
    refunded: toAmount(sum(came.map(({ units }) => units))),
    refundedBy: came.map(({ id, at, units }) => ({ id, at: toInstant(at), amount: toAmount(units) })),
    isRefund: one.terms.refunds !== null,
    ...(one.terms.beside !== undefined && { beside: one.terms.beside }),
  };
}
