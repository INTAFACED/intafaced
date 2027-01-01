/** What somebody does with an idea that trades by itself, the same on the desktop and on the phone. Only a press starts, stops or moves anything. */
import { noBetter } from '../../../base/cents.ts';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { aloneAsked } from '../../../base/alone-of.ts';
import { ALONE_LOST, backWords } from '../../../base/also-said.ts';
import { coverOf } from '../../../base/cover.ts';
import { sub } from '../../../base/dec.ts';
import { NOT_YET, still } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Account, Dec, Known, Plug, Position } from '../../../plug.ts';
import type { AloneAsk, AlonePart, AloneResult, AloneRun, AloneStep } from '../../../plug/alone.ts';
import type { LabTest } from '../../../plug/lab.ts';
import type { FromTrading } from '../../../plug/spend.ts';
import { useKept } from '../../columns/kept.ts';
import { baseOf, known } from '../../columns/trail.ts';
import { whyOf } from '../parts.tsx';
import { exact } from '../words.ts';
import {
  amountsOf,
  askOf,
  dayOver,
  formOf,
  goesNext,
  goesOf,
  goesOn,
  heldWords,
  isAsBig,
  isFar,
  knowNow,
  missingIn,
  sizeOf,
  typedIn,
  wrongIn,
  type Field,
  type Form,
  type Goes,
  type Know,
  type Room,
} from './words.ts';

/** `start`: the form of this test. `run`: one of theirs. `all`: everything that trades without them. */
export type View =
  { readonly is: 'start'; readonly test: string } | { readonly is: 'run'; readonly id: string } | { readonly is: 'all' } | null;
const LOADING = still<never>({ is: 'loading' });
const EMPTY = { money: '', each: '', day: '', total: '' } as const;
const fresh = (): Form => ({ id: crypto.randomUUID(), typed: EMPTY, candle: false, knows: false, bigger: null });
const READS = 'Reading what it does.';
const ANY: Room = { mostEach: null, least: null, leaves: null, lies: null, times: null };

const broughtBack = (a: Awaited<ReturnType<AlonePart['bringBack']>>): { words: string; good: boolean } =>
  a.ok
    ? {
        words: backWords(a.amount === null ? null : exact(noBetter(a.amount), false), a.permission),
        good: true,
      }
    : { words: a.words, good: false };

/** The last ask, from Search or from a message, that was answered. This file often loads because of the first one, so it starts before any: that one still opens its page. */
let came: ReturnType<typeof aloneAsked.last> = null;

