import { SpreadRows } from '../../columns/spread';
import { Countdown } from './Countdown';
import { useStopMove } from '../parts/StopKeys';
import { Shell } from '../core';
import { DateMarks } from '../../columns/dates-way';
// The chart as an instrument. The Stage draws and feels; here stand only the words, the menus and what they change.
import { useAskAhead } from '../../../base/ask-ahead';
import { alertStateShort, isOpen } from '../../../base/alerts';
import {
  createElement,
  memo,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import { veil } from '../../../base/veil';
import { still } from '../../../base/known';
import { usePart } from '../../../base/use-live';
import type { Dec, Live, Market, MarketId, Trade } from '../../../plug';
import type { Alert, Alerts } from '../../../plug/markets';
import {
  cash,
  Icon,
  price,
  State,
  day,
  tone,
  Tool,
  useDeskEvents,
  useFeed,
  useMarket,
  usePlug,
  useShell,
  useShelf,
  useStored,
  val,
  units,
} from '../core';
import { cameAlong, staysFor, takesAlong } from '../../../base/renews';
import { FrameContext, useFrame, useHands, type BoxProps, type Part } from '../parts';
import { More, Named } from '../look';
import { plotInk } from '../look/chart';
import './chart.css';
import './replay.css';
import { counts } from './counted';
import { shapeInk } from './shape-ink';
import { NONE, type Drawing, type Shape, freshOf, isAnchor, nextOf, toolFor } from './drawings';
import { Draw, DrawMenu, toolKey, useDrawAsked } from './Draw';
import { Typed } from './Typed';
import { begins } from '../chart-focus';
import { goes, historyWay, newestOf, type Steps, type Way } from '../doing';
import { drawn, label, PROFILES, SCALES, STYLES } from './names';
import { useDrawn } from './use-drawn.ts';
import { FIRST } from './first.ts';
import { goOn, pastAsked, replayFrom } from '../past/now.ts';
import { Slot } from './slot.ts';
import { type Mark } from './marks';
import { short } from '../../../base/format';
import { Stage, type Look, type Setup, type Style } from './stage';
import { FAVOURITES, fitting, madeOf, type Interval } from './steps';
import { KINDS } from '../boxes/kinds';
import type { Kind } from './scale';
import { DEPENDS_ON_START, figure, nameOf, studyReads, studyOf, type Used } from './studies';
import { extra, later } from '../../columns/later';
import type { AskedAlert } from './AskAlert';
import { useBox } from './Lines';
import { walk } from '../look/walk';
import { boxOf, roomOf } from '../../../base/size';
import type { AtPriceProps, ListProps } from './Menus';
import { useFinish } from '../look/finish';
import { composing, keys } from '../../../base/keys.ts';

/** `step` is what a set-up or ⌘K may already say (`ChartChosen` in parts.ts). */
export interface ChartChoice {
  step: Interval;
  style: Style;
  scale: Kind;
  studies: readonly Used[];
  vs: readonly MarketId[];
  profile?: Setup['profile'];
}
export { label, PROFILES, STYLES };
export const useSlot = <T,>(slot: Slot<T>) => useSyncExternalStore(slot.watch, slot.read);
export const Glyph = ({ d, size = 15 }: { d: string; size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d={d} />
  </svg>
);

/** A small panel under its button: above everything, gone on Escape or a press beside it. */
export function Drop({
  say,
  face,
  children,
  kind = '',
  on = false,
}: {
  say: string;
  face: ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  kind?: string;
  on?: boolean;
}) {
  const id = useId(),
    panel = useRef<HTMLDivElement>(null),
    [open, set] = useState(false);
  const close = () => panel.current?.hidePopover();
  // A hand that opened it types at once: the field, or the first line of the list, has the keys.
  useLayoutEffect(() => {
    if (!open) return;
    const el = panel.current!,
      over = boxOf(el).bottom + 6 - roomOf(el.ownerDocument.defaultView!).h;
    // A long one under a chart low on the screen stays in the window.
    if (over > 0) el.style.top = Math.max(4, parseFloat(el.style.top) - over) + 'px';
    (el.querySelector<HTMLElement>('[data-start]') ?? el.querySelector<HTMLElement>('.on,button'))?.focus({ preventScroll: true });
  }, [open]);
  return (
    <>
      <button
        type="button"
        className={(on ? 'active ' : '') + (typeof face === 'string' ? '' : 'icon')}
        aria-label={say}
        title={say}
        popoverTarget={id}
        onClick={(e) => {
          const r = boxOf(e.currentTarget),
            el = panel.current!,
            room = roomOf(el.ownerDocument.defaultView!);
          el.style.left = Math.max(4, Math.min(r.x, room.w - 270)) + 'px';
          el.style.top = r.bottom + 4 + 'px';
        }}
      >
        {face}
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        className={'floating pop ' + kind}
        onKeyDown={(e) => walk(e, panel.current!)}
        onToggle={(e) => set(e.newState === 'open')}
      >
        {open && (typeof children === 'function' ? children(close) : children)}
      </div>
    </>
  );
}

export function Chart({ m, small = false, id = 'main' }: { m: Market; small?: boolean; id?: string }) {
  const [chosen, choose] = useStored<ChartChoice>('chart:' + id, small ? { ...FIRST, step: '5m' } : FIRST);
  return <View m={m} chosen={chosen} choose={choose} whole={!small} />;
}
/** The chart for the boxes. */
function Boxed({ id, market, chosen, choose, show, steps }: BoxProps<ChartChoice>) {
  const m = useMarket(market),
    markets = useFeed(usePlug().markets);
  const shell = useShell(),
    { move } = useStopMove();
  /** Another market is another chart to React. Whoever had the keyboard in this one has it in the next, and never a key of the order. */
  const held = useRef(false);
  const other = market === shell.market && move && market !== move.row.market ? val(markets)?.find((x) => x.id === move.row.market) : null;
  return m ? (
    <>
      <View key={m.id} box={id} m={m} chosen={chosen} choose={choose} show={show} held={held} steps={steps} />
      {other && (
        <Shell.Provider value={{ ...shell, market: other.id }}>
          <FrameContext.Provider
            value={{
              mark: (
                <>
                  <b>{other.base}</b>
                  <small>Move stop</small>
                </>
              ),
              tabs: null,
              menu: null,
            }}
          >
            <View key={other.id} m={other} chosen={chosen} choose={choose} />
          </FrameContext.Provider>
        </Shell.Provider>
      )}
    </>
  ) : (
    <div className="pending">
      <State of={markets} />
      {val(markets) && 'Market unavailable'}
    </div>
  );
}
export const chartPart: Part<ChartChoice> = {
  kind: 'chart',
  ...KINDS.chart,
  first: FIRST,
  view: Boxed,
};

const ASKED_AGAIN_MS = 5_000;
const NO_STUDIES: readonly Used[] = [];
/** Those the chart can draw by now: none until their arithmetic is here, which comes with the first one. What is kept of them is never touched. */
function useReadable(all: readonly Used[]): readonly Used[] {
  const here = useSyncExternalStore(studyReads.watch, studyReads.here),
    waits = !here && all.length > 0;
  useEffect(() => {
    if (!waits) return;
    const ask = (): void => void import('./own-studies').catch(() => undefined);
    ask();
    const again = setInterval(ask, ASKED_AGAIN_MS);
    return () => clearInterval(again);
  }, [waits]);
  return waits ? NO_STUDIES : all;
}
function View({
  m,
  chosen: raw,
  choose,
  whole = false,
  box,
  show,
  held,
  steps,
}: {
  /** What was done on it beside drawing: its settings and its markets. */
  steps?: Steps | undefined;
  /** Another market, by the rules of its box. Without it nothing is typed here. */
  show?: (market: MarketId) => void;
  held?: RefObject<boolean>;
  /** Which box of the desk it stands in: Search speaks to that one. */
  box?: string;
  m: Market;
  chosen: ChartChoice;
  choose: (c: ChartChoice) => void;
  whole?: boolean;
}) {
  const chosen = { ...FIRST, ...raw };
  const plug = usePlug(),
    shell = useShell(),
    events = useDeskEvents(),
    hands = useHands(),
    { settings, workspace } = shell;
  const host = useRef<HTMLDivElement>(null),
    face = useRef<HTMLCanvasElement>(null),
    sheets = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null), face],
    { w, mark: ofPlot } = useBox(host);
  const [stage, ready] = useState<Stage | null>(null);
  const [tool, hold] = useState<Shape | null>(null);
  const [stays, keepTool] = useStored('chart-tool-stays', false);
  const [writing, write] = useState<Drawing | null>(null);
  const [menu, open] = useState<{ x: number; y: number; price: Dec; mark: Mark | null; drawing: Drawing | null } | null>(null);
  const [asked, askAlert] = useState<AskedAlert | null>(null);
  const asksAlert: Asks | undefined = plug.daily?.alerts
    ? (el, on) => {
        const r = boxOf(el);
        askAlert({ x: r.x, y: r.bottom + 4, on, step: chosen.step });
      }
    : undefined;
  const { drawings, latest, keep } = useDrawn(useShelf('drawings:' + m.id, NONE));
  const [played, play] = useState<Played | null>(null);
  usePlayAsked(m.id, play);
  useDrawAsked(box, stage, hold);
  const iv = played ? fitting(played) : chosen.step;
  const studies = useReadable(chosen.studies);
  const [chooses, choosing] = useState(false);
  const [typed, type] = useState<string | null>(null);
  useLayoutEffect(() => {
    const canvas = face.current!;
    if (held?.current) canvas.focus({ preventScroll: true });
    return () => {
      if (!held || !canvas.closest('.chart')?.contains(canvas.ownerDocument.activeElement)) return;
      held.current = true;
      queueMicrotask(() => (held.current = false));
    };
  }, [held]);
  useEffect(() => {
    if (!stage || !chooses) return;
    stage.askCandle((at) => {
      choosing(false);
      if (at !== null) replayFrom({ market: m.id, iv, at });
    });
    return () => stage.askCandle(null);
  }, [stage, chooses, m.id, iv]);
  const setup = useMemo<Setup>(
    () => ({
      iv,
      style: chosen.style,
      scale: chosen.vs.length ? 'percent' : chosen.scale,
      studies,
      vs: chosen.vs,
      profile: chosen.profile,
      volume: settings.volume,
      mine: settings.levels,
    }),
    [iv, chosen.style, chosen.scale, studies, chosen.vs, chosen.profile, settings.volume, settings.levels],
  );
  useAskAhead(plug.candles(m.id, madeOf(iv), 'chart'));
  const now = useRef({ hands, shell, keep, latest, stays });
  now.current = { hands, shell, keep, latest, stays };
  // Keep the Stage instance alive across `<Activity mode="hidden">` -> `visible` flips (pausing all feeds/listeners/RAF while hidden)
  // so tab/focus switches (and Home <-> Desk when paired with `<Activity>`) never rebuild canvases or reset pan/zoom.
  const kept = useRef<{ plug: typeof plug; marketId: MarketId; hands: typeof hands; host: HTMLDivElement; stage: Stage } | null>(null);
  const name = `chart:${box ?? ''}:${m.id}`;
  const build = useEffectEvent(() => {
    const hostEl = host.current!;
    const win = hostEl.ownerDocument.defaultView ?? window;
    const reusable = kept.current;
    let s: Stage;
    let resumeRaf = 0;
    if (reusable && reusable.plug === plug && reusable.marketId === m.id && reusable.hands === hands && reusable.host === hostEl) {
      s = reusable.stage;
      // Defer secondary (beside) chart resume by one frame so Desk reveal paints the main desk immediately.
      if (now.current.shell.market !== m.id) {
        resumeRaf = win.requestAnimationFrame(() => {
          resumeRaf = 0;
          s.resume();
        });
      } else {
        s.resume();
      }
    } else {
      reusable?.stage.end();
      s = new Stage(
        hostEl,
        sheets.map((x) => x.current!),
        plug,
        m,
        setup,
        {
          hands: {
            held: hands.held,
            press: (...a) => now.current.hands.press(...a),
            review: (d) => now.current.hands.review(d),
            open: (x) => now.current.hands.open(x),
            find: (x) => now.current.hands.find?.(x),
          },
          say: (words) => now.current.shell.tell(words),
          drawn: (next) => now.current.keep(next),
          latest: () => now.current.latest(),
          tool: hold,
          write,
          menu: (x, y, price, mark, drawing) => open({ x, y, price, mark, drawing }),
          beside: () => now.current.shell.market !== m.id,
          picks: () => !!now.current.hands.picks?.(m.id),
          stays: () => now.current.stays,
          still: win.matchMedia('(prefers-reduced-motion: reduce)').matches,
        },
      );
      kept.current = { plug, marketId: m.id, hands, host: hostEl, stage: s };
      ready(s);
      const look = cameAlong(name) as Look | undefined;
      if (look) s.looksAgain(look);
    }
    const ends = [staysFor(() => s.looks() === null), takesAlong(name, () => s.looks() ?? undefined)];
    return () => {
      for (const end of ends) end();
      if (resumeRaf) win.cancelAnimationFrame(resumeRaf);
      s.pause();
      queueMicrotask(() => {
        if (!hostEl.isConnected && kept.current?.stage === s) {
          kept.current = null;
        }
      });
    };
  });
  // A stage lives as long as its market; the setup is given to it in the effects below.
  useLayoutEffect(() => build(), [plug, m.id, hands]);
  const { move } = useStopMove();
  const proposed = move?.row.market === m.id ? move.price : null;
  useLayoutEffect(() => {
    stage?.moveStop(proposed);
  }, [stage, proposed]);
  const look = useFinish();
  useLayoutEffect(() => {
    stage?.repaint();
  }, [stage, look]);
  useEffect(() => veil.watch(() => stage?.repaint()), [stage]);
  useLayoutEffect(() => {
    stage?.change(setup);
  }, [stage, setup]);
  useLayoutEffect(() => {
    stage?.draw(drawings);
  }, [stage, drawings]);
  useLayoutEffect(() => {
    stage?.take(tool);
  }, [stage, tool]);
  const asks = useRef<{ draft: unknown; accepted: unknown } | null>(null);
  useLayoutEffect(() => {
    if (events.asking) {
      asks.current ??= { draft: events.asking, accepted: events.accepted };
      stage?.asking();
    } else if (asks.current) {
      stage?.answered(asks.current.accepted !== events.accepted);
      asks.current = null;
    }
  }, [stage, events.asking, events.accepted]);
  useLayoutEffect(() => {
    stage?.showReady();
  }, [stage, iv]);
  const set = (part: Partial<ChartChoice>) => choose({ ...chosen, ...part });
  /** One step over everything that was done on this chart, and a line that says what came or went. False: there is none. */
  const turn = (way: Way): boolean => {
    const words = stage && goes([...(steps ? [steps] : []), stage.lines(drawn)], way);
    // On the desk's own quiet line: the other one is for warnings.
    if (words) (steps?.tell ?? shell.tell)(`${way === 'back' ? 'Undo' : 'Redo'} · ${words}`);
    return !!words;
  };
  /** Whether there is such a step. It reads what is shown and takes nothing in, so that a menu can ask while it is drawn. */
  const turns = (way: Way): boolean =>
    !!stage && !!newestOf([...(steps ? [steps] : []), { next: (to: Way) => nextOf(drawings, to), fresh: () => freshOf(drawings) }], way);
  /** Alt+A: an alert at the price under the pointer, as its menu makes one; its line says that it is there. Alt+R: back to the newest candle, with the prices fitted. */
  const atHand = (e: React.KeyboardEvent): boolean => {
    if (!stage || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.code !== 'KeyA' && e.code !== 'KeyR')) return false;
    if (e.repeat) return true;
    if (e.code === 'KeyR') {
      stage.home();
      return true;
    }
    const alerts = plug.daily?.alerts,
      at = stage.priceUnder();
    if (!alerts) return false;
    const problem = at === null ? 'Point at a price first.' : alerts.look({ market: m.id, price: at }).problem;
    if (problem || at === null) shell.tell(problem ?? '');
    else void alerts.make({ market: m.id, price: at }).then((a) => void ('refused' in a && shell.tell(a.words)));
    return true;
  };
  const ma = chosen.studies.find((u) => u.key === 'ma20');
  // Said here and not asked of the page by `:has()`: a rule for "every child of what has tabs" is worked out anew for the whole desk at every price.
  const tabbed = !!useFrame()?.tabs;
  return (
    <section
      className="chart panel"
      data-market={m.id}
      onKeyDown={(e) => {
        // A selected chart owns what is typed, wherever in it the keyboard stands. Its menus and fields read their own.
        const on = e.target as HTMLElement,
          way = historyWay(e);
        if (way) {
          // A field has a history of its own. Without a step here the key belongs to the desk.
          if (e.defaultPrevented || composing(e.nativeEvent) || on.closest('input,textarea,[contenteditable=true]') || !turn(way)) return;
          e.preventDefault();
          e.stopPropagation();
          // It can take away the line that was picked, and its whole toolbar with it.
          if (on.closest('.picked')) stage!.focus();
          return;
        }
        const leaves = e.key === 'Escape';
        if (!show || !(leaves || begins(e)) || e.defaultPrevented || composing(e.nativeEvent)) return;
        if (on.closest('input,textarea,select,[contenteditable=true],[popover],[role=menu],[role=dialog]')) return;
        e.preventDefault();
        e.stopPropagation();
        // From a button of its bar too, and like on the canvas: a tool in hand goes first, then the order has the keys again.
        if (!leaves) return void (e.repeat || type(e.key));
        if (!stage?.cancel()) on.blur();
      }}
    >
      {/* A press between controls picks this chart for Search without adding a Tab stop. */}
      <div className={tabbed ? 'tools tabbed' : 'tools'} tabIndex={-1}>
        <Named more={false} />
        <Drop say="Chart type" face={<Glyph d={STYLES.find((s) => s[0] === chosen.style)![2]} />}>
          {(close) => <StyleList chosen={chosen.style} scale={setup.scale} set={set} close={close} />}
        </Drop>
        <Intervals value={iv} small={w < 560} set={(v) => set({ step: v })} />
        {w >= 640 && (
          <button
            type="button"
            className={ma && !ma.hidden ? 'active' : ''}
            aria-pressed={!!ma && !ma.hidden}
            title="Average of the last 20 candles"
            onClick={() =>
              set({
                studies: ma ? chosen.studies.filter((u) => u !== ma) : [{ key: 'ma20', id: 'sma', p: [20], ink: 'sky' }, ...chosen.studies],
              })
            }
          >
            MA 20
          </button>
        )}
        <Indicators small={w < 420} chosen={chosen} set={set} m={m} since={() => hold('vwap')} />
        <Draw tool={tool} hold={hold} w={w} stage={stage} drawings={drawings} turn={turn} turns={turns} stays={stays} keepTool={keepTool} />
        <i className="grow" />
        {w >= 440 && <Replays m={m} play={play} iv={iv} stage={stage} choose={choosing} />}
        {w >= 440 && (
          <>
            <Tool name="minus" label="Zoom out" click={() => stage?.zoom(0.8)} />
            <Tool name="plus" label="Zoom in" click={() => stage?.zoom(1.25)} />
          </>
        )}
        {whole && (
          <Tool
            name="expand"
            label="Toggle chart focus"
            click={() => shell.layout(workspace === 'Chart focus' ? 'Trading' : 'Chart focus')}
          />
        )}
        <More />
      </div>
      <SpreadRows plug={plug} markets={[m.id]} />
      {typed !== null && show && (
        <Typed
          first={typed}
          step={(step) => set({ step })}
          market={show}
          done={(back) => {
            type(null);
            if (back) face.current!.focus({ preventScroll: true });
          }}
        />
      )}
      <div className="plot" ref={host} {...ofPlot} style={{ touchAction: 'none' }}>
        <canvas ref={sheets[0]} />
        <canvas ref={sheets[1]} />
        <canvas
          ref={sheets[2]}
          tabIndex={0}
          role="application"
          aria-roledescription="chart"
          aria-label={
            m.base +
            ' chart, ' +
            label(iv) +
            '. Type an interval or a market. Arrows walk the candles and the price, then Enter takes the price into the order.'
          }
          onKeyDown={(e) => {
            if (e.key === 'Tab' && !e.shiftKey) {
              const button = host.current?.querySelector<HTMLButtonElement>('.pointActions button');
              if (button && button.checkVisibility({ visibilityProperty: true })) {
                e.preventDefault();
                button.focus();
                return;
              }
            }
            if (historyWay(e)) return;
            const asked = toolKey(e);
            if (asked) hold(tool === asked ? null : asked);
            if (asked || atHand(e) || stage?.key(e)) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onBlur={() => stage?.look(null)}
        />
        {stage ? (
          <>
            <Said stage={stage} />
            <Countdown stage={stage} />
            <Reading stage={stage} m={m} w={w} />
            <Legends stage={stage} chosen={chosen} set={set} m={m} asks={asksAlert} drawings={drawings} />
            <Keys stage={stage} plug={plug} market={m.id} />
            <ToNow stage={stage} />
            <DateMarks plug={plug} m={m} stage={stage} names={!played && m.id === shell.market} />
            {!menu && typed === null && <Beside stage={stage} m={m} />}
            <Picked
              stage={stage}
              drawings={drawings}
              write={write}
              asks={
                asksAlert &&
                ((el, line) =>
                  asksAlert(
                    el,
                    isAnchor(line) ? { study: { key: line.id, id: 'avwap', p: [line.at[0]!.t, 1] } } : { line, log: setup.scale === 'log' },
                  ))
              }
            />
            {asked && <AskAlert {...asked} m={m} close={() => askAlert(null)} />}
            <Normal stage={stage} m={m} />
            {writing && <Note key={writing.id} stage={stage} d={writing} done={() => write(null)} />}
            {menu && <AtPrice {...menu} m={m} stage={stage} close={() => open(null)} />}
            {chooses && (
              <div className="replay" role="status">
                <span>Press the last candle you want to see</span>
                <Tool name="close" size={12} label="Cancel" click={() => stage.cancel()} />
              </div>
            )}
            {played && <Replay key={played.id} trade={played} stage={stage} m={m} close={() => play(null)} />}
          </>
        ) : (
          <div className="pending" role="status">
            Loading candles…
          </div>
        )}
      </div>
    </section>
  );
}

function Intervals({ value, set, small }: { value: Interval; set: (v: Interval) => void; small: boolean }) {
  const [mine, keep] = useStored<readonly Interval[]>('chart-favourites', FAVOURITES),
    [own, type] = useState('');
  const row = small ? [value] : mine.includes(value) ? mine : [...mine, value];
  return (
    <div className="intervals" role="group" aria-label="Candle interval">
      {row.map((v) => (
        <button type="button" key={v} aria-pressed={v === value} className={v === value ? 'active' : ''} onClick={() => set(v)}>
          {label(v)}
        </button>
      ))}
      <Drop say="All intervals" face={<Icon name="down" size={12} />}>
        {(close) => <IntervalList value={value} set={set} mine={mine} keep={keep} own={own} type={type} close={close} />}
      </Drop>
    </div>
  );
}
/** The bar over a drawing. */
const Picked = extra<ComponentProps<typeof import('./Drawn').Picked>>(
  () => import('./Drawn').then((it) => it.Picked),
  (it) => it.drawings.length > 0,
);
/** The volume profile's prices. Only for somebody who set one up. */
const Traded = extra<ComponentProps<typeof import('./Traded').Traded>>(() => import('./Traded').then((it) => it.Traded));
const List = later<ListProps>(() => import('./Menus').then((it) => it.IndicatorList));
const StyleList = later<ComponentProps<typeof import('./Drops').StyleList>>(() => import('./Menus').then((it) => it.StyleList));
const IntervalList = later<ComponentProps<typeof import('./Drops').IntervalList>>(() => import('./Menus').then((it) => it.IntervalList));
const StudySettings = later<ComponentProps<typeof import('./Drops').StudySettings>>(() => import('./Menus').then((it) => it.StudySettings));
const AtPrice = later<AtPriceProps>(
  () => import('./Menus').then((it) => it.AtPrice),
  (it) => it.close,
);
/** The desk asks for them once it stands, so that no press waits. */
export const Menus = {
  near(): void {
    for (const one of [List, StyleList, IntervalList, StudySettings, DrawMenu]) one.near();
    AtPrice.near();
    Cards.near();
  },
  prefetch: (): Promise<unknown> => AtPrice.prefetch(),
};
function Indicators({ small, ...rest }: Pick<ListProps, 'chosen' | 'set' | 'm' | 'since'> & { small: boolean }) {
  const [find, type] = useState(''),
    [lit, light] = useState(0);
  return (
    <Drop
      kind="studies"
      say="Indicators and comparisons"
      on={false}
      face={small ? <Glyph d="M3 17c4 0 4-11 8-11s4 8 10 8M3 21h18" /> : 'Indicators'}
    >
      <List {...rest} find={find} type={type} lit={lit} light={light} />
    </Drop>
  );
}
/** Heard when the keys walk the candles. */
function Said({ stage }: { stage: Stage }) {
  const words = useSyncExternalStore(stage.reading.watch, () => (stage.reading.read().chosen ? stage.spoken() : ''));
  return (
    <span className="screenOnly" role="status">
      {words}
    </span>
  );
}
const volume = (v: number) => short(v.toFixed(4));
/** The same words as where the exchange gave no answer: it is asked again by itself every few seconds, and draws as soon as there is something. */
const LATE = 'The candles are late. We keep asking.';
const LATE_MS = 10_000;
function useLate(waits: boolean): boolean {
  const [late, set] = useState(false);
  useEffect(() => {
    set(false);
    if (!waits) return;
    const t = setTimeout(() => set(true), LATE_MS);
    return () => clearTimeout(t);
  }, [waits]);
  return late;
}
// A new timestamp on a current feed changes no labels. The candle itself arrives through stage.reading.
const CURRENT = { is: 'known' } as const;
function Reading({ stage, m, w }: { stage: Stage; m: Market; w: number }) {
  // Only re-render when the formatted OHLC line actually changes (skipping sub-step ease frames).
  useSyncExternalStore(stage.reading.watch, () => {
    const r = stage.reading.read(),
      c = r.candle;
    if (!c) return '';
    const waits = stage.waits && !r.chosen;
    if (c.c !== c.c) return 'hole';
    const up = c.c >= c.o ? 1 : 0,
      close = stage.words(c.c);
    if (w < 430 || waits) return `${r.chosen ? 1 : 0}|${waits ? 1 : 0}|${up}|${close}`;
    const share = c.o ? (c.c / c.o - 1).toFixed(4) : '',
      vol = w >= 640 ? volume(c.v) : '';
    return `${r.chosen ? 1 : 0}|${up}|${stage.words(c.o)}|${stage.words(c.h)}|${stage.words(c.l)}|${close}|${w >= 560 ? share : ''}|${vol}`;
  });
  const r = stage.reading.read(),
    c = r.candle,
    s = useSyncExternalStore(stage.state.watch, () => {
      const state = stage.state.read();
      return state.is === 'known' ? CURRENT : state;
    }),
    plug = usePlug(),
    // Stage supplies the candle. The quote only changes this row's freshness and whether the candle is still on its way.
    quoteStatus = usePart(
      useMemo(() => plug.quote(m.id), [plug, m.id]),
      () => stage.waits,
    ),
    late = useLate(!c && s.is === 'loading');
  if (!c)
    return (
      <div className="pending" role="status">
        {s.is === 'loading' ? (late ? LATE : 'Loading candles…') : s.is === 'unknown' ? s.why || 'No candles' : 'No candles yet'}
      </div>
    );
  const waits = stage.waits && !r.chosen; // only the price is here, its candle is on its way
  const hole = c.c !== c.c,
    up = c.c >= c.o,
    ink = up ? 'pos' : 'neg',
    share = hole || !c.o ? null : c.c / c.o - 1;
  return (
    <div className="ohlc">
      {hole ? (
        <span>No trades here</span>
      ) : (
        <>
          {(w >= 430 && !waits ? (['o', 'h', 'l', 'c'] as const) : (['c'] as const)).map((k) => (
            <span key={k}>
              <i>{k.toUpperCase()}</i> <b className={ink}>{stage.words(c[k])}</b>
            </span>
          ))}
          {w >= 560 && share !== null && !waits && (
            <span className={ink}>{(share >= 0 ? '+' : '−') + (Math.abs(share) * 100).toFixed(2)}%</span>
          )}
          {w >= 640 && !waits && (
            <span data-open>
              <i>Vol</i> {volume(c.v)} {m.base}
            </span>
          )}
          {w >= 900 && !r.chosen && <Today m={m} />}
        </>
      )}
      {s.is === 'old' && quoteStatus.is !== 'known' && <State of={{ is: 'old', value: 0, at: s.at }} />}
    </div>
  );
}
function Today({ m }: { m: Market }) {
  const plug = usePlug(),
    bounds = val(
      usePart(
        useMemo(() => plug.quote(m.id), [plug, m.id]),
        (q) => (q.low24h && q.high24h ? `${q.low24h}|${q.high24h}` : ''),
      ),
    );
  if (!bounds) return null;
  const [low24h, high24h] = bounds.split('|');
  return (
    <span>
      <i>24h</i> {price(low24h, m)} – {price(high24h, m)}
    </span>
  );
}
const AskAlert = later<AskedAlert & { m: Market; close: () => void }>(() => import('./AskAlert').then((x) => x.AskAlert));
type Asks = (el: Element, on: AskedAlert['on']) => void;
const StudyNumbers = memo(function StudyNumbers({ stage, u }: { stage: Stage; u: Used }) {
  const s = studyOf(u.id);
  const shown = useSyncExternalStore(stage.reading.watch, () => {
    if (!s || u.hidden) return '';
    const place = stage.reading.read().place;
    return stage
      .values(u, place)
      .filter((v) => v.value === v.value)
      .map((v) => `${v.name}\0${v.ink}\0${s.on === 'price' ? stage.words(v.value) : figure(s, v.value)}`)
      .join('\n');
  });
  if (!shown) return null;
  return (
    <>
      {shown.split('\n').map((entry) => {
        const [name, color, words] = entry.split('\0');
        return (
          <span key={name} style={{ color, marginRight: 7 }}>
            {words}
          </span>
        );
      })}
    </>
  );
});
function Legends({
  stage,
  chosen,
  set,
  m,
  asks,
  drawings,
}: {
  stage: Stage;
  drawings: readonly Drawing[];
  chosen: ChartChoice;
  set: (p: Partial<ChartChoice>) => void;
  m: Market;
  asks?: Asks | undefined;
}) {
  const lanes = useSlot(stage.lanes);
  const change = (u: Used, p: Partial<Used>) => set({ studies: chosen.studies.map((x) => (x === u ? { ...x, ...p } : x)) });
  const row = (u: Used) => {
    const s = studyOf(u.id);
    if (!s) return null;
    const alert = DEPENDS_ON_START.has(u.id) ? undefined : asks;
    return (
      <>
        <Drop
          say={s.name + ' settings'}
          face={
            <span className={u.hidden ? 'off' : ''}>
              {nameOf(u) + ' '}
              <StudyNumbers stage={stage} u={u} />
            </span>
          }
        >
          {(close) => (
            <StudySettings
              u={u}
              s={s}
              change={(p) => change(u, p)}
              alert={alert && ((el) => alert(el, { study: u }))}
              drop={() => set({ studies: chosen.studies.filter((x) => x !== u) })}
              close={close}
            />
          )}
        </Drop>
        <Tool name="close" size={10} label={'Remove ' + s.name} click={() => set({ studies: chosen.studies.filter((x) => x !== u) })} />
      </>
    );
  };
  return (
    <>
      <div className="legend">
        {chosen.vs.map((id, i) => (
          <div key={id}>
            <button
              type="button"
              title="Remove"
              onClick={() => set({ vs: chosen.vs.filter((v) => v !== id) })}
              style={{ color: [plotInk.sand, plotInk.lilac, plotInk.sea, plotInk.rose][i % 4] }}
            >
              {id.split(':').pop()!.split('-')[0]} against {m.base}
              <Icon name="close" size={10} />
            </button>
          </div>
        ))}
        {chosen.profile && (
          <div>
            <Traded stage={stage} how={chosen.profile} set={set} m={m} />
          </div>
        )}
        {chosen.studies
          .filter((u) => u.hidden || studyOf(u.id)?.on === 'price')
          .map((u) => (
            <div key={u.key}>{row(u)}</div>
          ))}
        {drawings
          .filter((d) => isAnchor(d) && !d.hidden)
          .map((d) => (
            <div key={d.id}>
              <Since stage={stage} d={d} />
            </div>
          ))}
      </div>
      {lanes.map((l) => (
        <div className="legend lane" key={l.used.key} style={{ top: l.top + 5 }}>
          {row(chosen.studies.find((u) => u.key === l.used.key) ?? l.used)}
        </div>
      ))}
    </>
  );
}
/** A VWAP from a candle, said also where its start lies far off the screen. A press picks it. */
function Since({ stage, d }: { stage: Stage; d: Drawing }) {
  const place = useSyncExternalStore(stage.reading.watch, () => stage.reading.read().place),
    picked = useSlot(stage.picked) === d.id,
    run = stage.vwapOf(d),
    values =
      typeof run === 'string'
        ? []
        : (counts()
            ?.valuesAt(d, run, place)
            .filter((v) => v === v) ?? []);
  return (
    <>
      <button type="button" aria-pressed={picked} onClick={() => stage.choose(picked ? null : d.id)}>
        VWAP {stage.whenOf(d.at[0]!.t)}{' '}
        {typeof run === 'string' ? (
          <span>{run === 'coming' ? 'Loading candles…' : `No ${label(stage.interval)} candles that far back`}</span>
        ) : (
          <>
            {values.map((v, i) => (
              <span key={i} style={{ color: shapeInk(d), marginInlineEnd: 7 }}>
                {stage.words(v)}
              </span>
            ))}
            {run.before && <span>first {run.before} candles</span>}
          </>
        )}
      </button>
      <Tool name="close" size={10} label="Remove the VWAP" click={() => stage.drop(d.id)} />
    </>
  );
}
const NONE_SET: readonly Alert[] = [];
const NO_ALERTS: Live<Pick<Alerts, 'list'>> = still({ is: 'known', value: { list: NONE_SET }, at: 0 });
/** Says to a screen reader what the line shows: that an alert is being saved, and then that it stands. A refusal is said by the desk itself. */
function AlertNews({ list, market }: { list: readonly Alert[]; market: MarketId }) {
  const [words, say] = useState(''),
    open = useRef<readonly Alert[]>([]);
  useEffect(() => {
    const here = list.filter((a) => a.market === market && !a.on),
      was = open.current,
      now = here.filter(isOpen),
      set = here.find((a) => a.state === 'watching' && was.some((b) => b.state === 'saving' && b.price === a.price));
    open.current = now;
    const next =
      now.map((a) => `Alert at ${price(a.price)} ${alertStateShort(a)}`).join('. ') || (set ? `Alert at ${price(set.price)} is set` : '');
    if (next || was.length) say(next);
  }, [list, market]);
  return (
    <span className="screenOnly" role="status">
      {words}
    </span>
  );
}
/** Every line that stands on the chart, for the keyboard: arrows move it by the market's step, Enter reviews, Escape puts it back. */
function Keys({ stage, plug, market }: { stage: Stage; plug: ReturnType<typeof usePlug>; market: MarketId }) {
  useFeed(plug.positions);
  useFeed(plug.orders);
  useFeed(useHands().held);
  const alerts = useFeed(plug.daily?.alerts ?? NO_ALERTS);
  return (
    <div className="markKeys">
      <AlertNews list={val(alerts)?.list ?? NONE_SET} market={market} />
      {stage
        .standing()
        .filter((k) => k.kind !== 'last')
        .map((k) => (
          <button
            type="button"
            key={k.key}
            className="screenOnly"
            aria-label={
              (k.says ?? k.name) +
              ' ' +
              price(k.value) +
              (k.kind.startsWith('draft') ? ', not placed yet' : '') +
              (k.drag ? '. Arrows move it, Enter reviews.' : '')
            }
            onFocus={() => stage.look(k.key)}
            onBlur={() => {
              stage.cancel();
              stage.look(null);
            }}
            onClick={(e) => {
              if (e.detail) stage.press(k);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                stage.nudge(k.key, (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
              }
              if (e.key === 'Escape') {
                e.stopPropagation();
                if (!stage.cancel()) e.currentTarget.blur();
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                stage.enter(k);
              }
            }}
          />
        ))}
    </div>
  );
}
function ToNow({ stage }: { stage: Stage }) {
  const away = useSlot(stage.away);
  return away ? (
    <button type="button" className="toNow" style={{ left: 'calc(100% - 150px)' }} onClick={stage.home}>
      Latest
      <Icon name="right" size={11} />
    </button>
  ) : null;
}

// ---------------------------------------------------------------- beside the pointer

const Cards = later<{ stage: Stage; m: Market }>(() => import('./Menus').then((it) => it.Beside));
/** Until its files are here nothing stands beside the pointer, and the chart goes on. */
function Beside({ stage, m }: { stage: Stage; m: Market }) {
  const wanted = useSyncExternalStore(stage.card.watch, () => stage.card.read() !== null),
    { is } = Cards.useWay(wanted);
  return wanted && is ? createElement(is, { stage, m }) : null;
}
export const signed = (v: Dec) => cash(v, true);
const Band = extra<{ stage: Stage; m: Market }>(() => import('./Band').then((it) => it.Band));
/** The band this market normally stays in, while a stop is drafted or dragged. */
function Normal({ stage, m }: { stage: Stage; m: Market }) {
  const card = useSlot(stage.card),
    on = card?.is === 'drag' && card.as === 'stop';
  return on ? <Band stage={stage} m={m} /> : null;
}
// ---------------------------------------------------------------- on a drawing

function Note({ stage, d, done }: { stage: Stage; d: Drawing; done: () => void }) {
  const [text, type] = useState(d.words ?? ''),
    spot = d.at[toolFor(d).spots - 1] ?? d.at[0]!,
    over = useRef(false);
  const end = (save: boolean) => {
    if (over.current) return;
    over.current = true;
    if (save && text.trim() && text !== d.words) stage.alter(d.id, { words: text.trim() });
    else if (d.shape === 'text' && !d.words && !(save && text.trim())) stage.drop(d.id);
    done();
  };
  return (
    <input
      autoFocus
      className="note"
      aria-label="Words on the chart"
      placeholder="Write a note"
      maxLength={80}
      value={text}
      style={{ left: d.shape === 'level' ? 16 : Math.max(4, stage.xAt(spot.t) - 8), top: stage.yAt(spot.p) - 18 }}
      onChange={(e) => type(e.target.value)}
      onBlur={() => end(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (!composing(e.nativeEvent) && (e.key === 'Enter' || e.key === 'Escape')) {
          end(e.key === 'Enter');
          stage.focus();
        }
      }}
    />
  );
}

// ---------------------------------------------------------------- a closed trade, played back

/** `whose`: it is a trade of a public account, and is named as that. */
export type Played = Trade & { readonly whose?: string };
/** Anything on the desk may ask for a replay; the chart that shows the market plays it. */
export const replay = new Slot<Played | null>(null);
/** Only who plays one back needs it, so the desk doesn't download it before it stands. */
const Replay = later<ComponentProps<typeof import('./Replay').Replay>>(() => import('./Replay').then((m) => m.Replay));
/** Every chart listens, however narrow it is. Only the menu below needs room. */
function usePlayAsked(market: MarketId, play: (t: Played) => void) {
  const asked = useSlot(replay);
  useEffect(() => {
    // Several charts can show this market. The first takes it, and the others find nothing any more.
    if (asked?.market !== market || replay.read() !== asked) return;
    replay.set(null);
    play(asked);
  }, [asked, market, play]);
}
function Replays({
  m,
  iv,
  play,
  stage,
  choose,
}: {
  m: Market;
  iv: Interval;
  play: (t: Played) => void;
  stage: Stage | null;
  choose: (on: boolean) => void;
}) {
  const { longAgo: kept, replayAt } = usePlug(),
    // What is traded there can be held both ways. A coin that somebody owns can't.
    longAgo = m.kind === 'perp' && kept,
    past = useSlot(pastAsked),
    trades = useTrades().filter((t) => t.market === m.id),
    // Their own ended trades of now say what comes later. Those of the practice end with it.
    list = replayAt === undefined ? trades : [];
  if (!list.length && !longAgo) return null;
  return (
    <Drop say="Replay" face={<Icon name="history" size={14} />}>
      {(close) => (
        <>
          {longAgo && (
            <>
              <h4>Replay</h4>
              {past && (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    goOn();
                  }}
                >
                  Go on where you were
                  <small>{past.from.market.replace(/-PERP$/, '')}</small>
                </button>
              )}
              <button
                type="button"
                disabled={!stage}
                onClick={() => {
                  close();
                  choose(true);
                }}
              >
                From a candle…<small>{label(iv)}</small>
              </button>
            </>
          )}
          {list.length > 0 && (
            <>
              {longAgo && <hr />}
              <h4>Play back a trade</h4>
              {list.slice(0, 12).map((t) => (
                <button
                  type="button"
                  key={t.id}
                  onClick={() => {
                    play(t);
                    close();
                  }}
                >
                  {t.side === 'long' ? 'Long' : 'Short'} {units(t.size)}
                  <span className="muted">{day(t.closedAt)}</span>
                  <small className={tone(t.result)}>{signed(t.result)}</small>
                </button>
              ))}
            </>
          )}
        </>
      )}
    </Drop>
  );
}
const nothing = { read: () => EMPTY, watch: () => () => {} },
  EMPTY = { is: 'known' as const, value: [] as readonly Trade[], at: 0 };
const useTrades = () => val(useFeed(usePlug().trades ?? nothing)) ?? [];
