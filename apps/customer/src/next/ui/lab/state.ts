/** What somebody does in this room, the same on the desktop and on the phone. Only a press reads, tests or opens anything. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { labMarket, labRuns, labWords } from '../../base/lab-of.ts';
import { NOT_YET } from '../../base/known.ts';
import { still } from '../../base/still.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Known, Live, Plug } from '../../plug.ts';
import type { LabAnswer, LabDraft, LabIdea, LabNo, LabPart, LabPoint, LabRow, LabSettings, LabStarted, LabTest } from '../../plug/lab.ts';
import { known } from '../columns/trail.ts';
import { useKept } from '../columns/kept.ts';
import { chartIn, coinIn, isPine } from './words.ts';

export type Busy = 'read' | 'test' | 'final' | 'also' | 'forget' | null;
/** What somebody agrees to beside the idea itself. */
type More = Pick<NonNullable<Parameters<LabPart['confirm']>[1]>, 'nothingKept' | 'givesUp' | 'days'>;
const LOADING = { is: 'loading' } as const;
const NO_TEST = still<LabTest>(LOADING);
const NO_ROWS = still<readonly LabRow[]>(LOADING);

/** The coin of a market of futures: "BTC-PERP" is BTC. One of another exchange has no past here. */
const coinOf = (market: string | null): string | null => /^([A-Z0-9a-z]+)-PERP$/.exec(market ?? '')?.[1] ?? null;

