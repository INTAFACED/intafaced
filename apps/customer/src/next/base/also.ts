/** Out of what the ideas, the wallet's orders and the payments say: what of it goes on, and what each idea can still lose (`plug/also.ts`). */
import type { Dec, Known } from '../plug.ts';
import type { AloneRun } from '../plug/alone.ts';
import type { Also } from '../plug/also.ts';
import type { WalletOrder } from '../plug/from-wallet.ts';
import type { PayItem } from '../plug/pay.ts';
import { add, cmp, sign, sub } from './dec.ts';

/** What is over and holds nothing is of the past. One that waits for their wallet has begun nothing. */
const isThere = (run: AloneRun): boolean =>
  run.state === 'running' || run.closing || run.leaving || (run.state === 'over' && !!run.holds?.length);
/** It has begun, and what it holds didn't answer. That is no "nothing", also of one that is over: its own account isn't counted anywhere else. */
const isUnread = (run: AloneRun): boolean => run.holds === null && (isThere(run) || run.state === 'over');
const lost = (made: Dec | undefined): Dec => (made !== undefined && sign(made) < 0 ? sub('0', made) : '0');
const least = (a: Dec, b: Dec): Dec => (cmp(a, b) < 0 ? a : b);
/** It trades by itself. One whose permission ended opens and closes nothing until they renew it, so no limit of its own stops it either. */
export const tradesItself = (run: AloneRun): boolean => run.state === 'running' && !run.permission?.over;
function mostOf(run: AloneRun): Dec | null {
  if (tradesItself(run)) {
    // Not known what it made: then no more than the limit itself is said, which is never too little.
    const left = least(sub(run.limits.day, lost(run.made?.today)), sub(run.limits.total, lost(run.made?.total)));
    return sign(left) > 0 ? left : '0';
  }
  if (run.holds === null || run.leaving) return null;
  return run.holds.reduce<Dec | null>(
    (sum, one) => (sum === null || one.stop === null ? null : add(sum, lost(sub('0', one.stop.loss)))),
    '0',
  );
}
/** A payment that repeats and still goes out. */
const repeats = (x: PayItem): boolean => x.kind === 'repeat' && x.way === 'out' && !x.final && x.state === 'runs';
const waits = (x: WalletOrder): boolean => ['waits', 'runs', 'getting ready'].includes(x.state);

/** Undefined: that part isn't there for them, so there is nothing to read. */
export function alsoOf(from: {
  readonly runs?: Known<readonly AloneRun[]>;
  readonly orders?: Known<readonly WalletOrder[]>;
  readonly pays?: Known<readonly PayItem[]>;
}): Also {
  const unread: string[] = [];
  const of = <T>(read: Known<readonly T[]> | undefined, name: string): readonly T[] => {
    if (read?.is === 'unknown') unread.push(name);
    return read && 'value' in read ? read.value : [];
  };
  const runs = of(from.runs, 'What your ideas trade');
  if (runs.some(isUnread)) unread.push(runs.length === 1 ? 'What your idea holds' : 'What one of your ideas holds');
  return {
    ideas: runs.filter(isThere).map((run) => ({ run, most: mostOf(run) })),
    orders: of(from.orders, 'Your orders from your wallet').filter(waits),
    pays: of(from.pays, 'Your repeated payments').filter(repeats),
    unread,
    coming: [from.runs, from.orders, from.pays].some((one) => one?.is === 'loading'),
  };
}
/** What all of their ideas can still lose today. Null: nobody can say it for one of them. */
export const ideasMost = ({ ideas }: Pick<Also, 'ideas'>): Dec | null =>
  ideas.reduce<Dec | null>((sum, one) => (sum === null || one.most === null ? null : add(sum, one.most)), '0');
/** The first idea whose trade nothing protects, and what it holds. */
export function bareIdea({ ideas }: Pick<Also, 'ideas'>): { readonly run: AloneRun; readonly coin: string } | null {
  for (const { run } of ideas) {
    const bare = run.holds?.find((one) => one.stop === null);
    if (bare) return { run, coin: bare.coin };
  }
  return null;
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
const stillOf = (run: AloneRun): keyof typeof STILL =>
  run.state === 'running' ? 'pauses' : run.leaving ? 'leaves' : run.needsThem ? 'needs' : run.closing ? 'closes' : 'keeps';
/** What goes on while they are away, and what is stopped with a trade still open, in short sentences without a figure. Empty: nothing of it. */
export function alsoWords(also: Also): string {
  const { orders, pays, unread } = also;
  const ideas = also.ideas.filter(({ run }) => tradesItself(run));
  const others = also.ideas.filter(({ run }) => !tradesItself(run)).map(({ run }) => stillOf(run));
  // Beside another one, "your idea" would be said of both.
  const one = also.ideas.length === 1 ? 'your idea' : 'one of your ideas';
  const there = [
    ideas.length && some(ideas.length, one, 'of your ideas'),
    orders.length && some(orders.length, 'an order from your wallet', 'orders from your wallet'),
    pays.length && some(pays.length, 'a repeated payment', 'repeated payments'),
  ].filter((one): one is string => !!one);
  const all = there.length > 1 ? `${there.slice(0, -1).join(', ')} and ${there.at(-1)!}` : there[0];
  const goes = ideas.length + orders.length + pays.length === 1 ? 'goes' : 'go';
  return [
    ...(all ? [`${all[0]!.toUpperCase()}${all.slice(1)} ${goes} on by ${goes === 'goes' ? 'itself' : 'themselves'}.`] : []),
    ...(Object.keys(STILL) as (keyof typeof STILL)[]).flatMap((still) => {
      const n = others.filter((x) => x === still).length;
      return n ? [`${n === 1 ? `${one[0]!.toUpperCase()}${one.slice(1)}` : `${n} of your ideas`} ${STILL[still][n === 1 ? 0 : 1]}.`] : [];
    }),
    ...unread.map((what) => `${what} can’t be read right now.`),
  ].join(' ');
}
