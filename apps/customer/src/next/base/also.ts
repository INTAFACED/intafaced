/** Out of what the ideas, the wallet's orders and the payments say: what of it goes on, and what each idea can still lose (`plug/also.ts`). */
import type { Dec, Known } from '../plug.ts';
import type { AloneRun } from '../plug/alone.ts';
import type { Also, AlsoRun, EndedIdea } from '../plug/also.ts';
import type { WalletOrder } from '../plug/from-wallet.ts';
import type { PayItem } from '../plug/pay.ts';
import type { Walk } from '../plug/waits.ts';
import { add, cmp, round, sign, sub } from './dec.ts';

/** What is over and holds nothing is of the past. One that waits for their wallet has begun nothing. */
const isThere = (run: AlsoRun): boolean =>
  run.state === 'running' || run.closing || run.leaving || (run.state === 'over' && !!run.holds?.length);
/** It has begun, and what it holds didn't answer. That is no "nothing", also of one that is over: its own account isn't counted anywhere else. */
const isUnread = (run: AlsoRun): boolean => run.holds === null && (isThere(run) || run.state === 'over');
const lost = (made: Dec | undefined): Dec => (made !== undefined && sign(made) < 0 ? sub('0', made) : '0');
const least = (a: Dec, b: Dec): Dec => (cmp(a, b) < 0 ? a : b);
const most = (a: Dec, b: Dec): Dec => (cmp(a, b) < 0 ? b : a);
/** It trades by itself. One whose permission ended opens and closes nothing until they renew it, so no limit of its own stops it either. */
export const tradesItself = (run: AlsoRun): boolean => run.state === 'running' && !run.permission?.over;
function mostOf(run: AlsoRun): Dec | null {
  // What nobody can read, or nothing protects, has no most: its own limit only closes a trade that our service can still reach.
  if (run.holds === null || run.leaving) return null;
  const atStops = run.holds.reduce<Dec | null>(
    (sum, one) => (sum === null || one.stop === null ? null : add(sum, lost(sub('0', one.stop.loss)))),
    '0',
  );
  if (atStops === null || !tradesItself(run)) return atStops;
  // Its limits count from where the day and it itself began. So what it has won since then can go first, and without that figure nobody can say.
  if (!run.made) return null;
  const inAll = add(run.limits.total, run.made.total);
  // A copied trader has only the one limit for all of it.
  const left = run.what === 'copy' ? inAll : least(add(run.limits.day, run.made.today), inAll);
  return most(left, atStops);
}
/** Without a figure that moves with every read, so that no screen is drawn again for nothing. One whose account went to a newer one has nothing there. */
const endedOf = (run: AlsoRun): readonly EndedIdea[] => {
  const { id, name, coin, why, ended, worth, holds, closing, leaving, needsThem, unread } = run;
  // A copied trader tells that on its own page.
  return coin !== null && run.byItself && (worth !== null || unread)
    ? [{ id, name, coin, why, ended, worth, holds, closing, leaving, needsThem, unread }]
    : [];
};
/** A payment that repeats and still goes out. */
const repeats = (x: PayItem): boolean => x.kind === 'repeat' && x.way === 'out' && !x.final && x.state === 'runs';
const waits = (x: WalletOrder): boolean => ['waits', 'runs', 'getting ready'].includes(x.state);

type Kind = Pick<AlsoRun, 'what'>;
const KINDS = [undefined, 'copy'] as const;
export const kindOf = ({ what }: Kind): string => (what === 'copy' ? 'copied trader' : 'idea');
/** "1 idea", "2 ideas and 1 copied trader". */
export function countOf(
  runs: readonly Kind[],
  one: (n: number, kind: string) => string = (n, kind) => `${n} ${kind}${n === 1 ? '' : 's'}`,
): string {
  const copies = runs.filter(({ what }) => what === 'copy').length;
  const ideas = runs.length - copies;
  return [...(ideas ? [one(ideas, 'idea')] : []), ...(copies ? [one(copies, 'copied trader')] : [])].join(' and ');
}
/** "your idea", "your 2 ideas and your copied trader". */
export const yoursOf = (runs: readonly Kind[]): string => countOf(runs, (n, kind) => (n === 1 ? `your ${kind}` : `your ${n} ${kind}s`));
/** How several of them are called together: "ideas and copied traders". */
export const sortsOf = (runs: readonly Kind[]): string =>
  KINDS.filter((kind) => runs.some(({ what }) => what === kind))
    .map((what) => `${kindOf({ what })}s`)
    .join(' and ');
