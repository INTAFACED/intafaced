import { OPS_OUTREACH_OWNERS } from '@intafaced/contracts/ops-outreach-procedures';
import { adminSessionErrorResponse, AdminSessionError, authorizeAdminRequest, founderEdgeRecordCall } from '@/lib/founder-session';
import { moduleDisabledResponse } from '@/lib/modules';

export const dynamic = 'force-dynamic';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('killswitches');
  if (disabled) return disabled;
  try {
    const { session, config } = await authorizeAdminRequest(request);
    const params = new URL(request.url).searchParams;
    if (params.get('view') !== 'owners' || [...params.keys()].some((key) => key !== 'view'))
      throw new AdminSessionError('admin.crm_input', 400);
    const data = await founderEdgeRecordCall(config, OPS_OUTREACH_OWNERS, undefined, session.accessToken);
    if (
      !record(data) ||
      !Array.isArray(data.ownerUserIds) ||
      data.ownerUserIds.length !== 2 ||
      !data.ownerUserIds.every((id) => typeof id === 'string' && uuid.test(id)) ||
      new Set(data.ownerUserIds.map((id: string) => id.toLowerCase())).size !== 2 ||
      typeof data.initialOwnerUserId !== 'string' ||
      !data.ownerUserIds.includes(data.initialOwnerUserId)
    )
      throw new AdminSessionError('admin.upstream_invalid', 502);
    const ownerUserIds = data.ownerUserIds;
    if (
      !Array.isArray(data.owners) ||
      data.owners.length !== 2 ||
      data.owners.some(
        (owner) => !record(owner) || !ownerUserIds.includes(owner.userId) || !['Nitro', 'Phantom'].includes(String(owner.displayName)),
      ) ||
      new Set(data.owners.map((owner) => owner.userId)).size !== 2 ||
      new Set(data.owners.map((owner) => owner.displayName)).size !== 2
    )
      throw new AdminSessionError('admin.upstream_invalid', 502);
    return Response.json(
      {
        ownerUserIds: data.ownerUserIds,
        initialOwnerUserId: data.initialOwnerUserId,
        owners: data.owners.map(({ userId, displayName }) => ({ userId, displayName })),
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
