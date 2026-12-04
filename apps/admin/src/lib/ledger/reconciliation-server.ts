import 'server-only';
import { describeUnconfigured, readConsoleStatus } from '@/lib/console-status';
import type { AdminSessionConfig, FounderSession } from '@/lib/founder-session';
import type { RunAnswer } from './reconciliation-run';
import { explainRefusal, type RefusalView } from '@/lib/refusal-copy';
import { treasuryHolderRefusal } from './treasury-holder';

/**
 * The console's two hops to svc-edge's reconciliation control doors (OPS-reconciliation-01).
 *
 * The list goes as the signed-in founder (their own token: svc-ledger lets a compliance or treasury reader list). Define,
 * update and run go on the treasury transport (`ADMIN_TREASURY_TOKEN`), as the posting freeze does, because founder sessions
 * never carry `admin:treasury`. A console without that credential sends nothing and says which setting is missing.
 */

const PATH = '/admin/ledger/reconciliation/controls' as const;
const READ_TIMEOUT_MS = 6_000;
/** Above the edge's own 15 s upstream budget for a run, so the console never gives up before the edge does. */
const WRITE_TIMEOUT_MS = 20_000;

export type TreasuryAnswer = RunAnswer;

export type ControlDoor = 'define' | 'update' | 'run';

const DOOR_PATH: Readonly<Record<ControlDoor, `/admin/ledger/${string}`>> = { define: PATH, update: `${PATH}/update`, run: `${PATH}/run` };

/**
 * The edge address and treasury token for a READ that needs `admin:treasury`, or why this console has none. A read records
 * nobody; a write takes `treasuryWriteTransport`, which also checks whose credential it is. `readConsoleStatus` decides what
 * configured means (a trimmed, non-empty token and an edge address), the same answer the posting freeze uses.
 */
export function treasuryReadTransport(): { readonly edgeUrl: string; readonly token: string } | { readonly reason: string } {
  const status = readConsoleStatus();
  if (!status.treasury.configured || !status.edgeUrl) return { reason: describeUnconfigured(status.treasury) };
  return { edgeUrl: status.edgeUrl, token: (process.env[status.treasury.tokenVar] ?? '').trim() };
}

/** Why a treasury write cannot go out: the HTTP status to answer with, the founder's words, and the setting or holder text. */
export interface TreasuryWriteBlock {
  readonly status: number;
  readonly refusal: RefusalView;
  readonly detail: string;
}

/**
 * The transport for a treasury WRITE by the signed-in founder, or why nothing may go out. The service behind the
 * door records the credential's holder as the founder who made the change, so the write goes out only while the signed-in
 * founder is that holder (`treasuryHolderRefusal`); otherwise founder B would act on founder A's treasury authority and the
 * record would name A. Every treasury write takes this, so no caller can skip the check.
 */
export function treasuryWriteTransport(
  founderUserId: string,
): { readonly edgeUrl: string; readonly token: string } | { readonly blocked: TreasuryWriteBlock } {
  const transport = treasuryReadTransport();
  if ('reason' in transport)
    return {
      blocked: {
        status: 503,
        refusal: { ...explainRefusal('admin.ledger_unconfigured', 503, false), body: transport.reason },
        detail: transport.reason,
      },
    };
  const holder = treasuryHolderRefusal(transport.token, founderUserId);
  if (holder) return { blocked: { ...holder, detail: holder.refusal.body } };
  return transport;
}

/**
 * The two-founder step route's pre-check for a treasury write. Proposing and approving send nothing on the credential, so they
 * need only a configured console (the second founder approves from their own session); executing sends the write, so it also
 * needs the signed-in founder to hold the credential.
 */
export function treasuryStepCheck(founderUserId: string, step: string): { readonly refusal: RefusalView; readonly status: number } | null {
  if (step !== 'execute') {
    const reason = treasuryUnconfigured();
    return reason ? { refusal: { ...explainRefusal('admin.ledger_unconfigured', 503, false), body: reason }, status: 503 } : null;
  }
  const transport = treasuryWriteTransport(founderUserId);
  return 'blocked' in transport ? { refusal: transport.blocked.refusal, status: transport.blocked.status } : null;
}

/** Why this console holds no treasury transport at all (a missing setting), whoever is signed in; or null. */
export function treasuryUnconfigured(): string | null {
  const transport = treasuryReadTransport();
  return 'reason' in transport ? transport.reason : null;
}

export async function listControlsAsFounder(
  session: FounderSession,
  config: AdminSessionConfig,
): Promise<{ readonly status: number; readonly body: unknown } | null> {
  try {
    const res = await fetch(`${config.edgeUrl}${PATH}`, {
      method: 'GET',
      headers: { accept: 'application/json', authorization: `Bearer ${session.accessToken}` },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } catch {
    return null;
  }
}

/**
 * One control's evaluations, newest first (OPS-reconciliation-02), read as the signed-in founder like the list: svc-ledger lets
 * a compliance or treasury reader see them, and a retired control keeps every one. Null when svc-edge did not answer.
 */
export async function listRunsAsFounder(
  session: FounderSession,
  config: AdminSessionConfig,
  body: { readonly controlId: string; readonly limit?: number },
): Promise<{ readonly status: number; readonly body: unknown } | null> {
  try {
    const res = await fetch(`${config.edgeUrl}${PATH}/runs`, {
      method: 'POST',
      headers: { accept: 'application/json', authorization: `Bearer ${session.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return null;
  }
}

export async function sendTreasuryControl(founderUserId: string, door: ControlDoor, body: unknown): Promise<TreasuryAnswer> {
  return postTreasury(founderUserId, DOOR_PATH[door], body);
}

/**
 * One POST to a named svc-edge treasury door (`/admin/ledger/...`). Also used by the account metadata writes
 * (J-ops-console-03 #6, #7). Never throws: an unconfigured console, or a founder who is not the credential's holder, sends
 * nothing and says why.
 */
export async function postTreasury(founderUserId: string, path: `/admin/ledger/${string}`, body: unknown): Promise<TreasuryAnswer> {
  const transport = treasuryWriteTransport(founderUserId);
  if ('blocked' in transport) return { reached: false, sent: false, ...transport.blocked };
  try {
    const res = await fetch(`${transport.edgeUrl}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${transport.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    });
    return { reached: true, status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { reached: false, sent: true, detail: 'The connection ended before svc-edge answered.' };
  }
}
