import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  AuthError,
  bearerToken,
  hasScope,
  requireMfa,
  requireScope,
  verifyAccessToken,
  type Principal,
  type TokenConfig,
} from '@intafaced/auth';
import {
  MODULE_IDS,
  enforcementOf,
  isModuleId,
  type ComplianceQueueDispositionRequest,
  type ComplianceQueueDispositionResult,
  type ComplianceQueueItem,
  type ModuleId,
} from '@intafaced/config';
import type {
  ActionApproval,
  ActionApprovalConsumeInput,
  LagSource,
  WarehouseLagProbe,
  WarehouseSurfaceResult,
} from '@intafaced/contracts';
import {
  queryWarehouseSurface,
  resolveWarehouseReplicaConfig,
  warehouseSurfaceStatusLine,
} from '@intafaced/contracts/ops-analytics-warehouse';
import {
  defineReconciliationControlInputSchema,
  listReconciliationControlRunsInputSchema,
  runReconciliationControlInputSchema,
  updateReconciliationControlInputSchema,
} from '@intafaced/contracts/ledger-reconciliation';
import { createEdgeWarehouseLagProbe, warehouseLagProbeEnabled } from './analytics-lag-probe.js';
import { edgeActionPayloadHash, readApprovalIds, unwiredApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
import { EdgeComplianceQueue, edgeComplianceHonesty, type EdgeComplianceHonesty } from './compliance-honesty.js';
import { readConfirmOperatorId, requireDualControl } from './dual-control.js';

import type { KillSwitchAuditEntry, KillSwitchDurability, KillSwitchState } from './kill-switch.js';
import { ENFORCEABLE_MODULES, OUTSIDE_THE_DOOR } from './routes.js';

export type WarehouseDoorSnapshot = {
  readonly replicaConfigured: boolean;
  readonly replicaCount: number;
  readonly refuse: string | null;
  readonly surfaceStatus: WarehouseSurfaceResult['status'];
  readonly mayLabelLive: boolean;
  readonly statusLine: string;
  readonly etlWatermark: EdgeComplianceHonesty['analytics']['etlWatermark'];
  readonly etlWatermarkAt: string | null;
  readonly etlNote: string;
  readonly surface: WarehouseSurfaceResult;
  readonly lagSource: LagSource;
  readonly lagSeconds: number | null;
  readonly lagMeasuredAt: number | null;
};

function unenforceable(module: ModuleId): string | null {
  if (ENFORCEABLE_MODULES.has(module)) return null;
  const known = OUTSIDE_THE_DOOR[module];
  if (known) return known;
  return `no route on this edge forwards to "${module}", so halting it would refuse nothing`;
}

const toggleSchema = z.object({
  module: z
    .string()
    .refine(isModuleId, { message: `module must be one of: ${MODULE_IDS.join(', ')}` })
    .superRefine((m, ctx) => {
      if (!isModuleId(m)) return;
      const why = unenforceable(m);
      if (why) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `"${m}" cannot be halted at this edge: ${why}` });
    }),
  disabled: z.boolean(),
  reason: z.string().min(12).max(500),
  confirmOperatorId: z.string().optional().nullable(),
  approvalId: z.string().max(128).nullish(),
  operationId: z.string().max(128).nullish(),
});

const freezeSchema = z.object({
  reason: z.string().min(12).max(500),
  confirmOperatorId: z.string().optional().nullable(),
  approvalId: z.string().max(128).nullish(),
  operationId: z.string().max(128).nullish(),
});

const thawSchema = z.object({
  confirmOperatorId: z.string().optional().nullable(),
  approvalId: z.string().max(128).nullish(),
  operationId: z.string().max(128).nullish(),
});

const reconcileSchema = thawSchema;

export class InvalidControlBodyError extends Error {}

function parsedControlBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new InvalidControlBodyError(parsed.error.issues.map((issue) => issue.message).join('; '));
  return parsed.data;
}

export interface KillSwitchSnapshot {
  readonly disabledModules: readonly ModuleId[];
  readonly reasons: Readonly<Record<string, string>>;
  readonly audit: readonly KillSwitchAuditEntry[];
}

