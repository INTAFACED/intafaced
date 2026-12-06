import { describe, expect, it } from 'vitest';
import { isBankRoom } from './LegacyRoom';

// Every personal banking route the look gate opens.
const BANK_ROUTES = [
  '/bank',
  '/bank/account',
  '/bank/analytics',
  '/bank/calendar',
  '/bank/cards',
  '/bank/cards/credit',
  '/bank/cards/credit-card',
  '/bank/cards/new',
  '/bank/direct-debits',
  '/bank/earn',
  '/bank/earn/pool',
  '/bank/limits',
  '/bank/loans',
  '/bank/loans/apply',
  '/bank/loans/detail',
  '/bank/loans/overdraft',
  '/bank/loans/personal',
  '/bank/loans/schedule',
  '/bank/recovery',
  '/bank/rules',
  '/bank/safety/bereavement',
  '/bank/safety/complaint',
  '/bank/safety/lost-phone',
  '/bank/safety/scam',
  '/bank/salary',
  '/bank/spaces',
  '/bank/statements',
  '/bank/transfers',
];

describe('isBankRoom', () => {
  it('every route of the issue is a bank room; business banking, ramps and other money rooms are not', () => {
    expect(BANK_ROUTES.filter((path) => !isBankRoom(path))).toEqual([]);
    expect(isBankRoom('/bank/transfers?tab=history#original')).toBe(true);
    for (const path of ['/bank/business', '/bank/business/team', '/bank/ramps', '/bank/ramps/new', '/banking', '/uc/recharge', '/money'])
      expect(isBankRoom(path), path).toBe(false);
  });
});
