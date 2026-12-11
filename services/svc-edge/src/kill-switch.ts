import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { MODULE_IDS, isModuleId, type ModuleId } from '@intafaced/config';
import { notNormalReason } from './path-normal-form.js';
import { UPSTREAMS } from './routes.js';

export const MODULE_BY_PREFIX: ReadonlyMap<string, ModuleId> = new Map(UPSTREAMS.map((u) => [u.prefix, u.module] as const));

const PREFIXES_LONGEST_FIRST: readonly string[] = [...MODULE_BY_PREFIX.keys()].sort((a, b) => b.length - a.length);

export const ALWAYS_ALLOWED_PROCEDURES: readonly string[] = ['cancel', 'cancelAll', 'massCancel'];

export interface RestRelease {
  readonly method: string;
  readonly pattern: RegExp;
  readonly what: string;
}

export const ALWAYS_ALLOWED_REST: readonly RestRelease[] = [
  { method: 'DELETE', pattern: /^\/api\/v1\/orders\/[^/]+$/, what: 'cancel one order (CCXT REST)' },
  { method: 'DELETE', pattern: /^\/api\/v1\/orders$/, what: 'cancel all orders (CCXT REST)' },
  { method: 'DELETE', pattern: /^\/api\/v1\/futures\/orders\/[^/]+$/, what: 'cancel one futures order' },
  {
    method: 'DELETE',
    pattern: /^\/api\/v1\/positions\/[^/]+$/,
    what: 'cancel-shaped futures DELETE (trade refuses it; it does not close)',
  },
  { method: 'POST', pattern: /^\/api\/v1\/positions\/[^/]+\/close$/, what: 'close one futures position' },
  { method: 'POST', pattern: /^\/api\/v1\/futures\/positions\/close-all$/, what: 'close all futures positions' },
];

export type KillReason =
  | 'not-killed'
  | 'read-only'
  | 'lets-the-user-out'
  | 'module-killed'
  | 'no-route'
  | 'undecidable';

export interface KillDecision {
  readonly module: ModuleId | null;
  readonly refused: boolean;
  readonly reason: KillReason;
}

export function procedureOf(pathname: string): string | null {
  const match = /\/trpc\/([^/?]+)/.exec(pathname);
  return match?.[1] ?? null;
}

export function proceduresOf(pathname: string): readonly string[] | null {
  const raw = procedureOf(pathname);
  if (raw === null) return null;

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return [raw];
  }

  return decoded
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

export function procedureLeaf(procedure: string): string {
  const parts = procedure.split('.');
  return parts[parts.length - 1] ?? procedure;
}

function rawDotSegment(rawUrl: string): boolean {
  const raw = rawUrl.split(/[?#]/)[0] ?? '';
  const path = raw.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/\\]*/i, '');
  return path.split(/[/\\]/).some((segment) => {
    const dots = segment.replace(/%2e/gi, '.');
    return dots === '.' || dots === '..';
  });
}

export function resolvedPathname(rawUrl: string): string | null {
  if (rawDotSegment(rawUrl)) return null;

  let pathname: string;
  try {
    pathname = new URL(rawUrl, 'http://edge.invalid').pathname;
  } catch {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.split('/').some((segment) => segment === '.' || segment === '..')) return null;

  if (notNormalReason(pathname) !== null) return null;

  return pathname;
}

export interface KillSwitchAuditEntry {
  readonly at: string;
  readonly module: ModuleId;
  readonly actor: string;
  readonly confirmOperatorId: string | null;
  readonly reason: string;
  readonly previous: boolean;
  readonly next: boolean;
  readonly changed: boolean;
}

/**
 * In-process kill-switch state.
 *
 * IN PROCESS, AND SAID OUT LOUD: this state does not survive a restart, and a
 * second edge replica does not see it. That is a real limitation and it is the
 * honest shape of what can be built without giving the edge a datastore — which
 * `env.ts` refuses it on purpose, because the internet-facing component should
 * hold the least in the fleet.
 *
 * Memory-only mode, with no state path configured, comes back with every
 * module ON. That is the deployment default when nothing was asked to
 * survive a restart. File mode is the other case: a missing, empty, or
 * unreadable state file halts every module, and a torn write must not
 * drop an incident halt.
 *
 * The durable half of the platform's operator surface is the ledger's, not this
 * one: `posting_freeze` is a row, carries its own actor, and is enforced by
 * `posting_freeze_attributed_ck`. `admin-api.ts` reaches it. So the switch that
 * moves money has a durable timeline; this one has an attributed in-memory
 * timeline with the same shape, waiting on the same store.
 *
 * SOCKET §13: multi-replica shared store still residual. Optional
 * `EDGE_KILL_STATE_PATH` file gives **single-process restart durability** so an
 * incident kill is not wiped by a bounce. Multi-edge still needs a shared store.
 *
 * File mode does not treat a missing, empty, or unreadable state file as every
 * module ON. Hydrate halts every module. The write replaces the file only after
 * a temp file is fsynced; if that write throws, `set` leaves memory where it
 * was and does not return the audit entry. An explicit `{ "killed": [] }` is
 * the recorded all-on state.
 */
