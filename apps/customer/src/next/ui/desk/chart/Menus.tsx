/** The chart's two largest menus, and its cards. The desk stands without them and fetches them right after (`Menus` in `Chart.tsx`), so no press waits. */
import { createElement, useLayoutEffect, useRef, useState } from 'react';
import { cmp } from '../../../base/dec';
import { roomOf } from '../../../base/size';
import { atTradingView, TRADINGVIEW } from '../../../base/tradingview';
import type { Dec, Market } from '../../../plug';
import { later } from '../../columns/later';
import { Icon, pct, price, Tool, useFeed, usePlug, useShell, val } from '../core';
import { useHands } from '../parts';
import { useHorizon } from './Band';
import { type ChartChoice, Glyph, label, PROFILES } from './Chart';
import { type Drawing, kindOf, SHAPES } from './drawings';
import type { Mark } from './marks';
import { isFormula, OwnLines, TYPED, useOwnLines } from './OwnLine';
import { pressed } from './chart-sets';
import type { SetsProps } from './Sets';
import type { Stage } from './stage';
import { replayFrom } from '../past/now.ts';
import { INKS, STUDIES } from './own-studies';

export { Beside } from './Cards';
export { DrawMenu, IntervalList, StudySettings, StyleList } from './Drops';

const Sets = later<SetsProps>(() => import('./Sets.tsx').then((it) => it.Sets));
/** Comes with the first opening of the list, which doesn't wait for it. */
function MySets(props: SetsProps) {
  const { is } = Sets.useWay(true);
  return is ? createElement(is, props) : null;
}
let made = 0;
const VWAP = SHAPES.find((s) => s.shape === 'vwap')!;
const TRADED = (['screen', 'days', 'sessions'] as const).map((how) => ({ how, name: PROFILES[how] }));
export interface ListProps {
  chosen: ChartChoice;
  set: (p: Partial<ChartChoice>) => void;
  m: Market;
  /** The next press on a candle starts a VWAP there. */
  since: () => void;
  find: string;
  type: (word: string) => void;
  lit: number;
  light: (at: number) => void;
}
/** What stands under the button “Indicators”. The button keeps what was typed (`find`, `lit`), also while this is shut. */
export function IndicatorList({ chosen, set, m, since, find, type, lit, light }: ListProps) {
  const markets = val(useFeed(usePlug().markets)) ?? [];
  const word = find.trim().toLowerCase();
  const list = STUDIES.filter((s) => (s.name + ' ' + s.short + ' ' + (s.also ?? '')).toLowerCase().includes(word));
  const own = useOwnLines(word),
    put = (studies: ChartChoice['studies']) => set({ studies });
  const traded = TRADED.filter(({ name }) =>
      (name + ' volume profile poc point of control value area vpvr vpsv session asia london new york tokyo day')
        .toLowerCase()
        .includes(word),
    ),
    profile = (how: (typeof TRADED)[number]['how']) => set({ profile: chosen.profile === how ? undefined : how });
  const starts = 'vwap from a candle anchored avwap volume weighted average price'.includes(word);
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
  const [onPrice, below] = (['price', 'lane'] as const).map((on) =>
    list.filter((s) => s.on === on).map((s) => ({ id: s.id as string, do: () => add(s) })),
  ) as [{ id: string; do: () => void }[], { id: string; do: () => void }[]];
  const hits = [
      ...(word ? own.map((one) => ({ id: one.id, do: () => put(pressed(one, chosen.studies)) })) : []),
      ...onPrice,
      ...(starts ? [{ id: 'since', do: since }] : []),
      ...traded.map(({ how }) => ({ id: 'traded-' + how, do: () => profile(how) })),
      ...below,
    ].concat(others.map((x) => ({ id: x.id, do: () => against(x.id) }))),
    at = Math.min(lit, hits.length - 1),
    writes = !hits.length && isFormula(word);
  const lamp = (id: string) => (word && hits[at]?.id === id ? ' lit' : '');
  return (
    <>
      <div className="field">
        <Icon name="search" size={12} />
        <input
          data-start
          // Whoever opened it before its files came types on in it all the same.
          autoFocus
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
          form={TYPED}
          aria-activedescendant={word && hits[at] ? 'hit-' + hits[at]!.id : undefined}
        />
      </div>
      {!word && <MySets studies={chosen.studies} put={put} />}
      {(!word || own.length > 0 || writes) && (
        <OwnLines lines={own} studies={chosen.studies} put={put} find={find.trim()} lit={(word && hits[at]?.id) || null} />
      )}
      {(['price', 'lane'] as const).map((on) => {
        const those = list.filter((s) => s.on === on);
        return (
          (those.length > 0 || (on === 'price' && (starts || traded.length > 0))) && (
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
              {on === 'price' && starts && (
                <div className="line">
                  <button type="button" id="hit-since" className={lamp('since').trim()} onClick={since}>
                    {VWAP.name}
                    <small>Press one</small>
                  </button>
                </div>
              )}
              {on === 'price' &&
                traded.map(({ how, name }) => (
                  <div className="line" key={how}>
                    <button
                      type="button"
                      id={'hit-traded-' + how}
                      aria-pressed={chosen.profile === how}
                      className={(chosen.profile === how ? 'on' : '') + lamp('traded-' + how)}
                      onClick={() => profile(how)}
                    >
                      Volume profile
                      <small>{name}</small>
                    </button>
                  </div>
                ))}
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
      {!hits.length && !writes && <p className="pad muted">No matches.</p>}
    </>
  );
}

const NOT_READ = { is: 'loading' } as const;
export interface AtPriceProps {
  x: number;
  y: number;
  price: Dec;
  mark: Mark | null;
  drawing: Drawing | null;
  m: Market;
  stage: Stage;
  close: () => void;
}
/** At a price of the chart: an order, an alert, a level. */
export function AtPrice({ x, y, price: p, mark, drawing, m, stage, close }: AtPriceProps) {
  const plug = usePlug(),
    hands = useHands(),
    shell = useShell(),
    ref = useRef<HTMLDivElement>(null),
    /** Asked by its place: the pointer has left the chart for this menu by now. */
    [candle] = useState(() => stage.under(x)),
    alerts = plug.daily?.alerts,
    there = atTradingView(m.id, stage.interval),
    [within, choose] = useHorizon();
  const closed = stage.menuAt,
    look = alerts?.look({ market: m.id, price: p }),
    q = val(plug.quote(m.id).read())?.mark,
    below = q ? cmp(p, q) < 0 : true,
    breaks = !!q && m.kind === 'perp' && plug.mode !== 'watching' && val(plug.stopEntries?.read() ?? NOT_READ) === true;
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
      {breaks && (
        <button role="menuitem" type="button" onClick={go(() => hands.press(m.id, p, below ? 'short' : 'long', true))}>
          <Icon name={below ? 'down' : 'up'} size={13} />
          {below ? 'Sell' : 'Buy'} stop entry here
        </button>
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
      {plug.longAgo && m.kind === 'perp' && closed !== null && (
        <button role="menuitem" type="button" onClick={go(() => replayFrom({ market: m.id, iv: stage.interval, at: closed }))}>
          <Icon name="history" size={13} />
          Replay from this candle
        </button>
      )}
      {candle && (
        <button role="menuitem" type="button" onClick={draw(() => stage.since(candle))}>
          <Glyph d={VWAP.icon} size={13} />
          VWAP from this candle
        </button>
      )}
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
      {there && (
        <a role="menuitem" href={there} target="_blank" rel="noopener noreferrer" onClick={close}>
          <Glyph d="M8 16L18 6M9 6h9v9" size={13} />
          {TRADINGVIEW}
        </a>
      )}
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
          {kindOf(drawing) !== 'vwap' && (
            <button role="menuitem" type="button" onClick={draw(() => stage.copy(drawing.id))}>
              Copy the drawing
            </button>
          )}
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
