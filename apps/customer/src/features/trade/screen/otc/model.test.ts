import { describe, expect, it } from 'vitest';
import { TEST_NOW, TEST_QUOTES } from './fixtures';
import { allowedActions, costOf, phaseOf, verdictOf } from './model';

describe('lifecycle and phase', () => {
  it('calls an open quote past its time "open-late" and allows only a re-read', () => {
    const late = TEST_NOW + 31_000;
    expect(phaseOf(TEST_QUOTES.open, late)).toBe('open-late');
    expect(allowedActions('open-late')).toEqual(['check']);
    expect(phaseOf(TEST_QUOTES.bound, late)).toBe('bound');
  });
});

describe('all-in cost', () => {
  it('buy pays the value; spread cost is value minus mid value', () => {
    const cost = costOf(TEST_QUOTES.open);
    expect(cost).toMatchObject({
      value: '30060',
      midValue: '30000',
      spreadCost: '60',
      agrees: true,
      spreadBps: 20,
      feeBps: '0',
      direction: 'pay',
    });
  });
  it('sell receives the value; spread cost is mid value minus value', () => {
    const cost = costOf(TEST_QUOTES.sell);
    expect(cost).toMatchObject({ spreadCost: '60', agrees: true, direction: 'receive' });
  });
  it('shows a gap instead of hiding it when the service figure disagrees', () => {
    const cost = costOf({ ...TEST_QUOTES.open, spreadNotional: '59' });
    expect(cost.agrees).toBe(false);
    expect(cost.spreadCost).toBe('60');
  });
  it('is unknown, not zero, when a value cannot be read', () => {
    const cost = costOf({ ...TEST_QUOTES.open, userNotional: 'x' });
    expect(cost.spreadCost).toBeNull();
    expect(cost.agrees).toBe(false);
  });
});

describe('status check verdicts', () => {
  it('releases the note only when the service proves the outcome', () => {
    expect(verdictOf('accept', 'bound')).toBe('done');
    expect(verdictOf('accept', 'settled')).toBe('done');
    expect(verdictOf('accept', 'expired')).toBe('not-done');
    expect(verdictOf('accept', 'open')).toBe('unresolved');
    expect(verdictOf('settle', 'settled')).toBe('done');
    expect(verdictOf('settle', 'bound')).toBe('unresolved');
    expect(verdictOf('expire', 'expired')).toBe('done');
    expect(verdictOf('expire', 'bound')).toBe('not-done');
    expect(verdictOf('expire', 'open')).toBe('unresolved');
    expect(verdictOf('accept', 'unknown')).toBe('unresolved');
    expect(verdictOf('request', 'open')).toBe('unresolved');
  });
});
