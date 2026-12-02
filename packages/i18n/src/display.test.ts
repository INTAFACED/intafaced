import { afterEach, describe, expect, it } from 'vitest';
import {
  dateTimeFormatter,
  displayLocale,
  localeDate,
  localeDateTime,
  localeNumber,
  localeTime,
  numberFormatter,
  relativeTimeFormatter,
  setDisplayLocale,
} from './display.js';

const AT = new Date(Date.UTC(2026, 10, 30, 14, 5, 9));
const UTC = { timeZone: 'UTC' } as const;

describe('the display language', () => {
  afterEach(() => setDisplayLocale('en'));

  it('starts in English and writes what the engine writes for en-US', () => {
    expect(displayLocale()).toBe('en');
    expect(localeNumber(1234567.891)).toBe('1,234,567.891');
    expect(localeDate(AT, UTC)).toBe('11/30/2026');
    expect(localeTime(AT, UTC)).toBe('2:05:09 PM');
    expect(localeDateTime(AT, UTC)).toBe('11/30/2026, 2:05:09 PM');
  });

  it('follows the language set, in every helper', () => {
    setDisplayLocale('de');
    expect(displayLocale()).toBe('de');
    expect(localeNumber(1234567.891)).toBe('1.234.567,891');
    expect(localeDate(AT, UTC)).toBe('30.11.2026');
    expect(localeTime(AT, UTC)).toBe('14:05:09');
    expect(localeDateTime(AT, UTC)).toBe('30.11.2026, 14:05:09');
    expect(numberFormatter({ style: 'percent' }).format(0.25)).toBe('25 %');
    expect(dateTimeFormatter({ ...UTC, month: 'long' }).format(AT)).toBe('November');
    expect(relativeTimeFormatter({ numeric: 'auto' }).format(-1, 'day')).toBe('gestern');
  });

  it('a fixed locale named by the caller wins over the display language', () => {
    setDisplayLocale('de');
    expect(localeDate(AT, { ...UTC, year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA')).toBe('2026-11-30');
  });

  it('takes an alias to its stored code and refuses an unsupported one', () => {
    setDisplayLocale('pt');
    expect(displayLocale()).toBe('pt-BR');
    expect(() => setDisplayLocale('xx-nope')).toThrow(RangeError);
    expect(displayLocale()).toBe('pt-BR');
  });
});
