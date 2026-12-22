import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import type { HomeConfig, ValuationPrices } from '@intafaced/contracts';
import { VALUATION_PRICES_UNSET } from '@intafaced/contracts/valuation-prices';
import { createHomeConfigRouter, homeConfigFromEnv } from './home-config.js';
import { createValuationPricesRouter } from './valuation-prices.js';
import { publicProcedure, router, scopedProcedure } from '@intafaced/contracts/trpc';
import {
  OPS_IDEMPOTENCY_CONFLICT,
  OPS_RESTORE_ARCHIVE_UNCONFIGURED,
  OPS_RESTORE_ARCHIVE_UNPROBED,
  OPS_RESTORE_STORAGE_UNCONFIGURED,
  OpsError,
} from './codes.js';
import { createReconciliationAlertRoutes } from './reconciliation-alerts/router.js';
import type { ReconciliationAlertStore } from './reconciliation-alerts/store.js';
import type { OutreachCrm } from './outreach/crm.js';
import type { FounderAuthority } from './outreach/authority.js';
import { createOutreachRouter } from './outreach/router.js';
import type { PublicSettingsBook } from './outreach/public-settings.js';
import { createProtocolListingRouter, type HiddenListings } from './protocol-listing/hidden.js';
import {
  archivePosture,
  assertIdempotencyKey,
  consumeFounderApproval,
  parseWatermarkInput,
  restoreWatermarksRead,
  type ApprovalConsumer,
  type WatermarkStamp,
} from './operator-desks.js';
import { ConsoleModeDesk } from './console-mode/desk.js';
import { createConsoleModeRouter } from './console-mode/router.js';
import type { ConsoleModeStore } from './console-mode/store.js';
import { StaffHoldDesk } from './staff-holds/desk.js';
import { createStaffHoldsRouter } from './staff-holds/router.js';
import { LedgerReversalDesk } from './ledger-reversals/desk.js';
import { createLedgerReversalsRouter } from './ledger-reversals/router.js';
import { createComplianceRouter } from './compliance/router.js';
import type { ComplianceStore } from './compliance/store.js';
import { stampFingerprint, type RestoreStampStore } from './restore-store.js';
import type { RestoreArchiveProbeResult } from './restore/archive-probe.js';
import type { RestoreDesk } from './restore/desk.js';
import { stampIntegrity, type WatermarkReader } from './restore/watermark-reader.js';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { opsRefusal } from './refusal.js';
import {
  OPS_RESTORE_WATERMARKS,
  OPS_RESTORE_BACKUPS,
  OPS_RESTORE_RUNS,
  OPS_RESTORE_RUN,
} from '@intafaced/contracts/ops-restore-procedures';

function requireRestoreDesk(desk: RestoreDesk | undefined): RestoreDesk {
  if (!desk) {
    throw new OpsError(OPS_RESTORE_STORAGE_UNCONFIGURED, 'No durable storage is configured for restore runs. Nothing was read or started.');
  }
  return desk;
}

function mapError(err: unknown): never {
  if (err instanceof OpsError) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: `${err.code} — ${err.message}`,
      cause: err,
    });
  }
  throw err;
}

const guards = { module: 'core-ops' as const, plane: 'fiat' as const };

export interface OperatorDeskConfig {
  readonly now?: () => string;
  readonly restoreArchiveUrl?: string | null;
  readonly restoreArchiveProbe?: (url: string) => Promise<RestoreArchiveProbeResult>;
  readonly reconciliationAlerts?: ReconciliationAlertStore;
  readonly reconciliationBus?: () => 'attached' | 'detached';
  readonly approvals?: ApprovalConsumer;
  readonly restoreStamps?: RestoreStampStore;
  readonly restoreReader?: WatermarkReader;
  readonly restoreDesk?: RestoreDesk;
  readonly hiddenListings?: HiddenListings | undefined;
  readonly compliance?: ComplianceStore;
  readonly consoleMode?: ConsoleModeStore;
  readonly staffHolds?: StaffHoldDesk;
  readonly ledgerReversals?: LedgerReversalDesk;
  readonly homeConfig?: HomeConfig;
  readonly valuationPrices?: ValuationPrices;
}

