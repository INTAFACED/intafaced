/** The desk of a past moment, and the bar that moves it. It comes in one file once somebody presses a candle. */
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { clockTime, dayHeading } from '../../../base/shared';
import { useLive } from '../../../base/use-live.ts';
import type { MarketId, Plug, Step } from '../../../plug.ts';
import { cash, Icon, tone, Tool, useFeed, val } from '../core';
import { Glyph } from '../chart/Chart';
import { lasts, madeOf, type Interval } from '../chart/steps.ts';
import { backToNow, PastContext, type FromHere, type PastShown } from './now.ts';
import { createPastDesk, type PastDesk } from './past-plug.ts';
import './past.css';

const STEPS: readonly Step[] = ['1m', '5m', '15m', '1h', '4h', '1d'],
  /** Candles a second. */
  SPEEDS = [1, 3, 10, 30] as const;
/** What one step can be: a day is too far on a chart of minutes, and a chart of weeks steps by weeks. */
const stepsOf = (iv: Interval): readonly Step[] => [
  ...STEPS.filter((one) => one !== '1d' || lasts(iv) >= lasts('1h')),
  ...(madeOf(iv) === '1w' ? (['1w'] as const) : []),
];

/** One practice stands at a time. It waits as it was left while somebody looks at now, and never goes to another person. */
let stood: { readonly from: FromHere; readonly whose: string; readonly desk: PastDesk } | null = null;

export function Past({ real, from, children }: { real: Plug; from: FromHere; children: (plug: Plug, market: MarketId) => ReactNode }) {
  const who = useFeed(real.who),
    whose = 'value' in who ? `${who.value.as} ${who.value.name ?? ''}` : '',
    desk = useMemo(() => {
      if (stood?.from !== from || stood.whose !== whose)
        stood = { from, whose, desk: createPastDesk(real, real.longAgo!, from.market, madeOf(from.iv), from.at) };
      return stood.desk;
    }, [real, from, whose]),
    now = useMemo<PastShown>(() => ({ desk, real, from, Bar }), [desk, real, from]);
  return (
    <PastContext.Provider value={now}>
      <div className="pastDesk">{children(desk.plug, from.market)}</div>
    </PastContext.Provider>
  );
}

/** In place of the names of the desks: which moment this is, the ways to move it, what the practice made, and the one press back. */
function Bar({ now: { desk, real, from } }: { now: PastShown }) {
  const turn = useSyncExternalStore(desk.watch, desk.turn);
  const { tape, account } = desk,
    [runs, run] = useState(false),
    [speed, pace] = useState<number>(SPEEDS[0]),
    [step, size] = useState<Step>(madeOf(from.iv)),
    [words, say] = useState(''),
    /** One step was asked for whose candles are still on their way. */
    [owes, owe] = useState(false),
    wished = useRef(step);
  const on = useEffectEvent((): void => {
    const went = desk.on(step);
    owe(!went && !tape.over && !runs);
    say(went || tape.over ? '' : 'Reading the candles…');
    if (!went && tape.over) run(false);
  });
  useEffect(() => {
    if (owes) on();
  }, [owes, turn]);
  useEffect(() => {
    if (!runs) return;
    const id = setInterval(on, 1000 / speed);
    return () => clearInterval(id);
  }, [runs, speed]);
  useEffect(() => {
    desk.hold = () => {
      run(false);
      owe(false);
    };
    return () => void (desk.hold = null);
  }, [desk]);
  const key = useEffectEvent((e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const at = e.target instanceof Element ? e.target : null;
    if (
      at?.closest('input,textarea,select,button,[contenteditable],dialog,[role=dialog],[role=menu]') ||
      document.querySelector('dialog[open]')
    )
      return;
    if (e.key === ' ' && !e.repeat) run(!runs);
    else if (e.key === 'ArrowRight' && e.shiftKey) {
      run(false);
      on();
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });
  useEffect(() => {
    const hear = (e: KeyboardEvent): void => key(e);
    window.addEventListener('keydown', hear, true);
    return () => window.removeEventListener('keydown', hear, true);
  }, []);
  const late = !tape.over && !tape.ready(from.market),
    said = account.said;
  return (
    <div className="pastBar" role="group" aria-label="Replay">
      <button type="button" className="back" onClick={backToNow}>
        <Icon name="back" size={13} />
        Back to now
      </button>
      <span className="when" role="timer">
        <i>Replay</i>
        <b>
          {dayHeading(tape.at, 'device')}, {clockTime(tape.at, 'device')}
        </b>
      </span>
      <span className="moves">
        <button
          type="button"
          className="tool"
          aria-label={runs ? 'Pause' : 'Play'}
          title="Space"
          disabled={tape.over}
          onClick={() => run(!runs)}
        >
          <Glyph size={13} d={runs ? 'M8 5v14M16 5v14' : 'M7 4l12 8-12 8z'} />
        </button>
        <button
          type="button"
          className="tool"
          aria-label="One candle on"
          title="Shift →"
          disabled={tape.over}
          onClick={() => {
            run(false);
            on();
          }}
        >
          <Glyph size={13} d="M5 4l10 8-10 8zM19 5v14" />
        </button>
        <select
          aria-label="How far one step goes"
          value={step}
          onChange={(e) => {
            const next = e.target.value as Step;
            // The exchange may take its time with the first choice while they make another.
            wished.current = next;
            void tape.by(next).then((fine) => {
              if (wished.current !== next) return;
              say(fine ? '' : `No ${next} candles from then`);
              if (fine) size(next);
            });
          }}
        >
          {stepsOf(from.iv).map((one) => (
            <option key={one} value={one}>
              {one === '1d' ? '1D' : one}
            </option>
          ))}
        </select>
        <select aria-label="Candles a second" value={speed} onChange={(e) => pace(Number(e.target.value))}>
          {SPEEDS.map((one) => (
            <option key={one} value={one}>
              {one}× speed
            </option>
          ))}
        </select>
      </span>
      <span className="result">
        Result <b className={tone(account.result)}>{cash(account.result, true)}</b>
        {desk.free && <i>before fees</i>}
      </span>
      <span className="muted grow" role="status">
        {tape.over
          ? 'This is the last closed candle'
          : words || (late ? 'Reading the candles…' : said && said.at > tape.at - 20 * lasts(step) ? said.words : '')}
      </span>
      <RealTrade real={real} />
    </div>
  );
}
/** Their real trade goes on meanwhile. Here stands that it is there and nothing it could tell of the price now; a press leads to it and its stop. */
function RealTrade({ real }: { real: Plug }) {
  const open = val(useLive(real.positions)) ?? [],
    one = open[0];
  if (!one) return null;
  return (
    <button type="button" className="realTrade" title="Back to now" onClick={backToNow}>
      {open.length > 1 ? `${open.length} real trades open` : `Real ${one.market.replace(/-PERP$/, '')} ${one.side} open`}
    </button>
  );
}
