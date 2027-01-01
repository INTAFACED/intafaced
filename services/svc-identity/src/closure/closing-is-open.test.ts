import { expect, it } from 'vitest';
import { closingIsOpen } from './closure-service.js';

// Catches: a server where how long somebody can change their mind is set, and everybody who wants to close their account is refused all the same.
it('closing is open once the days are set, unless the switch says no', () => {
  const open = (IDENTITY_ACCOUNT_CLOSE_ENABLED?: boolean, IDENTITY_ACCOUNT_CLOSE_COOLING_OFF_DAYS?: number) =>
    closingIsOpen({ IDENTITY_ACCOUNT_CLOSE_ENABLED, IDENTITY_ACCOUNT_CLOSE_COOLING_OFF_DAYS });
  expect([open(undefined, 7), open(true, 7), open(false, 7), open()]).toEqual([true, true, false, false]);
});