/** What an idea holds, in half a sentence. Null: it isn't known, which doesn't mean that it holds nothing. */
export const holdingOf = (holds: AloneRun['holds']): string | null =>
  holds && (holds.length ? holds.map((one) => `${one.size} ${one.coin} ${one.side === 'long' ? 'bought' : 'sold short'}`).join(', ') : '');
/** What lies in the account of one that is over, in the whole cents that come back. Null: nobody can say it right now. */
export const liesIn = ({ worth }: Pick<EndedIdea, 'worth'>): Dec | null => worth && round(worth, 2, 'floor');
/** What Home remembers once there is nothing more to say about it. One whose trade only their wallet can close is told again: that is news. */
export const settledAs = (idea: Pick<EndedIdea, 'id' | 'needsThem'>): string => (idea.needsThem ? `${idea.id}:open` : idea.id);
/** Its account was seen empty, so while it can't be read nobody is told that money may lie there. */
export const emptyAs = ({ id }: Pick<EndedIdea, 'id'>): string => `${id}:empty`;
const isBusy = (one: EndedIdea): boolean => one.closing || one.leaving || !!one.holds?.length;
/** Nothing of theirs lies there any more, and nothing of it still has to end. */
export const isEmpty = (one: EndedIdea): boolean => !isBusy(one) && one.worth !== null && sign(liesIn(one)!) <= 0;
/** The ended ideas that Home still speaks of: their money waits, or can, and they haven't put the notice away. */
export const endedNow = ({ ended }: Pick<Also, 'ended'>, settled: readonly string[]): readonly EndedIdea[] =>
  ended.filter(
    (one) => !isEmpty(one) && !settled.includes(settledAs(one)) && (one.worth !== null || isBusy(one) || !settled.includes(emptyAs(one))),
  );

/** What came of bringing it back. `sum`: the amount as it is written. Null: nothing was there. */
export const backWords = (sum: string | null): string =>
  sum === null ? 'Nothing is there any more.' : `${sum} is back with the rest of your money.`;
export const ALONE_LOST = 'That didn’t work. Look at what stands here before you press again.';

/** An idea of theirs that trades one coin, or still ends there: its name, and what it does now. */
export interface IdeaHere {
  readonly id: string;
  readonly name: string;
  readonly says: string;
}
function doesNow(run: AlsoRun): string {
  const has = holdingOf(run.holds),
    holds = has === null ? 'What it holds can’t be read right now' : has ? `Holds ${has}` : 'Holds nothing now';
  if (run.state === 'running')
    return run.permission?.over
      ? `Its permission ended, so it opens nothing until you let it go on. ${holds}`
      : `Trades by itself. ${holds}`;
  if (run.leaving) return 'Stopped, and its last order has no answer yet';
  return run.closing ? 'Stopped, and still closing' : `Over. ${holds}${run.needsThem ? ', and only your wallet can close that' : ''}`;
}
/** `markets`: every market of that coin. */
export const ideasAt = ({ ideas }: Pick<Also, 'ideas'>, markets: readonly string[]): readonly IdeaHere[] =>
  ideas.flatMap(({ run }) => (markets.includes(`${run.coin}-PERP`) ? [{ id: run.id, name: run.name, says: doesNow(run) }] : []));

