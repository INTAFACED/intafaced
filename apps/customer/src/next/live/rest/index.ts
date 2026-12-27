/**
 * Help, and questions answered from the person's own account. What answers them (`./told`) has a file of its own: nobody has asked anything while a page
 * opens. It comes in the first free moment once the page stands, or at the first key, press or focus.
 */
import { sleep } from '@intafaced/contracts/sleep';
import { dec, ZERO } from '../../../data/decimal';
import { coverOf } from '../../base/cover';
import { stoodAt } from '../../base/first-picture';
import { freeMoments } from '../../base/free';
import type { Dec, Known, Live, Plug, Position } from '../../plug';
import type { Move } from '../../plug/money';
import type { Rest, Told } from '../../plug/rest';
import * as account from '../account';
import { markets, quote } from '../market';
import { mayLeave, ownAccount, places } from '../money';
import { passing } from '../money/lists';
import { movesOf } from '../money/moves';
import { weekFees } from '../money/rooms';
import { change } from '../money/then';
import { derive, live, map } from '../store';
import { untold } from '../trades';
import { find } from './help';
import type { ToldReads } from './told';

type Answers = Pick<typeof import('./told'), 'told' | 'uncounted'>;

/** Null while nobody knows. */
export const valueOf = <T>(one: Pick<Live<T>, 'read'>): T | null => {
  const now: Known<T> = one.read();
  return now.is === 'known' || now.is === 'old' ? now.value : null;
};
export const scaled = (amount: Dec | null | undefined) => dec(amount) ?? ZERO;
export const isAbove = (amount: Dec | null | undefined): boolean => scaled(amount) > ZERO;
/** It has no stop, and that was read. */
export const isBare = (one: Position): boolean => !one.stop && !one.fired && one.guardsRead !== 'unknown' && one.guardsRead !== 'old';
/** Its stop closes only a part of it, or nothing because the liquidation comes first. */
export const isWeak = (one: Position): boolean => /part|late/.test(coverOf(one).is);
/** It left and nobody has seen it arrive. */
export const isUnderWay = (one: Move): boolean => one.endedAt === null;

/** What the page has to draw and read itself goes first, for so long. */
const REST_MS = 400;
const LOOKS_MS = 50;
/** A page that never says it stands is left alone no longer than this. */
const AT_MOST_MS = 5_000;

/** The answers while they are on their way, and since they are here. */
export function comingAnswers(load: () => Promise<Answers>) {
  let here: Answers | null = null;
  let is: 'not asked' | 'coming' | 'failed' = 'not asked';
  /** Somebody asked too early. Nobody else hears of it, so that nothing is drawn again for nothing. */
  let early = false;
  let turn = 0;
  const hear = new Set<() => void>();
  let ends = (): void => undefined;
  const tell = (): void => {
    if (!early) return;
    turn += 1;
    // Who hears it may leave and come back meanwhile.
    const all = [...hear];
    for (const one of all) one();
  };
  function ask(): void {
    if (here || is === 'coming') return;
    is = 'coming';
    load().then(
      (came) => {
        here = came;
        ends();
        tell();
      },
      () => {
        is = 'failed';
        tell();
      },
    );
  }
  return {
    now: (): Answers | null => here,
    /** What stands there until then. After a failure only a hand asks again: a screen reads the same question anew by itself, and would ask for ever. */
    wait(asked: string, markets: ToldReads['markets']): Told {
      early = true;
      if (is === 'not asked') ask();
      const failed = is === 'failed';
      const said = new Set(asked.toLowerCase().split(/[^\p{L}\p{N}]+/u));
      // A screen drops an answer that doesn't name the coin it was asked about, and would say "No matches" in its place.
      const named = (valueOf(markets) ?? []).filter((one) => said.has(one.base.toLowerCase()) || said.has(one.name?.toLowerCase() ?? ''));
      const about = [...new Set(named.map((one) => one.base))].join(', ') || 'Your question';
      return {
        title: failed ? 'A part of the app didn’t load' : 'Reading your account…',
        lines: [{ words: about, text: failed ? 'Not answered yet. The next letter tries again.' : 'Being read' }],
        go: null,
        topic: null,
        about: { kind: 'something else', id: null },
      };
    },
    /** The same value. It also changes when the answers came, or didn't, to somebody who had asked too early. */
    tells<T>(one: Live<T>): Live<T> {
      let made: { readonly from: Known<T>; readonly turn: number; readonly now: Known<T> } | null = null;
      return {
        read() {
          const from = one.read();
          if (turn === 0) return from;
          if (made?.from !== from || made.turn !== turn) made = { from, turn, now: { ...from } };
          return made.now;
        },
        watch(onChange) {
          const own = (): void => onChange();
          hear.add(own);
          const off = one.watch(onChange);
          return () => {
            hear.delete(own);
            off();
          };
        },
      };
    },
    /** From now on they come by themselves. What this returns ends the waiting for them. */
    start(): () => void {
      const over = new AbortController(),
        { signal } = over;
      for (const kind of ['keydown', 'pointerdown', 'input']) addEventListener(kind, ask, { capture: true, passive: true, signal });
      const free = freeMoments(signal);
      void (async () => {
        const since = performance.now();
        while (!signal.aborted && stoodAt() === null && performance.now() - since < AT_MOST_MS) await sleep(LOOKS_MS);
        // The page gives a field its focus while it opens, and that is nobody's hand.
        if (!signal.aborted) addEventListener('focusin', ask, { capture: true, signal });
        await sleep(REST_MS);
        await free();
        if (!signal.aborted) ask();
      })();
      ends = () => over.abort();
      return ends;
    },
  };
}
type Coming = Pick<ReturnType<typeof comingAnswers>, 'now' | 'wait' | 'tells'>;

