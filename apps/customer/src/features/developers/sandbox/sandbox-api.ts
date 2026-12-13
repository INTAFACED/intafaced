import {
  sandboxCreateRequestId,
  sandboxFundRequestId,
  sandboxKeyCreateOutputSchema,
  sandboxKeyCreateRequestId,
  sandboxResetRequestId,
  type SandboxBalance,
  type SandboxDetail,
  type SandboxKeyCreateInput,
  type SandboxList,
} from '@intafaced/contracts/developer-sandboxes';
import type { ApiClient } from '../../../shared/api';
import { requestPasskeyAssertion } from '../../session';
import {
  PAY_SANDBOX_FUNDS_BALANCE,
  PAY_SANDBOX_FUNDS_FUND,
  PAY_SANDBOX_FUNDS_RESET,
} from '@intafaced/contracts/pay-sandbox-funds-procedures';
import {
  IDENTITY_DEVELOPER_SANDBOXES_LIST,
  IDENTITY_DEVELOPER_SANDBOXES_GET,
  IDENTITY_DEVELOPER_SANDBOXES_CREATE,
  IDENTITY_DEVELOPER_SANDBOXES_CREATE_KEY,
} from '@intafaced/contracts/identity-developer-sandboxes-procedures';
import { callAs } from '../../../shared/api';

export const readSandboxes = (api: ApiClient, signal?: AbortSignal) => api.call(IDENTITY_DEVELOPER_SANDBOXES_LIST, undefined, { signal });

export const readSandbox = (api: ApiClient, sandboxId: string, signal?: AbortSignal) =>
  api.call(IDENTITY_DEVELOPER_SANDBOXES_GET, { sandboxId }, { signal });

export const createSandbox = (api: ApiClient, userId: string, listed: SandboxList['sandboxes'], name: string) =>
  api.call(IDENTITY_DEVELOPER_SANDBOXES_CREATE, { name, requestId: sandboxCreateRequestId(userId, listed, name) });

export const readSandboxBalance = (api: ApiClient, sandboxId: string, signal?: AbortSignal) =>
  api.call(PAY_SANDBOX_FUNDS_BALANCE, { sandboxId }, { signal });

export const fundSandbox = (api: ApiClient, userId: string, read: SandboxBalance) =>
  api.call(PAY_SANDBOX_FUNDS_FUND, { sandboxId: read.sandboxId, requestId: sandboxFundRequestId(userId, read.sandboxId, read.version) });

export const resetSandbox = (api: ApiClient, userId: string, read: SandboxBalance) =>
  api.call(PAY_SANDBOX_FUNDS_RESET, { sandboxId: read.sandboxId, requestId: sandboxResetRequestId(userId, read.sandboxId, read.version) });

export const KEY_PRESETS = {
  payments: ['pay:read', 'pay:write'],
  read: ['pay:read'],
  trade: ['trade:read', 'trade:write'],
} as const satisfies Record<string, readonly string[]>;
export type KeyPreset = keyof typeof KEY_PRESETS;

export async function createSandboxKey(
  api: ApiClient,
  userId: string,
  sandbox: SandboxDetail,
  asked: Omit<SandboxKeyCreateInput, 'requestId' | 'sandboxId'>,
  signal?: AbortSignal,
) {
  const assertion = await requestPasskeyAssertion(api, signal);
  if (!assertion.ok) return assertion;
  const sandboxId = sandbox.sandbox.id;
  return callAs(
    api,
    IDENTITY_DEVELOPER_SANDBOXES_CREATE_KEY,
    {
      ...asked,
      sandboxId,
      requestId: sandboxKeyCreateRequestId(userId, sandboxId, sandbox.keys, asked),
      factorProof: { webauthn: assertion.data },
    },
    sandboxKeyCreateOutputSchema,
    { signal, keepSessionFor: ['auth.webauthn_invalid'] },
  );
}

export function sandboxRoute(
  path: string,
): { kind: 'list' } | { kind: 'test-values' } | { kind: 'sandbox'; id: string } | { kind: 'new-key'; id: string } | { kind: 'unknown' } {
  const clean = path.split(/[?#]/)[0]!.replace(/\/+$/, '');
  if (clean === '/developers/sandbox') return { kind: 'list' };
  if (clean === '/developers/sandbox/test-values') return { kind: 'test-values' };
  const match = /^\/developers\/sandbox\/([0-9a-f-]{36})(\/keys\/new)?$/i.exec(clean);
  if (!match) return { kind: 'unknown' };
  return match[2] ? { kind: 'new-key', id: match[1]!.toLowerCase() } : { kind: 'sandbox', id: match[1]!.toLowerCase() };
}
