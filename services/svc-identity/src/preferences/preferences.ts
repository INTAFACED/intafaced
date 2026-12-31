import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import { transaction } from '@intafaced/db';
import type { Context } from '@intafaced/contracts';
import { UI_VIEW_NAMESPACE, parseUiView, type UiViewValue } from './ui-view.js';
import {
  ADDRESS_WATCHES_NAMESPACE,
  TOKEN_WATCHLIST_NAMESPACE,
  parseAddressWatches,
  parseTokenWatchlist,
  type AddressWatchesValue,
  type TokenWatchlistValue,
} from './protocol-watches.js';
import { SAFE_MONEY_NAMESPACE, parseSafeMoney, type SafeMoneyPreferenceValue } from './safe-money.js';
import {
  SETUP_CHARTS_NAMESPACE,
  SETUP_DESKS_NAMESPACE,
  SETUP_NAMESPACES,
  SETUP_SETTINGS_NAMESPACE,
  setupValueSchema,
  type SetupNamespace,
  type SetupValue,
} from '@intafaced/contracts/setup-preferences';
import { parseSetup } from './setup.js';
import type { SavedScreensValue, WatchlistsValue } from '@intafaced/contracts/watchlists-preferences';
import {
  NO_WATCHLIST_CAPS,
  SAVED_SCREENS_NAMESPACE,
  WATCHLISTS_NAMESPACE,
  checkSavedScreenGrowth,
  checkWatchlistGrowth,
  parseSavedScreensShape,
  parseWatchlistsShape,
  type WatchlistCaps,
} from './watchlists.js';
import {
  PREFERENCES_CLIENT_ID_UNSET,
  PREFERENCES_IDEMPOTENCY_CONFLICT,
  PREFERENCES_NAMESPACE_UNKNOWN,
  PREFERENCES_VALUE_INVALID,
  PREFERENCES_VERSION_CONFLICT,
  PREFERENCES_VERSION_UNSET,
} from './preference-codes.js';
import { stableJson } from './stable-json.js';

const RECEIPT_RETENTION_DAYS = 30;

export type PreferenceNamespace =
  | typeof UI_VIEW_NAMESPACE
  | typeof WATCHLISTS_NAMESPACE
  | typeof SAVED_SCREENS_NAMESPACE
  | typeof TOKEN_WATCHLIST_NAMESPACE
  | typeof ADDRESS_WATCHES_NAMESPACE
  | typeof SAFE_MONEY_NAMESPACE
  | SetupNamespace;
export type PreferenceValue =
  UiViewValue | WatchlistsValue | SavedScreensValue | TokenWatchlistValue | AddressWatchesValue | SafeMoneyPreferenceValue | SetupValue;

export type PreferenceSettings = {
  readonly displayCurrencies: readonly string[];
  readonly watchlists?: WatchlistCaps;
};
const NO_SETTINGS: PreferenceSettings = { displayCurrencies: [], watchlists: NO_WATCHLIST_CAPS };

export class PreferencesError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly current?: { version: number; value: PreferenceValue | null },
  ) {
    super(message);
    this.name = 'PreferencesError';
  }
}

export type PreferenceView =
  | { readonly namespace: typeof UI_VIEW_NAMESPACE; readonly version: number; readonly value: UiViewValue | null }
  | { readonly namespace: typeof WATCHLISTS_NAMESPACE; readonly version: number; readonly value: WatchlistsValue | null }
  | { readonly namespace: typeof SAVED_SCREENS_NAMESPACE; readonly version: number; readonly value: SavedScreensValue | null }
  | { readonly namespace: typeof TOKEN_WATCHLIST_NAMESPACE; readonly version: number; readonly value: TokenWatchlistValue | null }
  | { readonly namespace: typeof ADDRESS_WATCHES_NAMESPACE; readonly version: number; readonly value: AddressWatchesValue | null }
  | { readonly namespace: typeof SAFE_MONEY_NAMESPACE; readonly version: number; readonly value: SafeMoneyPreferenceValue | null }
  | { readonly namespace: SetupNamespace; readonly version: number; readonly value: SetupValue | null };

type StoredResult = {
  outcome: 'stored' | 'conflict';
  namespace: PreferenceNamespace;
  version: number;
  value: PreferenceValue | null;
  code?: typeof PREFERENCES_VERSION_CONFLICT;
};

type ReceiptResult = { outcome: 'stored' | 'conflict'; version: number };