export interface FlagEdgeGatewayHonesty {
  readonly key: 'edge.gateway';
  readonly enforced: boolean;
  readonly note: string;
}

export interface ControlPlaneHonesty {
  readonly outsideTheDoor: Readonly<Record<string, string>>;
  readonly enforceableModules: readonly ModuleId[];
  readonly killState: KillSwitchDurability;
  readonly liveKillControl: 'operator-kill-switch';
  readonly flagEdgeGateway: FlagEdgeGatewayHonesty;
  readonly killMutateDualControl: true;
}

export interface FreezeSnapshot {
  readonly frozen: boolean;
  readonly reason: string | null;
  readonly actor: string | null;
  readonly changedAt: string;
}

export type LedgerControlPath =
  | '/operator/reconciliation/controls'
  | '/operator/reconciliation/controls/update'
  | '/operator/reconciliation/controls/run'
  | '/operator/reconciliation/controls/runs';

export type LedgerOperatorCall = (
  path:
    | '/operator/freeze'
    | '/operator/unfreeze'
    | '/operator/reconcile'
    | LedgerLookupPath
    | LedgerDeskPath
    | LedgerControlPath
    | LedgerMetadataPath,
  method: 'GET' | 'POST',
  bearer: string,
  body?: unknown,
) => Promise<{ status: number; body: unknown }>;

export type LedgerLookupPath = `/operator/transactions/${string}` | `/operator/trace?businessKey=${string}`;
export type LedgerDeskPath =
  (typeof LEDGER_DESK_READS)[LedgerDeskRead]['path'] | `${(typeof LEDGER_DESK_READS)[LedgerDeskRead]['path']}?${string}`;

const LOOKUP_TX_ID = z.string().guid();
const LOOKUP_BUSINESS_KEY = z.string().trim().min(1).max(512);
const invalidLookup = (message: string) => ({ status: 400, body: { error: message, code: 'edge.invalid_ledger_lookup' } });

export const LEDGER_DESK_READS = {
  transactions: { path: '/operator/transactions', keys: ['assetId', 'from', 'to', 'before'] },
  accounts: { path: '/operator/accounts', keys: ['prefix', 'after'] },
  stats: { path: '/operator/stats', keys: [] },
} as const satisfies Record<string, { path: string; keys: readonly string[] }>;
export type LedgerDeskRead = keyof typeof LEDGER_DESK_READS;
const DESK_QUERY_VALUE_MAX = 256;

export type LedgerMetadataPath =
  `/operator/accounts/${string}/metadata` | `/operator/accounts/${string}/metadata/set` | `/operator/accounts/${string}/metadata/delete`;
const metadataField = z.string().max(DESK_QUERY_VALUE_MAX);
const metadataRevision = z.number().int().min(0).max(2_147_483_646);
const accountMetadataSetBody = z
  .object({ key: metadataField, value: z.string().max(500), reason: z.string().max(500), revision: metadataRevision })
  .strict();
const accountMetadataDeleteBody = z
  .object({
    key: metadataField,
    reason: z.string().max(500),
    revision: metadataRevision,
    approvalId: z.string().max(128),
    operationId: z.string().max(128),
  })
  .strict();