/** Undefined: that part isn't there for them, so there is nothing to read. An answer of before is named, and beside it that it can't be read now. */
export function alsoOf(from: {
  readonly runs?: Known<readonly AlsoRun[]>;
  /** By the last answer this browser knows they had no idea. A page that speaks of one by itself then says nothing of a read that failed. */
  readonly hadNone?: boolean;
  readonly orders?: Known<readonly WalletOrder[]>;
  readonly pays?: Known<readonly PayItem[]>;
}): Also {
  const unread: string[] = [];
  const of = <T>(read: Known<readonly T[]> | undefined, name: string): readonly T[] => {
    if (read?.is === 'unknown' || read?.is === 'old') unread.push(name);
    return read && 'value' in read ? read.value : [];
  };
  const runs = of(from.runs, 'What your ideas trade');
  const dark = from.runs?.is === 'known' ? runs.find(isUnread) : undefined;
  if (dark) {
    const isOnly = runs.filter(({ what }) => what === dark.what).length === 1;
    unread.push(isOnly ? `What your ${kindOf(dark)} holds` : `What one of your ${kindOf(dark)}s holds`);
  }
  return {
    ideas: runs.filter(isThere).map((run) => ({ run, most: mostOf(run) })),
    ended: runs.flatMap(endedOf),
    ideasUnread: from.runs?.is === 'unknown' && !from.hadNone,
    orders: of(from.orders, 'Your orders from your wallet').filter(waits),
    pays: of(from.pays, 'Your repeated payments').filter(repeats),
    unread,
    coming: [from.runs, from.orders, from.pays].some((one) => one?.is === 'loading'),
  };
}
const NONE: Also = { ideas: [], ended: [], ideasUnread: false, orders: [], pays: [], unread: [], coming: false };
const ALL_OF_IT = 'What goes on by itself';
/**
 * The one place where "none", "still being read" and "not known" are told apart, for every sentence about what is open, what can be lost and whether they can go.
 * `coming` and `unread` say the last two, so a sentence that says "none" asks for both (`isNone`). Not there at all: this reader knows the account alone.
 */
export function alsoNow(read: Known<Also> | undefined): Also {
  if (!read) return NONE;
  if (read.is === 'loading') return { ...NONE, coming: true };
  if (read.is === 'unknown') return { ...NONE, unread: [ALL_OF_IT], ideasUnread: true };
  return read.is === 'old' ? { ...read.value, unread: [...new Set([...read.value.unread, ALL_OF_IT])] } : read.value;
}
/** What nobody can say yet, in whole sentences. Empty: all of it was read just now. */
export const doubtsOf = ({ unread, coming }: Pick<Also, 'unread' | 'coming'>): readonly string[] => [
  ...unread.map((what) => `${what} can’t be read right now.`),
  ...(coming ? [`${ALL_OF_IT} is still being read.`] : []),
];
/**
 * The ideas that hold a trade, or may: it stands in no list of the account's trades. `coin`: only what they hold of it. A copied trader has no coin of its
 * own, so while nobody knows what it holds it can be any.
 */
export const holdersOf = ({ ideas }: Pick<Also, 'ideas'>, coin?: string): Also['ideas'] =>
  ideas.filter(({ run }) =>
    run.holds === null || run.leaving
      ? coin === undefined || run.coin === null || run.coin === coin
      : run.holds.some((one) => coin === undefined || one.coin === coin),
  );
/** What the exchange calls a coin, as an idea names what it holds. Undefined: all of them. */
export const coinAt = (a: { readonly symbol: string; readonly markets: readonly string[] } | undefined): string | undefined =>
  a && (a.markets.find((m) => /^[^:]+-PERP$/.test(m))?.replace(/-PERP$/, '') ?? a.symbol);
/** Only then is "you have no open trade" true of all they have. */
export const holdsNone = (also: Also, coin?: string): boolean => !holdersOf(also, coin).length && !doubtsOf(also).length;
/** What each of them holds, in sentences: "Your idea holds 0.03 ETH bought." */
export const heldWords = (also: Also, coin?: string): readonly string[] => {
  const all = holdersOf(also, coin);
  return all.map(({ run }) => {
    const has = holdingOf(run.holds),
      who = also.ideas.length === 1 ? `your ${kindOf(run)}` : `“${run.name}”`;
    if (run.leaving) return `The last order of ${who} has no answer yet.`;
    return has === null ? `What ${who} holds can’t be read right now.` : `${who[0]!.toUpperCase()}${who.slice(1)} holds ${has}.`;
  });
};
/** What all of their ideas can still lose today. Null: nobody can say it for one of them. */
export const ideasMost = ({ ideas }: Pick<Also, 'ideas'>): Dec | null =>
  ideas.reduce<Dec | null>((sum, one) => (sum === null || one.most === null ? null : add(sum, one.most)), '0');
