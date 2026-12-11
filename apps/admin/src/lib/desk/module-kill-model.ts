import type { ModuleId } from '@intafaced/config';
import { isEdgePerimeterModule } from '@/lib/flag-state';
import { describeUnconfigured, type ConsoleStatus } from '@/lib/console-status';

const SELF_LOCKOUT_MODULES: ReadonlySet<ModuleId> = new Set(['identity']);

export type KillRefusal = { readonly code: 'admin.kill_not_enforceable' | 'admin.kill_self_lockout'; readonly reason: string };

export function killRefusalFor(module: ModuleId): KillRefusal | null {
  if (SELF_LOCKOUT_MODULES.has(module)) {
    return {
      code: 'admin.kill_self_lockout',
      reason:
        'Identity carries founder sign-in and the approvals this console needs. Killing it would stop you from approving the re-enable, so this console will not arm it. Freeze accounts from Account controls. If the edge is ever down because of a kill, fix the kill-state file: an unreadable kill-state halts every module on boot.',
    };
  }
  if (!isEdgePerimeterModule(module)) {
    return {
      code: 'admin.kill_not_enforceable',
      reason: 'No route on this edge forwards to this module, so a kill would be recorded but would refuse nothing. It is not offered.',
    };
  }
  return null;
}

export function moduleKillBlockedReason(status: ConsoleStatus): string | null {
  return status.module.configured ? null : describeUnconfigured(status.module);
}

export interface KillBadge {
  readonly state: 'stopped' | 'running' | 'unknown';
  readonly title: string;
  readonly reason: string | null;
  readonly lastChange: { readonly at: string; readonly actor: string; readonly confirmedBy: string | null; readonly reason: string } | null;
  readonly asOf: string | null;
}

export function killBadge(input: {
  module: ModuleId;
  snapshot: KillSwitchSnapshotLike | null;
  readAt: string | null;
  loading: boolean;
}): KillBadge {
  const { module, snapshot, readAt, loading } = input;
  if (!snapshot) {
    return {
      state: 'unknown',
      title: loading ? 'Reading the edge…' : 'Current state unknown: the edge read did not return a usable answer',
      reason: null,
      lastChange: null,
      asOf: null,
    };
  }
  const killed = snapshot.disabledModules.includes(module);
  const entry = snapshot.audit.find((a) => a.module === module) ?? null;
  return {
    state: killed ? 'stopped' : 'running',
    title: killed ? `${module} is KILLED at the edge: new commitments are refused` : `${module} is not listed as killed at the edge`,
    reason: killed ? (snapshot.reasons[module] ?? null) || null : null,
    lastChange: entry ? { at: entry.at, actor: entry.actor, confirmedBy: entry.confirmOperatorId ?? null, reason: entry.reason } : null,
    asOf: readAt,
  };
}

export interface KillSwitchSnapshotLike {
  readonly disabledModules: readonly ModuleId[];
  readonly reasons: Readonly<Record<string, string>>;
  readonly audit: readonly {
    readonly at: string;
    readonly module: ModuleId;
    readonly actor: string;
    readonly confirmOperatorId?: string | null | undefined;
    readonly reason: string;
  }[];
}