function callerId(context: Context): string {
  const principal = context.principal;
  if (!principal || context.service !== null || !principal.userId) {
    throw new PreferencesError('A signed-in account is required', 'operator.denied');
  }
  return principal.userId.toLowerCase();
}

interface Namespace {
  shape: (value: unknown, settings: PreferenceSettings) => PreferenceValue;
  growth?: (next: PreferenceValue, stored: PreferenceValue | null, settings: PreferenceSettings) => void;
}

const NAMESPACES: Readonly<Record<PreferenceNamespace, Namespace>> = {
  [UI_VIEW_NAMESPACE]: { shape: (value) => parseUiView(value) },
  [WATCHLISTS_NAMESPACE]: {
    shape: (value) => parseWatchlistsShape(value),
    growth: (next, stored, settings) =>
      checkWatchlistGrowth(next as WatchlistsValue, stored as WatchlistsValue | null, settings.watchlists ?? NO_WATCHLIST_CAPS),
  },
  [SAVED_SCREENS_NAMESPACE]: {
    shape: (value) => parseSavedScreensShape(value),
    growth: (next, stored, settings) =>
      checkSavedScreenGrowth(next as SavedScreensValue, stored as SavedScreensValue | null, settings.watchlists ?? NO_WATCHLIST_CAPS),
  },
  [TOKEN_WATCHLIST_NAMESPACE]: { shape: (value) => parseTokenWatchlist(value) },
  [ADDRESS_WATCHES_NAMESPACE]: { shape: (value) => parseAddressWatches(value) },
  [SAFE_MONEY_NAMESPACE]: { shape: (value) => parseSafeMoney(value) },
  [SETUP_DESKS_NAMESPACE]: { shape: (value) => parseSetup(value) },
  [SETUP_CHARTS_NAMESPACE]: { shape: (value) => parseSetup(value) },
  [SETUP_SETTINGS_NAMESPACE]: { shape: (value) => parseSetup(value) },
};

function requireNamespace(namespace: string): PreferenceNamespace {
  if (!Object.prototype.hasOwnProperty.call(NAMESPACES, namespace)) {
    throw new PreferencesError(`${PREFERENCES_NAMESPACE_UNKNOWN}: ${namespace}`, PREFERENCES_NAMESPACE_UNKNOWN);
  }
  return namespace as PreferenceNamespace;
}

function refusedAs(err: unknown): PreferencesError {
  const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : PREFERENCES_VALUE_INVALID;
  return new PreferencesError(code, code);
}

/**
 * An older desk kept its layouts under a name that a setup uses now, in a shape nobody reads any more. Such a record counts as nothing arranged, at its own
 * version, so that the next change is written in its place. Otherwise every look at it would fail, and those desks would never follow their person.
 */
function readable(namespace: PreferenceNamespace, value: PreferenceValue): PreferenceValue | null {
  const setup = (SETUP_NAMESPACES as readonly string[]).includes(namespace);
  return setup && !setupValueSchema.safeParse(value).success ? null : value;
}

export async function getPreferences(sql: Sql, context: Context, namespace: string): Promise<PreferenceView> {
  const userId = callerId(context);
  const named = requireNamespace(namespace);
  const [row] = await sql<Array<{ version: string; value: PreferenceValue }>>`
    SELECT version::text AS version, value FROM user_preferences WHERE user_id = ${userId} AND namespace = ${named}
  `;
  if (!row) return { namespace: named, version: 0, value: null } as PreferenceView;
  return { namespace: named, version: Number(row.version), value: readable(named, row.value) } as PreferenceView;
}

function fingerprint(namespace: string, value: PreferenceValue, ifVersion: number): string {
  return createHash('sha256').update(stableJson({ namespace, value, ifVersion })).digest('hex');
}

