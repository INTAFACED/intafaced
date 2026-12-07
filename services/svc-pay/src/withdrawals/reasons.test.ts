import { describe, expect, it } from 'vitest';
import { failureReason } from './reasons.js';

describe('failure reason copy', () => {
  it('shows an unknown code as itself and invents no reason', () => {
    expect(failureReason('rail.something_new')).toEqual({
      code: 'rail.something_new',
      known: false,
      customer: 'rail.something_new',
      support: 'rail.something_new',
    });
  });
});
