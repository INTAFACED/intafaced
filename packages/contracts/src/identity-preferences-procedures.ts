import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { uiViewPreferenceSchema } from './ui-view-preferences.js';
import { savedScreensPreferenceSchema, watchlistsPreferenceSchema } from './watchlists-preferences.js';
import { addressWatchesPreferenceSchema, tokenWatchlistPreferenceSchema } from './protocol-watch-preferences.js';
import { safeMoneyPreferenceSchema } from './safe-money-preferences.js';
import {
  IDENTITY_SAFE_MONEY_CALLERS,
  IDENTITY_SAFE_MONEY_PROCEDURE,
  identitySafeMoneyInputSchema,
  identitySafeMoneySchema,
} from './identity-safe-money.js';
import { setupChartsPreferenceSchema, setupDesksPreferenceSchema, setupSettingsPreferenceSchema } from './setup-preferences.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const preference = z.union([
  uiViewPreferenceSchema,
  watchlistsPreferenceSchema,
  savedScreensPreferenceSchema,
  tokenWatchlistPreferenceSchema,
  addressWatchesPreferenceSchema,
  safeMoneyPreferenceSchema,
  setupDesksPreferenceSchema,
  setupChartsPreferenceSchema,
  setupSettingsPreferenceSchema,
]);

export const IDENTITY_PREFERENCES_GET = defineProcedure({
  ...base,
  name: 'identity.preferences.get',
  kind: 'query',
  path: 'preferences.get',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({ namespace: z.string().min(1).max(64) }).strict(),
  output: preference,
  outputChecks: {
    watchlists_value_holds: { at: 'output|1.value', says: 'each list id once' },
    watchlist_holds: { at: 'output|1.value[]', says: 'each symbol once in a list' },
    watchlist_section_holds: { at: 'output|1.value[].sections[]', says: 'each symbol once in a section' },
    saved_screens_value_holds: { at: 'output|2.value', says: 'each screen id once' },
    token_watchlist_value_holds: { at: 'output|3.value', says: 'each token once' },
    address_watches_value_holds: { at: 'output|4.value', says: 'each address once' },
    safe_money_bills_holds: { at: 'output|5.value.bills', says: 'each bill id once' },
    safe_money_pots_holds: { at: 'output|5.value.pots', says: 'each pot id once' },
    safe_money_ignored_holds: { at: 'output|5.value.silence.ignored', says: 'at most 200 silence keys' },
    safe_money_until_holds: { at: 'output|5.value.silence.until', says: 'at most 200 dismissal windows' },
    safe_money_removed_bills_holds: { at: 'output|5.value.removedBills', says: 'at most 100 removed bill tombstones' },
  },
  samples: [
    { verdict: 'accept', input: { namespace: 'trade.watchlists' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const stored = z.literal('stored');

export const storedPreference = z.union([
  uiViewPreferenceSchema.extend({ outcome: stored }).strict(),
  watchlistsPreferenceSchema.extend({ outcome: stored }).strict(),
  savedScreensPreferenceSchema.extend({ outcome: stored }).strict(),
  tokenWatchlistPreferenceSchema.extend({ outcome: stored }).strict(),
  addressWatchesPreferenceSchema.extend({ outcome: stored }).strict(),
  safeMoneyPreferenceSchema.extend({ outcome: stored }).strict(),
  setupDesksPreferenceSchema.extend({ outcome: stored }).strict(),
  setupChartsPreferenceSchema.extend({ outcome: stored }).strict(),
  setupSettingsPreferenceSchema.extend({ outcome: stored }).strict(),
]);

export const IDENTITY_PREFERENCES_SET = defineProcedure({
  ...base,
  name: 'identity.preferences.set',
  kind: 'mutation',
  path: 'preferences.set',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z
    .object({
      namespace: z.string().min(1).max(64),
      value: jsonValueSchema.optional().nonoptional(),
      ifVersion: z.number(),
      clientRequestId: z.string().min(1).max(200),
    })
    .strict(),
  output: storedPreference,
  outputChecks: {
    watchlists_value_holds: { at: 'output|1.value', says: 'each list id once' },
    watchlist_holds: { at: 'output|1.value[]', says: 'each symbol once in a list' },
    watchlist_section_holds: { at: 'output|1.value[].sections[]', says: 'each symbol once in a section' },
    saved_screens_value_holds: { at: 'output|2.value', says: 'each screen id once' },
    token_watchlist_value_holds: { at: 'output|3.value', says: 'each token once' },
    address_watches_value_holds: { at: 'output|4.value', says: 'each address once' },
    safe_money_bills_holds: { at: 'output|5.value.bills', says: 'each bill id once' },
    safe_money_pots_holds: { at: 'output|5.value.pots', says: 'each pot id once' },
    safe_money_ignored_holds: { at: 'output|5.value.silence.ignored', says: 'at most 200 silence keys' },
    safe_money_until_holds: { at: 'output|5.value.silence.until', says: 'at most 200 dismissal windows' },
    safe_money_removed_bills_holds: { at: 'output|5.value.removedBills', says: 'at most 100 removed bill tombstones' },
  },
  samples: [
    { verdict: 'accept', input: { namespace: 'USDC', value: {}, ifVersion: 1, clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_PREFERENCES_SAFE_MONEY_FOR = defineProcedure({
  ...base,
  name: 'identity.preferences.safeMoneyFor',
  kind: 'mutation',
  path: IDENTITY_SAFE_MONEY_PROCEDURE,
  access: { caller: 'service', callers: IDENTITY_SAFE_MONEY_CALLERS },
  refusals: {
    'identity.safe_money_record_invalid': 'PRECONDITION_FAILED',
  },
  input: identitySafeMoneyInputSchema,
  output: identitySafeMoneySchema,
  outputChecks: {
    safe_money_bills_holds: { at: 'output.bills', says: 'each bill id once' },
    safe_money_ignored_holds: { at: 'output.silence.ignored', says: 'at most 200 silence keys' },
    safe_money_until_holds: { at: 'output.silence.until', says: 'at most 200 dismissal windows' },
  },
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: { userId: '' } },
  ],
});
