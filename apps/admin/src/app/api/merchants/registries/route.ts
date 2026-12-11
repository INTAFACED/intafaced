import { readAdminJson } from '@/lib/admin-json';
import { adminSessionErrorResponse, AdminSessionError, authorizeAdminRequest } from '@/lib/founder-session';
import { payCall, type PayCallContext, type PayCallResult, payRecordCall, payRecordRead } from '@/lib/merchants/pay-call';
import {
  acceptChange,
  asNetwork,
  asPreview,
  asVenue,
  asWalletRoute,
  REGISTRY_INFO,
  REGISTRY_KINDS,
  type RegistryKind,
  type RegistryPreview,
} from '@/lib/merchants/registry-model';
import { fromFailure, json } from '@/lib/merchants/bff';
import { moduleDisabledResponse } from '@/lib/modules';
import {
  IDENTITY_ACTION_APPROVAL_REJECT,
  IDENTITY_ACTION_APPROVAL_PROPOSE,
  IDENTITY_ACTION_APPROVAL_APPROVE,
} from '@intafaced/contracts/identity-action-approval-records';
import { PAY_FOUNDER_ADMIN_REGISTRIES_PREVIEW } from '@intafaced/contracts/pay-founder-admin-registries-procedures';

/**
 * Merchants panel BFF: registry preview, second-founder approval and save.
 *
 * Founder-only (`authorizeAdminRequest`: sealed cookie, exact origin, CSRF nonce,
 * live founder entitlement), `no-store` on every answer, and every call to the
 * services carries the signed-in founder's own Bearer token. The browser never
 * sees a token and never names an actor.
 *
 *   POST { action: 'preview',  registry, change }            what would this change need, and its hash
 *   POST { action: 'propose',  registry, change }            step 1: ask identity for a second-founder approval
 *   POST { action: 'approve',  registry, change, approvalId } step 2: the OTHER founder approves
 *   POST { action: 'reject',   approvalId }                  the other founder declines
 *   POST { action: 'save',     registry, change }            write it (approvalId + operationId inside `change` when dual control applies)
 */

export const dynamic = 'force-dynamic';
const withoutApproval = (change: Record<string, unknown>): Record<string, unknown> => {
  const { approvalId: _a, operationId: _o, ...rest } = change;
  return rest;
};

const viewParser = (kind: RegistryKind) => (kind === 'venue' ? asVenue : kind === 'network' ? asNetwork : asWalletRoute);

/** The change read by the preview record first, so a change it refuses is refused here as `payRecordCall` refuses it. */
async function previewOf(
  ctx: PayCallContext,
  kind: RegistryKind,
  change: Record<string, unknown>,
): Promise<PayCallResult<RegistryPreview>> {
  const input = PAY_FOUNDER_ADMIN_REGISTRIES_PREVIEW.input.safeParse({ registry: kind, change: withoutApproval(change) });
  if (!input.success) return { kind: 'refused', refusal: { code: null, message: input.error.message, status: 400 }, requestId: null };
  return payRecordRead(ctx, PAY_FOUNDER_ADMIN_REGISTRIES_PREVIEW, input.data, asPreview);
}

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('merchants');
  if (disabled) return disabled;
  try {
    await authorizeAdminRequest(request);
    return json({ error: 'method_not_allowed', allow: 'POST' }, 405);
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('merchants');
  if (disabled) return disabled;
  try {
    const { session, config } = await authorizeAdminRequest(request);
    const ctx: PayCallContext = { session, config };
    const body = await readAdminJson(request);
    const action = body.action;

    if (action === 'reject') {
      const approvalId = typeof body.approvalId === 'string' ? body.approvalId.trim() : '';
      if (approvalId === '' || approvalId.length > 128) throw new AdminSessionError('admin.merchants_input', 400);
      const result = await payRecordCall(ctx, IDENTITY_ACTION_APPROVAL_REJECT, { approvalId });
      if (result.kind !== 'ok') return fromFailure(result);
      return json({ ok: true, approval: { approvalId: result.data.approvalId, status: result.data.status } });
    }

    const registry = typeof body.registry === 'string' ? (REGISTRY_KINDS.find((k) => k === body.registry) ?? null) : null;
    if (registry === null) throw new AdminSessionError('admin.merchants_input', 400);
    const change = acceptChange(registry, body.change);
    if (change === null) throw new AdminSessionError('admin.merchants_input', 400);

    if (action === 'preview') {
      const preview = await previewOf(ctx, registry, change);
      if (preview.kind !== 'ok') return fromFailure(preview);
      return json({ ok: true, preview: preview.data });
    }

    if (action === 'propose' || action === 'approve') {
      const preview = await previewOf(ctx, registry, change);
      if (preview.kind !== 'ok') return fromFailure(preview);
      const hash: RegistryPreview = preview.data;
      if (!hash.needsDualControl) {
        return json(
          {
            ok: false,
            refusal: {
              title: 'No second founder is needed',
              body: 'This change can be saved by you alone.',
              next: 'Go back and save it.',
              code: null,
              requestId: null,
            },
          },
          409,
        );
      }
      if (action === 'propose') {
        const proposed = await payRecordCall(ctx, IDENTITY_ACTION_APPROVAL_PROPOSE, {
          actionType: hash.actionType,
          targetService: 'svc-pay',
          targetId: hash.actionType,
          expectedVersion: '1',
          payloadHash: hash.payloadHash,
          policyVersion: 'v1',
        });
        if (proposed.kind !== 'ok') return fromFailure(proposed);
        const a = proposed.data;
        return json({
          ok: true,
          approval: {
            approvalId: a.approvalId,
            operationId: a.operationId,
            status: a.status,
            expiresAt: a.expiresAt,
            payloadHash: a.payloadHash,
          },
        });
      }
      const approvalId = typeof body.approvalId === 'string' ? body.approvalId.trim() : '';
      if (approvalId === '' || approvalId.length > 128) throw new AdminSessionError('admin.merchants_input', 400);
      // Bind the approval to the change this founder just reviewed: identity refuses unless its stored hash equals this one.
      const approved = await payRecordCall(ctx, IDENTITY_ACTION_APPROVAL_APPROVE, { approvalId, expectedPayloadHash: hash.payloadHash });
      if (approved.kind !== 'ok') return fromFailure(approved);
      const a = approved.data;
      return json({
        ok: true,
        approval: { approvalId: a.approvalId, status: a.status, payloadHash: a.payloadHash },
        // False means the approval was issued for a different change than the one this founder just reviewed.
        matchesReviewedChange: a.payloadHash === hash.payloadHash,
        reviewedPayloadHash: hash.payloadHash,
      });
    }

    if (action === 'save') {
      const procedure = `founderAdmin.registries.${REGISTRY_INFO[registry].listProcedure.replace('.list', '.save')}`;
      const saved = await payCall(ctx, procedure, 'POST', change, (raw) => viewParser(registry)(raw));
      if (saved.kind !== 'ok') return fromFailure(saved);
      return json({ ok: true, saved: saved.data, listHref: `/merchants/registries/${REGISTRY_INFO[registry].slug}` });
    }

    throw new AdminSessionError('admin.merchants_input', 400);
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
