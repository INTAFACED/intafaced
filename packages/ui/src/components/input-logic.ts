/**
 * Pure logic for the decimal kind of Input: what a keystroke, a paste, a blur
 * or an arrow key does to the value. The value is ALWAYS a canonical decimal
 * string ("1234.5"); there is no float anywhere. This is a thin layer over
 * amount-input-logic.ts so Input, DecimalInput and AmountField agree on every rule.
 *
 * Typing (readTypedDecimal): a "," and a "." are the same decimal mark, so "0,02"
 * is 0.02, except where the other mark could be a thousands separator ("1,000" or
 * "12,345" on a "." keyboard): that is refused, never read as 1 or 12.345. A key
 * that adds a decimal past `precision`, or a decimal mark where only whole numbers
 * go, cannot be typed: the box keeps what it showed (finerThanPrecision in
 * decimal-draft.ts). Other text that is not an amount the field takes (a second
 * mark, a letter or a minus sign) is never turned into a different number: the box keeps
 * it as typed, says why, and holds no value until it is fixed, so the digits after
 * a refused key never join on ("0,02" is never 2). Paste is cleaned by
 * parsePasted and cut DOWN to `precision`.
 */
import { parsePasted, parseTyped, stepDecimal, toDisplay, type DecimalSeparator } from './amount-input-logic.js';

export interface DecimalOptions {
  /** Max decimals. A key that types more is refused; pasting more is cut off (down). */
  precision: number;
  /** The person's decimal mark while typing. Default ".". The value stays canonical. */
  decimalSeparator?: DecimalSeparator;
}

/** What the box shows for a canonical value ("12.5" -> "12,5" with ","). */
export function displayDecimal(value: string, decimalSeparator: DecimalSeparator = '.'): string {
  return toDisplay(value, decimalSeparator);
}

/** Why typed text is not an amount the field takes. */
export type DecimalRefusal = 'decimals' | 'whole' | 'marks' | 'characters' | 'grouping';

/** The canonical value typed text stands for, or why the field does not take it. */
export type TypedDecimal = { value: string } | { refused: DecimalRefusal };

/**
 * Reads the text in the box after a keystroke. Either mark is the decimal point;
 * anything else that is not a digit refuses the whole text, never one key of it.
 */
export function readTypedDecimal(raw: string, opts: DecimalOptions): TypedDecimal {
  if (/[^0-9.,]/.test(raw)) return { refused: 'characters' };
  const marks = raw.length - raw.replace(/[.,]/g, '').length;
  if (marks > 1) return { refused: 'marks' };
  if (marks === 1 && opts.precision === 0) return { refused: 'whole' };
  const otherMark = (opts.decimalSeparator ?? '.') === '.' ? ',' : '.';
  if (new RegExp(`^[1-9][0-9]{0,2}\\${otherMark}[0-9]{3}$`).test(raw)) return { refused: 'grouping' };
  const value = parseTyped(raw, opts);
  return value === null ? { refused: 'decimals' } : { value };
}

/** The words a field shows for a refusal when its caller gives none. */
export function decimalRefusalWords(refused: DecimalRefusal, precision: number): string {
  switch (refused) {
    case 'decimals':
      return precision === 1 ? 'Up to 1 decimal place' : `Up to ${precision} decimal places`;
    case 'whole':
      return 'Whole numbers only';
    case 'marks':
      return 'One decimal point only';
    case 'characters':
      return 'Numbers only';
    case 'grouping':
      return 'No thousands separators';
  }
}

/** Called with pasted text. Returns the cleaned value, or `prevValue` when it cannot be read as an amount. */
export function pastedDecimalValue(prevValue: string, text: string, opts: DecimalOptions): string {
  const next = parsePasted(text, opts);
  return next === null ? prevValue : next;
}

/** On blur an unfinished trailing "." is dropped ("12." -> "12"). Everything else is kept as typed. */
export function blurDecimalValue(value: string): string {
  return value.endsWith('.') ? value.slice(0, -1) : value;
}

export interface KeyStep {
  direction: 1 | -1;
  /** How many ticks to move: 1 for the arrow keys, 10 with Shift or PageUp/PageDown. */
  ticks: number;
}

/** Maps a keyboard key to a step, or null when the key does not step. */
export function keyToStep(key: string, shift = false): KeyStep | null {
  switch (key) {
    case 'ArrowUp':
      return { direction: 1, ticks: shift ? 10 : 1 };
    case 'ArrowDown':
      return { direction: -1, ticks: shift ? 10 : 1 };
    case 'PageUp':
      return { direction: 1, ticks: 10 };
    case 'PageDown':
      return { direction: -1, ticks: 10 };
    default:
      return null;
  }
}

export interface StepKeyOptions {
  precision: number;
  /** Lower bound for stepping. Default "0". */
  min?: string;
  max?: string;
}

/** The value after pressing `key`, or null when the key does not step. Bigint arithmetic via stepDecimal. */
export function stepValueForKey(value: string, tick: string, key: string, shift: boolean, opts: StepKeyOptions): string | null {
  const step = keyToStep(key, shift);
  if (step === null) return null;
  return stepDecimal(value, tick, step.direction, { ...opts, multiplier: step.ticks });
}
