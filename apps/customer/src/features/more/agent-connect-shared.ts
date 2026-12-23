import type { ApiResult } from '../../shared/api';
import type { agentConnectCopy } from './agent-connect-copy';

export type Failed = Extract<ApiResult<unknown>, { ok: false }>;
export type Words = ReturnType<typeof agentConnectCopy.useCopy>['t'];
/** `code`: why it was refused, for support and tests; the person reads the words. `unlinked`: the wallet is open in the browser but the server doesn't count it as this person's, so the note offers the page that links it. */
export type Note = { text: string; failed: boolean; unlinked?: boolean; code?: string };

const REFUSAL_KEYS = {
  'refused.auth.agent_scope_forbidden': true,
  'refused.auth.scope_empty': true,
  'refused.identity.key_name_invalid': true,
  'refused.identity.key_name_taken': true,
  'refused.identity.key_expiry_invalid': true,
  'refused.auth.webauthn_invalid': true,
  'refused.auth.passkey_missing': true,
  'refused.agents.account_ceiling_unset': true,
  'refused.agents.account_venue_no_sub_accounts': true,
  'refused.trade.wallet_connection_none': true,
  'refused.trade.wallet_connection_expired': true,
} as const;
type RefusalKey = keyof typeof REFUSAL_KEYS;

export function refusalText(t: Words, failed: Pick<Failed, 'code' | 'message'>): string {
  const key = `refused.${failed.code ?? ''}`;
  if (failed.code && key in REFUSAL_KEYS) return t(key as RefusalKey);
  return t('refusedOther', { message: failed.message || failed.code || '' });
}

export const isUnlinked = (code: string | undefined): boolean =>
  code === 'trade.wallet_connection_none' || code === 'trade.wallet_connection_expired';

export const refusedNote = (t: Words, failed: Pick<Failed, 'code' | 'message'>): Note => ({
  text: refusalText(t, failed),
  failed: true,
  unlinked: isUnlinked(failed.code),
  code: failed.code,
});

export const STEP_UP_REQUIRED = 'identity.step_up_required';

export const stepUpWords = (t: Words, why: 'stepUpWhy' | 'connectStepUpWhy' | 'loosenWhy') => ({
  why: t(why),
  code: t('stepUpCode'),
  codeHint: t('stepUpCodeHint'),
  codeShort: t('stepUpCodeShort'),
  noFactor: t('stepUpNoFactor'),
});

export const STEP_KEY: Record<
  string,
  'step_open_sub_account' | 'step_approve_agent' | 'step_move_in' | 'step_move_out' | 'step_revoke_agent'
> = {
  open_sub_account: 'step_open_sub_account',
  approve_agent: 'step_approve_agent',
  move_in: 'step_move_in',
  move_out: 'step_move_out',
  revoke_agent: 'step_revoke_agent',
};
