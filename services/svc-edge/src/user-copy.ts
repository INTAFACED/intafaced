/**
 * User-visible copy for svc-edge public / proxy refuse paths.
 *
 * Every string a client reads from a refuse on the public door or proxy goes
 * through @intafaced/i18n. Mode is prod on purpose: a missing key must not throw
 * on a live geo-block or origin refuse, and must not invent English — tUnsafe
 * renders the dotted key name, which is greppable and not blank.
 *
 * Catalog keys that already exist on tip are aliased from edge error codes.
 * Codes with no catalog row stay the code itself until a catalog PR adds copy.
 * Operator / admin diagnostic sentences stay on structured fields and ops doors.
 */
import { createTranslator } from '@intafaced/i18n';

const translator = createTranslator('en', undefined, { mode: 'prod', onMissing: () => undefined });

const CATALOG_ALIAS: Readonly<Record<string, string>> = {
  'edge.no_route': 'error.notFound',
  'edge.s2s_not_proxied': 'error.notFound',
  'edge.unresolvable_path': 'error.notFound',
  'edge.origin_not_allowed': 'error.forbidden',
  'auth.csrf_origin_required': 'error.forbidden',
  'edge.rate_limited': 'error.rateLimited',
  'edge.upstream_unavailable': 'error.network',
  'edge.upstream_unwired': 'error.network',
  'edge.authority_unavailable': 'error.generic',
  'edge.geo_blocked': 'error.region.blocked',
  'edge.geo_region_unknown': 'error.region.blocked',
  'edge.kill_switch_undecidable': 'error.generic',
  'edge.network_flagged': 'error.forbidden',
  'edge.network_dark': 'error.network',
  'edge.network_unconfigured': 'error.generic',
  'edge.api_key_denied': 'error.forbidden',
  'auth.scope_denied': 'error.agentMoneyRefused',
  'edge.explorer_live_write_refused': 'error.explorerLiveWriteRefused',
  'edge.api_key_revoked': 'error.forbidden',
  'edge.api_key_expired': 'error.forbidden',
  account_frozen: 'error.forbidden',
  'edge.request_unsigned': 'error.forbidden',
  'edge.request_stale': 'error.forbidden',
  'edge.request_future': 'error.forbidden',
  'edge.request_tampered': 'error.forbidden',
  'edge.request_replay': 'error.forbidden',
  'edge.request_window_unset': 'error.generic',
  'env.mismatch': 'error.forbidden',
  'edge.limits_unset': 'error.generic',
  'edge.cost_unset': 'error.generic',
  'edge.api_key_bearer_required': 'error.forbidden',
  // Framework refusals renamed by the envelope (reply-envelope.ts). `edge.request_invalid` and
  // `edge.internal_error` have no row on purpose: they take the sentence for their status (`refusalCopy`).
  'edge.body_too_large': 'error.generic',
  'edge.unsupported_media_type': 'error.generic',
};

function hasCopy(key: string): boolean {
  return translator.tUnsafe(CATALOG_ALIAS[key] ?? key, {}) !== (CATALOG_ALIAS[key] ?? key);
}

export function refusalCopy(code: string | undefined, status: number): string {
  if (code && hasCopy(code)) return userCopy(code);
  if (status === 401 || status === 403) return userCopy('error.forbidden');
  if (status === 404) return userCopy('error.notFound');
  if (status === 429) return userCopy('error.rateLimited');
  return userCopy('error.generic');
}

export function userCopy(key: string, params: Readonly<Record<string, string | number | bigint>> = {}): string {
  return translator.tUnsafe(CATALOG_ALIAS[key] ?? key, params);
}
