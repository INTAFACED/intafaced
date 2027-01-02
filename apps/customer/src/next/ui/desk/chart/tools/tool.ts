/**
 * One drawing tool: its name, its points, how it looks, how it is held and how it moves. Each has a file of its own here, `index.ts` lists them, and the desk
 * and the phone both take all they know of a tool from its record. So a new tool is one file and one line in that list.
 */
import type { Dec, Time } from '../../../../plug.ts';
import type { Drawing, First, Spot } from '../drawings.ts';
import type { Profile } from '../profile.ts';
import type { Interval } from '../steps.ts';
import type { Grip, P, Paper } from './geometry.ts';

/** What a tool draws with (`shapes.ts`). */
export interface Pen {
  c: CanvasRenderingContext2D;
  color: string;
  picked: boolean;
  stroke(x1: number, y1: number, x2: number, y2: number, ink?: string, dash?: readonly number[]): void;
  /** One line through all of these. */
  path(through: readonly P[]): void;
  /** How its lines run: whole, dashed or dotted. */
  dashes: readonly number[];
  say(text: string, x: number, y: number, ink?: string, align?: CanvasTextAlign, weight?: number): void;
  /** Words on a small plate. `x` is their middle. */
  flag(text: string, x: number, y: number, color: string): void;
  /** Words that stand clear of everything that crosses them. `y` is their middle. */
  tell(text: string, x: number, y: number, ink?: string): void;
  width(text: string): number;
  /** Lines at these shares, each with its price, the most important ones first where there is room for few. */
  rungs(shares: readonly number[], first: readonly number[], price: (share: number) => number, x0: number, x1: number): void;
  /** Above this stand the figures of the candle. */
  head: number;
  words(p: number): string;
  exact(p: number): Dec;
  iv: Interval;
  /** How many candles lie between two moments. */
  places(a: number, b: number): number;
  /** "5m candles" */
  source(p: Profile): string;
}
/** How close two names of prices may stand. */
export const LINE = 13;

export interface Tool<S extends string = string> {
  readonly shape: S;
  readonly name: string;
  /** The same for the narrow row under a thumb. */
  readonly short?: string;
  readonly icon: string;
  readonly group: 'Lines' | 'Areas' | 'Patterns' | 'Measure' | 'Plan a trade';
  /** With Alt held, while the chart has the keyboard. */
  readonly key?: string;
  /** Another tool of the phone says this already. What was drawn with it on the desk stands there too. */
  readonly desk?: true;

  /** How many points a hand sets. */
  readonly spots: number;
  /** It goes on through as many more as somebody wants, until the last one is pressed again, or Enter. */
  readonly more?: true;
  /** The older shape it is kept as, for an app that doesn't know it: the one that says the least wrong there (`as` in `drawings.ts`). */
  readonly of?: First;
  /** One that is set with one press gets what an older app needs of it beside. */
  readonly placed?: (first: Spot) => readonly Spot[];
  /** Drawn in one go by a hand that stays down: every place it went through counts, and it snaps to nothing. */
  readonly hand?: true;
  /** What its points stand on, where that isn't the price under the hand: the candle, or the line between two. */
  readonly on?: 'candle' | 'border';
  /** It is worked out from the candles between these two moments. From the first on they are fetched, and while the newest is among them it is drawn anew. */
  readonly counts?: (at: readonly Spot[]) => readonly [from: Time, to: Time] | null;
  /** A trade that isn't made yet, bought or sold: a press sets its entry, and its stop and target come along. */
  readonly plan?: 1 | -1;

  /** Where its points stand on the screen. Without it: each at its time and its price. */
  readonly points?: (d: Drawing, s: Paper) => P[];
  /** Whether a hand there holds the point `i`. Without it: near it. False: it has none to hold. */
  readonly end?: false | ((i: number, px: number, py: number, c: readonly P[], near: number, d: Drawing) => boolean);
  /** Whether a hand there holds all of it. */
  readonly body: (px: number, py: number, c: readonly P[], near: number, d: Drawing, s: Paper) => boolean;
  /** Asked before its points are worked out: whether any of it lies in this part of the screen. */
  readonly near?: (d: Drawing, s: Paper, x0: number, y0: number, x1: number, y1: number) => boolean;
  /** How it goes along with a hand. Without it: the held point, or all of them, by as much. */
  readonly moves?: (d: Drawing, grip: Grip, from: Spot, to: Spot, snap: (p: number) => number) => Drawing | undefined;

  readonly draw: (w: Pen, d: Drawing, c: readonly P[], s: Paper) => void;
  /** Where its knobs stand once it is picked. Without it: on its points. */
  readonly knobs?: (c: readonly P[], s: Paper) => readonly P[];
  /** Its colour until somebody gives it another. */
  readonly ink?: string;
  /** It is made of lines, which can be wide or dashed. The others say a figure, and that has one look. */
  readonly lined?: true;
  /** It can carry words. */
  readonly worded?: true;
  /** It is nothing without them: they are asked for as soon as it stands, and without any it goes away again. */
  readonly asks?: true;
  /** A price can meet it, so an alert can stand on it. */
  readonly alerts?: true;
  /** It stands at a time: in a list that says more than its price. */
  readonly timed?: true;
}
/** Keeps the tool's own name as its type. */
export const tool = <const S extends string>(its: Tool<S>): Tool<S> => its;
/** Long enough for a second point that only an older app looks at. */
export const HOUR = 3_600_000;
