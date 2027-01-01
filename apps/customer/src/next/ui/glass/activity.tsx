/**
 * Activity: what happened, and what it made. The weeks lie as glass days in the middle; what they came from and the best and worst of them
 * stand under them, and beside them the list, which always answers to what is picked.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { Trade } from '../../plug.ts';
import { useLive } from '../../base/use-live.ts';
import { tradeHistory } from '../../base/ended.ts';
import { isZero } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { ColIs, Face, Moved, Price, Sign, day, useKnown, useOpen, usePlug, type Col, useSomeRead } from '../columns/kit.tsx';
import { sinceWhen } from '../columns/rest.tsx';
import { Why } from '../columns/state.tsx';
import type { Page } from '../columns/trail.ts';
import { Extremes, Lead, Sources } from './activity-best.tsx';
import { Days, type Shown } from './activity-days.tsx';
import { List } from './activity-list.tsx';
import { NOTHING, RoomIs, beganAt, keyDay, longDay, monday, openLamp, plusDays, type Look, type Room } from './activity-look.ts';
import { Pane } from './pool.tsx';
import { SmallOf } from './small.tsx';
import { Stage, type RoomProps } from './stage.tsx';
import { dialogOver } from './stage-keys.ts';
import { useKept } from '../columns/kept.ts';
import './activity.css';

const HOME: Col = { lane: 'home', at: 0, pick: null, span: 1, rows: 26, next: null, from: null },
  OWN: ReadonlySet<string> = new Set(['activity', 'month']),
  WEEKS = 5,
  NO_PAST = { weeks: null, trades: null, untold: null, uncounted: undefined };

const NONE: readonly Trade[] = [];
export function ActivityRoom({ trail, back, shut }: RoomProps): JSX.Element {
  const plug = usePlug(),
    [look, set] = useState<Look>(NOTHING),
    [lamp] = useState(openLamp),
    put = useCallback((p: Partial<Look>) => set((l) => ({ ...l, ...p })), []),
    room = useMemo<Room>(() => ({ look, put, lamp }), [look, put, lamp]),
    [page, turn] = useState(0);
  // One reading for all of it. Each for itself, the headline had other fees than the days beside it.
  const now = useLive(plug.seen?.activity ?? NOT_YET),
    from = sinceWhen(now),
    { weeks: byWeek, trades, untold, uncounted } = 'value' in now ? now.value : NO_PAST,
    days = 'value' in now && !uncounted ? now.value.days : null,
    today = keyDay(Date.now()),
    last = trail.at(-1),
    over = !!last && !OWN.has(last.k);
  // Only a complete, current reading can say there has never been a trade, even when every day nets to zero.
  const history = tradeHistory(now),
    fresh = history === 'none' && !!days && days.every((d) => !d.missingFees && !d.pending && isZero(d.booked));
  const s = useKept<Shown & { list: readonly Trade[]; more: boolean; to: number }>([days, byWeek, trades, page, today, fresh], () => {
    const mon = monday(Date.now()),
      began = beganAt(days, trades),
      weeks = Math.round((mon - monday(began)) / 604_800_000) + 1,
      /** Never fewer than three weeks: one alone would be seven columns and no calendar. */ rows = fresh
        ? 3
        : Math.max(3, Math.min(WEEKS, weeks)),
      from = plusDays(mon, fresh ? 0 : -7 * (rows - 1 + page * WEEKS)),
      to = plusDays(from, rows * 7),
      seen = (days ?? []).filter((d) => d.at >= from && d.at < to),
      list = (trades ?? []).filter((t) => t.closedAt >= from && t.closedAt < to),
      by = new Map<string, Trade[]>();
    for (const t of [...list].sort((a, b) => a.closedAt - b.closedAt)) {
      const k = keyDay(t.closedAt);
      const bucket = by.get(k);
      if (bucket) bucket.push(t);
      else by.set(k, [t]);
    }
    return {
      from,
      to,
      rows,
      ahead: fresh,
      days: new Map(seen.map((d) => [keyDay(d.at), d])),
      trades: by,
      weeks: new Map((byWeek ?? []).map((w) => [keyDay(w.at), w])),
      list,
      more: !fresh && from > began,
    };
  });
  const all = useMemo(() => new Map((days ?? []).map((d) => [keyDay(d.at), d])), [days]),
    left = useMemo(() => (untold ?? []).filter((one) => one.at >= s.from && one.at < s.to), [untold, s.from, s.to]);
  // Escape goes back one step at a time: the open line, then the day or the coin, then the words.
  const box = useRef<HTMLDivElement>(null),
    looked = useRef(look);
  looked.current = look;
  useEffect(() => {
    if (over) return;
    const f = (e: KeyboardEvent): void => {
      const l = looked.current;
      if (e.key !== 'Escape' || e.defaultPrevented || dialogOver() || (e.target as HTMLElement | null)?.closest?.('.palette,.bar')) return;
      const part: Partial<Look> | null = l.open
        ? { open: null }
        : l.span || l.market
          ? { span: null, market: null }
          : l.text
            ? { text: '' }
            : null;
      if (part) {
        e.preventDefault();
        put(part);
      }
    };
    addEventListener('keydown', f, true);
    return () => removeEventListener('keydown', f, true);
  }, [over, put]);
  const shown = useMemo(() => [...s.days.values()], [s.days]),
    /** One day is no stretch of time: it goes by its own name. */
    one = shown.length === 1 ? longDay(shown[0]!.at) : null,
    name = one
      ? `Trades and fees ${/^(Today|Yesterday)$/.test(one) ? one.toLowerCase() : `on ${one}`}${from ? `, until ${from}` : ''}`
      : shown.length
        ? `Trades and fees, ${day(shown[0]!.at)} to ${page ? day(shown.at(-1)!.at) : (from ?? 'today')}`
        : s.more
          ? `Trades and fees, ${day(s.from)} to today`
          : 'Your trades and fees';
  return (
    <RoomIs.Provider value={room}>
      <ColIs.Provider value={HOME}>
        <div className={`activity${fresh ? ' fresh' : ''}`} ref={box}>
          <Lead history={history} read={!!days} days={shown} trades={s.trades} name={name} left={left} />
          <Days
            s={s}
            left={left}
            checking={history === 'checking'}
            why={uncounted ? <p className="words">{uncounted}</p> : days ? null : <Why what="Your days" of={[plug.seen?.activity]} />}
            turn={
              s.more || page ? (
                <span className="a-turn">
                  <button type="button" disabled={!s.more} aria-label="Earlier weeks" onClick={() => turn(page + 1)}>
                    <Sign of="go" />
                  </button>
                  <button type="button" disabled={!page} aria-label="Later weeks" onClick={() => turn(page - 1)}>
                    <Sign of="go" />
                  </button>
                </span>
              ) : null
            }
          />
          {fresh ? (
            <Begin />
          ) : (
            <div className="a-under">
              <Sources trades={s.list} days={shown} left={left} />
              <Extremes trades={s.list} left={left} />
            </div>
          )}
          <List days={all} trades={trades ?? NONE} seen={now} />
        </div>
      </ColIs.Provider>
      {over ? <Stage trail={trail} back={back} shut={shut} /> : null}
    </RoomIs.Provider>
  );
}

