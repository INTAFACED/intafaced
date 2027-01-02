/**
 * What lies with the candles and comes and goes with a switch: volume profiles and sessions, and whatever is counted next. Each is a file of its own that
 * gets the chart's ground and reaches nothing else of it. It stands on a chart with one line in `stage.ts`.
 */
import type { Candle, Dec, MarketId, Plug, Time } from '../../../plug.ts';
import type { Counts } from './counted.ts';
import type { Drawing } from './drawings.ts';
import type { Word } from './shape-ink.ts';
import type { Setup } from './stage.ts';

/** What a layer knows of its chart, as it is at this moment. */
export interface Ground {
  readonly setup: Setup;
  readonly plug: Pick<Plug, 'candles' | 'replayAt'>;
  readonly market: MarketId;
  readonly list: readonly Candle[];
  /** In a trade that plays back: nothing after this is shown. Null: none plays. */
  readonly until: Time | null;
  /** The drawings that are to be seen. */
  readonly visible: readonly Drawing[];
  /** How wide a candle's place is, which is the first that begins on the screen, and where the candles end. */
  readonly bar: number;
  readonly left: number;
  readonly X: number;
  readonly y: (price: number) => number;
  /** Where the candle of a time begins. */
  readonly edge: (t: Time) => number;
  words(price: number): string;
  /** The smallest step of the price there. */
  step(price: number): Dec;
  /** What works out profiles and sessions. Null: it is on its way, and the chart is drawn again once it is here. */
  counted(): Counts | null;
  /** Draws nothing outside the candles' room. */
  inside(c: CanvasRenderingContext2D, draw: () => void): void;
  /** It has something new to show. */
  again(): void;
}
export interface Layer {
  /** Under the candles or over them. */
  readonly lies: 'below' | 'above';
  /** `from` and `to`: the first and the last place on the screen. */
  draw(c: CanvasRenderingContext2D, from: number, to: number): void;
  /** Its names. They stand over everything, as the words of the drawings. */
  said(c: CanvasRenderingContext2D): readonly Word[];
  /** Its prices that somebody can point at, and from where to where each runs. */
  readonly points: readonly { readonly from: number; readonly to: number; readonly at: number }[];
  /** True: a price that moves changes it, and it is drawn again every second. */
  readonly grows: boolean;
  /** Its chart is out of sight. */
  rest(): void;
}