export interface AdminApi {
  authenticate(header: string | undefined): Promise<Principal>;
  authenticateRead(header: string | undefined): Promise<Principal>;
  authenticateTreasury(header: string | undefined): Promise<Principal>;
  authenticateLookup(header: string | undefined): Promise<Principal>;
  read(): KillSwitchSnapshot;
  honesty(): ControlPlaneHonesty;
  apply(body: unknown, operator: Principal): Promise<KillSwitchSnapshot & { changed: boolean; confirmOperatorId: string }>;
  ledgerConfigured(): boolean;
  readFreeze(header: string): Promise<{ status: number; body: unknown }>;
  setFreeze(frozen: boolean, body: unknown, header: string): Promise<{ status: number; body: unknown }>;
  readReconcile(): Promise<{ status: number; body: unknown }>;
  runReconcile(body: unknown, header: string): Promise<{ status: number; body: unknown }>;
  lookupTransaction(txId: unknown, header: string): Promise<{ status: number; body: unknown }>;
  traceBusinessKey(businessKey: unknown, header: string): Promise<{ status: number; body: unknown }>;
  readLedgerDesk(read: LedgerDeskRead, query: unknown, header: string): Promise<{ status: number; body: unknown }>;
  readAccountMetadata(accountId: unknown, header: string): Promise<{ status: number; body: unknown }>;
  writeAccountMetadata(
    write: 'set' | 'delete',
    accountId: unknown,
    body: unknown,
    header: string,
  ): Promise<{ status: number; body: unknown }>;
  authenticateControlRead(header: string | undefined): Promise<Principal>;
  listReconciliationControls(header: string): Promise<{ status: number; body: unknown }>;
  defineReconciliationControl(body: unknown, header: string): Promise<{ status: number; body: unknown }>;
  updateReconciliationControl(body: unknown, header: string): Promise<{ status: number; body: unknown }>;
  runReconciliationControl(body: unknown, header: string): Promise<{ status: number; body: unknown }>;
  listReconciliationControlRuns(body: unknown, header: string): Promise<{ status: number; body: unknown }>;
  consumeApproval(input: ActionApprovalConsumeInput, operator: Principal): Promise<ActionApproval>;
  opsHonesty(): EdgeComplianceHonesty;
  complianceQueueSnapshot(): ReturnType<EdgeComplianceQueue['snapshot']>;
  assertComplianceQueueReadable(): void;
  openComplianceCase(item: ComplianceQueueItem): ReturnType<EdgeComplianceQueue['snapshot']>;
  disposeComplianceCase(
    itemId: string,
    request: ComplianceQueueDispositionRequest,
    meta?: { readonly approverId?: string | null; readonly reason?: string | null },
  ): ComplianceQueueDispositionResult;
  probeWarehouse(): Promise<WarehouseDoorSnapshot>;
}

export interface AdminApiDeps {
  readonly tokens: TokenConfig;
  readonly ledger: LedgerOperatorCall | null;
  readonly warehouseLagProbe?: WarehouseLagProbe | null;
  readonly approvals?: ActionApprovalConsumer;
  readonly sessionLive?: (principal: Principal) => Promise<void>;
  readonly complianceQueuePath?: string | undefined;
  readonly reconcileLastPath?: string | undefined;
}

