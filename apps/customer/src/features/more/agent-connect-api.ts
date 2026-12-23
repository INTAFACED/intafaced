import { apiKeyCreateOutputSchema, apiKeyCreateRequestId, type ApiKeyCreateOutput, type ApiKeyList } from '@intafaced/contracts/api-keys';
import { IDENTITY_DEVELOPER_KEYS_LIST, IDENTITY_DEVELOPER_KEYS_REVOKE } from '@intafaced/contracts/identity-developer-keys-procedures';
import {
  venueAgentActivitySchema,
  venueAgentRevokeSchema,
  type VenueAgentActivity,
  type VenueAgentActivityRow,
  type VenueAgentRevoke,
} from '@intafaced/contracts/trade-venue-door';
import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import { requestPasskeyAssertion } from '../session';
import type { StepUpBegin } from '../account';
import { type HashedAction, type TypedDataDocument, withDomainTypes } from '../protocol';
import { callAs } from '../../shared/api';
import { formatAmount, parseAmount } from '../../shared/money';
import { agentLimitsStepUpFields, type AgentLimitValues } from '@intafaced/contracts/agent-limits-step-up';
import { IDENTITY_DEVELOPER_KEYS_CREATE } from '@intafaced/contracts/identity-developer-keys-records';
import {
  agentPermissionSchema,
  agentTermsSchema,
  agentNextSchema,
  agentOpeningSchema,
  agentAccountSchema,
  agentAccountsSchema,
  agentConnectionSchema,
  agentConnectionsSchema,
  walletDomain,
} from '@intafaced/contracts/customer-more-agent-connect-api';

export type AgentPermission = z.infer<typeof agentPermissionSchema>;

export type AgentTerms = z.infer<typeof agentTermsSchema>;

export type AgentOpening = z.infer<typeof agentOpeningSchema>;

export type AgentNext = z.infer<typeof agentNextSchema>;

export type AgentAccount = z.infer<typeof agentAccountSchema>;

export type AgentConnection = z.infer<typeof agentConnectionSchema>;

export type AgentActivityRow = VenueAgentActivityRow;
export type AgentRevoke = VenueAgentRevoke;

export function walletTypedData(typed: AgentNext['prepared']['typedData']): TypedDataDocument | null {
  const withTypes = withDomainTypes(typed);
  const domain = walletDomain.safeParse(withTypes.domain);
  return domain.success ? { ...withTypes, domain: domain.data } : null;
}

/** What the account's next signature does, in the words of the account the person sees: the wallet signs a hash only when it is of exactly this. */
export function hashedActionOf(account: AgentAccount, next: AgentNext): HashedAction | undefined {
  const { nonce } = next.prepared;
  if (nonce === undefined) return undefined;
  if (next.step === 'open_sub_account') return { kind: 'open_sub_account', name: account.name, nonce };
  const move = account.moves?.find((m) => m.actionKey === next.actionKey);
  if (!move || account.subAccount === null || account.asset !== 'USDC') return undefined;
  const direction = move.direction === 'into_sub_account' ? 'in' : 'out';
  return { kind: 'move_sub_account', direction, subAccount: account.subAccount, usdc: move.amount, nonce };
}

const BASE = '/venue/agent-accounts';

export function readAgentTerms(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<AgentTerms>> {
  return api.rest(`${BASE}/terms`, agentTermsSchema, { signal });
}

export function readAgentOpening(api: ApiClient, owner: string, signal?: AbortSignal): Promise<ApiResult<AgentOpening>> {
  return api.rest(`${BASE}/opening`, agentOpeningSchema, { query: { owner }, signal });
}

export function readAgentAccounts(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<{ accounts: AgentAccount[] }>> {
  return api.rest(BASE, agentAccountsSchema, { signal });
}

export type RevokeWaiting = { keyId: string; accountId: string };

export function readAgentConnections(
  api: ApiClient,
  signal?: AbortSignal,
): Promise<ApiResult<{ connections: AgentConnection[]; revokesWaiting: RevokeWaiting[] }>> {
  return api.rest(`${BASE}/connections`, agentConnectionsSchema, { signal });
}

export function readKeys(api: ApiClient, signal?: AbortSignal): Promise<ApiResult<ApiKeyList>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_LIST, { limit: 200 }, { signal });
}

export function venueTotal(account: AgentAccount): string | null {
  if (!account.balances) return null;
  const own = account.balances.value.filter((b) => b.asset === account.asset || b.asset === account.balanceAsset);
  if (own.length < 2) return own[0]?.total ?? '0';
  return formatAmount(own.reduce((sum, b) => sum + parseAmount(b.total), 0n));
}

export function canonical(amount: string): string | null {
  const match = /^([0-9]+)(?:\.([0-9]+))?$/.exec(amount.trim());
  if (!match) return null;
  const whole = BigInt(match[1]!).toString();
  const frac = (match[2] ?? '').replace(/0+$/, '');
  return frac === '' ? whole : `${whole}.${frac}`;
}

export function createStepUp(ask: { accountId: string; owner: string; asset: string; cap: string; fund: string }): StepUpBegin {
  return {
    scope: 'trade.step_up.venue.agentAccount',
    purpose: 'venue.agentAccount',
    target: ask.accountId,
    amount: ask.fund,
    fields: { accountId: ask.accountId, owner: ask.owner, asset: ask.asset, cap: ask.cap, fund: ask.fund },
  };
}

export function createAgentAccount(
  api: ApiClient,
  ask: { accountId: string; owner: string; asset: string; cap: string; fund: string },
  stepUpApprovalId: string | null,
): Promise<ApiResult<AgentAccount>> {
  return api.rest(BASE, agentAccountSchema, { method: 'POST', body: { ...ask, stepUpApprovalId } });
}

