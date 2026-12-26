import { z } from 'zod';
import {
  IDENTITY_WATCHLISTS_CALLERS,
  identityWatchlistsInputSchema,
  identityWatchlistsSchema,
  parseStoredWatchlists,
  watchlistsAnswer,
} from '@intafaced/contracts/identity-watchlists';
import { router, scopedProcedure, serviceProcedureFor, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { SUPPORTED_LOCALES } from '@intafaced/i18n/locales';
import { WATCHLISTS_NAMESPACE } from '@intafaced/contracts/watchlists-preferences';
import { parseStoredSafeMoney, safeMoneyAnswer } from '@intafaced/contracts/identity-safe-money';
import { SAFE_MONEY_NAMESPACE } from '@intafaced/contracts/safe-money-preferences';
import { getPreferences, PreferencesError, setPreferences, type PreferenceSettings, type PreferenceView } from './preferences.js';
import { PREFERENCES_VERSION_CONFLICT } from './preference-codes.js';
import {
  IDENTITY_PREFERENCES_GET,
  IDENTITY_PREFERENCES_SAFE_MONEY_FOR,
  IDENTITY_PREFERENCES_SET,
} from '@intafaced/contracts/identity-preferences-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from '../record-refusal.js';

function preferenceError(error: unknown): never {
  if (error instanceof PreferencesError) {
    const code =
      error.code === PREFERENCES_VERSION_CONFLICT ? 'CONFLICT' : error.code === 'operator.denied' ? 'FORBIDDEN' : 'PRECONDITION_FAILED';
    throw new TRPCError({
      code,
      message: error.code,
      cause: error.current ? { ...error, current: error.current } : error,
    });
  }
  throw error;
}

const inlineSchema1 = z
  .object({
    locales: z.array(z.string()),
    displayCurrencies: z.array(z.string()),
    defaultDisplayCurrency: z.literal('USD'),
  })
  .strict();

export function createPreferencesRouter(sql: Sql, settings?: PreferenceSettings) {
  return router({
    preferences: router({
      options: scopedProcedure('identity:read')
        .output(inlineSchema1)
        .query(() => ({
          locales: SUPPORTED_LOCALES.map((entry) => entry.code as string),
          displayCurrencies: [...(settings?.displayCurrencies ?? [])],
          defaultDisplayCurrency: 'USD' as const,
        })),
      get: mountRecord(
        IDENTITY_PREFERENCES_GET,
        async ({ ctx, input }) => {
          try {
            return await getPreferences(sql, ctx, input.namespace);
          } catch (error) {
            preferenceError(error);
          }
        },
        codedRefusal,
      ),
      set: mountRecord(
        IDENTITY_PREFERENCES_SET,
        async ({ ctx, input }) => {
          try {
            const stored = await setPreferences(sql, ctx, input, settings);
            return { namespace: stored.namespace, version: stored.version, value: stored.value, outcome: 'stored' } as PreferenceView & {
              outcome: 'stored';
            };
          } catch (error) {
            preferenceError(error);
          }
        },
        codedRefusal,
      ),
      watchlistsFor: serviceProcedureFor(IDENTITY_WATCHLISTS_CALLERS)
        .input(identityWatchlistsInputSchema)
        .output(identityWatchlistsSchema)
        .mutation(async ({ input }) => {
          const [row] = await sql<Array<{ value: unknown }>>`
            SELECT value FROM user_preferences WHERE user_id = ${input.userId} AND namespace = ${WATCHLISTS_NAMESPACE}
          `;
          try {
            return watchlistsAnswer(parseStoredWatchlists(row?.value ?? null));
          } catch (cause) {
            throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'identity.watchlists_record_invalid', cause });
          }
        }),
      safeMoneyFor: mountRecord(
        IDENTITY_PREFERENCES_SAFE_MONEY_FOR,
        async ({ input }) => {
          const [row] = await sql<Array<{ version: string; value: unknown }>>`
            SELECT version::text AS version, value FROM user_preferences
            WHERE user_id = ${input.userId.toLowerCase()} AND namespace = ${SAFE_MONEY_NAMESPACE}
          `;
          try {
            return safeMoneyAnswer(row ? Number(row.version) : 0, parseStoredSafeMoney(row?.value ?? null));
          } catch (cause) {
            throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'identity.safe_money_record_invalid', cause });
          }
        },
        codedRefusal,
      ),
    }),
  });
}
