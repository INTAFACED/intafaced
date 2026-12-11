import { describe, expect, it } from 'vitest';
import {
  blurDecimalValue,
  decimalRefusalWords,
  displayDecimal,
  keyToStep,
  pastedDecimalValue,
  readTypedDecimal,
  stepValueForKey,
} from './input-logic.js';

const p8 = { precision: 8 };
const p18 = { precision: 18 };

const typed = (raw: string, opts: { precision: number; decimalSeparator?: '.' | ',' }) => readTypedDecimal(raw, opts);

describe('readTypedDecimal (typing)', () => {
  it('keeps 0.1 and 0.2 exactly as typed', () => {
    expect(typed('0.1', p8)).toEqual({ value: '0.1' });
    expect(typed('0.2', p8)).toEqual({ value: '0.2' });
  });

  it('keeps every digit of an 18-decimal string at precision 18', () => {
    const v = '0.123456789012345678';
    expect(typed(v, p18)).toEqual({ value: v });
    expect(typed(displayDecimal(v), p18)).toEqual({ value: v });
  });

  it('refuses the 19th decimal while typing, never cutting it to another number', () => {
    expect(typed('0.1234567890123456789', p18)).toEqual({ refused: 'decimals' });
  });

  it('refuses a second decimal mark and a mix of both marks', () => {
    expect(typed('1.5.', p8)).toEqual({ refused: 'marks' });
    expect(typed('1.5,', p8)).toEqual({ refused: 'marks' });
  });

  it('refuses any decimal mark at precision 0', () => {
    expect(typed('12.', { precision: 0 })).toEqual({ refused: 'whole' });
    expect(typed('12,', { precision: 0 })).toEqual({ refused: 'whole' });
  });

  it('keeps an unfinished "12." so typing can continue', () => {
    expect(typed('12.', p8)).toEqual({ value: '12.' });
  });

  it('turns ".5" into "0.5" and strips leading zeros', () => {
    expect(typed('.5', p8)).toEqual({ value: '0.5' });
    expect(typed('05', p8)).toEqual({ value: '5' });
  });

  it('refuses letters and symbols as a whole, never dropping the one key', () => {
    expect(typed('12a', p8)).toEqual({ refused: 'characters' });
    expect(typed('abc', p8)).toEqual({ refused: 'characters' });
    expect(typed('1e2', p8)).toEqual({ refused: 'characters' });
  });

  it('an empty box gives an empty value', () => {
    expect(typed('', p8)).toEqual({ value: '' });
  });

  it('has no negatives: a minus sign is refused, never dropped ("-3" is not 3)', () => {
    expect(typed('-', p8)).toEqual({ refused: 'characters' });
    expect(typed('-3', p8)).toEqual({ refused: 'characters' });
  });

  it('reads the comma keyboard: "," is the mark and the value stays canonical', () => {
    const opts = { precision: 8, decimalSeparator: ',' as const };
    expect(typed('0,25', opts)).toEqual({ value: '0.25' });
    expect(displayDecimal('0.25', ',')).toBe('0,25');
    expect(typed(displayDecimal('0.25', ','), opts)).toEqual({ value: '0.25' });
  });

  it('a huge integer part survives value -> display -> value untouched', () => {
    const v = '123456789012345678901234567890.000000000000000001';
    expect(typed(displayDecimal(v), p18)).toEqual({ value: v });
    expect(typed(displayDecimal(v, ','), { precision: 18, decimalSeparator: ',' })).toEqual({ value: v });
  });

  it('names each refusal in words', () => {
    expect(decimalRefusalWords('decimals', 4)).toBe('Up to 4 decimal places');
    expect(decimalRefusalWords('decimals', 1)).toBe('Up to 1 decimal place');
    expect(decimalRefusalWords('whole', 0)).toBe('Whole numbers only');
    expect(decimalRefusalWords('marks', 2)).toBe('One decimal point only');
    expect(decimalRefusalWords('characters', 2)).toBe('Numbers only');
    expect(decimalRefusalWords('grouping', 18)).toBe('No thousands separators');
  });
});

describe('pastedDecimalValue', () => {
  it('normalises "1,234.5678"', () => {
    expect(pastedDecimalValue('', '1,234.5678', p8)).toBe('1234.5678');
  });

  it('normalises currency text and European grouping', () => {
    expect(pastedDecimalValue('', '$1,234.56', p8)).toBe('1234.56');
    expect(pastedDecimalValue('', '1.234,56', p8)).toBe('1234.56');
    expect(pastedDecimalValue('', '0.5 BTC', p8)).toBe('0.5');
  });

  it('keeps all 18 decimals at precision 18', () => {
    expect(pastedDecimalValue('', '0.123456789012345678', p18)).toBe('0.123456789012345678');
  });

  it('cuts the 19th decimal DOWN, never rounds up', () => {
    expect(pastedDecimalValue('', '0.1234567890123456789', p18)).toBe('0.123456789012345678');
    expect(pastedDecimalValue('', '0.1999999999999999999', p18)).toBe('0.199999999999999999');
    expect(pastedDecimalValue('', '1.999', { precision: 2 })).toBe('1.99');
  });

  it('keeps a huge integer exactly', () => {
    const v = '123456789012345678901234567890.000000000000000001';
    expect(pastedDecimalValue('', v, p18)).toBe(v);
  });

  it('leaves the value unchanged when the text is not an amount', () => {
    expect(pastedDecimalValue('7', 'hello', p8)).toBe('7');
    expect(pastedDecimalValue('7', '1e5', p8)).toBe('7');
  });

  it('drops the minus sign, as parsePasted does', () => {
    expect(pastedDecimalValue('', '-5', p8)).toBe('5');
  });
});

