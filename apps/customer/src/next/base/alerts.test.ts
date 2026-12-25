// Catches: non-watching AlertState values ('blind', 'paused', 'stopped', 'ended') collapsed to 'rang' or hidden behind a user note.
import { expect, it } from 'vitest';
import type { AlertState } from '../plug/markets.ts';
import { alertStateLabel, alertSubtext } from './alerts.ts';

it('labels every AlertState honestly without collapsing non-watching states to "rang"', () => {
  const cases: readonly (readonly [AlertState, string | null, string])[] = [
    ['watching', null, ''],
    ['blind', 'No price right now', 'No price right now'],
    ['blind', null, 'can’t watch now'],
    ['blind', '   ', 'can’t watch now'],
    ['rang', null, 'rang'],
    ['paused', null, 'paused'],
    ['stopped', null, 'stopped'],
    ['ended', null, 'ended'],
  ];
  for (const [state, why, expected] of cases) {
    expect(alertStateLabel({ state, why }), `${state}:${why}`).toBe(expected);
  }
});

it('keeps non-watching alert states visible alongside user notes', () => {
  expect(alertSubtext({ state: 'watching', why: null, note: null })).toBeUndefined();
  expect(alertSubtext({ state: 'watching', why: null, note: 'Take half off' })).toBe('Take half off');
  expect(alertSubtext({ state: 'blind', why: 'Price feed offline', note: 'Take half off' })).toBe('Take half off · Price feed offline');
  expect(alertSubtext({ state: 'paused', why: null, note: 'Take half off' })).toBe('Take half off · paused');
  expect(alertSubtext({ state: 'stopped', why: null, note: null })).toBe('stopped');
  expect(alertSubtext({ state: 'ended', why: null, note: null })).toBe('ended');
  expect(alertSubtext({ state: 'rang', why: null, note: null })).toBe('rang');
});
