import { createTranslator } from '@intafaced/i18n';
import type { TokenError } from './token-service.js';

const translator = createTranslator('en', undefined, { mode: 'prod', onMissing: () => undefined });

const CATALOG_ALIAS: Readonly<Record<string, string>> = {
  'ledger.insufficient_funds': 'error.insufficientFunds',
};

export const TOKEN_REFUSAL_COPY = {
  'token.stake_not_found': 'We could not find that stake.',
  'token.stake_locked': 'This stake is still locked.',
  'token.stake_closed': 'This stake is already closed.',
  'token.stake_conflict': 'That stake is already being changed. Try again.',
  'token.stake_id_required': 'A stake needs an id from you before it can be opened.',
  'token.stake_claim_missing': 'The stake could not be confirmed. Try again.',
  'token.stake_ledger_mismatch': 'This stake does not match the ledger, so it cannot be used.',
  'token.params_missing': 'Token settings are not installed.',
  'token.params_invalid': 'Those token settings are not valid.',
  'token.params_unset': 'Token settings are not set.',
  'token.fee_discount_stale': 'The fee discount schedule changed since this was approved. Read it again and approve the new change.',
  'token.fee_discount_invalid': 'That fee discount schedule is not valid.',
  'token.stakes_list_limit_unset': 'The stake list size is not set.',
} as const satisfies Record<TokenError['code'], string>;

export const TOKEN_WIRE_COPY = {
  'token.unauthenticated': 'Service credentials are required.',
  'token.forbidden': 'You do not have access to this.',
  'token.ledger_unwired': 'The ledger is not connected.',
  'token.ledger_unprobed': 'The ledger connection has not been checked.',
} as const;

const REFUSAL_COPY: Readonly<Record<string, string>> = { ...TOKEN_REFUSAL_COPY, ...TOKEN_WIRE_COPY };

type RefusalCode = keyof typeof TOKEN_REFUSAL_COPY | keyof typeof TOKEN_WIRE_COPY;

const CONFIG_NAME = /^token_params\.[A-Za-z0-9_.]+$/;

export function userCopy(key: string, params: Readonly<Record<string, string | number | bigint>> = {}): string {
  if (key === 'token.params_unset') {
    const base = TOKEN_REFUSAL_COPY['token.params_unset'];
    const config = params.config;
    if (typeof config === 'string' && CONFIG_NAME.test(config)) return `${base} Missing ${config}.`;
    return base;
  }
  if (Object.prototype.hasOwnProperty.call(REFUSAL_COPY, key)) {
    return REFUSAL_COPY[key as RefusalCode]!;
  }
  return translator.tUnsafe(CATALOG_ALIAS[key] ?? key, params);
}