export async function setPreferences(
  sql: Sql,
  context: Context,
  input: { namespace: string; value?: unknown; ifVersion: number; clientRequestId: string },
  settings: PreferenceSettings = NO_SETTINGS,
): Promise<StoredResult> {
  const userId = callerId(context);
  const namespace = requireNamespace(input.namespace);
  const clientRequestId = input.clientRequestId.trim();
  if (clientRequestId.length < 1 || clientRequestId.length > 200) {
    throw new PreferencesError(PREFERENCES_CLIENT_ID_UNSET, PREFERENCES_CLIENT_ID_UNSET);
  }
  if (!Number.isSafeInteger(input.ifVersion) || input.ifVersion < 0) {
    throw new PreferencesError(PREFERENCES_VERSION_UNSET, PREFERENCES_VERSION_UNSET);
  }
  let value: PreferenceValue;
  try {
    value = NAMESPACES[namespace].shape(input.value, settings);
  } catch (err) {
    throw refusedAs(err);
  }
  const hash = fingerprint(namespace, value, input.ifVersion);
  const stored = await transaction(sql, async (tx) => {
    await tx`
      DELETE FROM user_preference_receipts
      WHERE user_id = ${userId} AND created_at < now() - make_interval(days => ${RECEIPT_RETENTION_DAYS}::int)
    `;
    const [prior] = await tx<Array<{ fingerprint: string; result: ReceiptResult }>>`
      SELECT fingerprint, result FROM user_preference_receipts
      WHERE user_id = ${userId} AND client_request_id = ${clientRequestId}
      FOR UPDATE
    `;
    if (prior) {
      if (prior.fingerprint !== hash) {
        throw new PreferencesError(PREFERENCES_IDEMPOTENCY_CONFLICT, PREFERENCES_IDEMPOTENCY_CONFLICT);
      }
      if (prior.result.outcome === 'stored') return { outcome: 'stored', namespace, version: prior.result.version, value } as StoredResult;
      const [now] = await tx<Array<{ version: string; value: PreferenceValue }>>`
        SELECT version::text AS version, value FROM user_preferences WHERE user_id = ${userId} AND namespace = ${namespace}
      `;
      return {
        outcome: 'conflict',
        code: PREFERENCES_VERSION_CONFLICT,
        namespace,
        version: now ? Number(now.version) : 0,
        value: now?.value ?? null,
      } as StoredResult;
    }
    const [current] = await tx<Array<{ version: string; value: PreferenceValue }>>`
      SELECT version::text AS version, value FROM user_preferences
      WHERE user_id = ${userId} AND namespace = ${namespace}
      FOR UPDATE
    `;
    const currentVersion = current ? Number(current.version) : 0;
    const currentValue = current?.value ?? null;
    let result: StoredResult;
    if (currentVersion !== input.ifVersion) {
      result = {
        outcome: 'conflict',
        code: PREFERENCES_VERSION_CONFLICT,
        namespace,
        version: currentVersion,
        value: currentValue,
      };
    } else if (current && stableJson(value) === stableJson(currentValue)) {
      return { outcome: 'stored', namespace, version: currentVersion, value: currentValue } as StoredResult;
    } else {
      try {
        NAMESPACES[namespace].growth?.(value, currentValue, settings);
      } catch (err) {
        throw refusedAs(err);
      }
      if (!current) {
        const inserted = await tx<Array<{ version: string }>>`
          INSERT INTO user_preferences (user_id, namespace, value, version)
          VALUES (${userId}, ${namespace}, ${tx.json(value as never)}, 1)
          ON CONFLICT (user_id, namespace) DO NOTHING
          RETURNING version::text AS version
        `;
        result = inserted[0]
          ? { outcome: 'stored', namespace, version: 1, value }
          : { outcome: 'conflict', code: PREFERENCES_VERSION_CONFLICT, namespace, version: currentVersion, value: currentValue };
      } else {
        const next = currentVersion + 1;
        const updated = await tx<Array<{ version: string }>>`
          UPDATE user_preferences
          SET value = ${tx.json(value as never)}, version = ${next}, updated_at = now()
          WHERE user_id = ${userId} AND namespace = ${namespace} AND version = ${currentVersion}
          RETURNING version::text AS version
        `;
        result = updated[0]
          ? { outcome: 'stored', namespace, version: next, value }
          : { outcome: 'conflict', code: PREFERENCES_VERSION_CONFLICT, namespace, version: currentVersion, value: currentValue };
      }
    }
    const receipt: ReceiptResult = { outcome: result.outcome, version: result.version };
    const kept = await tx<Array<{ client_request_id: string }>>`
      INSERT INTO user_preference_receipts (user_id, client_request_id, fingerprint, result)
      VALUES (${userId}, ${clientRequestId}, ${hash}, ${tx.json(receipt as never)})
      ON CONFLICT (user_id, client_request_id) DO NOTHING
      RETURNING client_request_id
    `;
    if (kept.length === 0) {
      throw Object.assign(new Error('receipt written by a concurrent request'), { code: '40001' });
    }
    return result;
  });
  if (stored.outcome === 'conflict') {
    throw new PreferencesError(PREFERENCES_VERSION_CONFLICT, PREFERENCES_VERSION_CONFLICT, {
      version: stored.version,
      value: stored.value,
    });
  }
  return stored;
}
