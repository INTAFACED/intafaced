/**
 * The replay in one hand: the chart as it stood at the candle they tapped, the ways to move on from there under it, and an order under the thumb. The
 * desk's own past (`ui/desk/past`) works out all of it, so both say the same. Nothing here reaches the account.
 */
import { useContext, useLayoutEffect, useMemo, useState, useSyncExternalStore, type JSX } from 'react';
import { Feedback } from '../../../base/feedback.tsx';
import { stopAction } from '../../../base/stop-words.ts';
import { clockTime, dayHeading } from '../../../base/shared.ts';
import type { Plug } from '../../../plug.ts';
import type { Asset } from '../../../plug/markets.ts';
import { useMarks } from '../../columns/coin.tsx';
import { HouseIs, useKnown, useMarket, usePlug, type House } from '../../columns/kit.tsx';
import { cash, many, priced, tone } from '../../columns/figure.ts';
import { Lens } from '../../glass/parts.tsx';
import type { PastDesk } from '../../desk/past/past-plug.ts';
import { pastAsked, type FromHere } from '../../desk/past/now.ts';
import { SPEEDS, usePastDesk, useRealTrade, useRun } from '../../desk/past/run.ts';
import { known } from '../../columns/trail.ts';
import { useOpens, type Any } from '../opens.ts';
import { Pick } from '../pro-pick.tsx';
import { STEPS, Study, useChoice, type StudyStep } from '../study-way.ts';
import { makeSpot, useSpot } from '../there.tsx';
import { tick } from '../touch.ts';
import type { PastRoomProps } from './way.ts';
import '../pro.css';
import './past.css';

/** Alerts watch the price of now. */
const NOT_HERE = { read: () => ({ is: 'loading' }) as const, watch: () => () => {} };
/** What the phone's order pages ask besides: what things are called. A name says nothing of a price. */
function forPhone(past: Plug, real: Plug): Plug {
  const daily = { assets: real.daily!.assets, asset: (id: string) => real.daily!.asset(id), alerts: NOT_HERE };
  return Object.create(past, { daily: { value: daily } }) as Plug;
}

export function PastRoom(p: PastRoomProps): JSX.Element | null {
  const asked = useSyncExternalStore(pastAsked.watch, pastAsked.read, () => null);
  return asked ? <Stands key={`${asked.from.market} ${asked.from.at} ${asked.from.iv}`} {...p} from={asked.from} /> : null;
}
function Stands({ plug: real, lend, back, from }: PastRoomProps & { from: FromHere }): JSX.Element {
  const desk = usePastDesk(real, from),
    past = useMemo(() => forPhone(desk.plug, real), [desk, real]),
    house = useContext(HouseIs),
    here = useMemo<House>(() => ({ ...house, plug: past }), [house, past]);
  useLayoutEffect(() => {
    lend(past);
    return () => lend(null);
  }, [lend, past]);
  return (
    <HouseIs.Provider value={here}>
      <Room desk={desk} from={from} back={back} trade={useRealTrade(real)} />
    </HouseIs.Provider>
  );
}
const ICON = {
  play: 'M5 3.200l8 4.800-8 4.800z',
  bars: 'M5.500 3.500v9M10.500 3.500v9',
  once: 'M4 3.500l6 4.500-6 4.500zM12.500 3.500v9',
};