/** The first idea whose trade nothing protects, and what it holds. */
export function bareIdea({ ideas }: Pick<Also, 'ideas'>): { readonly run: AlsoRun; readonly coin: string } | null {
  for (const { run } of ideas) {
    const bare = run.holds?.find((one) => one.stop === null);
    if (bare) return { run, coin: bare.coin };
  }
  return null;
}
/** Said of the account alone, while something else goes on or may: then "nothing is open" isn't true of all they have. */
const ofAccount = (line: string): string => line.replace(/^Nothing is open\./, 'Your account has no open trade.');
/** The verdict about the trades, with what speaks against leaving elsewhere. Undefined: it is still being read, so nobody is told that they can go. */
export function walkBeside(walk: Walk | undefined, also: Also): Walk | undefined {
  if (!walk) return undefined;
  const bare = bareIdea(also);
  // A trade of their own that needs them comes first: this one is said once that is repaired.
  if (bare && walk.is !== 'not yet')
    return { is: 'not yet', words: 'Not yet', line: `Your ${kindOf(bare.run)} holds ${bare.coin}, and nothing protects it.`, fix: null };
  if (walk.is !== 'go') return walk;
  if (also.unread[0]) return { is: 'cant tell', words: 'I can’t tell', line: `${also.unread[0]} can’t be read right now.`, fix: null };
  if (also.coming) return undefined;
  const leaves = also.ideas.find(({ run }) => run.leaving);
  if (leaves)
    return { is: 'cant tell', words: 'I can’t tell', line: `The last order of your ${kindOf(leaves.run)} has no answer yet.`, fix: null };
  const line = also.ideas.length ? ofAccount(walk.line) : walk.line;
  return line === walk.line ? walk : { ...walk, line };
}
const some = (n: number, one: string, more: string): string => (n === 1 ? one : `${n} ${more}`);
/** What an idea still does that doesn't trade by itself: about one, and about more of them. */
const STILL = {
  pauses: ['opens nothing until you let it go on', 'open nothing until you let them go on'],
  leaves: ['is stopped, and its last order has no answer yet', 'are stopped, and their last orders have no answer yet'],
  needs: ['is stopped, and only your wallet can close its open trade', 'are stopped, and only your wallet can close their open trades'],
  closes: ['is stopped, and still closes what it holds', 'are stopped, and still close what they hold'],
  keeps: ['is stopped, and its trade is still open', 'are stopped, and their trades are still open'],
} as const;
const stillOf = (run: AlsoRun): keyof typeof STILL =>
  run.state === 'running' ? 'pauses' : run.leaving ? 'leaves' : run.needsThem ? 'needs' : run.closing ? 'closes' : 'keeps';
/** What goes on while they are away, and what is stopped with a trade still open, in short sentences without a figure. Empty: nothing of it. */
export function alsoWords(also: Also): string {
  const { orders, pays, unread } = also;
  const ideas = also.ideas.filter(({ run }) => tradesItself(run));
  const others = also.ideas.filter(({ run }) => !tradesItself(run));
  // Beside another one, "your idea" would be said of both.
  const one = (what: Kind['what']): string =>
    also.ideas.filter(({ run }) => run.what === what).length === 1 ? `your ${kindOf({ what })}` : `one of your ${kindOf({ what })}s`;
  const named = (runs: Also['ideas']): { readonly n: number; readonly words: string }[] =>
    KINDS.map((what) => ({ what, n: runs.filter(({ run }) => run.what === what).length }))
      .filter(({ n }) => n > 0)
      .map(({ what, n }) => ({ n, words: some(n, one(what), `of your ${kindOf({ what })}s`) }));
  const there = [
    ...named(ideas).map(({ words }) => words),
    orders.length && some(orders.length, 'an order from your wallet', 'orders from your wallet'),
    pays.length && some(pays.length, 'a repeated payment', 'repeated payments'),
  ].filter((one): one is string => !!one);
  const all = there.length > 1 ? `${there.slice(0, -1).join(', ')} and ${there.at(-1)!}` : there[0];
  const goes = ideas.length + orders.length + pays.length === 1 ? 'goes' : 'go';
  return [
    ...(all ? [`${all[0]!.toUpperCase()}${all.slice(1)} ${goes} on by ${goes === 'goes' ? 'itself' : 'themselves'}.`] : []),
    ...(Object.keys(STILL) as (keyof typeof STILL)[]).flatMap((still) => {
      return named(others.filter(({ run }) => stillOf(run) === still)).map(
        ({ n, words }) => `${words[0]!.toUpperCase()}${words.slice(1)} ${STILL[still][n === 1 ? 0 : 1]}.`,
      );
    }),
    ...unread.map((what) => `${what} can’t be read right now.`),
  ].join(' ');
}