export function createAdminApi(state: KillSwitchState, deps: AdminApiDeps): AdminApi {
  const snapshot = (): KillSwitchSnapshot => {
    const disabled = state.disabledModules();
    const reasons: Record<string, string> = {};
    for (const m of disabled) reasons[m] = state.reasonFor(m) ?? '';
    return { disabledModules: disabled, reasons, audit: state.auditTrail() };
  };

  const verify = async (header: string | undefined): Promise<Principal> => {
    const token = bearerToken(header ?? null);
    if (!token) throw new AuthError('An operator token is required', 'token.invalid');
    return verifyAccessToken(token, deps.tokens);
  };

  const unreachable = { status: 503, body: { error: 'This edge is not configured to reach svc-ledger', code: 'edge.ledger_unreachable' } };

  const complianceQueue = new EdgeComplianceQueue(() => process.env, { statePath: deps.complianceQueuePath });
  let lastReconcile: { status: number; body: unknown } | null = readReconcileFile(deps.reconcileLastPath);

  return {
    async authenticate(header) {
      const principal = await verify(header);
      requireScope(principal, 'admin:write');
      requireMfa(principal);
      if (deps.sessionLive) await deps.sessionLive(principal);
      return principal;
    },

    async authenticateRead(header) {
      const principal = await verify(header);
      requireScope(principal, 'admin:read');
      if (deps.sessionLive) await deps.sessionLive(principal);
      return principal;
    },

    async authenticateTreasury(header) {
      const principal = await verify(header);
      requireScope(principal, 'admin:treasury');
      if (deps.sessionLive) await deps.sessionLive(principal);
      return principal;
    },

    async authenticateLookup(header) {
      const principal = await verify(header);
      requireScope(principal, 'admin:read');
      requireMfa(principal);
      if (deps.sessionLive) await deps.sessionLive(principal);
      return principal;
    },

    read: snapshot,

    honesty(): ControlPlaneHonesty {
      const gatewayEnforcement = enforcementOf('edge.gateway');
      const gatewayEnforced = gatewayEnforcement.kind !== 'none';
      return {
        outsideTheDoor: { ...OUTSIDE_THE_DOOR },
        enforceableModules: MODULE_IDS.filter((id) => ENFORCEABLE_MODULES.has(id)),
        killState: state.durability(),
        liveKillControl: 'operator-kill-switch',
        flagEdgeGateway: {
          key: 'edge.gateway',
          enforced: gatewayEnforced,
          note: gatewayEnforced
            ? 'edge.gateway is enforced in FLAG_REGISTRY — confirm the edge process actually consults it before trusting a flag-only halt.'
            : 'edge.gateway is NOT_ENFORCED — flipping the flag does not stop the proxy. Live kill is POST /admin/kill-switches (admin:write + MFA + distinct confirmOperatorId).',
        },
        killMutateDualControl: true,
      };
    },

    async apply(body, operator) {
      let input;
      try {
        input = toggleSchema.parse(body);
      } catch (err) {
        if (err instanceof z.ZodError) throw new Error(err.issues.map((i) => i.message).join('; '));
        throw err;
      }
      const ids = readApprovalIds(input);
      const approvals = deps.approvals ?? unwiredApprovalConsumer();
      const consumed = await approvals.consume(
        {
          approvalId: ids.approvalId,
          operationId: ids.operationId,
          payloadHash: edgeActionPayloadHash('edge.kill', {
            module: input.module,
            disabled: input.disabled ? 'true' : 'false',
            reason: input.reason,
          }),
          targetService: 'svc-edge',
          targetId: `kill:${input.module}`,
          expectedVersion: '1',
        },
        operator,
      );
      const confirmOperatorId = requireDualControl(operator.userId, readConfirmOperatorId({ confirmOperatorId: consumed.approverId }));

      const before = state.isKilled(input.module as ModuleId);
      state.set(input.module as ModuleId, input.disabled, operator.userId, input.reason, confirmOperatorId);

      return { ...snapshot(), changed: before !== input.disabled, confirmOperatorId };
    },

    ledgerConfigured: () => deps.ledger !== null,

    async readFreeze(header) {
      if (!deps.ledger) return unreachable;
      return deps.ledger('/operator/freeze', 'GET', header);
    },

    async setFreeze(frozen, body, header) {
      if (!deps.ledger) return unreachable;
      const payload = frozen ? freezeSchema.parse(body) : thawSchema.parse(body ?? {});
      readApprovalIds(payload);
      return deps.ledger(frozen ? '/operator/freeze' : '/operator/unfreeze', 'POST', header, payload);
    },

    async readReconcile() {
      if (!deps.ledger) return unreachable;
      if (!lastReconcile) {
        return {
          status: 404,
          body: {
            error: 'No reconciliation has completed through this edge, so there is no result to show.',
            code: 'edge.reconcile_never_run',
          },
        };
      }
      return lastReconcile;
    },

    async runReconcile(body, header) {
      if (!deps.ledger) return unreachable;
      const payload = reconcileSchema.parse(body ?? {});
      readApprovalIds(payload);
      const res = await deps.ledger('/operator/reconcile', 'POST', header, payload);
      if (res.status >= 200 && res.status < 300) {
        lastReconcile = { status: res.status, body: res.body };
        writeReconcileFile(deps.reconcileLastPath, lastReconcile);
      }
      return res;
    },

    async lookupTransaction(txId, header) {
      if (!deps.ledger) return unreachable;
      const id = LOOKUP_TX_ID.safeParse(txId);
      if (!id.success) return invalidLookup('A transaction id is a UUID.');
      return deps.ledger(`/operator/transactions/${id.data}`, 'GET', header);
    },

    async traceBusinessKey(businessKey, header) {
      if (!deps.ledger) return unreachable;
      const key = LOOKUP_BUSINESS_KEY.safeParse(businessKey);
      if (!key.success) return invalidLookup('A business key is 1 to 512 characters.');
      return deps.ledger(`/operator/trace?businessKey=${encodeURIComponent(key.data)}`, 'GET', header);
    },

    async readLedgerDesk(read, query, header) {
      if (!deps.ledger) return unreachable;
      const spec = LEDGER_DESK_READS[read];
      const given = query && typeof query === 'object' ? (query as Record<string, unknown>) : {};
      const params = new URLSearchParams();
      for (const key of Object.keys(given)) {
        if (!(spec.keys as readonly string[]).includes(key))
          return invalidLookup(`This ledger read takes ${spec.keys.join(', ') || 'no query'}.`);
        const value = given[key];
        if (typeof value !== 'string' || value.length > DESK_QUERY_VALUE_MAX) {
          return invalidLookup(`${key} is one value of at most ${DESK_QUERY_VALUE_MAX} characters.`);
        }
        params.set(key, value);
      }
      const search = params.toString();
      return deps.ledger(search ? `${spec.path}?${search}` : spec.path, 'GET', header);
    },

    async readAccountMetadata(accountId, header) {
      if (!deps.ledger) return unreachable;
      const id = LOOKUP_TX_ID.safeParse(accountId);
      if (!id.success) return invalidLookup('An account id is a UUID.');
      return deps.ledger(`/operator/accounts/${id.data}/metadata`, 'GET', header);
    },

    async writeAccountMetadata(write, accountId, body, header) {
      if (!deps.ledger) return unreachable;
      const id = LOOKUP_TX_ID.safeParse(accountId);
      if (!id.success) throw new InvalidControlBodyError('An account id is a UUID.');
      const payload =
        write === 'set' ? parsedControlBody(accountMetadataSetBody, body) : parsedControlBody(accountMetadataDeleteBody, body);
      return deps.ledger(`/operator/accounts/${id.data}/metadata/${write}`, 'POST', header, payload);
    },

    async authenticateControlRead(header) {
      const principal = await verify(header);
      const scopes = ['admin:treasury', 'admin:compliance'] as const;
      let sawMfa = false;
      for (const scope of scopes) {
        if (!hasScope(principal.scopes, scope)) continue;
        try {
          requireScope(principal, scope);
        } catch (err) {
          if (err instanceof AuthError && err.code === 'mfa.required') {
            sawMfa = true;
            continue;
          }
          throw err;
        }
        if (deps.sessionLive) await deps.sessionLive(principal);
        return principal;
      }
      if (sawMfa) throw new AuthError('A second factor is required', 'mfa.required');
      throw new AuthError('One of admin:treasury, admin:compliance is required', 'scope.denied');
    },

    async listReconciliationControls(header) {
      if (!deps.ledger) return unreachable;
      return deps.ledger('/operator/reconciliation/controls', 'GET', header);
    },

    async defineReconciliationControl(body, header) {
      if (!deps.ledger) return unreachable;
      const payload = parsedControlBody(defineReconciliationControlInputSchema, body);
      return deps.ledger('/operator/reconciliation/controls', 'POST', header, payload);
    },

    async updateReconciliationControl(body, header) {
      if (!deps.ledger) return unreachable;
      const payload = parsedControlBody(updateReconciliationControlInputSchema, body);
      return deps.ledger('/operator/reconciliation/controls/update', 'POST', header, payload);
    },

    async runReconciliationControl(body, header) {
      if (!deps.ledger) return unreachable;
      const payload = parsedControlBody(runReconciliationControlInputSchema, body);
      return deps.ledger('/operator/reconciliation/controls/run', 'POST', header, payload);
    },

    async listReconciliationControlRuns(body, header) {
      if (!deps.ledger) return unreachable;
      const payload = parsedControlBody(listReconciliationControlRunsInputSchema, body);
      return deps.ledger('/operator/reconciliation/controls/runs', 'POST', header, payload);
    },

    async consumeApproval(input, operator) {
      const consumer = deps.approvals ?? unwiredApprovalConsumer();
      return consumer.consume(input, operator);
    },

    opsHonesty: () =>
      edgeComplianceHonesty(process.env, {
        queueItems: complianceQueue.snapshot().items,
      }),

    complianceQueueSnapshot: () => complianceQueue.snapshot(),

    assertComplianceQueueReadable: () => complianceQueue.assertReadable(),

    openComplianceCase: (item) => complianceQueue.open(item),

    disposeComplianceCase: (itemId, request, meta) => complianceQueue.dispose(itemId, request, meta),

    async probeWarehouse() {
      const honesty = edgeComplianceHonesty(process.env, {
        queueItems: complianceQueue.snapshot().items,
      });
      const etl = {
        etlWatermark: honesty.analytics.etlWatermark,
        etlWatermarkAt: honesty.analytics.etlWatermarkAt,
        etlNote: honesty.analytics.etlNote,
      };

      const probe = resolveDoorLagProbe(deps);
      const resolved = await resolveWarehouseReplicaConfig({
        env: process.env,
        probe,
      });

      if (resolved.status === 'refuse') {
        const surface = queryWarehouseSurface({ replicaConfigured: false, lagSeconds: null, facts: [] });
        return {
          replicaConfigured: false,
          replicaCount: 0,
          refuse: resolved.reason,
          surfaceStatus: surface.status,
          mayLabelLive: false,
          statusLine: `status=refuse reason=writer_or_bad_role live=0`,
          ...etl,
          surface,
          lagSource: 'unknown',
          lagSeconds: null,
          lagMeasuredAt: null,
        };
      }

      const surface = queryWarehouseSurface({
        replicaConfigured: resolved.replicaConfigured,
        lagSeconds: resolved.lagSeconds,
        lagMeasuredAt: resolved.lagMeasuredAt,
        lagSource: resolved.lagSource,
        facts: [],
      });
      return {
        replicaConfigured: resolved.replicaConfigured,
        replicaCount: resolved.endpoints.length,
        refuse: null,
        surfaceStatus: surface.status,
        mayLabelLive: surface.mayLabelLive,
        statusLine: warehouseSurfaceStatusLine(surface),
        ...etl,
        surface,
        lagSource: resolved.lagSource,
        lagSeconds: resolved.lagSeconds,
        lagMeasuredAt: resolved.lagMeasuredAt,
      };
    },
  };
}

