import { useStopMove } from '../parts/StopKeys';
import { Shell } from '../core';
// The chart as an instrument. The Stage draws and feels; here stand only the words, the menus and what they change.
import { useAskAhead } from '../../../base/ask-ahead';
import { alertStateShort, isOpen } from '../../../base/alerts';
import { wholeOf } from '../../../base/aside';
import { atThat } from '../../../base/at-price';
import { aheadAt, atExit, atStop, atTarget, winsAt } from '../../../base/exits.ts';
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { abs, cmp, div, sub, toPixel } from '../../../base/dec';
import { dollars } from '../../../base/dollars';
import { veil } from '../../../base/veil';
import { still } from '../../../base/known';
import { usePart } from '../../../base/use-live';
import type { Dec, Live, Market, MarketId, Position, Time, Trade } from '../../../plug';
import type { Alert, Alerts } from '../../../plug/markets';
import {
  cash,
  makes,
  Icon,
  pct,
  price,
  State,
  time as clock,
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
import { entryOf, madeAt, FrameContext, useFrame, useHands, type BoxProps, type Part } from '../parts';
import { More, Named } from '../look';
import { plotInk } from '../look/chart';
import './chart.css';
import { heard, NONE, saved, SHAPES, type Drawing, type Drawings, type Shape } from './drawings';
import { Slot } from './loop';
import { timesRisk, type Mark } from './marks';
import { several } from '../protection';
import { noiseWords, normal, reached, WITHIN, type Within } from './noise';
import { short } from '../../../base/format';
import { Stage, type Card, type Setup, type Style } from './stage';
import { FAVOURITES, INTERVALS, lasts, madeOf, readInterval, type Interval } from './steps';
import { KINDS } from '../boxes/kinds';
import type { Kind } from './scale';
import { fit, INKS, nameOf, STUDIES, studyOf, type Used } from './studies';
import { useBox } from './Lines';
import { walk } from '../look/walk';
import { boxOf, roomOf } from '../../../base/size';
import { growing, onTheWay } from './point';
import { PointActions } from './PointActions';
import { useFinish } from '../look/finish';
import { composing, keys } from '../../../base/keys.ts';

/** `step` is what a set-up or ⌘K may already say (`ChartChosen` in parts.ts). */
export interface ChartChoice {
  step: Interval;
  style: Style;
  scale: Kind;
  studies: readonly Used[];
  vs: readonly MarketId[];
}
const FIRST: ChartChoice = { step: '1h', style: 'candles', scale: 'linear', studies: [], vs: [] };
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
const label = (iv: Interval) => (/[dw]$/.test(iv) ? iv.toUpperCase() : iv);
const useSlot = <T,>(slot: Slot<T>) => useSyncExternalStore(slot.watch, slot.read);
const Glyph = ({ d, size = 15 }: { d: string; size?: number }) => (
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
function Drop({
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
    if (open)
      (panel.current?.querySelector<HTMLElement>('[data-start]') ?? panel.current?.querySelector<HTMLElement>('.on,button'))?.focus({
        preventScroll: true,
      });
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
function Boxed({ market, chosen, choose }: BoxProps<ChartChoice>) {
  const m = useMarket(market),
    markets = useFeed(usePlug().markets);
  const shell = useShell(),
    { move } = useStopMove();
  const other = market === shell.market && move && market !== move.row.market ? val(markets)?.find((x) => x.id === move.row.market) : null;
  return m ? (
    <>
      <View key={m.id} m={m} chosen={chosen} choose={choose} />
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

/** What is drawn on a market, by everybody's charts of it and in every tab of this browser. */
function useDrawings(market: MarketId) {
  const shelf: Live<Drawings> & { set(next: Drawings): unknown; look?(): void } = useShelf('drawings:' + market, NONE),
    drawings = val(useFeed(shelf)) ?? NONE;
  const { latest, keep } = useMemo(() => {
    const read = () => val(shelf.read()) ?? NONE,
      keep = (next: Drawings) => saved(next, shelf.set(next) !== false);
    const latest = () => {
      const was = read();
      shelf.look?.();
      const is = read(),
        now = was === is ? is : heard(was, is);
      if (now !== is) keep(now);
      return now;
    };
    return { latest, keep };
  }, [shelf]);
  useEffect(() => {
    latest();
    window.addEventListener('storage', latest);
    return () => window.removeEventListener('storage', latest);
  }, [latest]);
  return { drawings, latest, keep };
}
function View({
  m,
  chosen: raw,
  choose,
  whole = false,
}: {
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
  const { drawings, latest, keep } = useDrawings(m.id);
  const [played, play] = useState<Trade | null>(null);
  const iv = played ? fitting(played) : chosen.step;
  const setup = useMemo<Setup>(
    () => ({
      iv,
      style: chosen.style,
      scale: chosen.vs.length ? 'percent' : chosen.scale,
      studies: chosen.studies,
      vs: chosen.vs,
      volume: settings.volume,
      mine: settings.levels,
    }),
    [iv, chosen.style, chosen.scale, chosen.studies, chosen.vs, settings.volume, settings.levels],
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
      <div className={tabbed ? 'tools tabbed' : 'tools'}>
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
        <Indicators small={w < 420} chosen={chosen} set={set} m={m} />
        <Draw tool={tool} hold={hold} small={w < 520} stage={stage} count={drawings.length} />
        <i className="grow" />
        {w >= 440 && <Replays m={m} play={play} />}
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
            if (stage?.key(e)) {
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
            <Legends stage={stage} chosen={chosen} set={set} m={m} />
            <Keys stage={stage} plug={plug} market={m.id} />
            <ToNow stage={stage} />
            {!menu && <Beside stage={stage} m={m} />}
            <Picked stage={stage} drawings={drawings} write={write} />
            <Normal stage={stage} m={m} />
            {writing && <Note key={writing.id} stage={stage} d={writing} done={() => write(null)} />}
            {menu && <AtPrice {...menu} m={m} stage={stage} close={() => open(null)} />}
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
let made = 0;
function Indicators({ chosen, set, m, small }: { chosen: ChartChoice; set: (p: Partial<ChartChoice>) => void; m: Market; small: boolean }) {
  const [find, type] = useState(''),
    [lit, light] = useState(0),
    markets = val(useFeed(usePlug().markets)) ?? [];
  const word = find.trim().toLowerCase();
  const list = STUDIES.filter((s) => (s.name + ' ' + s.short + ' ' + (s.also ?? '')).toLowerCase().includes(word));
  const others = word
    ? markets.filter((x) => x.id !== m.id && x.kind === 'perp' && (x.base + ' ' + (x.name ?? '')).toLowerCase().includes(word)).slice(0, 6)
    : markets.filter((x) => x.id !== m.id && ['BTC', 'ETH', 'SOL'].includes(x.base) && x.kind === 'perp' && !x.id.includes(':'));
  const add = (s: (typeof STUDIES)[number]) => {
    const has = chosen.studies.filter((u) => u.id === s.id).length;
    set({
      studies: [
        ...chosen.studies,
        {
          key: s.id + Date.now().toString(36) + made++,
          id: s.id,
          p: s.inputs.map((i) => i.first),
          ...(has ? { ink: INKS[has % INKS.length] } : {}),
        },
      ],
    });
  };
  const against = (id: string) => set({ vs: chosen.vs.includes(id) ? chosen.vs.filter((v) => v !== id) : [...chosen.vs, id].slice(-4) });
  // The first hit is lit: Enter adds it, and the list stays open for the next.
  const hits = [...list.filter((s) => s.on === 'price'), ...list.filter((s) => s.on === 'lane')]
      .map((s) => ({ id: s.id as string, do: () => add(s) }))
      .concat(others.map((x) => ({ id: x.id, do: () => against(x.id) }))),
    at = Math.min(lit, hits.length - 1);
  const lamp = (id: string) => (word && hits[at]?.id === id ? ' lit' : '');
  return (
    <Drop
      kind="studies"
      say="Indicators and comparisons"
      on={false}
      face={small ? <Glyph d="M3 17c4 0 4-11 8-11s4 8 10 8M3 21h18" /> : 'Indicators'}
    >
      <div className="field">
        <Icon name="search" size={12} />
        <input
          data-start
          aria-label="Find an indicator or a market"
          placeholder="RSI, average, ETH"
          value={find}
          onChange={(e) => {
            type(e.target.value);
            light(0);
          }}
          onKeyDown={(e) => {
            const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            if (by && word && hits.length) {
              e.preventDefault();
              e.stopPropagation();
              light((at + by + hits.length) % hits.length);
            }
            if (e.key === 'Enter' && word && hits[at]) {
              e.preventDefault();
              hits[at]!.do();
            }
          }}
          aria-activedescendant={word && hits[at] ? 'hit-' + hits[at]!.id : undefined}
        />
      </div>
      {(['price', 'lane'] as const).map((on) => {
        const those = list.filter((s) => s.on === on);
        return (
          those.length > 0 && (
            <div key={on}>
              <h4>{on === 'price' ? 'On the price' : 'Below the chart'}</h4>
              {those.map((s) => {
                const has = chosen.studies.filter((u) => u.id === s.id);
                return (
                  <div className="line" key={s.id}>
                    <button type="button" id={'hit-' + s.id} className={(has.length ? 'on' : '') + lamp(s.id)} onClick={() => add(s)}>
                      {s.name}
                      <small>{s.short !== s.name ? s.short : ''}</small>
                    </button>
                    {has.length > 0 && (
                      <Tool
                        name="close"
                        size={11}
                        label={'Remove ' + s.name}
                        click={() => set({ studies: chosen.studies.filter((u) => u !== has.at(-1)) })}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )
        );
      })}
      {others.length > 0 && (
        <>
          <h4>Compare %</h4>
          {others.map((x) => {
            const on = chosen.vs.includes(x.id);
            return (
              <button
                type="button"
                key={x.id}
                id={'hit-' + x.id}
                aria-pressed={on}
                className={(on ? 'on' : '') + lamp(x.id)}
                onClick={() => against(x.id)}
              >
                {x.base}
                <small>{on ? <Icon name="check" size={12} /> : x.name}</small>
              </button>
            );
          })}
        </>
      )}
      {!list.length && !others.length && <p className="pad muted">No matches.</p>}
    </Drop>
  );
}
/** Only the drawing controls share the canvas's history keys. A note still has its own text history. */
function drawingKey(e: React.KeyboardEvent, stage: Stage | null) {
  if (e.defaultPrevented || composing(e.nativeEvent) || e.altKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
  if (!stage?.key(e)) return;
  e.preventDefault();
  e.stopPropagation();
  return true;
}

function Draw({
  tool,
  hold,
  stage,
  count,
  small,
}: {
  tool: Shape | null;
  hold: (s: Shape | null) => void;
  stage: Stage | null;
  count: number;
  small: boolean;
}) {
  const now = SHAPES.find((s) => s.shape === tool);
  return (
    <Drop say="Draw" on={!!tool} face={now ? <Glyph d={now.icon} /> : small ? <Icon name="edit" size={13} /> : 'Draw'}>
      {(close) => (
        <>
          {SHAPES.map((s) => (
            <button
              type="button"
              key={s.shape}
              aria-pressed={tool === s.shape}
              className={tool === s.shape ? 'on' : ''}
              onClick={() => {
                hold(tool === s.shape ? null : s.shape);
                close();
              }}
            >
              <Glyph d={s.icon} size={14} />
              {s.name}
            </button>
          ))}
          <hr />
          <button type="button" onClick={() => stage?.undo()} onKeyDown={(e) => drawingKey(e, stage)}>
            <Icon name="history" size={14} />
            Undo<small>{keys('mod Z')}</small>
          </button>
          {count > 0 && (
            <button
              type="button"
              onClick={() => {
                stage?.dropAll();
                close();
                stage?.focus();
              }}
            >
              <Icon name="close" size={13} />
              Remove all {count}
            </button>
          )}
        </>
      )}
    </Drop>
  );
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
function Legends({ stage, chosen, set, m }: { stage: Stage; chosen: ChartChoice; set: (p: Partial<ChartChoice>) => void; m: Market }) {
  const r = useSlot(stage.reading),
    lanes = useSlot(stage.lanes);
  const change = (u: Used, p: Partial<Used>) => set({ studies: chosen.studies.map((x) => (x === u ? { ...x, ...p } : x)) });
  const row = (u: Used) => {
    const s = studyOf(u.id);
    if (!s) return null;
    const values = u.hidden ? [] : stage.values(u, r.place);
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
                    {s.big ? short(Math.round(v.value).toFixed(0)) : s.on === 'price' ? stage.words(v.value) : stage.loose(v.value)}
                  </span>
                ))}
            </span>
          }
        >
          {(close) => (
            <>
              <h4>{s.name}</h4>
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
        {chosen.studies
          .filter((u) => u.hidden || studyOf(u.id)?.on === 'price')
          .map((u) => (
            <div key={u.key}>{row(u)}</div>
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

const useHorizon = () => useStored<Within>('chart-within', '1d');
function useDaily(m: Market, within: Within) {
  const plug = usePlug();
  return val(useFeed(useMemo(() => plug.candles(m.id, WITHIN[within].step), [plug, m.id, within])));
}
function Beside({ stage, m }: { stage: Stage; m: Market }) {
  const card = useSlot(stage.card),
    ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current,
      box = el?.parentElement;
    if (!el || !card || !box) return;
    // Batch all layout reads before any style writes so hovering doesn't force two synchronous layouts per frame.
    const boxW = box.clientWidth,
      boxH = box.clientHeight;
    let w = el.offsetWidth,
      h = el.offsetHeight;
    // What is pulled stands between the price and the hand: the words go to the other side of the line, or left of the last candles.
    const below = card.is === 'drag' && card.y > stage.yAt(stage.now),
      room = card.is === 'drag' && (below ? card.y + h + 44 < boxH : card.y - h - 14 > 4);
    if (card.is === 'point') {
      // Keep the candle clear. The shortest route into the actions is sideways.
      const right = stage.plotWidth - card.x,
        left = card.x;
      const space = Math.max(left, right) - 22;
      const hasActions = !!el.querySelector('.pointActions');
      const nextMax = Math.max(0, space) + 'px';
      const nextVis = space < 140 ? 'hidden' : '';
      const shrunk = w > space && el.style.maxWidth !== nextMax;
      if (el.style.maxWidth !== nextMax) el.style.maxWidth = nextMax;
      if (el.style.visibility !== nextVis) el.style.visibility = nextVis;
      if (shrunk) {
        w = el.offsetWidth;
        h = el.offsetHeight;
      }
      const x = right >= w + 22 || right >= left ? card.x + 18 : card.x - w - 18;
      const y = card.y - h + (hasActions ? 32 : -14);
      el.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(Math.max(4, Math.min(boxH - h - 28, y))) + 'px)';
      return;
    }
    const x = card.is === 'drag' ? card.x - w - (room ? 14 : 150) : card.x + 18 + w > boxW - 90 ? card.x - w - 18 : card.x + 18;
    const y =
      card.is === 'drag'
        ? room
          ? below
            ? card.y + 14
            : card.y - h - 14
          : card.y - h / 2
        : card.y - h - 14 < 4
          ? card.y + 16
          : card.y - h - 14;
    el.style.transform = `translate(${Math.round(Math.max(4, x))}px,${Math.round(Math.max(4, Math.min(boxH - h - 28, y)))}px)`;
  });
  if (!card) return null;
  if (card.is === 'point') return <PointCard at={ref} card={card} m={m} stage={stage} />;
  if (card.is === 'drag') return <DragCard at={ref} card={card} m={m} />;
  return (
    <div className="atPointer" ref={ref}>
      {card.fills.slice(0, 4).map((f) => (
        <div className="pair" key={f.id}>
          <span>
            {f.side === 'buy' ? 'Bought' : 'Sold'} {units(f.size)}
          </span>
          <span>{price(f.price, m)}</span>
        </div>
      ))}
      {card.fills.length > 4 && <p className="quiet">and {card.fills.length - 4} more</p>}
      {card.fills[0] && (
        <p className="quiet">
          {day(card.fills[0].at)} {clock(card.fills[0].at)}
        </p>
      )}
    </div>
  );
}
type Of<K extends Card['is']> = Extract<Card, { is: K }>;
type Spot = { at: React.RefObject<HTMLDivElement | null> };
const signed = (v: Dec) => cash(v, true);
/** Point at any price, and the whole account answers. */
function PointCard({ card, m, at, stage }: { card: Of<'point'>; m: Market; stage: Stage } & Spot) {
  const plug = usePlug(),
    account = useFeed(plug.account),
    positions = useFeed(plug.positions),
    orders = val(useFeed(plug.orders)) ?? [],
    q = val(plug.quote(m.id).read());
  const mine = val(positions)?.find((p) => p.market === m.id),
    a = val(account),
    now = q?.mark;
  const away = now ? div(sub(card.price, now), now, 'half-up') : null;
  const live = account.is === 'known' && positions.is === 'known' && !!mine && !!a;
  const r = live ? plug.whatIf({ [m.id]: card.price }) : null,
    here = r?.positions.find((p) => p.market === m.id);
  const change = r && r.equity !== null ? (r.change ?? null) : null;
  const fills = now ? onTheWay(orders, m.id, now, card.price) : [];
  const fired = here?.ends ?? null,
    worth = here && atThat(here);
  const room = mine?.liquidation && !fired ? div(abs(sub(card.price, mine.liquidation)), card.price, 'half-up') : null;
  const roomy = stage.wide >= 460;
  return (
    <div className={'atPointer' + (roomy ? '' : ' tight')} ref={at}>
      <div className="first" style={live ? undefined : { margin: 0 }}>
        <b>{price(card.price, m)}</b>
        {away && <span className={tone(away)}>{pct(away)}</span>}
      </div>
      {r && (
        <>
          {roomy && change && <Curve stage={stage} m={m} at={card.price} equity={r.equity} pos={mine} />}
          <div className="worth">
            <b>{cash(r.equity)}</b>
            {change && <span className={tone(change)}>{signed(change)}</span>}
          </div>
          <div className="pair">
            <span>
              {m.base} {mine!.side}
            </span>
            <span className={tone(worth)}>{worth ? makes(worth) : 'Unknown'}</span>
          </div>
          {room && (
            <div className="pair">
              <span>To liquidation</span>
              <span className={cmp(room, '0.03') < 0 ? 'neg' : ''}>{pct(room, 1, false)}</span>
            </div>
          )}
          {fired && (
            <p className={fired === 'target' ? 'pos' : 'warn'}>
              {fired === 'liquidation'
                ? 'Liquidated on the way, at ' +
                  price(here!.price ?? mine!.liquidation, m) +
                  '. This is the least it costs' +
                  (r.worst ? ', at worst ' + makes(r.worst) : '') +
                  '.'
                : 'Your ' + fired + ' closes it on the way, at ' + price(fired === 'stop' ? mine!.stop?.trigger : mine!.target?.trigger, m)}
            </p>
          )}
          {r.unsure && <p className="warn">A liquidation on the way can’t be ruled out.</p>}
          {fills.length > 0 && (
            <p>
              {fills.length === 1
                ? (fills[0]!.side === 'buy' ? 'Your buy' : 'Your sell') + ' at ' + price(fills[0]!.price, m) + ' fills on the way'
                : fills.length + ' of your orders fill on the way'}
            </p>
          )}
          {fired !== 'liquidation' && <PointActions row={mine!} price={card.price} waiting={growing(fills, mine!)} />}
        </>
      )}
      {!mine && positions.is === 'known' && roomy && away && now && <Untaken m={m} at={card.price} now={now} away={away} />}
    </div>
  );
}
/** Without a position the price still answers: what the order in the ticket would make of it, and how often the market goes that far. */
function Untaken({ m, at, now, away }: { m: Market; at: Dec; now: Dec; away: Dec }) {
  const held = val(useFeed(useHands().held)),
    [within] = useHorizon(),
    daily = useDaily(m, within);
  const plan = held?.draft.market === m.id && held.preview.size ? held : null,
    long = plan?.draft.side === 'long',
    size = plan?.preview.size;
  const ends = (p: Dec | undefined, kind: 'stop' | 'target') =>
    !!p && p !== 'none' && (cmp(at, p) === 0 || cmp(at, p) < 0 === (long === (kind === 'stop')));
  const orders = plan?.draft.do === 'ladder' ? plan.draft.count : 1,
    from = (plan?.draft.do === 'open' ? plan.draft.when : null) ?? (plan && entryOf(plan)) ?? now,
    liquidation = plan?.preview.liquidation.after;
  // Without a stop that comes first, the exchange ends the trade there: farther away it makes no more.
  const gone = !!liquidation && plan?.draft.stop === 'none' && (long ? cmp(at, liquidation) <= 0 : cmp(at, liquidation) >= 0);
  const end = plan ? (ends(plan.draft.stop, 'stop') ? 'stop' : ends(plan.draft.target, 'target') ? 'target' : null) : null;
  const result =
    !plan || !size
      ? null
      : gone
        ? madeAt(plan, from, liquidation)
        : end === 'stop'
          ? plan.preview.ifStop
          : end === 'target'
            ? winsAt(plan.preview)
            : madeAt(plan, from, at);
  const far = Math.abs(Number(away)),
    way = cmp(at, now) < 0 ? ('down' as const) : ('up' as const),
    n = daily && far >= 0.002 ? reached(daily, within, way, far, Date.now()) : null;
  return (
    <>
      {result && size && (
        <>
          <div className="worth">
            <b className={tone(result)}>{makes(result)}</b>
            <span>{gone ? 'or more, liquidated at ' + price(liquidation, m) : end ? 'at its ' + end : 'before fees'}</span>
          </div>
          <div className="pair">
            <span>
              The {long ? 'long' : 'short'} in your ticket{orders > 1 && ', all ' + orders + ' filled'}
            </span>
            <span>
              {units(size)} {m.base}
            </span>
          </div>
        </>
      )}
      {n && n.of > 0 && <p>{noiseWords(m.base, within, way, n)}.</p>}
    </>
  );
}
/** What the account is worth over all prices on the screen: flat where a stop or a target has ended the trade. */
function Curve({ stage, m, at, equity, pos }: { stage: Stage; m: Market; at: Dec; equity: Dec | null; pos?: Position }) {
  const plug = usePlug(),
    positions = useFeed(plug.positions),
    range = stage.shows();
  const key = range.map((v) => v.toPrecision(4)).join() + '|' + Math.floor(Date.now() / 1500) + '|' + positions.is;
  const worth = (v: Dec) => {
    const e = plug.whatIf({ [m.id]: v }).equity;
    return e == null ? NaN : toPixel(e);
  };
  const draw = () => {
    const [lo, hi] = range as [number, number];
    // Account equity vs one market price is piecewise linear with kinks at stop/target/liquidation/mark:
    // combine 13 grid points with those exact levels instead of 33 uniform whatIf calls.
    const samples: number[] = [];
    for (let i = 0; i <= 12; i++) samples.push(lo + ((hi - lo) * i) / 12);
    const mark = val(plug.quote(m.id).read())?.mark;
    for (const level of [mark, pos?.stop?.trigger, pos?.target?.trigger, pos?.liquidation]) {
      const n = level ? Number(level) : NaN;
      if (Number.isFinite(n) && n > lo && n < hi) samples.push(n);
    }
    samples.sort((a, b) => a - b);
    const seen = new Set<string>();
    const pts: (readonly [number, number])[] = [];
    for (const s of samples) {
      const v = stage.exact(s);
      if (seen.has(v)) continue;
      seen.add(v);
      pts.push([Number(v), worth(v)] as const);
    }
    const ys = pts.map((p) => p[1]),
      a = Math.min(...ys),
      b = Math.max(...ys),
      account = val(plug.account.read()),
      own = account && wholeOf(account).equity,
      now = own == null ? a : toPixel(own);
    return { d: (v: number) => ((v - lo) / (hi - lo)) * 200, y: (e: number) => (b === a ? 18 : 33 - ((e - a) / (b - a)) * 30), pts, now };
  };
  // `key` stands for the range and the moment: worked out every second and a half, not at every move.
  const kept = useRef<{ key: string; line: ReturnType<typeof draw> } | null>(null);
  if (kept.current?.key !== key) kept.current = { key, line: draw() };
  const { line } = kept.current;
  const x = line.d(Number(at)),
    y = line.y(equity == null ? NaN : toPixel(equity)),
    zero = line.y(line.now),
    up = y <= zero;
  const path = line.pts.map(([p, e], i) => (i ? 'L' : 'M') + line.d(p).toFixed(1) + ' ' + line.y(e).toFixed(1)).join(''),
    fill = useId();
  return (
    <svg className="curve" viewBox="0 0 200 36" preserveAspectRatio="none" aria-hidden style={{ color: up ? 'var(--up)' : 'var(--down)' }}>
      <defs>
        <clipPath id={fill}>
          <rect
            x={Math.min(x, line.d(toPixel(val(plug.quote(m.id).read())?.mark ?? at)))}
            y="0"
            width={Math.max(1, Math.abs(x - line.d(toPixel(val(plug.quote(m.id).read())?.mark ?? at))))}
            height="36"
          />
        </clipPath>
      </defs>
      <path d={'M0 ' + zero + 'H200'} stroke="var(--edge)" vectorEffect="non-scaling-stroke" />
      <path d={path + `L200 ${zero}L0 ${zero}Z`} fill="currentColor" opacity=".17" clipPath={`url(#${fill})`} />
      <path d={path} fill="none" stroke="var(--control)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        clipPath={`url(#${fill})`}
      />
      <path d={`M${x} ${y}h.001`} stroke="var(--fg)" strokeWidth="6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
/** What a stop, a target or an order would mean at the price it is dragged to. */
function DragCard({ card, m, at }: { card: Of<'drag'>; m: Market } & Spot) {
  const plug = usePlug(),
    held = val(useFeed(useHands().held)),
    [within] = useHorizon(),
    daily = useDaily(m, within);
  const q = val(useFeed(useMemo(() => plug.quote(m.id), [plug, m.id]))),
    mine = val(useFeed(plug.positions))?.find((p) => p.market === m.id);
  const drafted = card.mark.kind.startsWith('draft'),
    plan = drafted && held?.draft.market === m.id ? held : null;
  const preview = plan ? plan.preview : card.draft ? plug.preview(card.draft) : null;
  const no = preview?.problems.find((p) => p.weight === 'stops')?.words,
    refused = no && dollars(no);
  const away = q?.mark ? div(sub(card.price, q.mark), q.mark, 'half-up') : null;
  const stands = card.still && !drafted ? (card.as === 'stop' ? mine?.stop : mine?.target) : null;
  const result = stands ? atExit(stands) : card.as === 'stop' ? atStop(preview) : card.as === 'target' ? winsAt(preview) : null;
  const fromNow = card.as !== 'price' && (stands ? stands.ahead !== undefined : aheadAt(preview, card.as) !== null);
  const parts = stands ? several(mine, card.as === 'stop' ? 'stop' : 'target') : 0;
  const kept = result && cmp(result, '0') >= 0,
    win = stands ? atExit(mine?.target) : atTarget(preview),
    lose = stands ? atExit(mine?.stop) : atStop(preview),
    r = win && lose && cmp(lose, '0') < 0 ? timesRisk(win, lose) : null;
  const before = !card.still && card.as === 'stop' && !drafted && card.mark.kind === 'stop' ? atExit(mine?.stop) : null;
  const more = before && result ? sub(before, result) : null;
  const side = plan ? plan.draft.side : mine?.side;
  const from = (plan && entryOf(plan)) ?? q?.mark;
  const way = side === 'short' ? 'up' : 'down';
  const far = from && card.as === 'stop' ? Math.abs(toPixel(card.price) / Number(from) - 1) : 0;
  const n = card.as === 'stop' && daily && far > 0 ? reached(daily, within, way, far, Date.now()) : null;
  const name = card.mark.kind === 'entry' ? (card.as === 'stop' ? 'New stop' : 'New target') : card.mark.name;
  return (
    <div className="atPointer wide" ref={at} role="status">
      <div className="first">
        <span>{name}</span>
        <b>{price(card.price, m)}</b>
      </div>
      {refused ? (
        <p className="warn">{refused}</p>
      ) : (
        <>
          {result != null && (
            <div className="worth">
              <b className={tone(result)}>{makes(result)}</b>
              <span>
                {kept && card.as === 'stop'
                  ? 'kept at least'
                  : (card.as === 'stop' ? 'lost' : 'won') +
                    (parts ? ' at ' + (parts === 2 ? 'both ' : 'all ' + parts + ' ') + card.as + 's' : ' if it fires') +
                    (fromNow ? ', from now' : '')}
              </span>
            </div>
          )}
          <div className="pair">
            <span>From the price now</span>
            <span>{away ? pct(away) : 'Unknown'}</span>
          </div>
          {r && (
            <div className="pair">
              <span>Reward/risk</span>
              <span>{Number(r).toFixed(2)}R</span>
            </div>
          )}
          {more && cmp(more, '0') !== 0 && (
            <div className="pair">
              <span>Against now</span>
              <span className={cmp(more, '0') > 0 ? 'neg' : 'pos'}>
                {cmp(more, '0') > 0 ? cash(more) + ' more at risk' : cash(abs(more)) + ' less at risk'}
              </span>
            </div>
          )}
          {card.as === 'price' && preview?.value && (
            <div className="pair">
              <span>{plan?.draft.do === 'ladder' ? 'Value of all ' + plan.draft.count : 'Order value'}</span>
              <span>{cash(preview.value)}</span>
            </div>
          )}
          {n && n.of > 0 && <p>{noiseWords(m.base, within, way, n)}.</p>}
        </>
      )}
      {(!card.still || card.mark.drag) && (
        <p className="quiet">
          {card.still
            ? card.as === 'stop' && parts
              ? 'Drag to move it: it takes the place of the others'
              : drafted
                ? 'Not placed yet. Drag to move it'
                : 'Drag to move it'
            : (card.mark.kind === 'alert' || card.mark.kind === 'wait'
                ? 'Let go to set it here'
                : refused && !drafted
                  ? 'Let go and it stays where it was'
                  : drafted
                    ? 'Let go to keep it in the order'
                    : 'Let go to review') + ' · Esc puts it back'}
        </p>
      )}
    </div>
  );
}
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

// ---------------------------------------------------------------- at a price, on a drawing

function AtPrice({
  x,
  y,
  price: p,
  mark,
  drawing,
  m,
  stage,
  close,
}: {
  x: number;
  y: number;
  price: Dec;
  mark: Mark | null;
  drawing: Drawing | null;
  m: Market;
  stage: Stage;
  close: () => void;
}) {
  const plug = usePlug(),
    hands = useHands(),
    shell = useShell(),
    ref = useRef<HTMLDivElement>(null),
    alerts = plug.daily?.alerts,
    [within, choose] = useHorizon();
  const look = alerts?.look({ market: m.id, price: p }),
    q = val(plug.quote(m.id).read())?.mark,
    below = q ? cmp(p, q) < 0 : true;
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showPopover();
    const room = roomOf(el.ownerDocument.defaultView!);
    el.style.left = Math.min(x, room.w - el.offsetWidth - 6) + 'px';
    el.style.top = Math.min(y, room.h - el.offsetHeight - 6) + 'px';
    el.focus({ preventScroll: true });
  }, [x, y]);
  const walk = (e: { key: string; preventDefault(): void }) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const all = [...ref.current!.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')],
      i = all.indexOf(ref.current!.ownerDocument.activeElement as HTMLElement);
    all[(i < 0 && by < 0 ? all.length - 1 : i + by + all.length) % all.length]?.focus();
  };
  const go = (f: () => void) => () => {
    close();
    f();
  };
  const draw = (f: () => void) =>
    go(() => {
      f();
      stage.focus();
    });
  return (
    <div
      ref={ref}
      popover="auto"
      tabIndex={-1}
      className="floating pop here"
      role="menu"
      aria-label={'At ' + price(p, m)}
      onKeyDown={walk}
      onToggle={(e) => {
        if (e.newState === 'closed') close();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <h4>
        {m.base} at {price(p, m)}
      </h4>
      {below ? (
        <>
          <button role="menuitem" type="button" onClick={go(() => hands.press(m.id, p, 'long'))}>
            <Icon name="up" size={13} />
            Buy limit here
          </button>
          <button role="menuitem" type="button" onClick={go(() => hands.press(m.id, p, 'short'))}>
            <Icon name="down" size={13} />
            Sell limit here
          </button>
        </>
      ) : (
        <>
          <button role="menuitem" type="button" onClick={go(() => hands.press(m.id, p, 'short'))}>
            <Icon name="down" size={13} />
            Sell limit here
          </button>
          <button role="menuitem" type="button" onClick={go(() => hands.press(m.id, p, 'long'))}>
            <Icon name="up" size={13} />
            Buy limit here
          </button>
        </>
      )}
      {alerts && (
        <button
          role="menuitem"
          type="button"
          disabled={!!look?.problem}
          title={look?.problem ?? undefined}
          onClick={go(
            () =>
              void alerts.make({ market: m.id, price: p }).then((a) => {
                if ('refused' in a) shell.tell(a.words);
              }),
          )}
        >
          <Icon name="clock" size={13} />
          Alert me here<small>{look?.away ? pct(look.away, 1, false) : ''}</small>
        </button>
      )}
      {plug.waits && hands.find && (
        <button
          role="menuitem"
          type="button"
          onClick={go(() => hands.find!('if ' + m.base.toLowerCase() + ' closes the hour ' + (below ? 'below ' : 'above ') + p + ', '))}
        >
          <Icon name="clock" size={13} />
          When the hour closes {below ? 'below' : 'above'}…
        </button>
      )}
      <button role="menuitem" type="button" onClick={draw(() => stage.level(p))}>
        <Glyph d="M3 12h18M8 12h.01" size={13} />
        Draw a level
      </button>
      <button
        role="menuitem"
        type="button"
        onClick={go(
          () =>
            void navigator.clipboard?.writeText(p).then(
              () => shell.tell('Copied ' + price(p, m)),
              () => shell.tell('Your browser didn’t allow copying.'),
            ),
        )}
      >
        <Icon name="list" size={13} />
        Copy price
      </button>
      {mark && mark.kind !== 'last' && (
        <>
          <hr />
          <button role="menuitem" type="button" onClick={go(() => stage.press(mark))}>
            <Icon name="edit" size={13} />
            {mark.name} {price(mark.value, m)}
          </button>
        </>
      )}
      {drawing && (
        <>
          <hr />
          <button role="menuitem" type="button" onClick={draw(() => stage.copy(drawing.id))}>
            Copy the drawing
          </button>
          <button role="menuitem" type="button" onClick={draw(() => stage.drop(drawing.id))}>
            Remove the drawing
          </button>
        </>
      )}
      <hr />
      <div className="setting">
        <span>Typical move</span>
        <span className="spans">
          {(['4h', '1d', '1w'] as const).map((v) => (
            <button type="button" key={v} className={v === within ? 'on' : ''} aria-pressed={v === within} onClick={() => choose(v)}>
              {label(v)}
            </button>
          ))}
        </span>
      </div>
    </div>
  );
}
function Picked({ stage, drawings, write }: { stage: Stage; drawings: readonly Drawing[]; write: (d: Drawing) => void }) {
  const id = useSlot(stage.picked),
    d = drawings.find((x) => x.id === id);
  if (!d) return null;
  return (
    <div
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
            className={(d.ink ?? 'pale') === i ? 'on' : ''}
            style={{ color: plotInk[i] }}
            onClick={() => stage.alter(d.id, { ink: i })}
          />
        ))}
      </span>
      {(d.shape === 'text' || d.shape === 'level') && <Tool name="edit" size={12} label="Words" click={() => write(d)} />}
      <Tool name="plus" size={12} label="Copy" click={() => stage.copy(d.id)} />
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

/** The interval on which a trade is some thirty to ninety candles long. */
const fitting = (t: Trade): Interval =>
  ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d'].find((iv) => (t.closedAt - t.openedAt) / lasts(iv) <= 90) ?? '1w';
/** Anything on the desk may ask for a replay; the chart that shows the market plays it. */
export const replay = new Slot<Trade | null>(null);
function Replays({ m, play }: { m: Market; play: (t: Trade) => void }) {
  const plug = usePlug(),
    asked = useSlot(replay),
    list = useTrades().filter((t) => t.market === m.id);
  useEffect(() => {
    if (asked?.market === m.id) {
      replay.set(null);
      play(asked);
    }
  }, [asked, m.id, play]);
  void plug;
  if (!list.length) return null;
  return (
    <Drop say="Play back a trade" face={<Icon name="history" size={14} />}>
      {(close) => (
        <>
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
    </Drop>
  );
}
const nothing = { read: () => EMPTY, watch: () => () => {} },
  EMPTY = { is: 'known' as const, value: [] as readonly Trade[], at: 0 };
const useTrades = () => val(useFeed(usePlug().trades ?? nothing)) ?? [];
function Replay({ trade: t, stage, m, close }: { trade: Trade; stage: Stage; m: Market; close: () => void }) {
  const plug = usePlug(),
    [at, go] = useState(0),
    [runs, run] = useState(true),
    long = t.side === 'long';
  const lead = (t.closedAt - t.openedAt) * 0.12 + lasts(fitting(t)) * 4,
    from = t.openedAt - lead,
    to = t.closedAt + lead * 0.5,
    now: Time = from + (to - from) * at;
  const marks = useMemo(() => {
    const own = (val(plug.fills.read()) ?? []).filter(
      (f) => f.market === t.market && f.at >= t.openedAt - 1000 && f.at <= t.closedAt + 1000,
    );
    return own.length
      ? own.map((f) => ({ t: f.at, p: toPixel(f.price), side: f.side }))
      : [
          { t: t.openedAt, p: Number(t.entry), side: long ? ('buy' as const) : ('sell' as const) },
          { t: t.closedAt, p: Number(t.exit), side: long ? ('sell' as const) : ('buy' as const) },
        ];
  }, [plug, t, long]);
  useEffect(() => {
    if (!runs) return;
    let id = 0,
      last = performance.now();
    const step = (n: number) => {
      const by = (n - last) / 6500;
      last = n;
      go((v) => Math.min(1, v + by));
      id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [runs]);
  useEffect(() => {
    if (at >= 1) run(false);
  }, [at]);
  const n = useSlot(stage.state);
  // The trade that is played never changes while it plays; only its moment does.
  const show = useEffectEvent(() => {
    stage.play({ until: now, marks, trade: { from: t.openedAt, to: t.closedAt, entry: Number(t.entry), long } }, { from, to });
  });
  useEffect(() => show(), [stage, now, n]);
  useEffect(() => () => stage.play(null), [stage]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [close]);
  const c = stage.candles.findLast((c) => c.t <= now && c.c === c.c),
    open = now >= t.openedAt && now < t.closedAt,
    move = c && open ? (c.c / Number(t.entry) - 1) * (long ? 1 : -1) : null;
  return (
    <div className="replay" role="group" aria-label="Trade played back">
      <span>
        {m.base} {t.side} {units(t.size)}
      </span>
      <span className="muted">
        {day(now)} {clock(now)}
      </span>
      {now >= t.closedAt ? (
        <b className={tone(t.result)}>{signed(t.result)}</b>
      ) : (
        <b className={tone(move)}>{move === null ? '' : pct(move)}</b>
      )}
      {now >= t.closedAt && (
        <span className="muted">{t.ended === 'by hand' ? 'closed by hand' : t.ended === 'unknown' ? 'closed' : 'by ' + t.ended}</span>
      )}
      <input
        type="range"
        aria-label="Moment"
        min={0}
        max={1000}
        value={Math.round(at * 1000)}
        onKeyDown={(e) => {
          // Home on the first frame leaves the range at zero and fires no change event. It still means to stop there.
          if (e.key !== 'Home' && e.key !== 'End') return;
          e.preventDefault();
          run(false);
          go(e.key === 'Home' ? 0 : 1);
        }}
        onChange={(e) => {
          run(false);
          go(+e.target.value / 1000);
        }}
      />
      <button
        type="button"
        className="tool"
        aria-label={runs ? 'Pause' : 'Play'}
        onClick={() => {
          if (at >= 1) go(0);
          run(!runs);
        }}
      >
        <Glyph size={13} d={runs ? 'M8 5v14M16 5v14' : 'M7 4l12 8-12 8z'} />
      </button>
      <Tool name="close" size={12} label="Back to chart" click={close} />
    </div>
  );
}
