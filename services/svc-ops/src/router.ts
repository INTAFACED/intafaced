import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import type { HomeConfig, ValuationPrices } from '@intafaced/contracts';
import { VALUATION_PRICES_UNSET } from '@intafaced/contracts/valuation-prices';
import { createHomeConfigRouter, homeConfigFromEnv } from './home-config.js';
import { createValuationPricesRouter } from './valuation-prices.js';
import { operatorProcedure, publicProcedure, router, scopedProcedure } from '@intafaced/contracts/trpc';
import {
  OPS_CONTACTS_LIST_LIMIT_UNSET,
  OPS_CUSTODY_KEYS_UNPUBLISHED,
  OPS_CUSTODY_LEDGER_UNWIRED,
  OPS_CUSTODY_LIST_LIMIT_UNSET,
  OPS_IDEMPOTENCY_CONFLICT,
  OPS_RESTORE_ARCHIVE_UNCONFIGURED,
  OPS_RESTORE_ARCHIVE_UNPROBED,
  OPS_RESTORE_STORAGE_UNCONFIGURED,
  OPS_CUSTODY_WRAP_UNSET,
  OPS_CUSTODY_FREEZE_UNSET,
  OPS_CUSTODY_FROZEN,
  OPS_FUNDRAISING_LIST_LIMIT_UNSET,
  OPS_FUNDRAISING_MILESTONES_LIST_LIMIT_UNSET,
  OPS_PAYROLL_INVENT_FORBIDDEN,
  OPS_PROJECTS_LIST_LIMIT_UNSET,
  OPS_STRUCTURED_LIST_LIMIT_UNSET,
  OPS_TEAM_LIST_LIMIT_UNSET,
  OpsError,
  OPS_COST_STORAGE_UNCONFIGURED,
  OPS_FEE_REVENUE_UNCONFIGURED,
} from './codes.js';
import type { FeeRevenuePort, FeeRevenueRead } from './fee-revenue-client.js';
import { assertOpsListLimit, OPS_LIST_LIMIT_CAP } from './list-limit.js';
import type { OpsService } from './ops-service.js';
import { createReconciliationAlertRoutes } from './reconciliation-alerts/router.js';
import type { ReconciliationAlertStore } from './reconciliation-alerts/store.js';
import type { OutreachCrm } from './outreach/crm.js';
import type { FounderAuthority } from './outreach/authority.js';
import { createOutreachRouter } from './outreach/router.js';
import type { PublicSettingsBook } from './outreach/public-settings.js';
import {
  archivePosture,
  assertIdempotencyKey,
  consumeFounderApproval,
  custodyOpsStatus,
  parseWatermarkInput,
  rememberIdempotent,
  restoreWatermarksRead,
  takeIdempotent,
  type ApprovalConsumer,
  type WatermarkStamp,
} from './operator-desks.js';
import { createAlertRulesRouter } from './alerts/router.js';
import { createAlertDeskRoutes } from './alerts/overview.js';
import type { AlertDeskStore } from './alerts/desk-store.js';
import { ConsoleModeDesk } from './console-mode/desk.js';
import { createConsoleModeRouter } from './console-mode/router.js';
import { CapitalDesk } from './capital/desk.js';
import { createCapitalRouter } from './capital/router.js';
import { createCapitalSources, type CapitalSources } from './capital/sources.js';
import type { CapitalStore } from './capital/store.js';
import type { OpsCapitalVenues } from '@intafaced/contracts';
import type { ConsoleModeStore } from './console-mode/store.js';
import { AnnouncementDesk } from './console-announcements/desk.js';
import { createAnnouncementsRouter } from './console-announcements/router.js';
import type { AnnouncementStore } from './console-announcements/store.js';
import { createPreferencesRouter } from './console-preferences/router.js';
import type { PreferenceStore } from './console-preferences/store.js';
import { createServiceRecordsRouter } from './service-records/router.js';
import { createIncidentsRouter } from './incidents/router.js';
import type { IncidentStore } from './incidents/store.js';
import { StaffHoldDesk } from './staff-holds/desk.js';
import { createStaffHoldsRouter } from './staff-holds/router.js';
import { LedgerReversalDesk } from './ledger-reversals/desk.js';
import { createLedgerReversalsRouter } from './ledger-reversals/router.js';
import type { ServiceRecordStore } from './service-records/store.js';
import { createProtocolListingRouter } from './protocol-listing/router.js';
import type { ListingDesk } from './protocol-listing/wiring.js';
import { createComplianceRouter } from './compliance/router.js';
import type { ComplianceStore } from './compliance/store.js';
import type { AlertRules } from './alerts/rules.js';
import type { AlertStateStore } from './alerts/state-store.js';
import { stampFingerprint, type RestoreStampStore } from './restore-store.js';
import type { RestoreArchiveProbeResult } from './restore/archive-probe.js';
import type { RestoreDesk } from './restore/desk.js';
import { stampIntegrity, type WatermarkReader } from './restore/watermark-reader.js';
import { costFingerprint, type VenueCostStore } from './venue-cost-store.js';
import { composeVenueEconomics, parseCostEntry, parseCostPeriod, periodWindow, readRevenue } from './venue-economics.js';
import { OPS_RECORD_VENUE_COST } from '@intafaced/contracts/ops-record-venue-cost-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { opsRefusal } from './refusal.js';
import {
  OPS_RESTORE_WATERMARKS,
  OPS_RESTORE_BACKUPS,
  OPS_RESTORE_RUNS,
  OPS_RESTORE_RUN,
} from '@intafaced/contracts/ops-restore-procedures';
import { OPS_VENUE_ECONOMICS } from '@intafaced/contracts/ops-venue-economics-procedures';