describe('blurDecimalValue', () => {
  it('drops an unfinished trailing dot only', () => {
    expect(blurDecimalValue('12.')).toBe('12');
    expect(blurDecimalValue('12.5')).toBe('12.5');
    expect(blurDecimalValue('')).toBe('');
    expect(blurDecimalValue('0.')).toBe('0');
  });
});

describe('keyToStep', () => {
  it('maps arrows and page keys', () => {
    expect(keyToStep('ArrowUp')).toEqual({ direction: 1, ticks: 1 });
    expect(keyToStep('ArrowDown')).toEqual({ direction: -1, ticks: 1 });
    expect(keyToStep('ArrowUp', true)).toEqual({ direction: 1, ticks: 10 });
    expect(keyToStep('ArrowDown', true)).toEqual({ direction: -1, ticks: 10 });
    expect(keyToStep('PageUp')).toEqual({ direction: 1, ticks: 10 });
    expect(keyToStep('PageDown')).toEqual({ direction: -1, ticks: 10 });
  });

  it('ignores other keys', () => {
    expect(keyToStep('a')).toBeNull();
    expect(keyToStep('Enter', true)).toBeNull();
  });
});

describe('stepValueForKey (exact decimal stepping)', () => {
  const opts = { precision: 8 };

  it('0.1 + 0.1 is exactly 0.2', () => {
    expect(stepValueForKey('0.1', '0.1', 'ArrowUp', false, opts)).toBe('0.2');
  });

  it('0.2 + 0.1 is exactly 0.3, never 0.30000000000000004', () => {
    expect(stepValueForKey('0.2', '0.1', 'ArrowUp', false, opts)).toBe('0.3');
  });

  it('0.3 - 0.1 is exactly 0.2', () => {
    expect(stepValueForKey('0.3', '0.1', 'ArrowDown', false, opts)).toBe('0.2');
  });

  it('Shift moves ten ticks', () => {
    expect(stepValueForKey('1', '0.1', 'ArrowUp', true, opts)).toBe('2.0');
  });

  it('an empty value steps from zero', () => {
    expect(stepValueForKey('', '0.5', 'ArrowUp', false, opts)).toBe('0.5');
  });

  it('stops at the minimum (default 0) and returns the same text', () => {
    expect(stepValueForKey('0.05', '0.1', 'ArrowDown', false, opts)).toBe('0.00');
    expect(stepValueForKey('0', '0.1', 'ArrowDown', false, opts)).toBe('0');
  });

  it('respects max', () => {
    expect(stepValueForKey('9.9', '0.1', 'ArrowUp', true, { ...opts, max: '10' })).toBe('10.0');
  });

  it('steps 18-decimal values without losing a digit', () => {
    expect(stepValueForKey('0.123456789012345678', '0.000000000000000001', 'ArrowUp', false, p18)).toBe('0.123456789012345679');
  });

  it('steps a huge integer exactly', () => {
    expect(stepValueForKey('123456789012345678901234567890', '1', 'ArrowUp', false, p18)).toBe('123456789012345678901234567891');
  });

  it('returns null for keys that do not step', () => {
    expect(stepValueForKey('1', '0.1', 'a', false, opts)).toBeNull();
  });
});

describe('either decimal mark types the decimal point', () => {
  it('a "," on a "." keyboard is the same number as a "."', () => {
    expect(typed('0,02', { precision: 4 })).toEqual(typed('0.02', { precision: 4 }));
    expect(typed('0,02', { precision: 4 })).toEqual({ value: '0.02' });
    expect(typed('1500,5', { precision: 1 })).toEqual({ value: '1500.5' });
  });

  it('a "." on a "," keyboard is the same number as a ","', () => {
    expect(typed('1.5', { precision: 2, decimalSeparator: ',' })).toEqual({ value: '1.5' });
    expect(typed('1,5', { precision: 2, decimalSeparator: ',' })).toEqual({ value: '1.5' });
  });

  it('"1,234" is refused, never read as 1234 or 1.234', () => {
    expect(typed('1,234', { precision: 2 })).toEqual({ refused: 'grouping' });
    expect(typed('1,234', { precision: 18 })).toEqual({ refused: 'grouping' });
  });

  it('a thousands-style "," on a "." keyboard is never read as a decimal point at any precision', () => {
    for (const precision of [3, 4, 8, 18]) {
      expect(typed('1,000', { precision })).toEqual({ refused: 'grouping' });
      expect(typed('2,500', { precision })).toEqual({ refused: 'grouping' });
      expect(typed('12,345', { precision })).toEqual({ refused: 'grouping' });
      expect(typed('999,999', { precision })).toEqual({ refused: 'grouping' });
    }
  });

  it('a thousands-style "." on a "," keyboard is never read as a decimal point', () => {
    expect(typed('1.000', { precision: 18, decimalSeparator: ',' })).toEqual({ refused: 'grouping' });
    expect(typed('1,000', { precision: 18, decimalSeparator: ',' })).toEqual({ value: '1.000' });
  });

  it("the keyboard's own mark before three digits is still the decimal point", () => {
    expect(typed('1.000', { precision: 18 })).toEqual({ value: '1.000' });
    expect(typed('12.345', { precision: 3 })).toEqual({ value: '12.345' });
  });

  it('a "," that cannot be a thousands separator is the decimal point at high precision', () => {
    expect(typed('0,125', { precision: 18 })).toEqual({ value: '0.125' });
    expect(typed('1234,567', { precision: 18 })).toEqual({ value: '1234.567' });
    expect(typed('1,0005', { precision: 18 })).toEqual({ value: '1.0005' });
    expect(typed('1,00', { precision: 18 })).toEqual({ value: '1.00' });
  });

  it('paste still understands group separators', () => {
    expect(pastedDecimalValue('', '1,234.5', { precision: 2 })).toBe('1234.5');
  });
});