export interface SharedKillSnapshot {
  readonly killed: readonly { module: ModuleId; reason: string | null }[];
}

export interface SharedKillStore {
  read(): SharedKillSnapshot | null;
  write(next: SharedKillSnapshot): void;
}

export class MemorySharedKillStore implements SharedKillStore {
  private snapshot: SharedKillSnapshot = { killed: [] };
  private readsFail = false;

  failReads(fail: boolean): void {
    this.readsFail = fail;
  }

  read(): SharedKillSnapshot | null {
    if (this.readsFail) return null;
    return { killed: this.snapshot.killed.map((row) => ({ module: row.module, reason: row.reason })) };
  }

  write(next: SharedKillSnapshot): void {
    this.snapshot = { killed: next.killed.map((row) => ({ module: row.module, reason: row.reason })) };
  }
}

export interface KillSwitchStateOptions {
  readonly statePath?: string;
  readonly shared?: SharedKillStore;
}

export interface KillSwitchDurability {
  readonly persistence: 'file' | 'memory' | 'shared';
  readonly multiReplicaShared: boolean;
  readonly note: string;
}

export class KillSwitchState {
  private readonly killed = new Set<ModuleId>();
  private readonly reasons = new Map<ModuleId, string>();
  private readonly audit: KillSwitchAuditEntry[] = [];
  private readonly statePath: string | undefined;
  private readonly shared: SharedKillStore | undefined;

  static readonly AUDIT_LIMIT = 500;

  constructor(options: KillSwitchStateOptions = {}) {
    this.statePath = options.statePath?.trim() || undefined;
    this.shared = options.shared;
    this.hydrateFromDisk();
  }

  durability(): KillSwitchDurability {
    if (this.shared) {
      return {
        persistence: 'shared',
        multiReplicaShared: true,
        note: 'Shared kill store is re-read on every decision. A replica that cannot read it refuses new holds and still allows a single-order cancel.',
      };
    }
    if (this.statePath) {
      return {
        persistence: 'file',
        multiReplicaShared: false,
        note: 'Single-process restart durability via EDGE_KILL_STATE_PATH. Other edge replicas do not share this file (SOCKET §13 multi-replica residual).',
      };
    }
    return {
      persistence: 'memory',
      multiReplicaShared: false,
      note: 'Memory only — process restart clears all kills. Attach a shared kill store for a fleet-wide halt.',
    };
  }

  private haltEveryModule(): void {
    const because = 'kill state file missing, empty, or unreadable — every module halted fail-closed';
    for (const id of MODULE_IDS) {
      this.killed.add(id);
      this.reasons.set(id, because);
    }
  }

