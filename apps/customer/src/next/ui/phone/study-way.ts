/**
 * What somebody chose for the chart of a coin on the phone: a candle of five minutes or today's range, and the indicators on it. It follows them, on every
 * coin. The chart itself is the desk's and comes only once a candle is chosen, so a page that is only looked at stays as small as it was.
 */
import { useMemo } from 'react';
import { askNow } from '../../base/ask-ahead.ts';
import { keptOnce, type Stored } from '../../base/kept.ts';
import { useLive } from '../../base/use-live.ts';
import type { Known, MarketId, Plug } from '../../plug.ts';
import { later } from '../columns/later.tsx';
import type { Span } from '../columns/chart.tsx';
import { known } from '../columns/trail.ts';
import type { Used } from '../desk/chart/studies.ts';
import type { Drawing, Shape } from '../desk/chart/drawings.ts';
import type { MenuProps, StudyProps } from './study.tsx';
import type { PhoneStage } from './study-stage.ts';

/** The desk's own names for them, so that both screens ask for the same candles. */
export const STEPS = [
  ['1m', '1m'],
  ['5m', '5m'],
  ['15m', '15m'],
  ['1h', '1h'],
  ['4h', '4h'],
  ['1d', '1D'],
] as const;
export type StudyStep = (typeof STEPS)[number][0];
export const SPANS: readonly (readonly [Span, string])[] = [
  ['1D', 'Day'],
  ['1W', 'Week'],
  ['1M', 'Month'],
  ['1Y', 'Year'],
];
export const isStep = (x: unknown): x is StudyStep => STEPS.some(([k]) => k === x);

export interface Choice {
  /** Null: a range of time instead of candles of one length. */
  step: StudyStep | null;
  span: Span;
  /** The candles they had before they went to a range, for the way back. */
  last: StudyStep;
  studies: readonly Used[];
  /** How many of them have a strip of their own under the prices. The page keeps their place before the chart has come. */
  strips: number;
  volume: boolean;
  /** How much was traded at each price, in Asia, London and New York. */
  sessions: boolean;
}
export const FIRST: Choice = { step: null, span: '1D', last: '15m', studies: [], strips: 0, volume: true, sessions: false };
/** What can be read of it. The indicators are checked where they are known, in the chart. */
export function choiceOf(raw: unknown): Choice {
  const x = (raw ?? {}) as Partial<Choice>;
  return {
    step: isStep(x.step) ? x.step : null,
    span: SPANS.some(([k]) => k === x.span) ? x.span! : FIRST.span,
    last: isStep(x.last) ? x.last : isStep(x.step) ? x.step : FIRST.last,
    studies: Array.isArray(x.studies) ? x.studies : [],
    strips: Math.max(0, Math.min(3, Math.floor(Number(x.strips) || 0))),
    volume: x.volume !== false,
    sessions: x.sessions === true,
  };
}
function inPage(): Stored<Choice> {
  let now: Known<Choice> = { is: 'known', value: FIRST, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f) => {
      all.add(f);
      return () => all.delete(f);
    },
    set: (value) => {
      now = { is: 'known', value, at: Date.now() };
      for (const f of all) f();
    },
  };
}
export const choiceStore = (plug: Plug): Stored<Choice> =>
  keptOnce(plug, 'desk:chart:phone', () => plug.kept?.<Choice>('desk:chart:phone', FIRST) ?? inPage());
export const readChoice = (plug: Plug): Choice => choiceOf(known(choiceStore(plug).read()));
export const setChoice = (plug: Plug, next: Partial<Choice>): void => {
  choiceStore(plug).set({ ...readChoice(plug), ...next, ...(next.step ? { last: next.step } : {}) });
};
export function useChoice(plug: Plug): Choice {
  const raw = known(useLive(choiceStore(plug)));
  return useMemo(() => choiceOf(raw), [raw]);
}
/** What the row under the chart needs to draw on it. */
export interface Pen {
  stage: PhoneStage;
  /** The shape that is being drawn. */ tool: Shape | null;
  take(tool: Shape | null): void;
  /** The one that is picked. */ one: Drawing | null;
  /** The one whose words are being written. */ writing: Drawing | null;
  write(d: Drawing | null): void;
  /** All that is drawn on this market. */ all: readonly Drawing[];
}
export const Study = later<StudyProps>(() => import('./study.tsx').then((m) => m.Study));
export const DrawRow = later<{ pen: Pen; done(): void; /** An alert on the average price since this candle. */ tell(since: number): void }>(
  () => import('./study.tsx').then((m) => m.DrawRow),
);
export const StudyMenu = later<MenuProps>(() => import('./study.tsx').then((m) => m.StudyMenu));
/** At the press that opens a coin: its chart and its candles, when that is what they left it on. False: a range is. */
export function askStudy(plug: Plug, market: MarketId | null | undefined): boolean {
  const { step } = readChoice(plug);
  if (!step) return false;
  Study.near();
  if (market) askNow(plug.candles(market, step, 'chart'));
  return true;
}
