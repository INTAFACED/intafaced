import 'server-only';
import {
  decodeRead,
  decodeToggle,
  unavailable,
  unresolved,
  type ControlPlaneState,
  type ToggleInput,
  type ToggleResult,
} from './control-plane-contract';
export type {
  AuditEntry,
  ControlPlaneState,
  ControlPlaneStatus,
  KillSwitchSnapshot,
  ToggleInput,
  ToggleResult,
} from './control-plane-contract';
import { describeUnconfigured, readConsoleStatus } from '@/lib/console-status';
import type { FounderSession } from '@/lib/founder-session';
import { treasuryReadTransport, treasuryWriteTransport } from '@/lib/ledger';
import type { RefusalView } from '@/lib/refusal-copy';

const TIMEOUT_MS = 5_000;

type Reach = { readonly edgeUrl: string; readonly token: string };
type Transport = Reach | { readonly reason: string };
type Founder = Pick<FounderSession, 'accessToken'>;

/** Whoever presses a module switch does it as themselves: svc-edge reads the founder and their second factor from this sign-in. */
function asFounder(founder: Founder): Transport {
  const status = readConsoleStatus();
  if (!status.edgeUrl) return { reason: describeUnconfigured(status.module) };
  return { edgeUrl: status.edgeUrl, token: founder.accessToken };
}

const isConfigured = (cfg: Transport): cfg is Reach => 'token' in cfg;

export async function readKillSwitches(founder: Founder): Promise<ControlPlaneState> {
  const cfg = asFounder(founder);
  if (!isConfigured(cfg)) return unavailable('unconfigured', cfg.reason, 'admin.kill_unconfigured', 503);
  try {
    const res = await fetch(`${cfg.edgeUrl}/admin/kill-switches`, {
      headers: { authorization: `Bearer ${cfg.token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return decodeRead(await res.json().catch(() => null), res.status, false);
  } catch {
    return unavailable('unreachable', 'svc-edge did not answer the original module state read.', 'admin.kill_read_unreachable', 502);
  }
}

export async function setKillSwitch(
  founder: Founder,
  input: ToggleInput,
  approval?: { approvalId: string; operationId: string },
): Promise<ToggleResult> {
  const intent = Object.freeze({ module: input.module, disabled: input.disabled, reason: input.reason });
  const cfg = asFounder(founder);
  if (!isConfigured(cfg))
    return {
      ok: false,
      status: 503,
      snapshot: { disabledModules: [], reasons: {}, audit: [] },
      detail: cfg.reason,
      code: 'admin.kill_unconfigured',
      uncertain: false,
      intent,
    };
  try {
    const res = await fetch(`${cfg.edgeUrl}/admin/kill-switches`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(approval ? { ...intent, approvalId: approval.approvalId, operationId: approval.operationId } : intent),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return decodeToggle(await res.json().catch(() => null), res.status, intent, false);
  } catch {
    return unresolved(intent, 'The connection ended before svc-edge confirmed the original module command outcome.');
  }
}

import {
  decodeFreezeRead,
  decodeFreezeCommand,
  freezeUnavailable,
  freezeUnresolved,
  type FreezeResult,
  type FreezeCommandResult,
} from './ledger-freeze-contract';
export type { FreezeState, FreezeResult, FreezeCommandResult } from './ledger-freeze-contract';

export async function readFreeze(): Promise<FreezeResult> {
  const cfg = treasuryReadTransport();
  if (!isConfigured(cfg)) return freezeUnavailable('unconfigured', cfg.reason, 'admin.ledger_unconfigured');
  try {
    const res = await fetch(`${cfg.edgeUrl}/admin/ledger/freeze`, {
      headers: { authorization: `Bearer ${cfg.token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return decodeFreezeRead(await res.json().catch(() => null), res.status, false);
  } catch {
    return freezeUnavailable('unreachable', 'svc-edge did not answer the ledger posting read.', 'admin.ledger_read_unreachable', 502);
  }
}

export async function setFreeze(frozen: boolean, reason?: string): Promise<FreezeCommandResult> {
  const intent = Object.freeze(frozen ? { frozen: true, ...(reason === undefined ? {} : { reason }) } : { frozen: false });
  const cfg = treasuryReadTransport();
  if (!isConfigured(cfg)) return decodeFreezeCommand({ code: 'admin.ledger_unconfigured', detail: cfg.reason }, 503, intent, false);
  try {
    const res = await fetch(`${cfg.edgeUrl}/admin/ledger/${frozen ? 'freeze' : 'unfreeze'}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(frozen ? { reason } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return decodeFreezeCommand(await res.json().catch(() => null), res.status, intent, false);
  } catch {
    return freezeUnresolved(intent, 'The connection ended before the original ledger command outcome was verified.');
  }
}

export async function sendFreezeWithApproval(
  founderUserId: string,
  frozen: boolean,
  reason: string | undefined,
  approval: { approvalId: string; operationId: string },
): Promise<
  | { readonly reached: true; readonly status: number; readonly body: unknown }
  | { readonly reached: false; readonly sent: true; readonly detail: string }
  | { readonly reached: false; readonly sent: false; readonly detail: string; readonly refusal: RefusalView; readonly status: number }
> {
  const cfg = treasuryWriteTransport(founderUserId);
  if ('blocked' in cfg) return { reached: false, sent: false, ...cfg.blocked };
  try {
    const res = await fetch(`${cfg.edgeUrl}/admin/ledger/${frozen ? 'freeze' : 'unfreeze'}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(
        frozen
          ? { reason, approvalId: approval.approvalId, operationId: approval.operationId }
          : { approvalId: approval.approvalId, operationId: approval.operationId },
      ),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { reached: true, status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { reached: false, sent: true, detail: 'The connection ended before the ledger answered.' };
  }
}