const inlineSchema1 = z.object({ ok: z.literal(true), service: z.literal('svc-ops') });
const inlineSchema24 = z.object({ restoreNo: z.string().min(1).max(128), cutOff: z.string(), idempotencyKey: z.string() });
const inlineSchema25 = z.object({
  restoreNo: z.string().min(1).max(128),
  step: z.enum(['restore_clean', 'validate', 'preview']),
  idempotencyKey: z.string(),
});
const inlineSchema26 = z.object({
  restoreNo: z.string().min(1).max(128),
  idempotencyKey: z.string(),
  approvalId: z.string(),
  operationId: z.string(),
});
const inlineSchema27 = z.object({
  service: z.string(),
  kind: z.string(),
  watermark: z.string(),
  idempotencyKey: z.string(),
  approvalId: z.string(),
  operationId: z.string(),
});

export function createOpsRouter(
  outreach?: { crm: OutreachCrm; authority: FounderAuthority; publicSettings?: PublicSettingsBook },
  desks: OperatorDeskConfig = {},
) {
  const now = desks.now ?? (() => new Date().toISOString());
  const reconciliationAlertRoutes = createReconciliationAlertRoutes(desks.reconciliationAlerts, {
    ...(desks.reconciliationBus ? { bus: desks.reconciliationBus } : {}),
  });
  const deskError = (err: unknown): never => {
    if (err instanceof OpsError && err.code === OPS_IDEMPOTENCY_CONFLICT) {
      throw new TRPCError({ code: 'CONFLICT', message: `${err.code} — ${err.message}`, cause: err });
    }
    mapError(err);
  };
  return router({
    protocolListing: createProtocolListingRouter(desks.hiddenListings, now),
    ...(outreach ? { outreach: createOutreachRouter(outreach.crm, outreach.authority, outreach.publicSettings) } : {}),
    health: publicProcedure.output(inlineSchema1).query(() => ({ ok: true as const, service: 'svc-ops' as const })),

    restore: router({
      watermarks: mountRecord(
        OPS_RESTORE_WATERMARKS,
        async () => {
          try {
            const store = desks.restoreStamps;
            const read = restoreWatermarksRead(desks.restoreArchiveUrl, store ? await store.list() : [], now());
            return store
              ? { ...read, storage: { configured: true } }
              : { ...read, watermarks: null, storage: { configured: false, code: OPS_RESTORE_STORAGE_UNCONFIGURED } };
          } catch (err) {
            mapError(err);
          }
        },
        opsRefusal,
      ),
      backups: mountRecord(
        OPS_RESTORE_BACKUPS,
        async () => {
          const archive = archivePosture(desks.restoreArchiveUrl);
          if (!archive.configured || !desks.restoreArchiveProbe || desks.restoreArchiveUrl == null) {
            return { asOf: now(), archive, backups: [] as const, reason: archive.code };
          }
          let probed: RestoreArchiveProbeResult;
          try {
            probed = await desks.restoreArchiveProbe(desks.restoreArchiveUrl);
          } catch {
            probed = { probed: false };
          }
          if (!probed.probed) {
            return { asOf: now(), archive, backups: [] as const, reason: OPS_RESTORE_ARCHIVE_UNPROBED };
          }
          return {
            asOf: now(),
            archive: { configured: true as const, probed: true as const, code: null },
            backups: probed.backups,
            reason: probed.backups.length === 0 ? 'The archive listed no backups.' : 'The archive listed these backups.',
          };
        },
        opsRefusal,
      ),
      runs: mountRecord(
        OPS_RESTORE_RUNS,
        async () => {
          try {
            return { asOf: now(), runs: [...(await requireRestoreDesk(desks.restoreDesk).list())] };
          } catch (err) {
            mapError(err);
          }
        },
        opsRefusal,
      ),
      run: mountRecord(
        OPS_RESTORE_RUN,
        async ({ input }) => {
          try {
            return await requireRestoreDesk(desks.restoreDesk).get(input.restoreNo);
          } catch (err) {
            mapError(err);
          }
        },
        opsRefusal,
      ),
      start: scopedProcedure('admin:treasury', guards)
        .input(inlineSchema24)
        .mutation(async ({ ctx, input }) => {
          try {
            return await requireRestoreDesk(desks.restoreDesk).start({ ...input, actor: ctx.principal.userId });
          } catch (err) {
            deskError(err);
          }
        }),
      step: scopedProcedure('admin:treasury', guards)
        .input(inlineSchema25)
        .mutation(async ({ ctx, input }) => {
          try {
            return await requireRestoreDesk(desks.restoreDesk).step({ ...input, actor: ctx.principal.userId });
          } catch (err) {
            deskError(err);
          }
        }),
      finalize: scopedProcedure('admin:treasury', guards)
        .input(inlineSchema26)
        .mutation(async ({ ctx, input }) => {
          try {
            return await requireRestoreDesk(desks.restoreDesk).finalize({ ...input, actor: ctx.principal.userId });
          } catch (err) {
            deskError(err);
          }
        }),
      record: scopedProcedure('admin:treasury', guards)
        .input(inlineSchema27)
        .mutation(async ({ ctx, input }) => {
          try {
            const posture = archivePosture(desks.restoreArchiveUrl);
            if (!posture.configured) {
              throw new OpsError(
                OPS_RESTORE_ARCHIVE_UNCONFIGURED,
                'No joint-restore archive is configured. A watermark is not stamped, and nothing is marked restored.',
              );
            }
            const store = desks.restoreStamps;
            if (!store) {
              throw new OpsError(
                OPS_RESTORE_STORAGE_UNCONFIGURED,
                'No durable storage is configured for restore stamps. A watermark is not stamped, and nothing is marked restored.',
              );
            }
            const key = assertIdempotencyKey(input.idempotencyKey);
            const parsed = parseWatermarkInput(input);
            const fingerprint = stampFingerprint({ ...parsed, approvalId: input.approvalId, operationId: input.operationId });
            const stored = await store.find(key, fingerprint);
            if (stored) return { ...stored, archive: posture, restored: false as const };
            const consumed = await consumeFounderApproval(desks.approvals, {
              approvalId: input.approvalId,
              operationId: input.operationId,
              actionType: 'ops.restore.record',
              targetService: 'svc-ops',
              targetId: `watermark:${parsed.service}:${parsed.kind}`,
              fields: parsed,
              requesterId: ctx.principal.userId,
            });
            const row: WatermarkStamp = {
              ...parsed,
              recordedAt: now(),
              recordedBy: consumed.requesterId,
              approverId: consumed.approverId ?? '',
              integrity: await stampIntegrity(desks.restoreReader, parsed.service, parsed.watermark),
            };
            const kept = await store.append(key, fingerprint, row);
            return { ...kept, archive: posture, restored: false as const };
          } catch (err) {
            deskError(err);
          }
        }),
    }),

    home: createHomeConfigRouter(desks.homeConfig ?? homeConfigFromEnv({})),

    valuation: createValuationPricesRouter(desks.valuationPrices ?? { published: false, code: VALUATION_PRICES_UNSET }),

    compliance: createComplianceRouter(desks.compliance, now),

    consoleMode: createConsoleModeRouter(new ConsoleModeDesk({ store: desks.consoleMode, approvals: desks.approvals, now })),

    staffHolds: createStaffHoldsRouter(
      desks.staffHolds ??
        new StaffHoldDesk({
          store: undefined,
          ledger: undefined,
          approvals: desks.approvals,
          settings: { confirmAccount: null, expiryMaxHours: null },
          now: () => new Date(),
        }),
    ),

    ledgerReversals: createLedgerReversalsRouter(
      desks.ledgerReversals ??
        new LedgerReversalDesk({ store: undefined, ledger: undefined, approvals: desks.approvals, now: () => new Date() }),
    ),

    alerts: router(reconciliationAlertRoutes),
  });
}

export type OpsRouter = ReturnType<typeof createOpsRouter>;
