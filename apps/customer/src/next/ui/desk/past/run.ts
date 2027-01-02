/** What the desk's bar and the phone's room share: the practice that stands, and the ways to move its moment. */
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLive } from '../../../base/use-live.ts';
import type { Plug, Step } from '../../../plug.ts';
import { lasts, madeOf } from '../chart/steps.ts';
import type { FromHere } from './now.ts';
import { createPastDesk, type PastDesk } from './past-plug.ts';

/** Candles a second. */
export const SPEEDS = [1, 3, 10, 30] as const;

/** One practice stands at a time. It waits as it was left while somebody looks at now, and never goes to another person. */
let stood: { readonly from: FromHere; readonly whose: string; readonly desk: PastDesk } | null = null;
export function usePastDesk(real: Plug, from: FromHere): PastDesk {
  const who = useLive(real.who),
    whose = 'value' in who ? `${who.value.as} ${who.value.name ?? ''}` : '';
  return useMemo(() => {
    if (stood?.from !== from || stood.whose !== whose)
      stood = { from, whose, desk: createPastDesk(real, real.longAgo!, from.market, madeOf(from.iv), from.at) };
    return stood.desk;
  }, [real, from, whose]);
}

export interface Run {
  readonly runs: boolean;
  run(on: boolean): void;
  /** One step on. It waits for candles that are still on their way. */
  once(): void;
  readonly speed: number;
  pace(speed: number): void;
  /** How far one step goes. */
  readonly step: Step;
  stepTo(step: Step): void;
  /** What just happened, or what is missing. */
  readonly words: string;
}
export function useRun(desk: PastDesk, from: FromHere): Run {
  const turn = useSyncExternalStore(desk.watch, desk.turn),
    { tape, account } = desk,
    [runs, run] = useState(false),
    [speed, pace] = useState<number>(SPEEDS[0]),
    [step, goes] = useState<Step>(madeOf(from.iv)),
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
  const late = !tape.over && !tape.ready(from.market),
    said = account.said;
  return {
    // After the last candle there is nothing left to pause.
    runs: runs && !tape.over,
    run,
    once: () => {
      run(false);
      owe(true);
    },
    speed,
    pace,
    step,
    stepTo: (next) => {
      // The exchange may take its time with the first choice while they make another.
      wished.current = next;
      void tape.by(next).then((fine) => {
        if (wished.current !== next) return;
        say(fine ? '' : `No ${next} candles from then`);
        if (fine) goes(next);
      });
    },
    words: tape.over
      ? 'This is the last closed candle'
      : words || (late ? 'Reading the candles…' : said && said.at > tape.at - 20 * lasts(step) ? said.words : ''),
  };
}
/** Their real trade goes on meanwhile. It says that it is there and nothing it could tell of the price now; a press leads to it and its stop. */
export function useRealTrade(real: Plug): string | null {
  const now = useLive(real.positions);
  if (!('value' in now) || !now.value[0]) return null;
  const [one, more] = now.value;
  return more ? `${now.value.length} real trades open` : `Real ${one.market.replace(/-PERP$/, '')} ${one.side} open`;
}
