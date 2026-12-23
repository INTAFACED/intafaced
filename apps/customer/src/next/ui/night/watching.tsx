/** What rings now, what it watches for, and what it saw while the person was away. */
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { chartValue } from '../../../shared/chart-value';
import type { Ring, NightRow, Watch } from '../../night/answer';
import { long } from '../../night/words';
import { Icon } from './art';
import { shortName } from '../../night/sums';
import { useNow } from './use-night';
import { hh, price } from './say';
import { sound, type Heard } from './sound';

const AGAIN = 4_500;
/** Everything an alarm needs from this computer: the sound again and again, a screen that stays on, and a title one can see from afar. */
export function useAlarm({ on, ringing, open }: Watch, otherwise: string): void {
  useEffect(() => {
    if (!ringing) return;
    sound.ring();
    const every = setInterval(() => sound.ring(), AGAIN);
    return () => clearInterval(every);
  }, [ringing]);
  // A computer that falls asleep can't ring, and neither can a page that is closed: the browser asks before it closes this one.
  useEffect(() => {
    if (!on) return;
    const sleeps = stayAwake();
    const ask = (event: BeforeUnloadEvent): void => event.preventDefault();
    addEventListener('beforeunload', ask);
    return () => {
      sleeps();
      removeEventListener('beforeunload', ask);
    };
  }, [on]);
  const title = open[0] === undefined ? otherwise : `🔔 ${open[0].words}`;
  useEffect(() => {
    document.title = title;
  }, [title]);
}
function stayAwake(): () => void {
  let lock: WakeLockSentinel | null = null;
  let over = false;
  const hold = async (): Promise<void> => {
    if (document.hidden || (lock !== null && !lock.released)) return;
    try {
      const held = await navigator.wakeLock.request('screen');
      if (over) await held.release();
      else lock = held;
    } catch {
      // It says beside the alarm that the computer has to stay awake.
    }
  };
  if (!('wakeLock' in navigator)) return () => {};
  void hold();
  document.addEventListener('visibilitychange', hold);
  return () => {
    over = true;
    document.removeEventListener('visibilitychange', hold);
    void lock?.release();
  };
}

