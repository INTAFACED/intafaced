/**
 * One desk, two times. The desk of now and the desk of the recorded hour stand on each other, in the same boxes at the same size. One of them is
 * drawn and hears the keys; the other one is hidden and at rest. Nothing of the recorded hour can reach an account: it has a plug of its own.
 */
import {
  Activity,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  against,
  backToNow,
  doneRecorded,
  beginsWith,
  didWith,
  liveTheirs,
  handOver,
  mayTurn,
  recordedAt,
  recordedSession,
  THEIRS,
  runRecorded,
  seenRecorded,
  turnTo,
  watchRecordedAt,
} from '../../../base/recorded';
import { cmp } from '../../../base/dec';
import { offeredOf } from '../../../base/first-look';
import { stoodAt } from '../../../base/first-picture';
import { roomOf } from '../../../base/size';
import { onceSeen } from '../../../base/windows';
import type { ProductProps } from '../../../base/house';
import type { Dec, Live, Plug } from '../../../plug';
import type { Book } from '../../../plug/copy';
import type { ReplayDecision, ReplayPart, ReplayScenarioPublic } from '../../../plug/replay';
import { kinds } from '../boxes/Boxes';
import { useFeed, val } from '../core';
import { sideIn } from '../../replay/format';
import { recordedDesks } from './boxes';
import { chosenOf, fillsOf, momentOf, otherOf, plays, shows } from './moments';
import { bringAccount, bringsAccount, goFirst, RecordedContext, type RecordedDesk, type Run } from './now';
import { playing } from './playing';
import { calm, drawn, sweep, type Sweep } from './sweep';
import { readingAt, TheirsContext, useTheirDesk, type Theirs } from './theirs';
import './recorded.css';

type Make = typeof import('../../replay/replay-plug').createReplayPlug;
let made: Make | null = null;
const bring = (): Promise<Make> => import('../../replay/replay-plug').then((m) => (made = m.createReplayPlug));

const NO_BOOKS: Live<readonly Book[]> = { read: () => UNREAD, watch: () => () => {} };
const NOTHING: Live<ReplayScenarioPublic> = { read: () => UNREAD, watch: () => () => {} },
  UNREAD = { is: 'loading' } as const;
type Stands = 'now' | 'both' | 'then';
type Leave = ProductProps['leave'];
type Ahead = ProductProps['ahead'];
/** Within this time of its first picture the desk only settles. */
const JUST_CAME = 250;
/**
 * So long the desk of now is theirs before it turns by itself, counted from when somebody sees it with its big chart drawn: whoever comes from the film
 * finds a desk that was made ready out of sight, and its last picture takes a third of a second to go. And so long the hand has to rest.
 */
const STANDS_MS = 2_700,
  RESTS_MS = 700;
/**
 * A wheel that somebody turned on the page before goes on for a moment here, and slows down notch by notch. So early it isn't meant for this desk, and
 * neither is one that never rested while the desk was still coming.
 */
const COASTS_MS = 2_000,
  NOTCH_MS = 700,
  AT_MOST_MS = 5_000;
const isSeen = (): boolean => !(document as Document & { prerendering?: boolean }).prerendering && document.visibilityState === 'visible';
/** Their own trade is the first thing they see of their desk, so its chart gets this long to come. */
const THEIRS_MS = 2_800;
/** A minute of the market in a second. */
const RUN_MS = 10_000,
  FROM_NOW = { at: 0, over: false } as const;

/**
 * Whoever comes for the first time and asks for nothing sees the desk of now, and then the same desk turns to the recorded hour. Only once in this browser,
 * only while nobody has touched anything, and never for somebody who is signed in.
 */