function resolveDoorLagProbe(deps: AdminApiDeps): WarehouseLagProbe | null {
  if (deps.warehouseLagProbe !== undefined) return deps.warehouseLagProbe;
  if (!warehouseLagProbeEnabled(process.env)) return null;
  if (process.env.VITEST === 'true') return null;
  return createEdgeWarehouseLagProbe();
}

export function statusForAuthError(err: AuthError): number {
  switch (err.code) {
    case 'token.expired':
    case 'token.invalid':
    case 'token.malformed':
      return 401;
    case 'mfa.required':
      return 401;
    case 'scope.denied':
      return 403;
    default:
      return 401;
  }
}

export function httpLedgerOperator(baseUrl: string, timeoutMs: number): LedgerOperatorCall {
  const base = baseUrl.replace(/\/$/, '');

  return async (path, method, bearer, body) => {
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: {
          authorization: bearer,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      try {
        const parsed: unknown = JSON.parse(text);
        return { status: res.status, body: parsed };
      } catch {
        if (res.ok) throw new Error(`reply ${res.status} was not JSON`);
        return { status: res.status, body: {} };
      }
    } catch (err) {
      return {
        status: 502,
        body: { error: `svc-ledger did not answer: ${(err as Error).message}`, code: 'edge.ledger_unavailable' },
      };
    }
  };
}

function readReconcileFile(path: string | undefined): { status: number; body: unknown } | null {
  const file = path?.trim();
  if (!file) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { status?: unknown; body?: unknown };
    if (parsed.status === 200 && parsed.body && typeof parsed.body === 'object') return { status: 200, body: parsed.body };
  } catch {
    return null;
  }
  return null;
}

function writeReconcileFile(path: string | undefined, value: { status: number; body: unknown }): void {
  const file = path?.trim();
  if (!file) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value)}\n`, { mode: 0o600 });
}