const listLimitField = z.number().int().min(1).max(OPS_LIST_LIMIT_CAP).optional();
const listLimitInput = z.object({ limit: listLimitField }).optional();

const contactSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  email: z.string().nullable(),
  source: z.enum(['local', 'identity', 'support']),
});

const sourcedMeta = z.object({
  status: z.enum(['ok', 'absent']),
  code: z.string().optional(),
});

const teamMemberSchema = z.object({
  id: z.string().min(1),
  handle: z.string().min(1),
  role: z.string().min(1),
});

const projectSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: z.literal('open'),
});

const raiseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  targetAmount: z.string().nullable(),
});

const milestoneSchema = z.object({
  id: z.string().min(1),
  raiseId: z.string().min(1),
  label: z.string().min(1),
});

const structuredSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  legLabels: z.array(z.string().min(1)),
});

const pointSchema = z.object({
  metricId: z.string().min(1),
  value: z.string(),
  dim: z.string().nullable(),
});

const custodyTierId = z.enum(['cold', 'warm', 'hot']);

const custodyKeySchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
});

const custodyTierSchema = z.object({
  id: custodyTierId,
  keys: z.array(custodyKeySchema),
});

const custodyWrapSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unset'), code: z.literal(OPS_CUSTODY_WRAP_UNSET) }),
  z.object({ status: z.literal('configured') }),
]);

const custodyFreezeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unset'), code: z.literal(OPS_CUSTODY_FREEZE_UNSET) }),
  z.object({ status: z.literal('frozen'), code: z.literal(OPS_CUSTODY_FROZEN) }),
  z.object({ status: z.literal('open') }),
]);

const custodyApprovalSchema = z.object({
  id: z.string().min(1),
  fromTier: custodyTierId,
  toTier: custodyTierId,
  amount: z.string().nullable(),
  status: z.literal('pending'),
});

async function readFeeRevenue(port: FeeRevenuePort | undefined, period: string): Promise<FeeRevenueRead> {
  if (!port) {
    return {
      ok: false,
      code: OPS_FEE_REVENUE_UNCONFIGURED,
      message: 'The ledger is not wired to this service. No fee revenue was invented.',
    };
  }
  return port.read(periodWindow(period));
}

function requireRestoreDesk(desk: RestoreDesk | undefined): RestoreDesk {
  if (!desk) {
    throw new OpsError(OPS_RESTORE_STORAGE_UNCONFIGURED, 'No durable storage is configured for restore runs. Nothing was read or started.');
  }
  return desk;
}

