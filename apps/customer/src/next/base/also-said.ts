/**
 * What the screens and the answers say of what the ideas hold, and of what nobody can say. Apart from `also.ts`, which every page starts with: this comes
 * with the page that says it.
 */
import { nearest, noBetter } from './cents.ts';
import type { Dec } from '../plug.ts';
import type { AloneRun, PermissionNow } from '../plug/alone.ts';
import type { Also, AlsoRun, EndedIdea } from '../plug/also.ts';
import { add, sign } from './dec.ts';
import { ALL_OF_IT, kindOf } from './also.ts';

type Kind = Pick<AlsoRun, 'what'>;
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
/** What an idea holds, in half a sentence. Null: it isn't known, which doesn't mean that it holds nothing. */
export const holdingOf = (holds: AloneRun['holds']): string | null =>
  holds && (holds.length ? holds.map((one) => `${one.size} ${one.coin} ${one.side === 'long' ? 'bought' : 'sold short'}`).join(', ') : '');
/** What lies in the account of one that is over, in the whole cents that come back. Null: nobody can say it right now. */
export const liesIn = ({ worth }: Pick<EndedIdea, 'worth'>): Dec | null => worth && noBetter(worth);
/** What really came back, or left for home: that has happened, so it is written as Home and Activity write it. */
export const cameBack = (amount: Dec | null): Dec | null => amount && nearest(amount);
type Ends = Pick<AloneRun, 'state' | 'closing' | 'holds'> & Partial<Pick<AloneRun, 'leaving'>>;
/** It is over, holds nothing and nothing of it is under way: what it made is booked and doesn't change any more. What can't be read isn't that. */
export const isBooked = (run: Ends): boolean => run.state === 'over' && !run.closing && !run.leaving && run.holds?.length === 0;
/**
 * What one of them made or lost, in the cents that are written, for every page that says it. Booked: to the nearest, as Home and Activity say the same
 * trade. Until then it is cut toward less, so that a loss that still runs never reads smaller than it is.
 */
export const madeCents = (run: Ends, of: Dec): Dec => (isBooked(run) ? nearest : noBetter)(of);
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

/** A start that they took back, while something they had signed for it had no answer yet. */
export const ARRIVES = {
  money: 'The money you signed for it has no answer from the exchange yet, so it may still arrive.',
  permission: 'The permission you signed for it has no answer from the exchange yet, so it may still arrive.',
} as const;
/** What came of bringing it back. `permission`: what became of the one they gave to a start that never traded. `sum`: the amount as it is written. Null: nothing was there. */
export const backWords = (sum: string | null, permission?: PermissionNow): string =>
  [
    sum === null ? (permission ? '' : 'Nothing is there any more.') : `${sum} is back with the rest of your money.`,
    permission ? PERMISSION[permission] : '',
  ]
    .filter(Boolean)
    .join(' ');
const PERMISSION: Readonly<Record<PermissionNow, string>> = {
  gone: 'The exchange no longer lists its permission to trade.',
  arrives: `${ARRIVES.permission} Nothing here uses it.`,
  stays: 'The exchange doesn’t take its permission back. Nothing here uses it, and it ends by itself.',
  unread: 'Whether the exchange still lists its permission can’t be read right now. Nothing here uses it.',
};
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
/** "No trade is open.", as far as it is true of all they have. `none`: said only then. `own`: the same of their account alone, with what is beside it. */
export const noneOpen = (also: Also, none: string, own: string): string =>
  holdsNone(also) ? none : [...new Set([own, ...heldWords(also), ...doubtsOf(also)])].join(' ');
/** What all of their ideas can still lose today. Null: nobody can say it for one of them. */
export const ideasMost = ({ ideas }: Pick<Also, 'ideas'>): Dec | null =>
  ideas.reduce<Dec | null>((sum, one) => (sum === null || one.most === null ? null : add(sum, one.most)), '0');
