import { z } from 'zod';
import { MODULE_IDS, isModuleId, type ModuleId } from '@intafaced/config/modules';

export const SERVICE_NOT_FOUND = 'ops.service_not_found' as const;
export const SERVICE_SOURCE_UNAVAILABLE = 'ops.service_source_unavailable' as const;
export const SERVICE_OWNER_UNSET = 'ops.service_owner_unset' as const;
export const SERVICE_RECORD_INVALID = 'ops.service_record_invalid' as const;
export const SERVICE_RECORD_STALE = 'ops.service_record_stale' as const;
export const SERVICE_STORAGE_UNCONFIGURED = 'ops.service_storage_unconfigured' as const;

export const SERVICE_RUNBOOK =
  /^docs\/runbooks\/(?:[A-Za-z0-9](?:[A-Za-z0-9_-]|\.[A-Za-z0-9_-])*\.?\/)*[A-Za-z0-9](?:[A-Za-z0-9_-]|\.[A-Za-z0-9_-])*\.md$/;
export const SERVICE_RUNBOOK_MAX = 200;
export const isServiceRunbook = (text: string): boolean => text.length <= SERVICE_RUNBOOK_MAX && SERVICE_RUNBOOK.test(text);

export const SERVICE_OWNER_TEAM_MAX = 80;

const moduleIdSchema = z.enum(MODULE_IDS);

export const serviceRecordSchema = z.object({
  module: moduleIdSchema,
  ownerTeam: z.string().min(1).max(SERVICE_OWNER_TEAM_MAX).nullable(),
  dependencies: z.array(moduleIdSchema),
  runbook: z.string().max(SERVICE_RUNBOOK_MAX).regex(SERVICE_RUNBOOK).nullable(),
  revision: z.number().int().min(0),
  updatedBy: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type ServiceRecord = z.infer<typeof serviceRecordSchema>;

export const unsetServiceRecord = (module: ModuleId): ServiceRecord => ({
  module,
  ownerTeam: null,
  dependencies: [],
  runbook: null,
  revision: 0,
  updatedBy: null,
  updatedAt: null,
});

export const serviceGetInputSchema = z.object({ module: z.string().min(1).max(40) });
export const serviceGetOutputSchema = z.object({ record: serviceRecordSchema, asOf: z.string() });
export type ServiceGetOutput = z.infer<typeof serviceGetOutputSchema>;

export const serviceListOutputSchema = z.object({ records: z.array(serviceRecordSchema), asOf: z.string() });
export type ServiceListOutput = z.infer<typeof serviceListOutputSchema>;

export const serviceSetInputSchema = z.object({
  module: z.string().min(1).max(40),
  expectedRevision: z.number().int().min(0),
  ownerTeam: z.string().max(400).nullable(),
  dependencies: z.array(z.string().max(100)).max(64),
  runbook: z.string().max(400).nullable(),
});
export type ServiceSetInput = z.infer<typeof serviceSetInputSchema>;

export type ServiceRecordValues = Pick<ServiceRecord, 'ownerTeam' | 'dependencies' | 'runbook'>;

export function serviceRecordValues(
  module: ModuleId,
  input: Pick<ServiceSetInput, 'ownerTeam' | 'dependencies' | 'runbook'>,
): { ok: true; values: ServiceRecordValues } | { ok: false; invalid: string[] } {
  const invalid: string[] = [];
  const owner = input.ownerTeam?.trim() ?? '';
  if (owner.length > SERVICE_OWNER_TEAM_MAX) invalid.push('ownerTeam');
  const runbook = input.runbook?.trim() ?? '';
  if (runbook !== '' && !isServiceRunbook(runbook)) invalid.push('runbook');
  const deps = input.dependencies;
  if (deps.some((d) => !isModuleId(d) || d === module) || new Set(deps).size !== deps.length) invalid.push('dependencies');
  if (invalid.length > 0) return { ok: false, invalid };
  return {
    ok: true,
    values: {
      ownerTeam: owner === '' ? null : owner,
      dependencies: MODULE_IDS.filter((m) => deps.includes(m)),
      runbook: runbook === '' ? null : runbook,
    },
  };
}