/** The room is another one for whoever comes next: with this as its key, nothing somebody typed, chose or opened here outlasts them. */
export const useTurn = (lab: LabPart): number => known(useLive(lab.turn)) ?? 0;
/** `leaves`: they go to another idea or other words, so whatever else lay over the page closes. */
export function useLab(plug: Plug, lab: LabPart, door: () => void, leaves: () => void) {
  const looked = coinOf(useSyncExternalStore(labMarket.watch, labMarket.read, labMarket.read)) ?? 'BTC',
    markets = known(useLive(plug.markets)),
    quotes = plug.quotes ? known(plug.quotes.read()) : null,
    who = known(useLive(plug.who));
  // The order is the one of the moment the list came: it doesn't move under a hand, however the prices move.
  const [order, setOrder] = useState<{ of: typeof markets; priced: boolean; coins: readonly string[] }>({
    of: null,
    priced: false,
    coins: [],
  });
  if (order.of !== markets || order.priced !== (quotes !== null))
    setOrder({
      of: markets,
      priced: quotes !== null,
      coins: (markets ?? [])
        .filter((m) => m.kind === 'perp' && m.open && coinOf(m.id))
        .sort((a, b) => Number(quotes?.[b.id]?.volume24h ?? 0) - Number(quotes?.[a.id]?.volume24h ?? 0))
        .map((m) => coinOf(m.id)!),
    });
  const { coins } = order;
  useLive(plug.nextDoor ?? NOT_YET);
  /** Known to be away. While nobody knows, nothing is said about it. */
  const away = labRuns(plug) === false;
  const waits = known(useLive(lab.waits)),
    goes = known(useLive(lab.goes)) === true;
  const nameOf = (coin: string): string => markets?.find((m) => m.id === `${coin}-PERP`)?.name || coin;

  // What a visitor typed before they went to sign in comes back into the field, once, and nothing begins by it.
  const [text, setText] = useState(() => lab.carried()),
    /** What they had written themselves when they took an idea of the lab's, with what the lab said about it. */
    [wrote, setWrote] = useState<{ text: string; settings: LabSettings; no: LabNo | null } | null>(null),
    [settings, setSettings] = useState<LabSettings>({}),
    [draft, setDraft] = useState<LabDraft | null>(null),
    [no, setNo] = useState<LabNo | null>(null),
    /** What the lab said about an idea that was just deleted, until they do something else. */ [gone, setGone] = useState<string | null>(
      null,
    ),
    [busy, setBusy] = useState<Busy>(null),
    [at, setAt] = useState<string | null>(null),
    [beside, setBeside] = useState<string | null>(null),
    /** Words that wait while they free the days another idea keeps closed. They stand in the field again as soon as somebody comes back to it. */
    [later, setLater] = useState<{ text: string; settings: LabSettings } | null>(null),
    /** The idea whose words are being changed: what comes of it is one more try of the same. */ [changes, setChanges] = useState<
      string | null
    >(null);
  // Whoever is in has their words in the field by now, and nobody after them finds these.
  const as = who?.as;
  useEffect(() => {
    if (as === 'person') lab.carry('');
  }, [as, lab]);
  /** The room stays when they go to another one: `here` is false while it is only hidden. */
  const here = useRef(true),
    /** Which question they stand at. Another one, or other words, and an answer to the last changes nothing any more. */ turn = useRef(0);
  /** Takes back a yes whose test hasn't begun. Only their own words do that: whoever looks at something else meanwhile still gets their answer. */
  const stop = useRef<AbortController | null>(null);
  /** What they last asked to be tested, so that a yes to what it costs asks for exactly that again. */
  const again = useRef<((yes: More) => void) | null>(null);
  const leave = (): void => {
    // A reading nobody waits for any more has nothing to bring them. A test they said yes to has.
    if (busy === 'read') stop.current?.abort();
    turn.current++;
    setBusy(null);
    setGone(null);
    leaves();
  };
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  const pine = isPine(text),
    said = coinIn(text, coins),
    coin = said ?? settings.coin ?? looked;
  const unfinished = known(useLive(lab.unfinished));
  const ideas = useLive(lab.ideas),
    test = useLive(useKept([lab, at], () => (at ? lab.test(at) : NO_TEST))),
    other = useLive(useKept([lab, beside], () => (beside ? lab.test(beside) : NO_TEST))),
    now = at ? known(test) : null,
    idea: LabIdea | null = (now && known(ideas)?.find((one) => one.id === now.idea)) || null,
    rows = useLive(useKept([lab, now?.idea], () => (now ? lab.tests(now.idea) : NO_ROWS)));

  const past = useKept([plug, coin], (): Live<readonly LabPoint[]> => {
    const all = plug.candles(`${coin}-PERP`, '1d');
    let of: unknown = null,
      made: Known<readonly LabPoint[]> = { is: 'loading' };
    return {
      watch: all.watch,
      read(): Known<readonly LabPoint[]> {
        const now = all.read();
        if (now !== of) made = 'value' in now ? { ...now, value: now.value.map((one) => ({ t: one.t, v: one.c })) } : now;
        of = now;
        return made;
      },
    };
  });

  /** One press, one question. An answer that comes while they are in another room waits for them here. */
  async function ask<T>(what: Exclude<Busy, null>, work: () => Promise<LabAnswer<T>>, then: (value: T) => void): Promise<void> {
    if (busy) return;
    const mine = ++turn.current;
    setBusy(what);
    setNo(null);
    const answer = await work().catch((): LabNo => ({ ok: false, words: 'That didn’t work, and nothing was tested. Try again.' }));
    if (turn.current !== mine) return;
    setBusy(null);
    if (answer.ok) then(answer.value);
    // The door never opens over another room.
    else if (answer.door && here.current) signIn();
    else setNo(answer);
  }
  const show = (began: LabStarted): void => {
    setDraft(null);
    setChanges(null);
    setBeside(null);
    setWrote(null);
    setAt(began.test);
  };
  function signIn(): void {
    lab.carry(text);
    door();
  }
  function read(words = text, chosen = settings): void {
    // Before anything is typed, the button is a way in as well: a visitor can do nothing else here.
    if (who?.as === 'visitor') return signIn();
    // Not stopped by `away`: that is known half a minute late, so a press asks the lab itself.
    if (busy || !words.trim()) return;
    const named = coinIn(words, coins),
      taken = (stop.current = new AbortController());
    void ask(
      'read',
      () =>
        lab.read({
          text: words,
          by: isPine(words) ? 'pine' : 'words',
          settings: { ...chosen, ...(named ? {} : { coin }) },
          stop: taken.signal,
        }),
      setDraft,
    );
  }
  /** An idea they pressed in another room: it stands in the field like one of the lab's own, and theirs is one press away. Reading it tests nothing. */
  const pressed = useSyncExternalStore(labWords.watch, labWords.read, labWords.read),
    bring = useRef<(words: string) => void>(() => undefined),
    /** The last one that came so: it isn't something they wrote. */ brought = useRef('');
  useEffect(() => {
    bring.current = (words) => {
      const own = at || !text.trim() ? null : text === brought.current ? wrote : { text, settings, no };
      brought.current = words;
      stop.current?.abort();
      fresh(words);
      setWrote(own);
      if (as === 'person') read(words, {});
    };
  });
  useEffect(() => {
    if (!pressed || as === undefined) return;
    labWords.say('');
    bring.current(pressed);
  }, [pressed, as]);
  function sayYes(more: More = {}): void {
    if (!draft || busy) return;
    stop.current = new AbortController();
    const how = { ...(changes ? { idea: changes } : {}), ...more, stop: stop.current.signal };
    again.current = (yes) => sayYes({ ...more, ...yes });
    void ask('test', () => lab.confirm(draft.id, how), show);
  }
  function also(to: string, givesUp?: readonly string[]): void {
    if (!at) return;
    again.current = (yes) => also(to, yes.givesUp);
    void ask(
      'also',
      () => lab.also(at, to, givesUp),
      () => undefined,
    );
  }
  function fresh(words = '', of: string | null = null): void {
    leave();
    const back = words ? null : later;
    setText(back?.text ?? words);
    if (back) setLater(null);
    setWrote(null);
    setChanges(of);
    setSettings(back?.settings ?? {});
    setNo(null);
    setDraft(null);
    setBeside(null);
    setAt(null);
  }
  return {
    part: lab,
    text,
    settings,
    pine,
    coin,
    /** The field says no coin itself, so the one they looked at is taken, and the page shows which. */ isTaken: said === null,
    coins,
    nameOf,
    away,
    /** The test that was pressed takes longer than an answer does. */ waits: busy === null || busy === 'read' ? null : waits,
    /** Reading it takes longer: the lab doesn't know the coin yet. */ reads: busy === 'read' ? waits : null,
    /** A test they no longer stand at: it goes on, and comes into their list. */ goesOn: busy === null && (goes || waits !== null),
    isVisitor: who?.as === 'visitor',
    draft,
    no,
    busy,
    at,
    test,
    now,
    /** What the coin did, day by day. */ past,
    ideas,
    idea,
    rows,
    beside,
    other: beside ? known(other) : null,
    say(next: string): void {
      stop.current?.abort();
      leave();
      setText(next);
      // What they chose stood beside the old words. The new ones may say it themselves, and otherwise it is asked for again.
      if (!isPine(next)) setSettings({});
      setDraft(null);
      setNo(null);
    },
    set(next: Partial<LabSettings>): void {
      stop.current?.abort();
      leave();
      setSettings((was) => ({ ...was, ...next }));
      setDraft(null);
    },
    read: (): void => read(),
    /** What was asked back, answered: it goes into their own sentence, where they can read it. */
    answer(about: string | null, why: string, words: string): void {
      const w = words.trim();
      if (!w) return;
      const newChart = chartIn(w),
        old = about ?? (newChart && chartIn(text)),
        // Said now, so what was chosen beside the sentence before doesn't speak against it.
        { step, ...others } = settings,
        chosen = newChart ? others : settings,
        next = old && text.includes(old) ? text.replace(old, () => w) : `${text.trim().replace(/[,.;]$/, '')}, ${w}`;
      if (newChart && step) setSettings(others);
      setText(next);
      setDraft(null);
      const open = no?.asks?.filter((one) => !(one.about === about && one.why === why)) ?? [];
      // The last answer closes the round. Reading it again tests nothing.
      if (open.length && no) return setNo({ ...no, asks: open });
      setNo(null);
      read(next, chosen);
    },
    /** An idea the lab offers in place of theirs: it goes into the field, where they can read it, and is read back like their own. */
    take(words: string): void {
      if (busy) return;
      setWrote((was) => was ?? { text, settings, no });
      setText(words);
      setDraft(null);
      read(words);
    },
    /** Their own words, while one of the lab's ideas stands in the field. */ wrote: wrote && wrote.text !== text ? wrote.text : null,
    /** One press back to them, and to what the lab offered. Nothing is asked again. */
    own(): void {
      if (!wrote) return;
      stop.current?.abort();
      leave();
      setText(wrote.text);
      setSettings(wrote.settings);
      setNo(wrote.no);
      setDraft(null);
      setWrote(null);
    },
    /** Their stop, pressed or typed as a number: it goes into their own words, which are read again. */
    stopAt(percent: Dec): void {
      if (busy) return;
      const next = `${text.trim().replace(/[,.;]$/, '')}. Stop at ${percent}%.`;
      setText(next);
      setNo(null);
      read(next);
    },
    yes: (): void => sayYes(),
    /** The same with no days kept back, because they have seen them. */ unkept: (): void => sayYes({ nothingKept: true }),
    /** What was refused, once more: with the loss they have just read about, or on the days where nobody loses anything. */
    anyway: (): void => {
      if (no?.loses) again.current?.({ givesUp: no.loses.map((one) => one.id) });
    },
    shorter: (): void => {
      if (no?.costsNothing) again.current?.({ days: no.costsNothing });
    },
    again: (numbers: Readonly<Record<string, Dec>>): void => {
      if (at) void ask('test', () => lab.again(at, numbers), show);
    },
    final: (): void => {
      if (at)
        void ask(
          'final',
          () => lab.final(at),
          (began) => (setBeside(null), setAt(began.test)),
        );
    },
    also: (to: string): void => also(to),
    open(id: string): void {
      leave();
      // Whoever goes to the idea that stands in the way comes back for the one they typed.
      if (no?.loses && draft) setLater({ text, settings });
      setNo(null);
      setDraft(null);
      setBeside(null);
      setAt(id);
    },
    compare: (id: string | null): void => setBeside(id),
    /** Back to the field: empty, or with the words of the idea they stand at. */
    fresh,
    /** What they left out of their sentence, chosen now. It is read again, and nothing is tested. */
    choose(next: Partial<LabSettings>): void {
      if (busy) return;
      const all = { ...settings, ...next };
      setSettings(all);
      read(text, all);
    },
    gone,
    /** Their words wait for the days of the idea they stand at. */ hasLater: later !== null,
    forget: (): void => {
      if (idea)
        void ask(
          'forget',
          () => lab.forget(idea.id),
          ({ says }) => {
            fresh();
            setGone(says);
          },
        );
    },
    /** Said yes to and never tested. Not while it waits here, and not while its words stand in the field already. */
    unfinished: unfinished && !waits && unfinished.words.trim() !== text.trim() ? unfinished : null,
  };
}
export type Lab = ReturnType<typeof useLab>;
