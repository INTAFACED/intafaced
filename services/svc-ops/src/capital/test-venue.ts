import { z } from 'zod';
import { isExplicitDevOrTest } from '@intafaced/config';
import type { BuilderAccountVenue } from './venues.js';
import { TEST_VENUE_RECORDS } from './test-venue-records.js';

export { TEST_VENUE_RECORDS } from './test-venue-records.js';

export const OPS_TEST_VENUE_SETTINGS = ['off', 'test', 'down'] as const;
export type OpsTestVenueSetting = (typeof OPS_TEST_VENUE_SETTINGS)[number];

export const opsTestVenueSettingSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.enum(OPS_TEST_VENUE_SETTINGS).default('off'),
);

export const OPS_CAPITAL_BUILDER_ACCOUNT_UNSET = 'ops.capital.builder_account_unset' as const;
export const OPS_CAPITAL_TEST_VENUE_OUTSIDE_DEV_TEST = 'ops.capital.test_venue_outside_dev_test' as const;

export class TestVenueRefusedError extends Error {
  readonly code: typeof OPS_CAPITAL_TEST_VENUE_OUTSIDE_DEV_TEST | typeof OPS_CAPITAL_BUILDER_ACCOUNT_UNSET;
  constructor(code: TestVenueRefusedError['code']) {
    super(
      code === OPS_CAPITAL_BUILDER_ACCOUNT_UNSET
        ? 'OPS_TEST_VENUE is chosen but OPS_TEST_VENUE_BUILDER_ACCOUNT is blank: the builder account is the owner’s value and is never invented.'
        : 'OPS_TEST_VENUE stands in for a venue with TEST figures; it runs only with APP_ENV exactly dev or test.',
    );
    this.code = code;
    this.name = 'TestVenueRefusedError';
  }
}

class TestVenueDownError extends Error {
  readonly code = 'ops.capital.test_venue_down' as const;
  constructor(name: string) {
    super(`${name} is switched down (OPS_TEST_VENUE=down) and answers no read.`);
  }
}

export function testVenuesFor(
  setting: OpsTestVenueSetting,
  builderAccount: string | undefined,
  env: { readonly APP_ENV?: string; readonly NODE_ENV?: string },
  clock: () => Date = () => new Date(),
): BuilderAccountVenue[] {
  if (setting === 'off') return [];
  if (!isExplicitDevOrTest(env.APP_ENV) || env.NODE_ENV === 'production') {
    throw new TestVenueRefusedError(OPS_CAPITAL_TEST_VENUE_OUTSIDE_DEV_TEST);
  }
  const account = builderAccount?.trim();
  if (!account) throw new TestVenueRefusedError(OPS_CAPITAL_BUILDER_ACCOUNT_UNSET);
  return TEST_VENUE_RECORDS.map((record) => ({
    venueId: record.venueId,
    displayName: record.displayName,
    test: true,
    builderAccount: account,
    builderAccountReport: async () => {
      if (setting === 'down') throw new TestVenueDownError(record.displayName);
      return { balance: { ...record.balance, asOf: clock().toISOString() }, minimum: record.minimum };
    },
  }));
}