/** Before the first trade the room says what will stand here, and offers three ways to begin with what they cost this moment. */
function Begin(): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    paths = useKnown(plug.daily?.paths?.('1D')),
    three = useSomeRead(plug.daily?.assets)
      .filter((a) => a.own && ['BTC', 'ETH', 'SOL'].includes(a.symbol))
      .slice(0, 3),
    go = (page: Page) => () => open('', page);
  return (
    <Pane className="a-begin" label="How a day begins">
      <div>
        <h2>Every trade will stand on the day it ends</h2>
        <p>
          The glass of a day takes the colour of what it made. Its blocks are the trades, each as large as what it brought. Press a day and
          you see everything that led to it.
        </p>
      </div>
      <div className="a-three">
        {three.map((a) => (
          <button key={a.id} type="button" onClick={go({ k: 'coin', id: a.id })}>
            <header>
              <Face of={a.symbol} />
              <span className="name">{a.name ?? a.symbol}</span>
            </header>
            <strong>
              $<Price id={a.own!} />
            </strong>
            <small>
              <Moved id={a.own!} /> in a day
            </small>
            <SmallOf id={a.main} path={paths?.[a.id]} kind="tile" />
          </button>
        ))}
      </div>
      <div className="a-ways">
        <button type="button" className="bright" onClick={go({ k: 'markets' })}>
          See every market
        </button>
        <button type="button" onClick={go({ k: 'add' })}>
          Add money
        </button>
        <button type="button" onClick={go({ k: 'markets', buy: true })}>
          Buy a coin to own
        </button>
      </div>
    </Pane>
  );
}
