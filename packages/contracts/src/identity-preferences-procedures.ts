import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { uiViewPreferenceSchema } from './ui-view-preferences.js';
import { savedScreensPreferenceSchema, watchlistsPreferenceSchema } from './watchlists-preferences.js';
import { addressWatchesPreferenceSchema, tokenWatchlistPreferenceSchema } from './protocol-watch-preferences.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const preference = z.union([
  uiViewPreferenceSchema,
  watchlistsPreferenceSchema,
  savedScreensPreferenceSchema,
  tokenWatchlistPreferenceSchema,
  addressWatchesPreferenceSchema,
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
  },
  samples: [
    { verdict: 'accept', input: { namespace: 'USDC', value: {}, ifVersion: 1, clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