function requireVenueCosts(store: VenueCostStore | undefined): VenueCostStore {
  if (!store) {
    throw new OpsError(
      OPS_COST_STORAGE_UNCONFIGURED,
      'No durable storage is configured for venue cost entries. Nothing was read or saved.',
    );
  }
  return store;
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
  readonly venueCosts?: VenueCostStore;
  readonly feeRevenue?: FeeRevenuePort;
  readonly alertRules?: AlertRules;
  readonly alertState?: AlertStateStore;
  readonly alertDesk?: AlertDeskStore;
  readonly alertHeartbeatMaxAgeSeconds?: number | null;
  readonly protocolListing?: ListingDesk;
  readonly compliance?: ComplianceStore;
  readonly consoleMode?: ConsoleModeStore;
  readonly announcements?: AnnouncementStore;
  readonly preferences?: PreferenceStore;
  readonly serviceRecords?: ServiceRecordStore;
  readonly incidents?: IncidentStore;
  readonly incidentSeverities?: readonly string[] | null;
  readonly staffHolds?: StaffHoldDesk;
  readonly ledgerReversals?: LedgerReversalDesk;
  readonly homeConfig?: HomeConfig;
  readonly valuationPrices?: ValuationPrices;
  readonly capital?: CapitalStore;
  readonly capitalSources?: CapitalSources;
  readonly capitalVenues?: () => Promise<OpsCapitalVenues>;
}

const inlineSchema1 = z.object({ ok: z.literal(true), service: z.literal('svc-ops') });
const inlineSchema2 = z.object({
  contacts: z.array(contactSchema),
  identity: sourcedMeta,
  support: sourcedMeta,
});
const inlineSchema3 = z.object({ displayName: z.string(), email: z.string().optional().nullable() });
const inlineSchema4 = z.object({
  members: z.array(teamMemberSchema),
  identity: sourcedMeta,
  payroll: z.object({
    forbidden: z.literal(true),
    code: z.literal(OPS_PAYROLL_INVENT_FORBIDDEN),
  }),
});
const inlineSchema5 = z.object({ handle: z.string().optional(), role: z.string().optional() }).passthrough();
const inlineSchema6 = z.object({}).passthrough().optional();
const inlineSchema7 = z.object({
  empty: z.boolean(),
  status: z.enum(['ok', 'empty']),
  mayLabelLive: z.boolean(),
  freshness: z.string(),
  points: z.array(pointSchema),
});
const inlineSchema8 = z.object({ projects: z.array(projectSchema) });
const inlineSchema9 = z.object({ title: z.string() });
const inlineSchema10 = z.object({ raises: z.array(raiseSchema) });
const inlineSchema11 = z
  .object({
    name: z.string().optional(),
    milestoneLabels: z.union([z.array(z.string()), z.string()]).optional(),
    targetAmount: z.string().nullable().optional(),
  })
  .passthrough();
const inlineSchema12 = z.object({ raiseId: z.string().optional(), limit: listLimitField }).optional();
const inlineSchema13 = z.object({ milestones: z.array(milestoneSchema) });
const inlineSchema14 = z.object({}).passthrough().optional();
const inlineSchema15 = z.object({ records: z.array(structuredSchema) });
const inlineSchema16 = z
  .object({
    name: z.string().optional(),
    legLabels: z.union([z.array(z.string()), z.string()]).optional(),
  })
  .passthrough();
const inlineSchema17 = z.object({
  wrap: custodyWrapSchema,
  freeze: custodyFreezeSchema,
  tiers: z.array(custodyTierSchema),
  approvals: z.array(custodyApprovalSchema),
});
const inlineSchema18 = z
  .object({
    fromTier: z.string().optional(),
    toTier: z.string().optional(),
    amount: z.string().nullable().optional(),
  })
  .passthrough();