  private hydrateFromDisk(): void {
    if (!this.statePath) return;
    let raw: string;
    try {
      raw = readFileSync(this.statePath, 'utf8');
    } catch {
      this.haltEveryModule();
      return;
    }
    if (raw.trim() === '') {
      this.haltEveryModule();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.haltEveryModule();
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.haltEveryModule();
      return;
    }
    const killed = (parsed as { killed?: unknown }).killed;
    if (!Array.isArray(killed)) {
      this.haltEveryModule();
      return;
    }
    for (const row of killed) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        this.haltEveryModule();
        return;
      }
      const id = (row as { module?: unknown }).module;
      const reason = (row as { reason?: unknown }).reason;
      if (typeof id !== 'string' || !isModuleId(id) || (reason !== undefined && reason !== null && typeof reason !== 'string')) {
        this.haltEveryModule();
        return;
      }
      this.killed.add(id);
      if (typeof reason === 'string' && reason.trim()) this.reasons.set(id, reason.trim());
    }
  }

  private persistToDisk(pending?: { module: ModuleId; disabled: boolean; reason: string | null }): void {
    if (!this.statePath) return;
    const killed = MODULE_IDS.filter((id) => (pending && id === pending.module ? pending.disabled : this.killed.has(id))).map((module) => ({
      module,
      reason: pending && module === pending.module ? pending.reason : (this.reasons.get(module) ?? null),
    }));
    this.replaceStateFile(`${JSON.stringify({ killed, updatedAt: new Date().toISOString() }, null, 2)}\n`);
  }

  private replaceStateFile(body: string): void {
    const path = this.statePath;
    if (!path) return;
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      const data = Buffer.from(body, 'utf8');
      let offset = 0;
      while (offset < data.length) {
        const written = writeSync(fd, data, offset, data.length - offset);
        if (written === 0) throw new Error('Kill-state write made no progress');
        offset += written;
      }
      fsyncSync(fd);
    } catch (err) {
      try {
        closeSync(fd);
      } catch {
      }
      try {
        unlinkSync(tmp);
      } catch {
      }
      throw err;
    }
    try {
      closeSync(fd);
    } catch (err) {
      try {
        unlinkSync(tmp);
      } catch {
      }
      throw err;
    }
    try {
      renameSync(tmp, path);
    } catch (err) {
      try {
        unlinkSync(tmp);
      } catch {
      }
      throw err;
    }
  }

  private killView(module: ModuleId): 'live' | 'killed' | 'unreadable' {
    if (!this.shared) return this.killed.has(module) ? 'killed' : 'live';
    const snap = this.shared.read();
    if (snap === null) return 'unreadable';
    return snap.killed.some((row) => row.module === module) ? 'killed' : 'live';
  }

  disabledModules(): ModuleId[] {
    if (!this.shared) return MODULE_IDS.filter((id) => this.killed.has(id));
    const snap = this.shared.read();
    if (snap === null) return [...MODULE_IDS];
    const ids = new Set(snap.killed.map((row) => row.module));
    return MODULE_IDS.filter((id) => ids.has(id));
  }

  reasonFor(module: ModuleId): string | null {
    if (this.shared) {
      const snap = this.shared.read();
      if (snap === null) return null;
      return snap.killed.find((row) => row.module === module)?.reason ?? null;
    }
    return this.reasons.get(module) ?? null;
  }

  isKilled(module: ModuleId): boolean {
    const view = this.killView(module);
    return view === 'killed' || view === 'unreadable';
  }

  auditTrail(): readonly KillSwitchAuditEntry[] {
    return [...this.audit].reverse();
  }

  set(module: ModuleId, disabled: boolean, actor: string, reason: string, confirmOperatorId: string | null = null): KillSwitchAuditEntry {
    const view = this.killView(module);
    if (view === 'unreadable') throw new Error('shared kill store unreadable');
    const previous = view === 'killed';

    const entry: KillSwitchAuditEntry = {
      at: new Date().toISOString(),
      module,
      actor,
      confirmOperatorId,
      reason,
      previous,
      next: disabled,
      changed: previous !== disabled,
    };

    const recorded = confirmOperatorId ? `${reason} (by ${actor}; confirmed ${confirmOperatorId})` : `${reason} (by ${actor})`;

    if (this.shared && entry.changed) {
      const snap = this.shared.read();
      if (snap === null) throw new Error('shared kill store unreadable');
      const killed = snap.killed.filter((row) => row.module !== module);
      if (disabled) killed.push({ module, reason: recorded });
      this.shared.write({ killed });
    }

    if (entry.changed) {
      this.persistToDisk({ module, disabled, reason: disabled ? recorded : null });
    }

    this.audit.push(entry);
    if (this.audit.length > KillSwitchState.AUDIT_LIMIT) this.audit.shift();

    if (disabled) {
      this.killed.add(module);
      this.reasons.set(module, recorded);
    } else {
      this.killed.delete(module);
      this.reasons.delete(module);
    }

    return entry;
  }

  private evaluate(pathname: string, method: string): KillDecision {
    const prefix = PREFIXES_LONGEST_FIRST.find((p) => pathname === p || pathname.startsWith(`${p}/`));
    if (!prefix) return { module: null, refused: false, reason: 'no-route' };

    const module = MODULE_BY_PREFIX.get(prefix) as ModuleId;
    const view = this.killView(module);
    if (view === 'live') return { module, refused: false, reason: 'not-killed' };

    const verb = method.toUpperCase();
    if (verb === 'GET' || verb === 'HEAD') return { module, refused: false, reason: 'read-only' };

    if (this.isRelease(pathname, verb)) return { module, refused: false, reason: 'lets-the-user-out' };

    if (view === 'unreadable') return { module, refused: true, reason: 'undecidable' };

    return { module, refused: true, reason: 'module-killed' };
  }

  private isRelease(pathname: string, verb: string): boolean {
    const procedures = proceduresOf(pathname);
    if (procedures !== null && procedures.length > 0 && procedures.every((p) => ALWAYS_ALLOWED_PROCEDURES.includes(procedureLeaf(p)))) {
      return true;
    }
    const path = pathname.split('?')[0] ?? pathname;
    return ALWAYS_ALLOWED_REST.some((r) => r.method === verb && r.pattern.test(path));
  }

  decide(pathname: string, method: string): KillDecision {
    try {
      return this.evaluate(pathname, method);
    } catch {
      return { module: null, refused: true, reason: 'undecidable' };
    }
  }
}
