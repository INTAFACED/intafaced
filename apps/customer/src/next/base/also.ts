/** Out of what the ideas, the wallet's orders and the payments say: what of it goes on, and what each idea can still lose (`plug/also.ts`). */
import type { Dec, Known } from '../plug.ts';
import type { AloneRun } from '../plug/alone.ts';
import type { Also, AlsoRun, EndedIdea } from '../plug/also.ts';
import type { WalletOrder } from '../plug/from-wallet.ts';
import type { PayItem } from '../plug/pay.ts';
import type { Walk } from '../plug/waits.ts';
import { add, cmp, sign, sub } from './dec.ts';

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
    ideasRead:
      from.runs?.is === 'loading'
        ? 'reading'
        : !from.runs || (from.runs.is === 'known' && !runs.some((run) => isUnread(run) || run.leaving))
          ? 'all'
          : 'unread',
    orders: of(from.orders, 'Your orders from your wallet').filter(waits),
    pays: of(from.pays, 'Your repeated payments').filter(repeats),
    unread,
    coming: [from.runs, from.orders, from.pays].some((one) => one?.is === 'loading'),
  };
}
const NONE: Also = { ideas: [], ended: [], ideasUnread: false, ideasRead: 'all', orders: [], pays: [], unread: [], coming: false };
export const ALL_OF_IT = 'What goes on by itself';
/**
 * The one place where "none", "still being read" and "not known" are told apart, for every sentence about what is open, what can be lost and whether they can go.
 * `coming` and `unread` say the last two, so a sentence that says "none" asks for both (`isNone`). Not there at all: this reader knows the account alone.
 */
export function alsoNow(read: Known<Also> | undefined): Also {
  if (!read) return NONE;
  if (read.is === 'loading') return { ...NONE, ideasRead: 'reading', coming: true };
  if (read.is === 'unknown') return { ...NONE, unread: [ALL_OF_IT], ideasUnread: true, ideasRead: 'unread' };
  return read.is === 'old' ? { ...read.value, ideasRead: 'unread', unread: [...new Set([...read.value.unread, ALL_OF_IT])] } : read.value;
}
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
const OF_ACCOUNT = 'Nothing of yours waits at the exchange.';
/**
 * What the account says of its own orders, once something else is there too: the exits of what an idea holds wait at the exchange as well, and while
 * that isn't known nobody says that nothing does.
 */
export function staysBeside(words: string, also: Also): string {
  if (!words.startsWith(OF_ACCOUNT) || (also.ideasRead === 'all' && !also.ideas.some(({ run }) => run.holds?.length))) return words;
  const exits = also.ideas.flatMap(({ run }) => (run.holds ?? []).filter((one) => one.stop).map((one) => ({ run, side: one.side })));
  const own = `Your account has nothing waiting at the exchange.${words.slice(OF_ACCOUNT.length)}`;
  if (!exits.length) return own;
  const word = exits.every((one) => one.side === 'long')
      ? 'auto-sell'
      : exits.every((one) => one.side === 'short')
        ? 'auto-close'
        : 'auto-exit',
    runs = [...new Set(exits.map(({ run }) => run))],
    whose = `your ${runs.length === 1 ? kindOf(runs[0]!) : sortsOf(runs)}`;
  return `${own} ${exits.length === 1 ? `The ${word} of ${whose} stays` : `The ${exits.length} ${word}s of ${whose} stay`} there.`;
}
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