/** When an alarm comes in, let a keyboard reach its one action immediately. */
export function Rings({ watch, rows, gotIt }: { watch: Watch; rows: readonly NightRow[]; gotIt(): void }) {
  const button = useRef<HTMLButtonElement>(null);
  const first = watch.open[0]!;
  const current = rows.find((r) => r.market === first.market);
  useLayoutEffect(() => {
    button.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, []);
  return (
    <>
      <div className="answer">
        <div className="verdict" role="alert">
          <div className="identity">
            <b>
              <Icon of="loud" />
              {first.way ? 'Price alert' : 'Account alert'}
            </b>
            {hh(first.at)}
          </div>
          <h2>{first.words}</h2>
          <p>The alert closed nothing. Check the account on Hyperliquid.</p>
        </div>
      </div>
      <div className="picture alarm">
        {first.way && <Ruler way={first.way} row={current} />}
        {watch.open.slice(1).map((r) => (
          <p key={r.id} role="alert">
            {hh(r.at)} · {r.words}
          </p>
        ))}
        <button type="button" ref={button} className="primary acknowledge" onClick={gotIt}>
          Got it
        </button>
      </div>
    </>
  );
}

function Ruler({ way, row }: { way: NonNullable<Ring['way']>; row: NightRow | undefined }) {
  const from = chartValue(way.from),
    ring = chartValue(way.price);
  // Leave room beyond a trigger even if the venue gives no forced-close price.
  const end = way.to === null ? ring + (ring - from) * 0.5 : chartValue(way.to);
  const value = (x: number) => Math.max(0, Math.min(1, (x - from) / (end - from || 1)));
  return (
    <div className="ruler">
      <div className="between">
        <b>
          {row ? shortName(row.market) : 'Price'} · {way.half ? 'Halfway alert' : 'Price alert'}
        </b>
        <span>{row ? 'Now ' + price(row.mark) : 'Live price unavailable'}</span>
      </div>
      <div className="scale">
        <i className="needle" style={{ '--at': value(ring) } as CSSProperties} />
        {row && <i className="spot" style={{ '--at': value(chartValue(row.mark)) } as CSSProperties} />}
      </div>
      <div className="levels">
        <span>
          When you left<b>{price(way.from)}</b>
        </span>
        <span className="amber">
          Ring price<b>{price(way.price)}</b>
        </span>
        <span>
          Forced close<b>{way.to === null ? 'Unavailable' : price(way.to)}</b>
        </span>
      </div>
    </div>
  );
}

export function Report({ watch: w, back }: { watch: Watch; back(): void }) {
  const now = useNow();
  const start = w.since!;
  const end = w.ended ?? now;
  const place = (at: number) => Math.max(0, Math.min(1, (at - start) / Math.max(1, end - start)));
  return (
    <>
      <div className="answer">
        <div className="verdict" role="status">
          <div className="identity">
            <b>
              <Icon of="moon" />
              Watch report
            </b>
            {hh(start)}–{hh(end)}
          </div>
          <h2>{w.rang ? (w.rang === 1 ? 'I rang once.' : `I rang ${w.rang} times.`) : 'No rings.'}</h2>
          <p>{w.report}</p>
        </div>
      </div>
      <div className="picture report">
        <div className="between">
          <b>What happened</b>
          <span>{w.on ? 'Still watching' : 'Watch ended'}</span>
        </div>
        <div className="timeline" aria-hidden="true">
          {w.gaps.map((gap, i) => (
            <i key={i} style={{ left: place(gap.from) * 100 + '%', width: (place(gap.to) - place(gap.from)) * 100 + '%' }} />
          ))}
          {w.ringTimes.map((time, i) => (
            <b key={i} style={{ left: place(time) * 100 + '%' }} />
          ))}
        </div>
        <div className="between">
          <span>{hh(start)}</span>
          <span>{w.gaps.length > 0 ? 'Striped when I couldn’t see' : ''}</span>
          <span>{hh(end)}</span>
        </div>
        <ul>
          {[...w.log]
            .sort((a, b) => a.at - b.at)
            .map(({ at, words }, i) => (
              <li key={i}>
                <b>{hh(at)}</b>
                {words}
              </li>
            ))}
          {w.blind !== null && (
            <li>
              <b>
                {hh(w.blind)}–{hh(end)}
              </b>
              I couldn’t see the account.
            </li>
          )}
        </ul>
        <button type="button" className="primary" onClick={back}>
          Back to the live answer <Icon of="right" />
        </button>
      </div>
    </>
  );
}

interface WatchingProps {
  watch: Watch;
  /** Whether the account can be seen this moment. A short loss rings nobody, and it shows here. */
  sees: boolean;
  /** Whether a ring makes a sound here. */
  heard: Heard;
  rings: string | null;
  stop(): void;
}
export function Watching({ watch: w, sees, heard, rings, stop }: WatchingProps) {
  return (
    <section className="band watch">
      <h3>
        <Icon of="bell" />
        {w.blind !== null ? 'I’ve lost sight' : sees ? 'I’m watching' : 'Reading again…'}
      </h3>
      <div className="explanation">
        {heard !== 'on' && (
          <p className="amber" role="alert">
            The sound is off, so you won’t hear a ring.{heard === 'broken' && ' Allow sound for this page, then try again.'}
          </p>
        )}
        {rings && <p>{rings}</p>}
        <p>Keep this page in front, sound on and your device awake. A ring closes nothing.</p>
      </div>
      <span>Since {hh(w.since!)}</span>
      <span>
        Time watched <b>{long(w.watched * 60_000)}</b>
      </span>
      {w.missed > 0 && <span className="amber">Blind for {long(w.missed * 60_000)}</span>}
      {heard !== 'on' && (
        <button className="primary" type="button" onClick={() => void sound.turnOn()}>
          Turn on sound
        </button>
      )}
      <button type="button" className="secondary" onClick={stop}>
        Stop watching
      </button>
    </section>
  );
}