const MOST = 6;
const ALWAYS = ['How do auto-sell and auto-close work?', 'What does a trade cost?', 'How do I take money out?', 'What is liquidation?'];

const moves = live(account.whose, (get) => map(get(passing), (rows) => movesOf(rows, Date.now())));

/** Its sources are the reads every other screen has. */
export function createRest(trades: ToldReads['trades'], preview: Plug['preview']) {
  const { who, positions, orders, past, events } = account;
  const reach = Date.parse(account.since);
  const coming = comingAnswers(() => import('./told'));
  if (typeof document !== 'undefined') coming.start();
  const reads: ToldReads = {
    who,
    account: ownAccount,
    day: change('1D', 'place'),
    positions,
    orders,
    past,
    trades,
    untold,
    paid: weekFees,
    events,
    moves,
    places,
    mayLeave,
    markets,
    quote,
    preview,
    reach,
    now: Date.now,
  };
  return answersFrom(reads, coming);
}

export function answersFrom(reads: ToldReads, coming: Coming): Pick<Rest, 'find' | 'told' | 'paid' | 'uncounted' | 'asks'> {
  return {
    find,
    told(words) {
      const here = coming.now();
      return here ? here.told(reads, words) : coming.wait(words, reads.markets);
    },
    // The desk's search listens to it whatever was asked, so there an early question is answered by itself.
    paid: coming.tells(reads.paid),
    uncounted: (words) => coming.now()?.uncounted(reads, words) ?? null,
    /** Only what is true and known now makes a question. What couldn't be read makes none. */
    asks: derive((get): Known<readonly string[]> => {
      const now = <T>(one: Live<T>): T | null => valueOf({ read: () => get(one) });
      const [who, open, account] = [now(reads.who), now(reads.positions) ?? [], now(reads.account)];
      if (who?.as !== 'person') return { is: 'known', value: ALWAYS, at: 0 };
      const bare = open.filter(isBare);
      const bareAsk = bare.some((p) => p.side === 'short') ? 'Which have no auto-close?' : 'Which have no auto-sell?';
      const theirs = [
        who.blocked !== null && 'Why can’t I trade?',
        bare.length > 0 ? bareAsk : open.some(isWeak) && 'Are my positions protected?',
        now(reads.moves)?.some((one) => one.to.where === 'trading' && isUnderWay(one)) && 'Where is my deposit?',
        isAbove(account?.marginUsed) && 'Why can’t I withdraw?',
        now(reads.past)?.some((one) => one.ended === 'refused' || one.ended === 'failed') && 'Why was my order refused?',
        open.length > 0 && 'How far to liquidation?',
        (now(reads.paid)?.length ?? 0) > 0 && 'What did I pay in fees?',
      ].filter((one) => typeof one === 'string');
      const others = ALWAYS.filter((one) => !(open.length > 0 && one === 'What is liquidation?'));
      return { is: 'known', value: [...theirs, ...others].slice(0, MOST), at: 0 };
    }),
  };
}
