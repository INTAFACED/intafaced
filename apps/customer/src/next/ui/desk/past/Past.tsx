/** The desk of a past moment, and the bar that moves it. It comes in one file once somebody presses a candle. */
import { useEffect, useEffectEvent, useMemo, type ReactNode } from 'react';
import { clockTime, dayHeading } from '../../../base/shared';
import type { MarketId, Plug, Step } from '../../../plug.ts';
import { cash, Icon, tone } from '../core';
import { Glyph } from '../chart/Chart';
import { lasts, madeOf, type Interval } from '../chart/steps.ts';
import { backToNow, PastContext, type FromHere, type PastShown } from './now.ts';
import { SPEEDS, usePastDesk, useRealTrade, useRun } from './run.ts';
import './past.css';

const STEPS: readonly Step[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
/** What one step can be: a day is too far on a chart of minutes, and a chart of weeks steps by weeks. */
const stepsOf = (iv: Interval): readonly Step[] => [
  ...STEPS.filter((one) => one !== '1d' || lasts(iv) >= lasts('1h')),
  ...(madeOf(iv) === '1w' ? (['1w'] as const) : []),
];

export function Past({ real, from, children }: { real: Plug; from: FromHere; children: (plug: Plug, market: MarketId) => ReactNode }) {
  const desk = usePastDesk(real, from),
    now = useMemo<PastShown>(() => ({ desk, real, from, Bar }), [desk, real, from]);
  return (
    <PastContext.Provider value={now}>
      <div className="pastDesk">{children(desk.plug, from.market)}</div>
    </PastContext.Provider>
  );
}

/** In place of the names of the desks: which moment this is, the ways to move it, what the practice made, and the one press back. */
function Bar({ now: { desk, real, from } }: { now: PastShown }) {
  const { tape, account } = desk,
    { runs, run, once, speed, pace, step, stepTo, words } = useRun(desk, from),
    trade = useRealTrade(real);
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
      once();
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });
  useEffect(() => {
    const hear = (e: KeyboardEvent): void => key(e);
    window.addEventListener('keydown', hear, true);
    return () => window.removeEventListener('keydown', hear, true);
  }, []);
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
        <button type="button" className="tool" aria-label="One candle on" title="Shift →" disabled={tape.over} onClick={once}>
          <Glyph size={13} d="M5 4l10 8-10 8zM19 5v14" />
        </button>
        <select aria-label="How far one step goes" value={step} onChange={(e) => stepTo(e.target.value as Step)}>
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
        {words}
      </span>
      {trade && (
        <button type="button" className="realTrade" title="Back to now" onClick={backToNow}>
          {trade}
        </button>
      )}
    </div>
  );
}
