/**
 * The customer app's calls to the identity service's developer sandboxes (`identity.developerSandboxes.*`) and to the
 * pay service's sandbox store (`pay.sandboxFunds.*`), tRPC through the edge. The shapes are the contract's, so a reply that does not match is refused, never shown.
 */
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

/** The request id comes from the list this page read and the name asked for, so a retry after a lost reply returns that sandbox. */
export const createSandbox = (api: ApiClient, userId: string, listed: SandboxList['sandboxes'], name: string) =>
  api.call(IDENTITY_DEVELOPER_SANDBOXES_CREATE, { name, requestId: sandboxCreateRequestId(userId, listed, name) });

/** The sandbox's TEST balance, from the pay service's sandbox store (never the ledger). */
export const readSandboxBalance = (api: ApiClient, sandboxId: string, signal?: AbortSignal) =>
  api.call(PAY_SANDBOX_FUNDS_BALANCE, { sandboxId }, { signal });

/** One press of Fund. The request id carries the balance version this page read, so a double press is one change. */
export const fundSandbox = (api: ApiClient, userId: string, read: SandboxBalance) =>
  api.call(PAY_SANDBOX_FUNDS_FUND, { sandboxId: read.sandboxId, requestId: sandboxFundRequestId(userId, read.sandboxId, read.version) });

/** One press of Reset, keyed the same way. */
export const resetSandbox = (api: ApiClient, userId: string, read: SandboxBalance) =>
  api.call(PAY_SANDBOX_FUNDS_RESET, { sandboxId: read.sandboxId, requestId: sandboxResetRequestId(userId, read.sandboxId, read.version) });

/** What a key may do, as the form offers it. Trade is offered so the service can refuse it by name. */
export const KEY_PRESETS = {
  payments: ['pay:read', 'pay:write'],
  read: ['pay:read'],
  trade: ['trade:read', 'trade:write'],
} as const satisfies Record<string, readonly string[]>;
export type KeyPreset = keyof typeof KEY_PRESETS;

/** One sandbox key create, confirmed with a passkey. With no factor the service answers `auth.step_up_required`. */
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

/** What the address under /developers/sandbox names. */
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
