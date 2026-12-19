import { z } from 'zod';
import { MODULE_IDS } from '@intafaced/config/modules';

export const INCIDENT_NOT_FOUND = 'ops.incident_not_found' as const;
export const INCIDENT_ASSIGNEE_NOT_PARTICIPANT = 'ops.assignee_not_participant' as const;
export const INCIDENT_SEVERITY_UNKNOWN = 'ops.severity_unknown' as const;
export const INCIDENT_ALREADY_RESOLVED = 'ops.incident_already_resolved' as const;
export const INCIDENT_STORAGE_UNCONFIGURED = 'ops.incident_storage_unconfigured' as const;
export const INCIDENT_SEVERITIES_UNSET = 'ops.incident_severities_unset' as const;
export const INCIDENT_REQUEST_KEY_REUSED = 'ops.incident_request_key_reused' as const;

export const INCIDENT_SEVERITY_PENDING = 'pending' as const;
export const INCIDENT_SEVERITY_NAME =
  /^(?:[a-oq-z][a-z0-9_]{0,39}|p(?:[a-df-z0-9_][a-z0-9_]{0,38})?|pe(?:[a-mo-z0-9_][a-z0-9_]{0,37})?|pen(?:[a-ce-z0-9_][a-z0-9_]{0,36})?|pend(?:[a-hj-z0-9_][a-z0-9_]{0,35})?|pendi(?:[a-mo-z0-9_][a-z0-9_]{0,34})?|pendin(?:[a-fh-z0-9_][a-z0-9_]{0,33})?|pending[a-z0-9_]{1,33})$/;
export const INCIDENT_STATUSES = ['active', 'resolved'] as const;

const iso = z.string().datetime({ offset: true });
const id = z.string().uuid();
const userId = z.string().min(1).max(128);
const requestKey = z.string().trim().min(8).max(160);

export const incidentSeveritySchema = z.union([z.literal(INCIDENT_SEVERITY_PENDING), z.string().regex(INCIDENT_SEVERITY_NAME)]);
export type IncidentSeverity = z.infer<typeof incidentSeveritySchema>;

export const incidentSchema = z.object({
  id,
  number: z.number().int().min(1),
  title: z.string().min(1).max(200),
  module: z.enum(MODULE_IDS).nullable(),
  severity: incidentSeveritySchema,
  status: z.enum(INCIDENT_STATUSES),
  private: z.boolean(),
  declaredBy: userId,
  startedAt: iso,
  endedAt: iso.nullable(),
});
export type Incident = z.infer<typeof incidentSchema>;

export const incidentTimelineEntrySchema = z.object({
  id,
  kind: z.enum(['declared', 'note', 'participant', 'task', 'resolved']),
  body: z.string().max(2000),
  actorId: userId,
  at: iso,
});
export type IncidentTimelineEntry = z.infer<typeof incidentTimelineEntrySchema>;

export const incidentTaskSchema = z.object({
  id,
  title: z.string().min(1).max(200),
  assigneeId: userId,
  status: z.enum(['open', 'done']),
  createdBy: userId,
  createdAt: iso,
});
export type IncidentTask = z.infer<typeof incidentTaskSchema>;

export const incidentDetailSchema = z.object({
  incident: incidentSchema,
  participants: z.array(z.object({ userId, addedBy: userId, addedAt: iso })),
  timeline: z.array(incidentTimelineEntrySchema),
  tasks: z.array(incidentTaskSchema),
  asOf: iso,
});
export type IncidentDetail = z.infer<typeof incidentDetailSchema>;

export const incidentDeclareInputSchema = z.object({
  requestKey,
  title: z.string().trim().min(1).max(200),
  module: z.enum(MODULE_IDS).nullable().optional(),
  severity: z.string().trim().min(1).max(40).optional(),
  private: z.boolean().optional(),
});
export type IncidentDeclareInput = z.infer<typeof incidentDeclareInputSchema>;

export const incidentGetInputSchema = z.object({ incidentId: id });
export const incidentListInputSchema = z.object({
  status: z.enum(INCIDENT_STATUSES).optional(),
  module: z.enum(MODULE_IDS).optional(),
  limit: z.number().int().min(1).max(200),
});
export const incidentListOutputSchema = z.object({
  incidents: z.array(incidentSchema),
  severities: z.array(z.string().regex(INCIDENT_SEVERITY_NAME)).nullable(),
  asOf: iso,
});

export const incidentNoteInputSchema = z.object({ incidentId: id, requestKey, body: z.string().trim().min(1).max(2000) });
export const incidentInviteInputSchema = z.object({ incidentId: id, requestKey, userId });
export const incidentTaskInputSchema = z.object({
  incidentId: id,
  requestKey,
  title: z.string().trim().min(1).max(200),
  assigneeId: userId,
});
export const incidentResolveInputSchema = z.object({ incidentId: id, requestKey });

export const incidentMetricsSchema = z.object({
  byStatus: z.array(z.object({ status: z.enum(INCIDENT_STATUSES), count: z.number().int().min(1) })),
  bySeverity: z.array(z.object({ severity: incidentSeveritySchema, count: z.number().int().min(1) })),
  resolvedCount: z.number().int().min(0),
  meanSecondsToResolve: z.number().int().min(0).nullable(),
  asOf: iso,
});
export type IncidentMetrics = z.infer<typeof incidentMetricsSchema>;

export function declaredSeverity(
  raw: string | undefined,
  configured: readonly string[] | null,
): { ok: true; severity: IncidentSeverity } | { ok: false; code: typeof INCIDENT_SEVERITIES_UNSET | typeof INCIDENT_SEVERITY_UNKNOWN } {
  if (raw === undefined) return { ok: true, severity: INCIDENT_SEVERITY_PENDING };
  if (configured === null) return { ok: false, code: INCIDENT_SEVERITIES_UNSET };
  return configured.includes(raw) ? { ok: true, severity: raw } : { ok: false, code: INCIDENT_SEVERITY_UNKNOWN };
}

export function parseIncidentSeverities(raw: string | undefined): string[] | null {
  if (raw === undefined || raw.trim() === '') return null;
  const names = raw.split(',').map((n) => n.trim());
  if (names.some((n) => !INCIDENT_SEVERITY_NAME.test(n)) || new Set(names).size !== names.length)
    throw new Error('OPS_INCIDENT_SEVERITIES: a comma list of distinct lower snake case names, none of them pending');
  return names;
}
