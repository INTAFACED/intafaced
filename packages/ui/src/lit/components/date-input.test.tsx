// DateInput: the native day box stays (keys, picker, form value, fill() in tests), and at rest it shows the
// day in the page's language, never the browser's mm/dd/yyyy.
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DateOrInput, emptyDateValue, formatDateValue } from './date-input.js';
import { Field } from './index.js';
import { TextField } from './b2-fields.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const none = () => undefined;

describe('formatDateValue', () => {
  it('writes a day in the language asked for, its month by name, never an order of bare digits', () => {
    expect(formatDateValue('2026-11-23', 'date', 'en-GB')).toBe('23 Nov 2026');
    expect(formatDateValue('2026-11-23', 'date', 'en')).toBe('Nov 23, 2026');
    expect(formatDateValue('2026-11-23', 'date', 'de')).toBe('23. Nov. 2026');
    expect(formatDateValue('2026-11-23', 'date', 'fr')).toBe('23 nov. 2026');
    for (const locale of ['en', 'en-GB', 'de', 'fr', 'es', 'ar', 'ja']) {
      expect(formatDateValue('2026-11-23', 'date', locale)).not.toMatch(/\b11\/23\/2026\b/);
    }
  });

  it('never moves the day across a zone: the first and last day of a year stay themselves', () => {
    expect(formatDateValue('2026-01-01', 'date', 'en-GB')).toBe('1 Jan 2026');
    expect(formatDateValue('2026-12-31', 'date', 'en-GB')).toBe('31 Dec 2026');
  });

  it('writes a day and a time with the time as typed', () => {
    expect(formatDateValue('2026-11-23T14:05', 'datetime-local', 'en-GB')).toBe('23 Nov 2026, 14:05');
    expect(formatDateValue('2026-11-23T14:05:30', 'datetime-local', 'de')).toBe('23.11.2026, 14:05');
  });

  it('writes a month by its name and year, never its digits (#14034)', () => {
    expect(formatDateValue('2026-11', 'month', 'en-GB')).toBe('Nov 2026');
    expect(formatDateValue('2026-01', 'month', 'de')).toBe('Jan. 2026');
    expect(formatDateValue('2026-13', 'month', 'en')).toBe('');
    expect(formatDateValue('2026-11-23', 'month', 'en')).toBe('');
    expect(emptyDateValue('month', 'en-GB')).toBe('mo yr');
  });

  it('writes nothing for an empty, partial or impossible value', () => {
    expect(formatDateValue('', 'date', 'en')).toBe('');
    expect(formatDateValue('2026-02-30', 'date', 'en')).toBe('');
    expect(formatDateValue('2026-11', 'date', 'en')).toBe('');
    expect(formatDateValue('2026-11-23', 'datetime-local', 'en')).toBe('');
  });

  it('an unknown language falls back to the browser default rather than throwing', () => {
    expect(formatDateValue('2026-11-23', 'date', 'not a tag')).not.toBe('');
  });
});

describe('every field draws a day through DateInput', () => {
  it("a month field writes its month by name in the page's language, never the browser's digits (#14110)", () => {
    expect(html(<DateOrInput type="month" value="2026-09" onChange={none} />)).toContain('class="lit-date"');
    const field = html(<Field label="Month" type="month" value="2026-09" onChange={none} />);
    expect(field).toContain('class="lit-date"');
    expect(field).toContain('type="month"');
    expect(field).toContain(`data-shown="${formatDateValue('2026-09', 'month')}"`);
    expect(formatDateValue('2026-09', 'month', 'en')).toBe('Sep 2026');
    expect(html(<TextField label="Month" type="month" value="2026-09" onChange={none} />)).toContain('class="lit-date"');
  });
});
