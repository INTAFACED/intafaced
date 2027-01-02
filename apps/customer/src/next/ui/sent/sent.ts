/**
 * The orders that were just sent, and what became of each: kept beside the desk and the phone instead of in a window over them. What went well leaves by
 * itself. What went wrong stays until somebody has seen it, whatever is sent after it. One list for each engine, shown only to the account that sent.
 */
import { useSyncExternalStore } from 'react';
import { keptOnce, type Stored } from '../../base/kept.ts';
import { NOT_YET, someRead } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Draft, Outcome, Plug, Reviewed, Side, Told } from '../../plug.ts';

export interface Sent {
  /** The name of its press. */ readonly id: string;
  readonly scope: string;
  readonly sealed: Reviewed;
  readonly out: Outcome;
  /** When it was sent, and when its answer came. */ readonly since: number;
  readonly heard: number;
  readonly beforeSide?: Side | undefined;
  /** The stops of the orders that were cancelled. */ readonly brought?: readonly { market: string; stop: string }[] | undefined;
  /** Its answer got lost, and whoever sent it may ask for it once more: that never sends it twice. */ readonly asks?: boolean;
  /** It left, and its answer isn't there yet: `out` says nothing so far. */ readonly waits?: true | undefined;
  /** A late answer: the ticket it came from is still waiting for it. */
  settled?(out: Outcome): void;
  /** What still waits of it can be taken back. */ back?(): void;
  /** A second press that came too soon, and did nothing. */ readonly more?: string;
}
/** Something that isn't an order, such as one that was stopped before it left. */
export interface Note {
  readonly id: string;
  readonly scope: string;
  readonly heard: number;
  readonly words: string;
  readonly bad: boolean;
  readonly again?: { readonly words: string; press(): void } | undefined;
}
export type Entry = Sent | Note;
export const isSent = (one: Entry): one is Sent => 'sealed' in one;

/** Nothing left, and nobody said no to the order itself. The same one can be reviewed again. */
export const LATE: ReadonlySet<string> = new Set([
  'next.too_slow',
  'next.review_old',
  'next.price_moved',
  'next.account_changed',
  'next.account_unread',
  'next.turn_passed',
  'next.busy',
  'next.not_loaded',
  'next.broke_part_way',
]);
/** What a line says. `rank`: the lower, the sooner somebody has to act. */
export interface Line {
  readonly is: 'reads' | 'good' | 'bad';
  readonly rank: number;
  /** What is true now. */ readonly head: string;
  readonly facts: readonly { readonly words: string; readonly tone?: 'pos' | 'neg' | 'warn' | undefined }[];
  /** What to do about it. */ readonly next?:
    { readonly words: string; readonly draft: Draft } | { readonly words: string; readonly open: 'orders' };
  /** Only some of it went through, which stays its own news beside a missing stop, and its head. */ readonly part?: boolean;
  /** What of it can never change any more, and so is still true after a reload. Absent: nothing, and the account itself says how it stands. */
  readonly kept?: Pick<Line, 'head' | 'facts'>;
  /** Late answers that this line tells, so nothing else tells them again. */ readonly told?: readonly Told[];
}
export const NO_STOP = 0,
  UNCONFIRMED = 1,
  PART = 2,
  REFUSED = 3,
  FINE = 9;

function makeList() {
  const watchers = new Set<() => void>();
  let all: readonly Entry[] = [],
    lines: ReadonlyMap<string, Line> = new Map(),
    now = { all, lines },
    shown = 0;
  const turn = () => {
    now = { all, lines };
    watchers.forEach((run) => run());
  };
  const list = {
    read: () => now,
    watch: (run: () => void) => (watchers.add(run), () => void watchers.delete(run)),
    /** A line stands on the page that says them. */
    stands() {
      shown++;
      return () => void shown--;
    },
    stand: () => shown > 0,
    add(one: Entry) {
      all = [...all.filter((x) => x.id !== one.id), one];
      turn();
    },
    /** Its answer came after all. */
    answered(id: string, out: Outcome) {
      if (!all.some((x) => x.id === id)) return;
      all = all.map((x) => (x.id === id && isSent(x) ? { ...x, out, heard: Date.now() } : x));
      turn();
    },
    /** About the newest one. False: there is none. */
    adds(scope: string, more: string): boolean {
      const last = all.findLast((x) => x.scope === scope);
      if (!last || !isSent(last)) return false;
      all = all.map((x) => (x === last ? { ...last, more } : x));
      turn();
      return true;
    },
    drop(id: string) {
      if (!all.some((x) => x.id === id)) return;
      all = all.filter((x) => x.id !== id);
      lines = new Map([...lines].filter(([x]) => x !== id));
      turn();
    },
    says(id: string, line: Line) {
      if (!all.some((x) => x.id === id) || JSON.stringify(lines.get(id)) === JSON.stringify(line)) return;
      lines = new Map(lines).set(id, line);
      turn();
    },
  };
  return list;
}
export type SentList = ReturnType<typeof makeList>;
const lists = new WeakMap<Plug, SentList>();
export const sentOf = (p: Plug): SentList => lists.get(p) ?? (lists.set(p, makeList()), lists.get(p)!);

/** Whose orders these are. Empty: not known. An engine with one account alone has no name for it. */
const scopeIn = (p: Plug, now: { is: string } | undefined): string | null =>
  !p.noticeScope ? 'one' : now && 'value' in now ? (now.value as string | null) : null;
export const scopeOf = (p: Plug): string => scopeIn(p, p.noticeScope?.read()) ?? '';