function Room({ desk, from, back, trade }: { desk: PastDesk; from: FromHere; back(): void; trade: string | null }): JSX.Element {
  const plug = usePlug(),
    { tape, account } = desk,
    { runs, run, once, speed, pace, step, stepTo, words } = useRun(desk, from),
    m = useMarket(from.market),
    id = from.market.replace(/-PERP$/, ''),
    a: Asset | null = known(plug.daily!.asset(id).read()),
    own = useMarks(a),
    open = useOpens(),
    go = (page: Any): void => open(page),
    choice = useChoice(plug),
    [spot] = useState(makeSpot),
    at = useSpot(spot),
    way = Study.useWay(true),
    held = useKnown(plug.positions)?.find((x) => x.market === from.market) ?? null,
    name = a?.symbol ?? id,
    acts: readonly (readonly [string, Any, string])[] = held
      ? [
          [stopAction(Boolean(held.stop), held.side), { k: 'exit', id, market: from.market, what: 'stop' }, held.stop ? '' : 'main'],
          ['Close half', { k: 'sure', draft: { do: 'close', market: from.market, share: '0.5', kind: 'market' } }, 'half-size'],
          ['Close', { k: 'sure', draft: { do: 'close', market: from.market, share: '1', kind: 'market' } }, 'close-all'],
        ]
      : [
          ['Long', { k: 'trade', id, market: from.market, side: 'long' }, 'main'],
          ['Short', { k: 'trade', id, market: from.market, side: 'short' }, ''],
        ];
  return (
    <div className="ps-room">
      <div className="ps-top">
        <button type="button" className="press back-to" onClick={back}>
          Back to now
        </button>
        <span className="ps-when" role="timer">
          <i>Replay</i>
          <b>
            {dayHeading(tape.at, 'device')}, {clockTime(tape.at, 'device')}
          </b>
        </span>
        <Feedback />
      </div>
      <div className="ps-now">
        <span>
          {name} <b>{priced(m, tape.price(from.market))}</b>
        </span>
        <span>
          Result <b className={tone(account.result)}>{cash(account.result, true)}</b>
          {desk.free ? <small>before fees</small> : null}
        </span>
      </div>
      <div className="ps-chart">
        {way.is && m ? (
          <way.is
            id={id}
            m={m}
            name={name}
            step={step as StudyStep}
            studies={choice.studies}
            volume={choice.volume}
            sessions={choice.sessions}
            own={own}
            spot={spot}
            at={at}
            height={null}
            says={null}
            go={go}
            lends={NOBODY}
          />
        ) : (
          <p className="st-none">
            {way.failed ? (
              <button type="button" className="press" onClick={way.again}>
                Open the chart again
              </button>
            ) : (
              'Reading prices…'
            )}
          </p>
        )}
      </div>
      <p className="ps-said" role="status">
        {trade ? (
          <button type="button" onClick={back}>
            {trade}
          </button>
        ) : null}
        {held ? (
          <span>
            {held.side === 'long' ? 'Long' : 'Short'} {many(held.size, 5)} {name}{' '}
            <b className={tone(held.profit)}>{cash(held.profit, true)}</b>
          </span>
        ) : null}
        <span>{words}</span>
      </p>
      <div className="spans">
        <Lens<StudyStep> of={STEPS} on={step as StudyStep} set={stepTo} label="Candles of this length" />
      </div>
      <div className="ps-moves">
        <button
          type="button"
          className="press"
          aria-label={runs ? 'Pause' : 'Play'}
          disabled={tape.over}
          onClick={() => {
            tick(6);
            run(!runs);
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d={runs ? ICON.bars : ICON.play} />
          </svg>
          {runs ? 'Pause' : 'Play'}
        </button>
        <button
          type="button"
          className="press"
          aria-label="One candle on"
          disabled={tape.over}
          onClick={() => {
            tick(4);
            once();
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d={ICON.once} />
          </svg>
          One candle
        </button>
        <Pick
          label="Candles a second"
          value={`${speed}`}
          of={SPEEDS.map((one) => [`${one}`, `${one}×`] as const)}
          set={(one) => pace(Number(one))}
        />
      </div>
      <div className="c-bar float">
        {acts.map(([word, page, look]) => (
          <button key={word} type="button" className={look} disabled={!tape.ready(from.market)} onClick={() => go(page)}>
            {word}
          </button>
        ))}
      </div>
    </div>
  );
}
/** The pen for drawings stays with the chart of now. */
const NOBODY = (): void => {};