const inlineSchema19 = z.object({}).passthrough().optional();
const inlineSchema20 = z.object({}).passthrough().optional();
const inlineSchema21 = z.object({
  asOf: z.string(),
  wrap: custodyWrapSchema,
  freeze: custodyFreezeSchema,
  tiers: z.array(
    z.object({
      id: custodyTierId,
      keyCount: z.null(),
      code: z.literal(OPS_CUSTODY_KEYS_UNPUBLISHED),
    }),
  ),
  pendingApprovals: z.array(custodyApprovalSchema),
  balances: z.object({
    status: z.literal('unconfigured'),
    code: z.literal(OPS_CUSTODY_LEDGER_UNWIRED),
  }),
});
const inlineSchema22 = z.object({
  fromTier: z.string(),
  toTier: z.string(),
  amount: z.string().nullable().optional(),
  idempotencyKey: z.string(),
});
const inlineSchema23 = z.object({ id: z.string().optional(), idempotencyKey: z.string().optional() }).optional();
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
  ops: OpsService,
  outreach?: { crm: OutreachCrm; authority: FounderAuthority; publicSettings?: PublicSettingsBook },
  desks: OperatorDeskConfig = {},
) {
  const now = desks.now ?? (() => new Date().toISOString());
  const reconciliationAlertRoutes = createReconciliationAlertRoutes(desks.reconciliationAlerts, {
    ...(desks.reconciliationBus ? { bus: desks.reconciliationBus } : {}),
  });
  const alertDeskRoutes = createAlertDeskRoutes({
    now,
    ...(desks.alertState ? { alertState: desks.alertState } : {}),
    ...(desks.alertRules ? { alertRules: desks.alertRules } : {}),
    ...(desks.alertDesk ? { alertDesk: desks.alertDesk } : {}),
    alertHeartbeatMaxAgeSeconds: desks.alertHeartbeatMaxAgeSeconds ?? null,
  });
  const idem = new Map<string, { fingerprint: string; value: unknown }>();
  const deskError = (err: unknown): never => {
    if (err instanceof OpsError && err.code === OPS_IDEMPOTENCY_CONFLICT) {
      throw new TRPCError({ code: 'CONFLICT', message: `${err.code} — ${err.message}`, cause: err });
    }
    mapError(err);
  };
  return router({
    ...(outreach ? { outreach: createOutreachRouter(outreach.crm, outreach.authority, outreach.publicSettings) } : {}),
    health: publicProcedure.output(inlineSchema1).query(() => ({ ok: true as const, service: 'svc-ops' as const })),

    contacts: operatorProcedure('admin:read', guards)
      .input(listLimitInput)
      .output(inlineSchema2)
      .query(async ({ input }) => {
        try {
          const limit = assertOpsListLimit(input?.limit, OPS_CONTACTS_LIST_LIMIT_UNSET);
          const out = await ops.listContacts();
          return { ...out, contacts: out.contacts.slice(0, limit) };
        } catch (err) {
          mapError(err);
        }
      }),

    createContact: operatorProcedure('admin:write', guards)
      .input(inlineSchema3)
      .output(contactSchema)
      .mutation(({ input }) => {
        try {
          return ops.createContact(input);
        } catch (err) {
          mapError(err);
        }
      }),

    team: operatorProcedure('admin:read', guards)
      .input(listLimitInput)
      .output(inlineSchema4)
      .query(async ({ input }) => {
        try {
          const limit = assertOpsListLimit(input?.limit, OPS_TEAM_LIST_LIMIT_UNSET);
          const out = await ops.listTeam();
          return { ...out, members: out.members.slice(0, limit) };
        } catch (err) {
          mapError(err);
        }
      }),

    createTeamMember: operatorProcedure('admin:write', guards)
      .input(inlineSchema5)
      .output(teamMemberSchema)
      .mutation(({ input }) => {
        try {
          return ops.createTeamMember(input as Record<string, unknown>);
        } catch (err) {
          mapError(err);
        }
      }),

    inventPayroll: operatorProcedure('admin:write', guards)
      .input(inlineSchema6)
      .mutation(() => {
        try {
          ops.inventPayroll({});
        } catch (err) {
          mapError(err);
        }
      }),

    revenue: operatorProcedure('admin:read', guards)
      .output(inlineSchema7)
      .query(async () => {
        try {
          const out = await ops.revenue();
          return { ...out, points: [...out.points] };
        } catch (err) {
          mapError(err);
        }
      }),

    projects: router({
      list: operatorProcedure('admin:read', guards)
        .input(listLimitInput)
        .output(inlineSchema8)
        .query(({ input }) => {
          try {
            const limit = assertOpsListLimit(input?.limit, OPS_PROJECTS_LIST_LIMIT_UNSET);
            const out = ops.listProjects();
            return { projects: out.projects.slice(0, limit) };
          } catch (err) {
            mapError(err);
          }
        }),
      create: operatorProcedure('admin:write', guards)
        .input(inlineSchema9)
        .output(projectSchema)
        .mutation(({ input }) => {
          try {
            return ops.createProject(input);
          } catch (err) {
            mapError(err);
          }
        }),
    }),

    fundraising: router({
      list: operatorProcedure('admin:read', guards)
        .input(listLimitInput)
        .output(inlineSchema10)
        .query(({ input }) => {
          try {
            const limit = assertOpsListLimit(input?.limit, OPS_FUNDRAISING_LIST_LIMIT_UNSET);
            const out = ops.listRaises();
            return { raises: out.raises.slice(0, limit) };
          } catch (err) {
            mapError(err);
          }
        }),
      create: operatorProcedure('admin:write', guards)
        .input(inlineSchema11)
        .output(raiseSchema)
        .mutation(({ input }) => {
          try {
            return ops.createRaise(input as Record<string, unknown>);
          } catch (err) {
            mapError(err);
          }
        }),
      milestones: operatorProcedure('admin:read', guards)
        .input(inlineSchema12)
        .output(inlineSchema13)
        .query(({ input }) => {
          try {
            const limit = assertOpsListLimit(input?.limit, OPS_FUNDRAISING_MILESTONES_LIST_LIMIT_UNSET);
            const out = ops.listMilestones({ raiseId: input?.raiseId });
            return { milestones: out.milestones.slice(0, limit) };
          } catch (err) {
            mapError(err);
          }
        }),
      fund: operatorProcedure('admin:write', guards)
        .input(inlineSchema14)
        .mutation(({ input }) => {
          try {
            ops.fundRaise((input ?? {}) as Record<string, unknown>);
          } catch (err) {
            mapError(err);
          }
        }),
    }),

    structured: router({
      list: operatorProcedure('admin:read', guards)
        .input(listLimitInput)
        .output(inlineSchema15)
        .query(({ input }) => {
          try {
            const limit = assertOpsListLimit(input?.limit, OPS_STRUCTURED_LIST_LIMIT_UNSET);
            const out = ops.listStructured();
            return { records: out.records.slice(0, limit) };
          } catch (err) {
            mapError(err);
          }
        }),
      create: operatorProcedure('admin:write', guards)
        .input(inlineSchema16)
        .output(structuredSchema)
        .mutation(({ input }) => {
          try {
            return ops.createStructured(input as Record<string, unknown>);
          } catch (err) {
            mapError(err);
          }
        }),
    }),

    custody: router({
      list: operatorProcedure('admin:read', guards)
        .input(listLimitInput)
        .output(inlineSchema17)
        .query(({ input }) => {
          try {
            const limit = assertOpsListLimit(input?.limit, OPS_CUSTODY_LIST_LIMIT_UNSET);
            const out = ops.listCustody();
            return {
              wrap: out.wrap,
              freeze: out.freeze,
              tiers: out.tiers.map((t) => ({ id: t.id, keys: [...t.keys] })),
              approvals: out.approvals.slice(0, limit),
            };
          } catch (err) {
            mapError(err);
          }
        }),
      createApproval: operatorProcedure('admin:write', guards)
        .input(inlineSchema18)
        .output(custodyApprovalSchema)
        .mutation(({ input }) => {
          try {
            return ops.createApproval(input as Record<string, unknown>);
          } catch (err) {
            mapError(err);
          }
        }),
      wrap: operatorProcedure('admin:write', guards)
        .input(inlineSchema19)
        .mutation(({ input }) => {
          try {
            ops.wrapKeys((input ?? {}) as Record<string, unknown>);
          } catch (err) {
            mapError(err);
          }
        }),
      execute: operatorProcedure('admin:write', guards)
        .input(inlineSchema20)
        .mutation(({ input }) => {
          try {
            ops.executeApproval((input ?? {}) as Record<string, unknown>);
          } catch (err) {
            mapError(err);
          }
        }),
      ops: router({
        status: scopedProcedure('admin:read', guards)
          .output(inlineSchema21)
          .query(() => custodyOpsStatus(ops.listCustody(), now())),
        createApproval: scopedProcedure('admin:treasury', guards)
          .input(inlineSchema22)
          .output(custodyApprovalSchema)
          .mutation(({ input }) => {
            try {
              const key = assertIdempotencyKey(input.idempotencyKey);
              const fingerprint = JSON.stringify({
                fromTier: input.fromTier,
                toTier: input.toTier,
                amount: input.amount ?? null,
              });
              const prior = takeIdempotent(idem, `custody:${key}`, fingerprint);
              if (prior) return prior as z.infer<typeof custodyApprovalSchema>;
              const created = ops.createApproval(input);
              return rememberIdempotent(idem, `custody:${key}`, fingerprint, created) as z.infer<typeof custodyApprovalSchema>;
            } catch (err) {
              return deskError(err);
            }
          }),
        execute: scopedProcedure('admin:treasury', guards)
          .input(inlineSchema23)
          .mutation(({ input }) => {
            try {
              ops.executeApproval((input ?? {}) as Record<string, unknown>);
            } catch (err) {
              deskError(err);
            }
          }),
      }),
    }),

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

    venueEconomics: mountRecord(
      OPS_VENUE_ECONOMICS,
      async ({ input }) => {
        try {
          const store = requireVenueCosts(desks.venueCosts);
          const period = parseCostPeriod(input.period);
          const [revenue, entries, fees] = await Promise.all([
            readRevenue(() => ops.revenue()),
            store.list(period),
            readFeeRevenue(desks.feeRevenue, period),
          ]);
          return composeVenueEconomics(now(), period, revenue, entries, fees);
        } catch (err) {
          mapError(err);
        }
      },
      opsRefusal,
    ),
    recordVenueCost: mountRecord(
      OPS_RECORD_VENUE_COST,
      async ({ ctx, input }) => {
        try {
          const fields = parseCostEntry(input);
          const store = requireVenueCosts(desks.venueCosts);
          const key = assertIdempotencyKey(input.idempotencyKey);
          const fingerprint = costFingerprint({ ...fields, approvalId: input.approvalId, operationId: input.operationId });
          const stored = await store.find(key, fingerprint);
          if (stored) return stored;
          const consumed = await consumeFounderApproval(desks.approvals, {
            approvalId: input.approvalId,
            operationId: input.operationId,
            actionType: 'ops.venue_cost.record',
            targetService: 'svc-ops',
            targetId: `venue-cost:${fields.period}:${fields.category}`,
            fields: { ...fields },
            requesterId: ctx.principal.userId,
          });
          return await store.append(key, fingerprint, fields, {
            enteredBy: consumed.requesterId,
            approverId: consumed.approverId ?? '',
            enteredAt: now(),
          });
        } catch (err) {
          return deskError(err);
        }
      },
      opsRefusal,
    ),

    protocolListing: createProtocolListingRouter(desks.protocolListing),

    home: createHomeConfigRouter(desks.homeConfig ?? homeConfigFromEnv({})),

    valuation: createValuationPricesRouter(desks.valuationPrices ?? { published: false, code: VALUATION_PRICES_UNSET }),

    alertRules: createAlertRulesRouter(desks.alertRules, desks.alertState),

    compliance: createComplianceRouter(desks.compliance, now),

    capital: createCapitalRouter(
      new CapitalDesk({
        store: desks.capital,
        sources: desks.capitalSources ?? createCapitalSources({ s2s: undefined }),
        approvals: desks.approvals,
        ...(desks.capitalVenues ? { venues: desks.capitalVenues } : {}),
        now: () => new Date(now()),
      }),
    ),

    consoleMode: createConsoleModeRouter(new ConsoleModeDesk({ store: desks.consoleMode, approvals: desks.approvals, now })),

    announcements: createAnnouncementsRouter(new AnnouncementDesk({ store: desks.announcements, now })),

    preferences: createPreferencesRouter({ store: desks.preferences, now }),

    services: createServiceRecordsRouter({ store: desks.serviceRecords, now }),

    incidents: createIncidentsRouter({ store: desks.incidents, severities: desks.incidentSeverities ?? null, now }),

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

    alerts: router({
      ...reconciliationAlertRoutes,
      activity: alertDeskRoutes.activity,
      heartbeat: alertDeskRoutes.heartbeat,
      heartbeatStatus: alertDeskRoutes.heartbeatStatus,
    }),

    alertTemplates: alertDeskRoutes.templates,
    alertQuality: alertDeskRoutes.quality,
  });
}

export type OpsRouter = ReturnType<typeof createOpsRouter>;