/** A refusal, or what a market order didn't fill, that nobody has seen yet, kept for the account so that a reload or a phone that let go of the page doesn't take it away. */
export interface Unseen {
  readonly id: string;
  readonly at: number;
  readonly rank: number;
  readonly head: string;
  readonly facts: Line['facts'];
}
const NOTHING: readonly Unseen[] = [],
  A_DAY = 86_400_000,
  MOST = 9;
/** One shelf for each account: somebody can have several, and none says what another sent. Empty: not known whose, so nothing is kept or shown. */
function unseenOf(p: Plug, scope: string): Stored<readonly Unseen[]> | null {
  return p.kept && scope !== '' ? keptOnce(p, `desk:unseen:${scope}`, () => p.kept!(`desk:unseen:${scope}`, NOTHING)) : null;
}
/** `next`: null takes it away. */
export function keepUnseen(p: Plug, { id, scope }: Pick<Entry, 'id' | 'scope'>, next: Omit<Unseen, 'id'> | null): void {
  const shelf = unseenOf(p, scope);
  (shelf as { look?(): unknown } | null)?.look?.();
  const now = shelf?.read(),
    was = now && 'value' in now ? now.value : null;
  if (!shelf || !was || (!next && !was.some((x) => x.id === id))) return;
  shelf.set([...was.filter((x) => x.id !== id), ...(next ? [{ id, ...next }] : [])].slice(-MOST));
}
/** It leaves the line, and a reload doesn't bring it back. */
export function goesFor(p: Plug, one: Pick<Entry, 'id' | 'scope'>): void {
  sentOf(p).drop(one.id);
  keepUnseen(p, one, null);
}
/** What this account sent, with what became of each, the worst first and then the newest. */
export function useSent(p: Plug): { readonly all: readonly Entry[]; readonly bad: readonly Shown[]; readonly good: Shown | null } {
  const list = sentOf(p),
    { all: every, lines } = useSyncExternalStore(list.watch, list.read),
    scope = scopeIn(p, useLive<string | null>(p.noticeScope ?? NOT_YET)) ?? '',
    all = every.filter((x) => x.scope === scope),
    shown = all.flatMap((of): Shown[] => {
      const line = isSent(of) ? lines.get(of.id) : noteLine(of);
      return line ? [{ of, line: isSent(of) && of.more ? { ...line, facts: [...line.facts, { words: of.more }] } : line }] : [];
    });
  // What went wrong before this page was loaded.
  const kept = useLive<readonly Unseen[]>(unseenOf(p, scope) ?? NOT_YET);
  if ('value' in kept)
    for (const { id, at, rank, head, facts } of kept.value)
      if (!every.some((x) => x.id === id) && Date.now() - at < A_DAY)
        shown.push({ of: { id, scope, heard: at, words: head, bad: true }, line: { is: 'bad', rank, head, facts } });
  const bad = shown.filter((x) => x.line.is === 'bad').sort((a, b) => a.line.rank - b.line.rank || b.of.heard - a.of.heard);
  return {
    all,
    // Five orders into one trade without its stop are one missing stop, asked for again where the last of them wanted it.
    bad: bad.filter((x, i) => bareIn(x) === null || bad.findIndex((y) => bareIn(y) === bareIn(x)) === i),
    good: shown.findLast((x) => x.line.is !== 'bad') ?? null,
  };
}
export interface Shown {
  readonly of: Entry;
  readonly line: Line;
}
/** The market whose stop a line misses. Null: it says something else. */
export const bareIn = ({ of, line }: Shown): string | null =>
  line.is === 'bad' && line.rank === NO_STOP && !line.part && isSent(of) && 'market' in of.sealed.draft
    ? (of.sealed.draft.market ?? null)
    : null;
const noteLine = ({ words, bad }: Note): Line => ({ is: bad ? 'bad' : 'good', rank: bad ? REFUSED : FINE, head: words, facts: [] });

/** The stops that go with the orders a cancel takes away, each with its market, as they stand before it is sent. An exchange lists them on their own. */
export function broughtBy(p: Plug, draft: Draft): { market: string; stop: string }[] {
  if (draft.do !== 'cancel') return [];
  const goes = (id: string) => draft.orders === 'all' || draft.orders.includes(id);
  return [...someRead(p.orders.read())].flatMap((o) => {
    const stop = o.role === 'stop' && o.waitsFor && goes(o.waitsFor) ? o.trigger : o.role === 'entry' && goes(o.id) ? o.stop : null;
    return stop ? [{ market: o.market, stop }] : [];
  });
}
/**
 * When their own cancel of this order was accepted, as far as this page sent it. Null: it wasn't. `since`: when the order was sent. "Cancel all" takes none
 * that came after it. `scope`: whose order it is; without it only a cancel that names the order counts.
 */
export function cancelHeard(
  all: readonly Entry[],
  {
    orders,
    market,
    since,
    scope,
  }: { orders: readonly string[]; since: number; market: string | null | undefined; scope?: string | undefined },
): number | null {
  const mine = (one: Entry): boolean => {
    if (!isSent(one) || one.since <= since || one.out.result !== 'accepted' || one.out.parts?.some((r) => r.state !== 'done')) return false;
    const d = one.sealed.draft;
    if (d.do !== 'cancel') return false;
    return d.orders === 'all' ? one.scope === scope && (!d.market || d.market === market) : orders.some((id) => d.orders.includes(id));
  };
  return all.find(mine)?.heard ?? null;
}
export const sideOf = (p: Plug, draft: Draft): Side | undefined => {
  return 'market' in draft ? someRead(p.positions.read()).find((x) => x.market === draft.market)?.side : undefined;
};
