import { createHash } from 'node:crypto';
import { AGENT_KEY_ACTION_REFUSAL, type AgentHeldAction } from '@intafaced/contracts/api-keys';
import { IDENTITY_DEVELOPER_KEYS_HOLD_AGENT_ACTION } from '@intafaced/contracts/identity-developer-keys-procedures';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { identityCallHeaders, type EdgeS2s } from './s2s.js';

const HELD_PROCEDURES: ReadonlyArray<{ readonly prefix: string; readonly procedure: string; readonly action: AgentHeldAction }> = [
  { prefix: '/api/pay/trpc/', procedure: 'settlement.payout', action: 'pay.payout' },
  { prefix: '/api/pay/trpc/', procedure: 'payment.refund', action: 'pay.refund' },
];

const HELD_PREFIXES: ReadonlyArray<{ readonly prefix: string; readonly action: AgentHeldAction }> = [
  { prefix: '/api/bank/', action: 'bank.call' },
];

export function agentHeldAction(method: string, pathname: string): AgentHeldAction | undefined {
  const path = pathname.toLowerCase().replace(/\/{2,}/g, '/');
  for (const held of HELD_PREFIXES) if (path === held.prefix.slice(0, -1) || path.startsWith(held.prefix)) return held.action;
  if (method.toUpperCase() !== 'POST') return undefined;
  for (const held of HELD_PROCEDURES) {
    if (!pathname.startsWith(held.prefix)) continue;
    let tail: string;
    try {
      tail = decodeURIComponent(pathname.slice(held.prefix.length));
    } catch {
      return held.action;
    }
    if (tail.split(',').some((procedure) => procedure.trim() === held.procedure)) return held.action;
  }
  return undefined;
}

export function requestBodyHash(body: Buffer | Uint8Array | undefined): string {
  return `sha256:${createHash('sha256')
    .update(body ?? Buffer.alloc(0))
    .digest('hex')}`;
}

export type AgentHoldOutcome =
  | { readonly kind: 'agent_refused'; readonly code: typeof AGENT_KEY_ACTION_REFUSAL }
  | { readonly kind: 'not_held' }
  | { readonly kind: 'refused' }
  | { readonly kind: 'unavailable' };

export async function holdAgentKeyAttempt(options: {
  readonly identityUrl: string;
  readonly identityOwnershipSecret: string;
  readonly s2s?: EdgeS2s | undefined;
  readonly fetch?: typeof globalThis.fetch;
  readonly userId: string;
  readonly keyId: string;
  readonly action: AgentHeldAction;
  readonly method: string;
  readonly path: string;
  readonly body: Buffer | Uint8Array | undefined;
}): Promise<AgentHoldOutcome> {
  let target: string;
  let body: string;
  try {
    const sent = trpcRecordRequest(IDENTITY_DEVELOPER_KEYS_HOLD_AGENT_ACTION, options.identityUrl.replace(/\/+$/, ''), {
      userId: options.userId,
      keyId: options.keyId,
      action: options.action,
      method: options.method.toUpperCase(),
      path: options.path.split('?')[0]!.slice(0, 512),
      bodyHash: requestBodyHash(options.body),
    });
    target = sent.url;
    body = sent.body ?? '';
  } catch {
    return { kind: 'refused' };
  }
  let response: Response;
  try {
    response = await (options.fetch ?? globalThis.fetch)(target, {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        ...identityCallHeaders(options.identityOwnershipSecret, options.s2s, {
          method: 'POST',
          target,
          body,
          contentType: 'application/json',
        }),
      },
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    return { kind: 'unavailable' };
  }
  if (!response.ok) {
    return response.status >= 500 || response.status === 408 || response.status === 429 ? { kind: 'unavailable' } : { kind: 'refused' };
  }
  let envelope: unknown;
  try {
    envelope = await response.json();
  } catch {
    return { kind: 'unavailable' };
  }
  const held = trpcRecordReply(IDENTITY_DEVELOPER_KEYS_HOLD_AGENT_ACTION, envelope);
  if (held === null) return { kind: 'unavailable' };
  return held.held ? { kind: 'agent_refused', code: held.refusal } : { kind: 'not_held' };
}
