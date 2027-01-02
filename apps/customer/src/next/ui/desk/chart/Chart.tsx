import { SpreadRows } from '../../columns/spread';
import { useStopMove } from '../parts/StopKeys';
import { Shell } from '../core';
// The chart as an instrument. The Stage draws and feels; here stand only the words, the menus and what they change.
import { pricesOf } from './profile';
import { useAskAhead } from '../../../base/ask-ahead';
import { alertStateShort, isOpen } from '../../../base/alerts';
import {
  createElement,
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
} from 'react';
import { toPixel } from '../../../base/dec';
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
import { FrameContext, useFrame, useHands, type BoxProps, type Part } from '../parts';
import { More, Named } from '../look';
import { plotInk } from '../look/chart';
import './chart.css';
import './replay.css';
import { isAnchor, MOST_BANDS, valuesAt } from './anchors';
import { shapeInk } from './shapes';
import { NONE, kindOf, type Drawing, type Shape } from './drawings';
import { Draw, toolKey, useDrawAsked } from './Draw';
import { useDrawn } from './use-drawn.ts';
import { FIRST } from './first.ts';
import { goOn, pastAsked, replayFrom } from '../past/now.ts';
import { Slot } from './loop';
import { type Mark } from './marks';
import { normal, WITHIN, type Within } from './noise';
import { short } from '../../../base/format';
import { Stage, type Setup, type Style } from './stage';
import { FAVOURITES, fitting, INTERVALS, lasts, madeOf, readInterval, type Interval } from './steps';
import { KINDS } from '../boxes/kinds';
import type { Kind } from './scale';
import { DEPENDS_ON_START, figure, fit, INKS, nameOf, ownId, ownOf, studyOf, type Used } from './studies';
import { later } from '../../columns/later';
import type { AskedAlert } from './AskAlert';
import { useBox } from './Lines';
import { walk } from '../look/walk';
import { boxOf, roomOf } from '../../../base/size';
import type { AtPriceProps, ListProps } from './Menus';
import type { OwnFormProps } from './OwnLine';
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
const STYLES: readonly [Style, string, string][] = [
  ['candles', 'Candles', 'M6 3v4m0 8v6M3 7h6v8H3zM17 3v8m0 7v3m-3-10h6v7h-6z'],
  ['hollow', 'Hollow candles', 'M6 3v4m0 8v6M3 7h6v8H3zM17 5v14M14 8h6v8h-6z'],
  ['bars', 'Bars', 'M7 4v16M3 8h4M7 16h4M17 3v15M13 13h4M17 6h4'],
  ['line', 'Line', 'M2 18l7-9 4 4 9-9'],
  ['area', 'Area', 'M2 14l7-7 4 4 9-7v16H2z'],
  ['heikin', 'Heikin-Ashi', 'M5 6v12M2 9h6v6H2zM12 4v13M9 7h6v7H9zM19 2v12M16 5h6v6h-6z'],
];
const SCALES: readonly [Kind, string][] = [
  ['linear', 'Linear'],
  ['log', 'Logarithmic'],
  ['percent', 'Percent'],
];
export const PROFILES = { screen: 'Visible range', days: 'Daily' } as const;
export const label = (iv: Interval) => (/[dw]$/.test(iv) ? iv.toUpperCase() : iv);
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
function Boxed({ id, market, chosen, choose }: BoxProps<ChartChoice>) {
  const m = useMarket(market),
    markets = useFeed(usePlug().markets);
  const shell = useShell(),
    { move } = useStopMove();
  const other = market === shell.market && move && market !== move.row.market ? val(markets)?.find((x) => x.id === move.row.market) : null;
  return m ? (
    <>
      <View key={m.id} box={id} m={m} chosen={chosen} choose={choose} />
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

function View({
  m,
  chosen: raw,
  choose,
  whole = false,
  box,
}: {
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
    sheets = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)],
    { w, mark: ofPlot } = useBox(host);
  const [stage, ready] = useState<Stage | null>(null);
  const [tool, hold] = useState<Shape | null>(null);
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
  const [chooses, choosing] = useState(false);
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
      studies: chosen.studies,
      vs: chosen.vs,
      profile: chosen.profile,
      volume: settings.volume,
      mine: settings.levels,
    }),
    [iv, chosen.style, chosen.scale, chosen.studies, chosen.vs, chosen.profile, settings.volume, settings.levels],
  );
  useAskAhead(plug.candles(m.id, madeOf(iv), 'chart'));
  const now = useRef({ hands, shell, keep, latest });
  now.current = { hands, shell, keep, latest };
  // Keep the Stage instance alive across `<Activity mode="hidden">` -> `visible` flips (pausing all feeds/listeners/RAF while hidden)
  // so tab/focus switches (and Home <-> Desk when paired with `<Activity>`) never rebuild canvases or reset pan/zoom.
  const kept = useRef<{ plug: typeof plug; marketId: MarketId; hands: typeof hands; host: HTMLDivElement; stage: Stage } | null>(null);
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
          still: win.matchMedia('(prefers-reduced-motion: reduce)').matches,
        },
      );
      kept.current = { plug, marketId: m.id, hands, host: hostEl, stage: s };
      ready(s);
    }
    return () => {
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
  const ma = chosen.studies.find((u) => u.key === 'ma20');
  // Said here and not asked of the page by `:has()`: a rule for "every child of what has tabs" is worked out anew for the whole desk at every price.
  const tabbed = !!useFrame()?.tabs;
  return (
    <section className="chart panel" data-market={m.id}>
      {/* A press between controls picks this chart for Search without adding a Tab stop. */}
      <div className={tabbed ? 'tools tabbed' : 'tools'} tabIndex={-1}>
        <Named more={false} />
        <Drop say="Chart type" face={<Glyph d={STYLES.find((s) => s[0] === chosen.style)![2]} />}>
          {(close) => (
            <>
              {STYLES.map(([s, name, d]) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={s === chosen.style}
                  className={s === chosen.style ? 'on' : ''}
                  onClick={() => {
                    set({ style: s });
                    close();
                  }}
                >
                  <Glyph d={d} />
                  {name}
                  {s === chosen.style && (
                    <small>
                      <Icon name="check" size={12} />
                    </small>
                  )}
                </button>
              ))}
              <hr />
              {SCALES.map(([s, name]) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={s === setup.scale}
                  className={s === setup.scale ? 'on' : ''}
                  onClick={() => {
                    set({ scale: s, ...(s === 'percent' ? {} : { vs: [] }) });
                    close();
                  }}
                >
                  {name}
                  {s === setup.scale && (
                    <small>
                      <Icon name="check" size={12} />
                    </small>
                  )}
                </button>
              ))}
            </>
          )}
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
        <Draw tool={tool} hold={hold} w={w} stage={stage} count={drawings.length} />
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
      <div className="plot" ref={host} {...ofPlot} style={{ touchAction: 'none' }}>
        <canvas ref={sheets[0]} />
        <canvas ref={sheets[1]} />
        <canvas
          ref={sheets[2]}
          tabIndex={0}
          role="application"
          aria-roledescription="chart"
          aria-label={m.base + ' chart, ' + label(iv) + '. Arrows walk the candles and the price, Enter takes the price into the order.'}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && !e.shiftKey) {
              const button = host.current?.querySelector<HTMLButtonElement>('.pointActions button');
              if (button && button.checkVisibility({ visibilityProperty: true })) {
                e.preventDefault();
                button.focus();
                return;
              }
            }
            const asked = toolKey(e);
            if (asked) hold(tool === asked ? null : asked);
            if (asked || stage?.key(e)) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onBlur={() => stage?.look(null)}
        />
        {stage ? (
          <>
            <Said stage={stage} />
            <Reading stage={stage} m={m} w={w} />
            <Legends stage={stage} chosen={chosen} set={set} m={m} asks={asksAlert} drawings={drawings} />
            <Keys stage={stage} plug={plug} market={m.id} />
            <ToNow stage={stage} />
            {!menu && <Beside stage={stage} m={m} />}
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
  const all = [...INTERVALS, ...mine.filter((v) => !INTERVALS.includes(v))].sort((a, b) => lasts(a) - lasts(b)),
    typed = readInterval(own);
  return (
    <div className="intervals" role="group" aria-label="Candle interval">
      {row.map((v) => (
        <button type="button" key={v} aria-pressed={v === value} className={v === value ? 'active' : ''} onClick={() => set(v)}>
          {label(v)}
        </button>
      ))}
      <Drop say="All intervals" face={<Icon name="down" size={12} />}>
        {(close) => (
          <>
            <form
              className="field"
              onSubmit={(e) => {
                e.preventDefault();
                if (typed) {
                  set(typed);
                  type('');
                  close();
                }
              }}
            >
              <input
                data-start
                aria-label="Your own interval"
                placeholder="Type 45m, 3h, 2d"
                value={own}
                onChange={(e) => type(e.target.value)}
              />
              {own && <small>{typed ? label(typed) : '?'}</small>}
            </form>
            {all.map((v) => (
              <div className="line" key={v}>
                <button
                  type="button"
                  className={v === value ? 'on' : ''}
                  onClick={() => {
                    set(v);
                    close();
                  }}
                >
                  {label(v)}
                </button>
                <button
                  type="button"
                  className={'tool ' + (mine.includes(v) ? 'on' : '')}
                  aria-pressed={mine.includes(v)}
                  aria-label={'Keep ' + label(v) + ' in the row'}
                  title="Pin interval"
                  onClick={() => keep(mine.includes(v) ? mine.filter((x) => x !== v) : [...mine, v].sort((a, b) => lasts(a) - lasts(b)))}
                >
                  <Icon name="star" size={12} fill={mine.includes(v)} />
                </button>
              </div>
            ))}
          </>
        )}
      </Drop>
    </div>
  );
}
const List = later<ListProps>(() => import('./Menus').then((it) => it.IndicatorList));
const AtPrice = later<AtPriceProps>(
  () => import('./Menus').then((it) => it.AtPrice),
  (it) => it.close,
);
/** The desk asks for them once it stands, so that no press waits. */
export const Menus = {
  near(): void {
    List.near();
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
/** Only the drawing controls share the canvas's history keys. A note still has its own text history. */
export function drawingKey(e: React.KeyboardEvent, stage: Stage | null) {
  if (e.defaultPrevented || composing(e.nativeEvent) || e.altKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
  if (!stage?.key(e)) return;
  e.preventDefault();
  e.stopPropagation();
  return true;
}

/** Heard when the keys walk the candles. */
function Said({ stage }: { stage: Stage }) {
  const r = useSlot(stage.reading);
  return (
    <span className="screenOnly" role="status">
      {r.chosen ? stage.spoken() : ''}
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
  const r = useSlot(stage.reading),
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
    q = val(useFeed(useMemo(() => plug.quote(m.id), [plug, m.id])));
  return q?.low24h && q.high24h ? (
    <span>
      <i>24h</i> {price(q.low24h, m)} – {price(q.high24h, m)}
    </span>
  ) : null;
}
const OwnWay = later<OwnFormProps>(() => import('./OwnLine').then((it) => it.OwnForm));
function OwnForm(props: OwnFormProps) {
  const { is } = OwnWay.useWay(true);
  return is ? createElement(is, props) : null;
}
const AskAlert = later<AskedAlert & { m: Market; close: () => void }>(() => import('./AskAlert').then((x) => x.AskAlert));
type Asks = (el: Element, on: AskedAlert['on']) => void;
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
  const r = useSlot(stage.reading),
    lanes = useSlot(stage.lanes);
  const change = (u: Used, p: Partial<Used>) => set({ studies: chosen.studies.map((x) => (x === u ? { ...x, ...p } : x)) });
  const row = (u: Used) => {
    const s = studyOf(u.id);
    if (!s) return null;
    const values = u.hidden ? [] : stage.values(u, r.place),
      own = ownOf(u.id),
      alert = own || DEPENDS_ON_START.has(u.id) ? undefined : asks;
    return (
      <>
        <Drop
          say={s.name + ' settings'}
          face={
            <span className={u.hidden ? 'off' : ''}>
              {nameOf(u) + ' '}
              {values
                .filter((v) => v.value === v.value)
                .map((v) => (
                  <span key={v.name} style={{ color: v.ink, marginRight: 7 }}>
                    {s.on === 'price' ? stage.words(v.value) : figure(s, v.value)}
                  </span>
                ))}
            </span>
          }
        >
          {(close) => (
            <>
              <h4>{s.name}</h4>
              {own && (
                <OwnForm
                  was={own}
                  done={({ name, text }) => {
                    change(u, { id: ownId(name, text) });
                    close();
                  }}
                />
              )}
              {s.inputs.map((input, i) => (
                <Setting
                  key={input.name}
                  name={input.name}
                  value={u.p[i] ?? input.first}
                  read={(t) => fit(input, t)}
                  change={(v) => change(u, { p: s.inputs.map((x, k) => (k === i ? v : (u.p[k] ?? x.first))) })}
                />
              ))}
              <div className="setting">
                <span>Colour</span>
                <span className="swatches">
                  {INKS.map((i) => (
                    <button
                      type="button"
                      key={i}
                      aria-label={i}
                      aria-pressed={u.ink === i}
                      className={(u.ink ?? s.traces[0]!.ink) === i ? 'on' : ''}
                      style={{ color: plotInk[i] }}
                      onClick={() => change(u, { ink: i })}
                    />
                  ))}
                </span>
              </div>
              <hr />
              {alert && (
                <button
                  type="button"
                  onClick={(e) => {
                    alert(e.currentTarget, { study: u });
                    close();
                  }}
                >
                  Alert me…
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  change(u, { hidden: !u.hidden });
                  close();
                }}
              >
                {u.hidden ? 'Show' : 'Hide'}
              </button>
              <button type="button" onClick={() => set({ studies: chosen.studies.filter((x) => x !== u) })}>
                Remove
              </button>
            </>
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
            <Traded stage={stage} how={chosen.profile} set={set} />
          </div>
        )}
        {chosen.studies
          .filter((u) => u.hidden || studyOf(u.id)?.on === 'price')
          .map((u) => (
            <div key={u.key}>{row(u)}</div>
          ))}
        {drawings.filter(isAnchor).map((d) => (
          <div key={d.id}>
            <Since stage={stage} d={d} place={r.place} />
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
function Since({ stage, d, place }: { stage: Stage; d: Drawing; place: number }) {
  const picked = useSlot(stage.picked) === d.id,
    run = stage.vwapOf(d),
    values = typeof run === 'string' ? [] : valuesAt(d, run, place).filter((v) => v === v);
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
/** What a volume profile says, and how fine the candles are that it is worked out from. */
function Traded({ stage, how, set }: { stage: Stage; how: NonNullable<Setup['profile']>; set: (p: Partial<ChartChoice>) => void }) {
  const { place } = useSlot(stage.reading),
    newest = useSlot(stage.profiled),
    its = newest && (how === 'days' ? stage.profileAt(place) : newest),
    at = its && pricesOf(its);
  return (
    <>
      <Drop
        say="Volume profile settings"
        face={
          <span>
            Volume profile · {PROFILES[how]}{' '}
            {at && its ? (
              <>
                <span style={{ color: plotInk.pale, marginInline: 7 }}>POC {stage.words(at.poc)}</span>{' '}
                <span style={{ marginInlineEnd: 7 }}>
                  VA {stage.words(at.low)} – {stage.words(at.high)}
                </span>{' '}
                <span>{stage.sourceOf(its)}</span>
              </>
            ) : (
              how === 'days' && <span>Zoom in to see the days</span>
            )}
          </span>
        }
      >
        {(close) => (
          <>
            <h4>Volume profile</h4>
            {(['screen', 'days'] as const).map((one) => (
              <button
                type="button"
                key={one}
                aria-pressed={one === how}
                className={one === how ? 'on' : ''}
                onClick={() => {
                  set({ profile: one });
                  close();
                }}
              >
                {PROFILES[one]}
                {one === how && (
                  <small>
                    <Icon name="check" size={12} />
                  </small>
                )}
              </button>
            ))}
            <hr />
            <p className="pad muted">
              POC is the price with the most volume. 70% of it is in the value area. Each candle’s volume is spread evenly from its low to
              its high.
            </p>
            <button type="button" onClick={() => set({ profile: undefined })}>
              Remove
            </button>
          </>
        )}
      </Drop>
      <Tool name="close" size={10} label="Remove the volume profile" click={() => set({ profile: undefined })} />
    </>
  );
}
function Setting({
  name,
  value,
  read,
  change,
}: {
  name: string;
  value: number;
  read: (t: string) => number | null;
  change: (v: number) => void;
}) {
  const [text, type] = useState(String(value));
  return (
    <label className="setting">
      {name}
      <input
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          type(e.target.value);
          const v = read(e.target.value);
          if (v !== null) change(v);
        }}
        onBlur={() => type(String(value))}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
          if (!by) return;
          e.preventDefault();
          const v = read(String(value + by * (Number.isInteger(value) ? 1 : 0.1)));
          if (v !== null) {
            change(+v.toFixed(3));
            type(String(+v.toFixed(3)));
          }
        }}
      />
    </label>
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
                stage.cancel();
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

export const useHorizon = () => useStored<Within>('chart-within', '1d');
export function useDaily(m: Market, within: Within) {
  const plug = usePlug();
  return val(useFeed(useMemo(() => plug.candles(m.id, WITHIN[within].step), [plug, m.id, within])));
}
const Cards = later<{ stage: Stage; m: Market }>(() => import('./Menus').then((it) => it.Beside));
/** Until its files are here nothing stands beside the pointer, and the chart goes on. */
function Beside({ stage, m }: { stage: Stage; m: Market }) {
  const wanted = useSyncExternalStore(stage.card.watch, () => stage.card.read() !== null),
    { is } = Cards.useWay(wanted);
  return wanted && is ? createElement(is, { stage, m }) : null;
}
export const signed = (v: Dec) => cash(v, true);
/** The band this market normally stays in, while a stop is drafted or dragged. */
function Normal({ stage, m }: { stage: Stage; m: Market }) {
  const card = useSlot(stage.card),
    on = card?.is === 'drag' && card.as === 'stop';
  return on ? <Band stage={stage} m={m} /> : null;
}
function Band({ stage, m }: { stage: Stage; m: Market }) {
  const [within] = useHorizon(),
    daily = useDaily(m, within),
    plug = usePlug(),
    mark = val(plug.quote(m.id).read())?.mark;
  useEffect(() => {
    const n = daily && normal(daily, within, Date.now()),
      p = mark == null ? NaN : toPixel(mark);
    stage.band = n && p ? { hi: p * (1 + n.up), lo: p * (1 - n.down) } : null;
    return () => {
      stage.band = null;
    };
  }, [stage, daily, within, mark]);
  return null;
}

// ---------------------------------------------------------------- on a drawing

function Picked({
  stage,
  drawings,
  write,
  asks,
}: {
  stage: Stage;
  drawings: readonly Drawing[];
  write: (d: Drawing) => void;
  asks?: ((el: Element, d: Drawing) => void) | undefined;
}) {
  const id = useSlot(stage.picked),
    d = drawings.find((x) => x.id === id),
    bar = useRef<HTMLDivElement>(null);
  // Below the names of the chart: a VWAP says its value there, and that is what somebody reads while they set it up.
  useLayoutEffect(() => {
    const names = bar.current?.parentElement?.querySelector<HTMLElement>('.legend:not(.lane)');
    if (bar.current && d) bar.current.style.top = isAnchor(d) && names ? names.offsetTop + names.offsetHeight + 4 + 'px' : '';
  });
  if (!d) return null;
  return (
    <div
      ref={bar}
      className="picked"
      role="toolbar"
      aria-label="Drawing"
      onKeyDown={(e) => {
        // Undo can take away the selected drawing and its entire toolbar.
        if (drawingKey(e, stage)) stage.focus();
      }}
    >
      <span className="swatches">
        {INKS.map((i) => (
          <button
            type="button"
            key={i}
            aria-label={i}
            className={(d.ink ?? (isAnchor(d) ? 'lilac' : 'pale')) === i ? 'on' : ''}
            style={{ color: plotInk[i] }}
            onClick={() => stage.alter(d.id, { ink: i })}
          />
        ))}
      </span>
      {['text', 'level', 'hray', 'vertical'].includes(kindOf(d)) && <Tool name="edit" size={12} label="Words" click={() => write(d)} />}
      {asks && ['line', 'ray', 'extended', 'hray', 'channel', 'vwap'].includes(kindOf(d)) && (
        <button
          type="button"
          className="tool"
          aria-label="Alert me when the price meets it"
          title="Alert me when the price meets it"
          onClick={(e) => asks(e.currentTarget, d)}
        >
          <Icon name="clock" size={12} />
        </button>
      )}
      {isAnchor(d) ? (
        <button
          type="button"
          title="Standard deviation bands"
          onClick={() => stage.alter(d.id, { bands: ((d.bands ?? 0) + 1) % (MOST_BANDS + 1) })}
        >
          {d.bands ? `±${d.bands}σ` : 'Bands'}
        </button>
      ) : (
        <Tool name="plus" size={12} label="Copy" click={() => stage.copy(d.id)} />
      )}
      <Tool
        name="shield"
        size={12}
        active={d.locked}
        label={d.locked ? 'Unlock' : 'Lock'}
        click={() => stage.alter(d.id, { locked: !d.locked })}
      />
      <Tool
        name="close"
        size={12}
        label="Remove"
        click={() => {
          stage.drop(d.id);
          stage.focus();
        }}
      />
    </div>
  );
}
function Note({ stage, d, done }: { stage: Stage; d: Drawing; done: () => void }) {
  const [text, type] = useState(d.words ?? ''),
    spot = d.at[0]!,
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
  const { longAgo, replayAt } = usePlug(),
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