function useTurn({
  live,
  ready,
  id,
}: {
  live: RefObject<HTMLDivElement | null>;
  ready: boolean;
  id: string | undefined;
}): 'asked' | 'first' | null {
  const [why, may] = useState(() => mayTurn(location)),
    moved = useRef(0),
    /** Since when the live desk has its big chart. */
    filled = useRef<number | null>(null);
  useEffect(() => {
    if (!why) return;
    let seen: number | null = null,
      turned = -Infinity;
    const later = onceSeen(() => (seen = performance.now())),
      coasts = (e: Event): boolean => {
        if (e.type !== 'wheel') return false;
        // The hand's own time: while the desk is being built, its turns wait in a row and are heard together.
        const at = e.timeStamp,
          still =
            seen === null ||
            at < Math.max(seen, stoodAt() ?? 0) + COASTS_MS ||
            (at - turned < NOTCH_MS && (filled.current === null || at < filled.current + AT_MOST_MS));
        if (still) turned = at;
        return still;
      };
    const busy = (e: Event): void => {
        if (!e.isTrusted) return;
        moves();
        // Their own hand is on the desk. It stays theirs, and the recorded hour stays where it is offered. Whoever asked for it still gets it.
        // A key that is still held from the page before this one isn't meant for the desk, and neither is the end of a scroll.
        const before = coasts(e) || (e instanceof KeyboardEvent && e.repeat);
        if (why === 'first' && !before) may(null);
      },
      moves = (): void => void (moved.current = performance.now()),
      acts = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const act of acts) window.addEventListener(act, busy, { capture: true, passive: true });
    window.addEventListener('pointermove', moves, { capture: true, passive: true });
    return () => {
      later();
      for (const act of acts) window.removeEventListener(act, busy, true);
      window.removeEventListener('pointermove', moves, true);
    };
  }, [why]);
  useEffect(() => {
    if (!why || !ready || !id || !live.current) return;
    let gone = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const turn = (): void => {
      if (gone) return;
      if (!isSeen()) return arm();
      const rests = performance.now() - moved.current;
      const open = document.querySelector('dialog[open], :popover-open, [role=menu], .later.over') !== null;
      if (rests < RESTS_MS || (open && why === 'asked')) return void (timer = setTimeout(turn, Math.max(120, RESTS_MS - rests)));
      may(null);
      if (!open) turnTo(id);
    };
    const unseen = (): void => {
      document.removeEventListener('visibilitychange', arm);
      document.removeEventListener('prerenderingchange', arm);
    };
    /** Out of sight no time passes. */
    const arm = (): void => {
      unseen();
      if (gone || !live.current) return;
      if (!isSeen()) {
        document.addEventListener('visibilitychange', arm);
        document.addEventListener('prerenderingchange', arm);
        return;
      }
      void drawn(live.current, 6_000, true).then(() => {
        if (gone) return;
        filled.current ??= performance.now();
        timer = setTimeout(turn, STANDS_MS);
      });
    };
    arm();
    return () => {
      gone = true;
      unseen();
      clearTimeout(timer);
    };
  }, [why, ready, id, live]);
  return why;
}

