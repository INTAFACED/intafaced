export type CrmRefusalKind = 'session' | 'unconfigured' | 'conflict' | 'refused' | 'other';

const NOT_CONFIGURED = new Set(['ops.crm.configuration_unverified', 'ops.crm.storage_unconfigured', 'ops.crm.authority_unconfigured']);
const VERSION_CONFLICT = new Set(['ops.crm.revision_conflict', 'ops.crm.idempotency_conflict']);

export const CRM_REFUSED_TEXT = 'This action was refused and nothing was changed. Refresh and review before retrying.';
export const CRM_NOT_CONFIGURED_TEXT = 'CRM is not configured on this deployment.';

export function crmUpstreamCode(body: unknown): string | null {
  const upstream = body && typeof body === 'object' ? (body as { upstream?: unknown }).upstream : null;
  return typeof upstream === 'string' ? upstream : null;
}

export function crmRefusalKind(status: number, upstream: string | null): CrmRefusalKind {
  if (upstream && NOT_CONFIGURED.has(upstream)) return 'unconfigured';
  if (status === 401 || status === 403) return 'session';
  if (status === 409 || status === 412) return upstream === null || VERSION_CONFLICT.has(upstream) ? 'conflict' : 'refused';
  return 'other';
}
