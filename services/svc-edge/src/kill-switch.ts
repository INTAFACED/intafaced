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

/**
 * At the exchange one address carries a new order, a close, a cancel and a withdrawal alike, and only svc-trade knows which it is. So while trading is
 * switched off these go on with `x-intafaced-exits-only`, and svc-trade refuses whatever opens something (`venue/new-orders-stop.ts`).
 */
const JUDGED_BY_TRADE = '/api/v1/venue/';
/** What trades by itself is ended here. Ending one can close what it holds, and with the same mark nothing in that request opens anything. */
const ENDS_BY_ITSELF: readonly RestRelease[] = [
  { method: 'POST', pattern: /^\/api\/v1\/quant\/live-runs\/[^/]+\/(stop|liquidate)$/, what: 'stop a strategy, or close what it holds' },
  { method: 'POST', pattern: /^\/api\/v1\/algo\/[^/]+\/cancel$/, what: 'end an order in parts' },
  { method: 'DELETE', pattern: /^\/api\/v1\/algo\/orders\/[^/]+$/, what: 'end an order in parts' },
  { method: 'POST', pattern: /^\/api\/v1\/recurring\/[^/]+\/stop$/, what: 'end a regular buy' },
];
const listed = (all: readonly RestRelease[], verb: string, path: string): boolean =>
  all.some((one) => one.method === verb && one.pattern.test(path));
export const EXITS_ONLY_HEADER = 'x-intafaced-exits-only';

export type KillReason = 'not-killed' | 'read-only' | 'lets-the-user-out' | 'exits-only' | 'module-killed' | 'no-route' | 'undecidable';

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

export interface SharedKillSnapshot {
  readonly killed: readonly { module: ModuleId; reason: string | null }[];
}

export interface SharedKillStore {
  read(): SharedKillSnapshot | null;
  write(next: SharedKillSnapshot): void;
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
      } catch {}
      try {
        unlinkSync(tmp);
      } catch {}
      throw err;
    }
    try {
      closeSync(fd);
    } catch (err) {
      try {
        unlinkSync(tmp);
      } catch {}
      throw err;
    }
    try {
      renameSync(tmp, path);
    } catch (err) {
      try {
        unlinkSync(tmp);
      } catch {}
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

    if (module === 'trade' && (pathname.startsWith(JUDGED_BY_TRADE) || listed(ENDS_BY_ITSELF, verb, pathname)))
      return { module, refused: false, reason: 'exits-only' };

    if (view === 'unreadable') return { module, refused: true, reason: 'undecidable' };

    return { module, refused: true, reason: 'module-killed' };
  }

  private isRelease(pathname: string, verb: string): boolean {
    const procedures = proceduresOf(pathname);
    if (procedures !== null && procedures.length > 0 && procedures.every((p) => ALWAYS_ALLOWED_PROCEDURES.includes(procedureLeaf(p)))) {
      return true;
    }
    const path = pathname.split('?')[0] ?? pathname;
    return listed(ALWAYS_ALLOWED_REST, verb, path);
  }

  decide(pathname: string, method: string): KillDecision {
    try {
      return this.evaluate(pathname, method);
    } catch {
      return { module: null, refused: true, reason: 'undecidable' };
    }
  }
}