function Hour({
  plug,
  hours,
  scenario,
  make,
  leave,
  settled,
  opens,
  renew,
  held,
  today,
  children,
}: {
  plug: Plug;
  hours: ReplayPart;
  scenario: ReplayScenarioPublic;
  make: Make;
  leave: Leave;
  /** It stands alone: no line runs over it. */
  settled: boolean;
  opens: boolean;
  renew: Theirs['renew'] | undefined;
  held: Theirs['held'] | undefined;
  today: Theirs['today'] | undefined;
  children: (plug: Plug, market: string) => ReactNode;
}) {
  const [running, works] = useState(false),
    [stop, askStop] = useState<Dec | null>(null),
    [weighs, weigh] = useState(false),
    [ran, end] = useState<Omit<Run, 'at' | 'over'> | null>(null),
    [place, stand] = useState<Pick<Run, 'at' | 'over'>>(FROM_NOW),
    run = useMemo<Run | null>(() => ran && { ...ran, ...place }, [ran, place]),
    sending = useRef(false),
    here = useRef(true),
    // Another plug comes when somebody reads an account from here. The recorded hour stays the one it is.
    all = useRef({ hours, leave, renew });
  all.current = { hours, leave, renew };
  /** The same hour under the name the exchange knows it by now. */
  const known = useRef(scenario);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const decide = useCallback(
    async (decision: ReplayDecision): ReturnType<RecordedDesk['decide']> => {
      if (sending.current) return { ok: false, words: 'The ten minutes are running already.' };
      sending.current = true;
      works(true);
      let it = await runRecorded(all.current.hours, known.current, decision);
      const fresh = !it.ok && scenario.source !== 'recorded' ? await all.current.renew?.(scenario) : null;
      if (fresh) it = await runRecorded(all.current.hours, (known.current = fresh), decision);
      sending.current = false;
      works(false);
      if (!it.ok) return it;
      // They went back meanwhile: nothing opens over what they look at now.
      if (!here.current) return { ok: true };
      doneRecorded();
      if (scenario.source === 'recorded') didWith(decision);
      const runs = shows(scenario, decision) && plays(scenario, it.value);
      if (scenario.source !== 'recorded')
        liveTheirs(
          all.current.hours,
          runs
            ? {
                decision,
                difference: it.value.differenceCents,
                many: scenario.positions.length > 1,
                side: sideIn(decision, scenario.positions),
              }
            : null,
        );
      if (runs) {
        stand(FROM_NOW);
        end({ result: it.value, decision, mine: chosenOf(it.value, decision), other: otherOf(it.value, decision) });
      } else {
        handOver({ scenario: known.current, decision, result: it.value });
        all.current.leave?.({ room: 'replay' });
      }
      return { ok: true };
    },
    [scenario],
  );
  // They were told what their choice comes to here, and pressed to see it.
  const start = useEffectEvent((): void => {
    const as = scenario.source === 'recorded' ? null : beginsWith();
    if (as) void decide(as === 'nothing' ? null : against(null, scenario.primaryMarket, scenario.positions.length));
  });
  useEffect(() => start(), []);
  const own = useMemo(() => {
    const room = roomOf(window),
      w = Math.max(300, Math.round(room.w - 8)),
      h = Math.max(200, Math.round(room.h - 62));
    return playing(make, { scenario, onDecision: decide, boxes: recordedDesks(w, h, kinds, scenario) });
  }, [make, scenario, decide]);
  // The whole desk stands at one moment of the run before React draws it.
  const { at, over } = place,
    marks = ran?.result.stepMarks,
    last = (marks?.length ?? 1) - 1;
  useLayoutEffect(() => {
    if (!ran) return own.show(null);
    own.show({
      session: momentOf(scenario, ran.result, ran.mine, ran.decision, at),
      fills: fillsOf(ran.mine, at),
    });
  }, [own, scenario, ran, at]);
  const skip = useCallback(() => stand({ at: last, over: true }), [last]);
  useEffect(() => {
    if (!marks || over) return;
    if (calm()) return skip();
    const from = scenario.startMs,
      long = scenario.endMs - from;
    let passed = 0,
      before = performance.now(),
      stood = 0,
      next = 0;
    const step = (t: number): void => {
      // While the page is out of sight nothing runs, and it goes on where it was.
      passed += Math.min(120, Math.max(0, t - before));
      before = t;
      const till = from + (passed / RUN_MS) * long;
      let to = stood;
      while (to < marks.length - 1 && marks[to + 1]!.atMs <= till) to++;
      if (to !== stood) {
        stood = to;
        stand({ at: to, over: false });
      }
      if (passed >= RUN_MS) return skip();
      next = requestAnimationFrame(step);
    };
    next = requestAnimationFrame(step);
    return () => cancelAnimationFrame(next);
  }, [marks, over, scenario, skip]);
  // The end has told them. Whoever leaves before it finds the sum on the desk of now.
  useEffect(() => {
    if (ran && over && scenario.source !== 'recorded') liveTheirs(all.current.hours, null);
  }, [ran, over, scenario]);
  const again = useCallback(() => {
    end(null);
    stand(FROM_NOW);
    askStop(null);
    weigh(false);
  }, []);
  const dollars = useCallback(() => {
    if (!run) return;
    handOver({ scenario: known.current, decision: run.decision, result: run.result, seen: true, again });
    all.current.leave?.({ room: 'replay' });
  }, [run, again]);
  const now = useMemo<RecordedDesk>(
    () => ({
      scenario,
      // Of this hour and no other: another account may have been read behind it.
      held:
        held && scenario.source !== 'recorded' && held.startMs === scenario.startMs && cmp(held.from, scenario.startEquity) === 0
          ? held
          : null,
      time: !run ? scenario.startMs : run.over && run.at === last ? scenario.endMs : run.result.stepMarks[run.at]!.atMs,
      decide,
      running,
      run,
      skip,
      again,
      opens,
      dollars,
      stop,
      askStop,
      weighs,
      weigh,
      back: backToNow,
      today:
        today &&
        (() => {
          goFirst(true);
          today();
          backToNow();
        }),
      ahead: (from) => void all.current.hours.ahead?.(from),
      live: plug,
    }),
    [scenario, held, decide, running, run, last, skip, again, opens, dollars, stop, weighs, plug, today],
  );
  return (
    <RecordedContext.Provider value={now}>
      <div className="hourAt" data-at={!settled ? undefined : !run ? 'asks' : run.over ? 'over' : 'runs'}>
        {children(own.plug, scenario.primaryMarket)}
      </div>
    </RecordedContext.Provider>
  );
}

