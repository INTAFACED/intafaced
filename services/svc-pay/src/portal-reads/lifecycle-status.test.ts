import { describe, expect, it } from 'vitest';
import { DESTINATION_CHANGE_FLOW, DESTINATION_DEFAULT_REMOVE_FLOW } from './destinations.js';

describe('payout lifecycle status', () => {
  it('changes a destination only through step-up and a hold', () => {
    expect(DESTINATION_CHANGE_FLOW).toBe('step_up_hold');
  });

  it('treats destination remove and set-default as an owner write, not a reviewed change', () => {
    expect(DESTINATION_DEFAULT_REMOVE_FLOW).toBe('owner_write');
  });
});