/** What can go to an idea now, and why that is less than a new trade could use. The form in the Lab and the yes in Your AI say the same. */
export function leavesOf(
  plug: Plug,
  account: Account | null,
  open: readonly Position[] | null,
  told: Known<FromTrading | null>,
): Pick<Room, 'leaves' | 'held'> {
  const leaves = account && !account.unread?.includes('withdrawable') ? account.withdrawable : null;
  return {
    leaves,
    held: heldWords(leaves, {
      free: account?.free ?? null,
      open: open?.length ?? 0,
      bare: (open ?? []).filter((one) => coverOf(one).is === 'none').map(({ market, side }) => ({ name: baseOf(plug, market), side })),
      told,
    }),
  };
}
export function useAlone(plug: Plug) {
  const part = plug.alone,
    may = useLive(part?.may ?? NOT_YET),
    now = useLive(part?.now ?? NOT_YET),
    runs = useLive(part?.runs ?? NOT_YET),
    isVisitor = known(useLive(plug.who ?? NOT_YET))?.as === 'visitor',
    account = known(useLive(plug.account)),
    markets = known(useLive(plug.markets)),
    asked = useSyncExternalStore(aloneAsked.watch, aloneAsked.last, aloneAsked.last);
  const [view, setView] = useState<View>(null),
    [forms, setForms] = useState<Readonly<Record<string, Form>>>({}),
    /**
     * What the lab said about a test when it was asked to start, where that isn't what this page had said, and whether they agreed to it. `big`: the
     * amounts that it called far larger than the tested ones.
     */
    [asks, setAsks] = useState<
      Readonly<Record<string, { readonly know: Know | null; readonly yes: boolean; readonly big: Pick<AloneAsk, 'money' | 'each'> | null }>>
    >({}),
    /** The ones that stood already for a test when they said that they want another beside them. One more of them is asked about again. */
    [another, setAnother] = useState<Readonly<Record<string, string>>>({}),
    [step, setStep] = useState<AloneStep | null>(null),
    /** What the wallet was asked to move for a start, by its number: from then on nobody has to work it out. */
    [goesIn, setGoesIn] = useState<Readonly<Record<string, Dec>>>({}),
    [busy, setBusy] = useState<string | null>(null),
    /** The last one that began to trade here. */ [trades, setTrades] = useState<string | null>(null),
    /** What came of the last press, where it was pressed. Only the next one takes it away: their list also changes because of this one. */
    [said, setSaid] = useState<{
      at: string;
      words: string;
      good: boolean;
    } | null>(null);
  useEffect(() => {
    if (!asked || asked === came || !part) return;
    came = asked;
    setSaid(null);
    setView(asked.list ? { is: 'all' } : asked.run ? { is: 'run', id: asked.run } : null);
  }, [asked, part]);

  // The service said that it trades. A list from a moment before still calls it one that waits for a signature.
  const list =
      known(runs)?.map((one): AloneRun => (one.state === 'waiting' && one.id === trades ? { ...one, state: 'running' } : one)) ?? null,
    // Their own limits are asked for only while the form stands there.
    rules = known(useLive((view?.is === 'start' ? plug.rest?.rules : null) ?? NOT_YET)),
    free = known(useLive((view?.is === 'start' ? part?.free : null) ?? NOT_YET)),
    // What holds their money back is asked only there too.
    open = known(useLive((view?.is === 'start' ? plug.positions : null) ?? NOT_YET)),
    told = useLive((view?.is === 'start' ? plug.spend?.trading : null) ?? NOT_YET),
    run: AloneRun | null = view?.is === 'run' ? (list?.find((one) => one.id === view.id) ?? null) : null,
    result = useLive(
      useKept([part, run?.id], () => (part && run ? part.result(run.id) : (LOADING as ReturnType<NonNullable<typeof part>['result']>))),
    );
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  /** One press at a time. What came of it is said where it was pressed. */
  async function press<T>(at: string, work: () => Promise<T>, then: (answer: T) => { words: string; good: boolean } | null): Promise<void> {
    if (busy) return;
    setBusy(at);
    setSaid(null);
    const next = await work().then(then, () => ({ words: ALONE_LOST, good: false }));
    if (!here.current) return;
    setBusy(null);
    setStep(null);
    setSaid(next && { at, ...next });
  }
  const look = (to: View): void => {
    setView(to);
    if (!busy) setSaid(null);
  };

  const begunOf = (test: string): Form | null => {
    const ask = part?.begun(test),
      stands = ask && list?.find((one) => one.id === ask.id);
    // Another device may have finished it, and this one still keeps what was typed.
    return ask && (!stands || stands.state === 'waiting') ? formOf(ask) : null;
  };
  // The same start can be open in another tab. Once it trades there, its form here goes to it too, instead of standing there empty.
  const onForm = view?.is === 'start' ? view.test : null,
    begunHere = onForm === null ? null : (begunOf(onForm)?.id ?? null),
    was = useRef<{ readonly test: string; readonly id: string } | null>(null),
    tradesNow = begunHere === null && was.current?.test === onForm && list?.find((one) => one.id === was.current?.id)?.state === 'running';
  useEffect(() => {
    if (onForm !== null && begunHere !== null) was.current = { test: onForm, id: begunHere };
    if (onForm === null) was.current = null;
    if (tradesNow && !busy) setView({ is: 'run', id: was.current!.id });
  }, [onForm, begunHere, tradesNow, busy]);
  // Without the list nobody can say whether an account is still free.
  const lies = list && free;
  /** How much of its money lies in its account already. Null: nobody can say. */
  const goes = (ask: Pick<AloneAsk, 'id' | 'money'>): Goes | null => {
    const asked = goesIn[ask.id],
      stands = list?.find((one) => one.id === ask.id);
    return asked !== undefined ? goesOf(ask.money, sub(ask.money, asked)) : stands ? goesOn(ask.money, stands) : goesNext(ask.money, lies);
  };
  const room = (coin: string): Room => {
    const m = markets?.find((one) => one.id === `${coin}-PERP`),
      m0 = known(may);
    return {
      mostEach: m0?.mostEach ?? null,
      least: m && !m.unread?.includes('minValue') ? m.minValue : null,
      ...leavesOf(plug, account, open, told),
      lies,
      times: m && !m.unread?.includes('maxLeverage') ? m.maxLeverage : null,
    };
  };
  return {
    here: part !== undefined,
    may,
    now,
    runs,
    list,
    /** Why their list can’t be read. Null: it was, it is on its way, or nobody is signed in who could have one. */
    unread: runs.is === 'unknown' && !isVisitor ? runs.why : null,
    view,
    look,
    run,
    /** What its page says while there is nothing of it to show. One that was started a moment ago isn't in the list yet: that never reads as gone. */
    missing: whyOf(runs, READS) ?? (view?.is === 'run' && view.id === trades ? READS : 'It isn’t there any more.'),
    result: result as ReturnType<typeof useLive<AloneResult>>,
    busy,
    step,
    said,
    /** This test's own, the one that still trades first. */
    of: (test: string): AloneRun | null => {
      const all = list?.filter((one) => one.test === test) ?? [];
      return all.find((one) => one.state !== 'over') ?? all[0] ?? null;
    },
    begun: (test: string): boolean => begunOf(test) !== null,
    /** What one started with. Null: that can't be said right now. */
    startedWith(one: AloneRun): Dec | null {
      if (one.began !== null) return one.id === run?.id ? (known(result)?.money ?? null) : null;
      const ask = one.test === null ? null : part?.begun(one.test);
      return ask?.id === one.id ? ask.money : null;
    },
    /** What was begun and trades nothing yet ends, so the next one can begin. */
    takeBack(test: string): void {
      const id = begunOf(test)?.id;
      if (part && id)
        void press(
          `stop:${id}`,
          () => part.stop(id, true),
          (a) => (a.ok ? null : { words: a.words, good: false }),
        );
    },
    inAssistant: (test: string): boolean => !!part?.begun(test)?.assistant && begunOf(test) !== null,
    /** The form of a test: what was begun and has no end yet, or what they typed. `know`: what the lab holds against it. */
    form(test: LabTest, held: Know | null, money: Dec) {
      const begun = begunOf(test.id),
        now = asks[test.id] ?? null,
        know = now?.know ?? held,
        own = forms[test.id] ?? null,
        typed = begun ? { ...begun, bigger: own?.bigger ?? begun.bigger } : own,
        form = typed && now?.know ? { ...typed, knows: now.yes } : typed,
        at = `start:${test.id}`,
        // What was begun was right when it was signed, and its money has left the account since.
        of = begun ? ANY : room(test.coin),
        means = form && amountsOf(form, test, of),
        size = means && sizeOf(means),
        far = means !== null && (isFar(means, { money, each: test.asRun?.each ?? null }) || (!!now?.big && isAsBig(means, now.big))),
        asksSize = far && form?.bigger !== size,
        beside = begun ? [] : (list?.filter((one) => one.test === test.id && one.state !== 'over' && one.id !== form?.id) ?? []),
        ids = beside.map((one) => one.id),
        asksMore = ids.length > 0 && another[test.id] !== ids.join(),
        whole = form && !asksSize && !asksMore ? askOf(form, test, of, know) : null,
        ready = whole && (ids.length ? { ...whole, beside: ids } : whole),
        turn = (what: 'candle' | 'knows') => (): void =>
          setForms((all) => {
            const was = all[test.id] ?? fresh();
            return { ...all, [test.id]: { ...was, [what]: !was[what] } };
          });
      return {
        form,
        /** What they have to say yes to. Null: nothing, or they did when they began it. */ know: begun && !now?.know ? null : know,
        /** One trade is far larger than in its test, so they are asked about just these amounts. */ far: far && (!begun || asksSize),
        /** They want them that large. */ wants: !asksSize,
        /** Something of it stands already, so its amounts can't be changed any more. */ begun: begun !== null,
        room: of,
        /** They reached their own limit today: until then it opens nothing. */ waits: dayOver(rules, list, Date.now()),
        wrong: form ? wrongIn(form, test, of) : {},
        /** What the amounts come to, as soon as they are right. */ means,
        /** What of its money lies in its account, and what goes in. */ goes: means && goes(means),
        /** What would be signed now. */ ready,
        missing: asksMore
          ? 'One of this idea stands already. Say that you want another one.'
          : form
            ? missingIn(form, test, know, of, asksSize)
            : null,
        /** Those of this test that stand already, begun here, in another tab or on another device. */ beside,
        /** They want another one beside those. */ more: !asksMore,
        another: (): void => setAnother((all) => ({ ...all, [test.id]: asksMore ? ids.join() : '' })),
        set: (what: Field, value: string): void =>
          setForms((all) => ({ ...all, [test.id]: typedIn(all[test.id] ?? fresh(), what, value) })),
        candle: turn('candle'),
        bigger: (): void =>
          setForms((all) => {
            const was = all[test.id] ?? form ?? fresh();
            return { ...all, [test.id]: { ...was, bigger: was.bigger === size ? null : size } };
          }),
        knows: now?.know ? (): void => setAsks((all) => ({ ...all, [test.id]: { ...now, yes: !now.yes } })) : turn('knows'),
        go(): void {
          const ask = ready;
          if (!ask || !part) return;
          void press(
            at,
            () =>
              part.start(ask, (now, much) => {
                setStep(now);
                if (much !== undefined) setGoesIn((all) => ({ ...all, [ask.id]: much }));
              }),
            (a) => {
              if (a.is === 'trades') {
                setTrades(a.id);
                setForms((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== test.id)));
                setAnother((all) => ({ ...all, [test.id]: '' }));
                setView((v) => (v?.is === 'start' && v.test === test.id ? { is: 'run', id: a.id } : v));
                return null;
              }
              // Nothing of it stands, so whatever they change is a new one with a number of its own.
              if (a.is !== 'unanswered' && !a.begun && part.begun(test.id) === null)
                setForms((all) => ({ ...all, [test.id]: { ...(form ?? fresh()), id: crypto.randomUUID() } }));
              if (a.is === 'asks') {
                const isKnown = a.verdict === ask.accepts || a.verdict === 'nothing_against_it';
                setAsks((all) => ({
                  ...all,
                  [test.id]: {
                    ...(isKnown ? { know: now?.know ?? null, yes: now?.yes ?? false } : { know: knowNow(a), yes: false }),
                    big: a.big ? { money: ask.money, each: ask.each } : null,
                  },
                }));
                return {
                  words: `${isKnown ? 'These trades are far larger than those of its test.' : 'The lab says more about this test than this page did.'} Say yes to that first. Nothing more was signed.`,
                  good: false,
                };
              }
              return { words: a.words, good: false };
            },
          );
        },
        at,
      };
    },
    open(test: string): void {
      setForms((all) => (all[test] ? all : { ...all, [test]: fresh() }));
      look({ is: 'start', test });
    },
    stop(id: string, closes: boolean): void {
      if (part)
        void press(
          `stop:${id}`,
          () => part.stop(id, closes),
          (a) => (a.ok ? null : { words: a.words, good: false }),
        );
    },
    /** The transfer reached an account but its owner never finished starting the idea. */
    returnWaiting(id: string): void {
      if (part)
        void press(
          `back:${id}`,
          async () => {
            const done = await part.stop(id, true);
            return done.ok ? part.bringBack(id) : done;
          },
          broughtBack,
        );
    },
    /** For one whose permission is over: it can close nothing any more, so their wallet does that right after it is stopped, and brings its money back. */
    stopWithWallet(id: string): void {
      if (part)
        void press(
          `back:${id}`,
          async () => {
            // It can't close anything itself any more, so our service isn't told to try.
            const done = await part.stop(id, false);
            return done.ok ? part.bringBack(id, true) : done;
          },
          broughtBack,
        );
    },
    stopAll(closes: boolean): void {
      if (part)
        void press(
          'all',
          () => part.stopAll(closes),
          (a) => (a.ok ? null : { words: a.words, good: false }),
        );
    },
    endWallet(elsewhere: boolean): void {
      if (part)
        void press(
          'wallet',
          () => part.endWallet(elsewhere),
          (a) =>
            a.ok
              ? { words: 'You signed it. The network is writing it down, and this page says so as soon as it did.', good: true }
              : { words: a.words, good: false },
        );
    },
    /** `isOver`: its permission had ended already, so it begins again. */
    renew(id: string, isOver: boolean): void {
      if (part)
        void press(
          `on:${id}`,
          () => part.renew(id),
          (a) =>
            a.ok
              ? {
                  words: isOver ? 'It trades again, with the same amounts as before.' : 'It goes on, with the same amounts as before.',
                  good: true,
                }
              : { words: a.words, good: false },
        );
    },
    /** `closes`: the button says that their wallet closes its trade first. */
    bringBack(id: string, closes = false): void {
      if (part) void press(`back:${id}`, () => part.bringBack(id, closes), broughtBack);
    },
  };
}
export type Alone = ReturnType<typeof useAlone>;