export function submitAgentAction(
  api: ApiClient,
  accountId: string,
  actionKey: string,
  signature: { digest: string; signature: string; signedBy: string },
): Promise<ApiResult<AgentAccount>> {
  return api.rest(`${BASE}/${encodeURIComponent(accountId)}/submit`, agentAccountSchema, {
    method: 'POST',
    body: { actionKey, signature },
  });
}

export function abandonAgentAccount(api: ApiClient, accountId: string): Promise<ApiResult<AgentAccount>> {
  return api.rest(`${BASE}/${encodeURIComponent(accountId)}/abandon`, agentAccountSchema, { method: 'POST', body: {} });
}

type Signature = { digest: string; signature: string; signedBy: string };
const accountPost = (api: ApiClient, accountId: string, action: string, body: Record<string, unknown>) =>
  api.rest(`${BASE}/${encodeURIComponent(accountId)}/${action}`, agentAccountSchema, { method: 'POST', body });

export function moveAgentFunds(
  api: ApiClient,
  accountId: string,
  direction: 'fund' | 'withdraw',
  moveId: string,
  amount: string,
): Promise<ApiResult<AgentAccount>> {
  return accountPost(api, accountId, direction, { moveId, amount });
}

/** A change of the funding cap, or of one or more caps on the assistant's orders: each has its own route. */
export type AgentLimitsAsk = { cap: string } | { maxOrderNotional?: string; maxLeverage?: string; maxDailyLoss?: string };

export function standingLimits(account: AgentAccount): AgentLimitValues {
  return { cap: account.cap, ...account.limits };
}

export function limitsStepUp(account: AgentAccount, ask: AgentLimitsAsk): StepUpBegin {
  return {
    scope: 'trade.step_up.venue.agentLimits',
    purpose: 'venue.agentLimits',
    target: account.accountId,
    fields: agentLimitsStepUpFields(account.accountId, standingLimits(account), ask),
  };
}

export function changeAgentLimits(
  api: ApiClient,
  accountId: string,
  ask: AgentLimitsAsk,
  stepUpApprovalId?: string,
): Promise<ApiResult<AgentAccount>> {
  return accountPost(api, accountId, 'cap' in ask ? 'cap' : 'limits', { ...ask, ...(stepUpApprovalId ? { stepUpApprovalId } : {}) });
}

export function closeAgentAccount(api: ApiClient, accountId: string): Promise<ApiResult<AgentAccount>> {
  return accountPost(api, accountId, 'close', {});
}

export function readAgentActivity(api: ApiClient, keyId: string, signal?: AbortSignal): Promise<ApiResult<VenueAgentActivity>> {
  return api.rest(`${BASE}/connections/${encodeURIComponent(keyId)}/activity`, venueAgentActivitySchema, { signal });
}

export async function revokeAssistantKey(api: ApiClient, keyId: string): Promise<ApiResult<null>> {
  const off = await api.call(IDENTITY_DEVELOPER_KEYS_REVOKE, { keyId });
  return off.ok ? { ok: true, data: null } : off;
}

export function revokeAssistant(
  api: ApiClient,
  keyId: string,
  signed?: { actionKey: string; signature: Signature },
): Promise<ApiResult<AgentRevoke>> {
  return api.rest(`${BASE}/connections/${encodeURIComponent(keyId)}/revoke`, venueAgentRevokeSchema, {
    method: 'POST',
    body: signed ?? {},
  });
}

export const ASSISTANT_SCOPES = ['trade:read', 'trade:write'] as const;
export const WITHDRAW_SCOPE = 'trade:withdraw';

export async function createAssistantKey(
  api: ApiClient,
  userId: string,
  listed: ApiKeyList['keys'],
  asked: { name: string; scopes: string[]; expiresAt?: string },
  signal?: AbortSignal,
): Promise<ApiResult<ApiKeyCreateOutput>> {
  const assertion = await requestPasskeyAssertion(api, signal);
  if (!assertion.ok) return assertion;
  const input = { ...asked, kind: 'agent' as const };
  return callAs(
    api,
    IDENTITY_DEVELOPER_KEYS_CREATE,
    { ...input, requestId: apiKeyCreateRequestId(userId, listed, input), factorProof: { webauthn: assertion.data } },
    apiKeyCreateOutputSchema,
    { signal, keepSessionFor: ['auth.mfa_invalid', 'auth.webauthn_invalid'] },
  );
}

export function connectStepUp(keyId: string, accountId: string): StepUpBegin {
  return {
    scope: 'trade.step_up.venue.agentConnect',
    purpose: 'venue.agentConnect',
    target: keyId,
    fields: { keyId, accountId },
  };
}

export function connectAssistant(
  api: ApiClient,
  accountId: string,
  keyId: string,
  stepUpApprovalId: string | null,
): Promise<ApiResult<AgentConnection>> {
  return api.rest(`${BASE}/${encodeURIComponent(accountId)}/connections`, agentConnectionSchema, {
    method: 'POST',
    body: { keyId, stepUpApprovalId },
  });
}

export function mcpSetup(apiUrl: string, key: string, signingSecret: string | null): string {
  const env: Record<string, string> = { INTAFACED_API_URL: apiUrl, INTAFACED_AGENT_KEY: key };
  if (signingSecret) env.INTAFACED_AGENT_SIGNING_SECRET = signingSecret;
  return JSON.stringify({ mcpServers: { intafaced: { command: 'node', args: ['packages/assistant-mcp/src/server.ts'], env } } }, null, 2);
}
