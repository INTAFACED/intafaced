import { parsePasted, parseTyped, stepDecimal, toDisplay, type DecimalSeparator } from './amount-input-logic.js';

export interface DecimalOptions {
  precision: number;
  decimalSeparator?: DecimalSeparator;
}

export function displayDecimal(value: string, decimalSeparator: DecimalSeparator = '.'): string {
  return toDisplay(value, decimalSeparator);
}

export type DecimalRefusal = 'decimals' | 'whole' | 'marks' | 'characters' | 'grouping';

export type TypedDecimal = { value: string } | { refused: DecimalRefusal };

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

export function pastedDecimalValue(prevValue: string, text: string, opts: DecimalOptions): string {
  const next = parsePasted(text, opts);
  return next === null ? prevValue : next;
}

export function blurDecimalValue(value: string): string {
  return value.endsWith('.') ? value.slice(0, -1) : value;
}

export interface KeyStep {
  direction: 1 | -1;
  ticks: number;
}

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
  min?: string;
  max?: string;
}

export function stepValueForKey(value: string, tick: string, key: string, shift: boolean, opts: StepKeyOptions): string | null {
  const step = keyToStep(key, shift);
  if (step === null) return null;
  return stepDecimal(value, tick, step.direction, { ...opts, multiplier: step.ticks });
}