/** Of the word for a reading, whose account it is. */
const whoseIs = (reading: string | null): string | null => reading && reading.slice(reading.indexOf('|') + 1);
export function Times({
  plug,
  hours,
  leave,
  ahead: near,
  recorded,
  children,
}: {
  plug: Plug;
  hours: ReplayPart;
  leave: Leave;
  ahead: Ahead;
  /** The same desk, on another plug. */
  recorded: (plug: Plug, market: string) => ReactNode;
  children: ReactNode;
}) {
  const asked = useSyncExternalStore(watchRecordedAt, recordedAt, () => null),
    who = val(useFeed(plug.who))?.as,
    visits = who === 'visitor' && plug.mode !== 'watching',
    // Whoever has an account is never offered it, so nothing of it is loaded for them until they ask.
    [invited] = useState(() => mayTurn(location) === 'asked'),
    wants = visits || invited || asked !== null,
    source = wants ? recordedSession(hours, asked ?? undefined) : NOTHING,
    session = useFeed(source),
    scenario = val(session) ?? null,
    [make, take] = useState<Make | null>(() => made),
    open = asked !== null && scenario !== null && make !== null;
  // Its files come while they read the invitation, so the press finds everything here.
  const soon = plug.mode === 'watching';
  useEffect(() => {
    if (make || (!scenario && !soon)) return;
    let gone = false;
    bring().then(
      (it) => void (gone || take(() => it)),
      () => undefined,
    );
    return () => void (gone = true);
  }, [make, scenario, soon]);
  const [stands, stand] = useState<Stands>(open ? 'then' : 'now'),
    // Another number is another visit: a desk that was left starts again from the first minute.
    [visit, again] = useState(0),
    [ahead, build] = useState(open);
  // The recorded desk is built at rest, once the desk of now has had its time.
  useEffect(() => {
    if (ahead || !scenario || !make) return;
    const t = setTimeout(() => build(true), 700);
    return () => clearTimeout(t);
  }, [ahead, scenario, make, visit]);
  const live = useRef<HTMLDivElement>(null);
  useTurn({ live, ready: (visits || (invited && !!who)) && ahead && asked === null && stands === 'now', id: scenario?.id });
  // However somebody came here, they have seen it now.
  useEffect(() => {
    if (open) seenRecorded();
  }, [open]);
  // They read an account from here. Its desk stands behind this one, and the line runs back over it.
  const looks = readingAt(plug),
    looked = useRef(looks),
    // From then until it is drawn. The result stays as it stands, and says what it waits for.
    [opens, waitFor] = useState(false),
    comes = useRef(opens);
  comes.current = opens;
  // Whatever was read while this desk was out of sight was read in another room, and nothing here waits for it.
  const reads = useRef(looks);
  reads.current = looks;
  useLayoutEffect(() => void (looked.current = reads.current), []);
  useEffect(() => {
    // An account that is gone for a moment and comes back is the same one. Only at now it was really left.
    if (looks === null) {
      if (stands === 'now') looked.current = null;
      return;
    }
    // The same account under a new reading isn't another one, as when our service began anew: whoever is in the middle of the ten minutes stays there.
    if (looks !== looked.current && (bringsAccount() || whoseIs(looks) !== whoseIs(looked.current)) && recordedAt() !== null) {
      waitFor(true);
      backToNow();
    }
    looked.current = looks;
  }, [looks, stands]);
  // A hidden desk is built after the effects of its own commit. So the wish holds until their desk stands, and never for a later account.
  useEffect(() => {
    if (stands !== 'now') return;
    bringAccount(false);
    waitFor(false);
  }, [stands, looks]);
  const outer = useRef<HTMLDivElement>(null),
    inner = useRef<HTMLDivElement>(null),
    way = useRef<Sweep | null>(null),
    wanted = useRef(open);
  wanted.current = open;
  const settle = useCallback((there: boolean): void => {
    way.current = null;
    stand(there ? 'then' : 'now');
    if (!there) {
      again((n) => n + 1);
      build(false);
    }
  }, []);
  // Somebody who comes to the desk from another room finds the time they asked for, and no line runs over it.
  const since = useRef(0);
  useLayoutEffect(() => void (since.current = performance.now()), []);
  useLayoutEffect(() => {
    if (stands === 'both') return way.current?.to(open);
    if (open === (stands === 'then')) return;
    if (open) build(true);
    if (calm() || performance.now() - since.current < JUST_CAME) settle(open);
    else stand('both');
  }, [open, stands, settle]);
  // Both stand: the one that comes has to be drawn before the line moves, or it would uncover an empty desk.
  useLayoutEffect(() => {
    if (stands !== 'both') return;
    const from = wanted.current,
      over = outer.current,
      still = inner.current,
      next = from ? over : live.current,
      theirs = !from && comes.current;
    if (!over || !still || !next) return settle(from);
    if (from) over.style.transform = 'translateX(100%)';
    let gone = false,
      runs: Sweep | null = null;
    void (theirs ? drawn(next, THEIRS_MS, true) : drawn(next)).then(() => {
      if (gone) return;
      waitFor(false);
      way.current = runs = sweep(over, still, from, settle);
      over.style.transform = '';
      runs.to(wanted.current);
    });
    return () => {
      gone = true;
      runs?.end();
      way.current = null;
      over.style.transform = '';
    };
  }, [stands, settle]);
  // Every way out of the recorded hour leads through Home, so its files come while somebody makes up their mind.
  useEffect(() => {
    if (stands !== 'then') return;
    const soon = setTimeout(() => {
      near?.('home');
      void import('../../replay/asked').catch(() => undefined);
    }, 300);
    return () => clearTimeout(soon);
  }, [stands, near]);
  // Whoever came by the keyboard goes on from there, and a screen reader says where they are: at the choices, and back at the button that led to them.
  const was = useRef<Stands>(stands);
  useEffect(() => {
    if (stands === 'both') return;
    const moved = was.current !== stands;
    was.current = stands;
    if (!moved || (document.activeElement && document.activeElement !== document.body)) return;
    const at =
      stands === 'then'
        ? outer.current?.querySelector<HTMLElement>('.curtain')
        : live.current?.querySelector<HTMLElement>('.takeOver button.primary');
    at?.focus({ preventScroll: true });
  }, [stands]);
  // While the line runs nobody can press what they can't see yet, and Escape turns it round.
  useEffect(() => {
    if (stands === 'now') return;
    const key = (e: KeyboardEvent): void => {
      if (stands === 'both') {
        if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === 'Escape' && !e.repeat && wanted.current) backToNow();
      }
    };
    const escape = (e: KeyboardEvent): void => {
      if (stands !== 'then' || e.key !== 'Escape' || e.defaultPrevented || e.repeat) return;
      if (outer.current?.querySelector('dialog[open], :popover-open, [role=menu], .later.over')) return;
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return e.target.blur();
      e.preventDefault();
      backToNow();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keydown', escape);
    };
  }, [stands]);
  const waits = asked !== null && !open,
    theirs = useTheirDesk(plug, hours, who === 'visitor', stands === 'now');
  // Whoever has no address at hand gets an account that the app lends. Its ten minutes are looked for while they still decide about these.
  const lent = offeredOf(val(useFeed((visits && stands === 'then' && plug.copy?.books) || NO_BOOKS)))?.id;
  useEffect(() => {
    if (lent) hours.ahead?.({ book: lent });
  }, [lent, hours]);
  // The account of that hour was left meanwhile, or the page was loaded anew: nothing is said about it, and the desk is at now.
  useEffect(() => {
    if (asked === THEIRS && session.is === 'unknown') backToNow();
  }, [asked, session]);
  return (
    <>
      {scenario && make && (ahead || open || stands !== 'now') && (
        <Activity key={`then:${visit}:${scenario.id}`} mode={stands === 'now' ? 'hidden' : 'visible'}>
          <div className="otherTime" ref={outer} inert={stands === 'both'}>
            <div className="otherTimeIn" ref={inner}>
              <Hour
                plug={plug}
                hours={hours}
                scenario={scenario}
                make={make}
                leave={leave}
                settled={stands === 'then' || opens}
                opens={opens}
                renew={theirs?.renew}
                held={theirs?.held}
                today={theirs?.today}
              >
                {recorded}
              </Hour>
            </div>
          </div>
        </Activity>
      )}
      <Activity key="now" mode={stands === 'then' || waits ? 'hidden' : 'visible'}>
        <div className="thisTime" ref={live} inert={stands === 'both'}>
          <TheirsContext.Provider value={theirs}>{children}</TheirsContext.Provider>
        </div>
      </Activity>
      {waits && (
        <div className="timeWaits summit">
          <p role="status">
            {session.is === 'unknown' ? session.why || 'The recorded trade did not load.' : 'Opening the recorded trade…'}
          </p>
          <div>
            {session.is === 'unknown' && (
              <button type="button" className="primary" onClick={() => recordedSession(hours, asked).again()}>
                Try again
              </button>
            )}
            <button type="button" className="minor" onClick={backToNow}>
              Back to live
            </button>
          </div>
        </div>
      )}
    </>
  );
}
