import { founderChangeHash } from '@intafaced/contracts/founder-change-hash';
import { founderChangeConfirmInputSchema, founderChangeSubmitInputSchema, payReasonSchema } from '@intafaced/contracts';
import { readAdminJson } from '@/lib/admin-json';
import { adminSessionErrorResponse, AdminSessionError, authorizeAdminRequest } from '@/lib/founder-session';
import { fromFailure, json } from '@/lib/merchants/bff';
import { asList } from '@/lib/merchants/registry-model';
import { asTier } from '@/lib/merchants/control-model';
import { type PayCallContext, payRecordRead, payRecordCall } from '@/lib/merchants/pay-call';
import { moduleDisabledResponse } from '@/lib/modules';
import {
  PAY_FOUNDER_ADMIN_CONTROL_TIERS_LIST,
  PAY_FOUNDER_ADMIN_CHANGES_SUBMIT,
  PAY_FOUNDER_ADMIN_CHANGES_CONFIRM,
  PAY_FOUNDER_ADMIN_CONTROL_APPROVALS_DECIDE,
} from '@intafaced/contracts/pay-founder-admin-procedures';

export const dynamic = 'force-dynamic';

const SHA = /^sha256:[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const lower = (v: unknown): unknown => (typeof v === 'string' ? v.toLowerCase() : v);
const bad = () => new AdminSessionError('admin.merchants_input', 400);

export async function POST(request: Request) {
  const disabled = moduleDisabledResponse('merchants');
  if (disabled) return disabled;
  try {
    const { session, config } = await authorizeAdminRequest(request);
    const ctx: PayCallContext = { session, config };
    const body = await readAdminJson(request);
    const action = body.action;

    if (action === 'submit') {
      const input = founderChangeSubmitInputSchema.safeParse({
        requestId: body.requestId,
        merchantId: lower(body.merchantId),
        change: body.change,
        reason: body.reason,
        expectedVersion: body.expectedVersion,
      });
      if (!input.success) throw bad();
      const result = await payRecordCall(ctx, PAY_FOUNDER_ADMIN_CHANGES_SUBMIT, input.data);
      if (result.kind !== 'ok') return fromFailure(result, { notBuilt: RESERVE_NOT_BUILT, notFoundCode: 'pay.merchant_not_found' });
      return json({ ok: true, result: result.data });
    }

    if (action === 'confirm' || action === 'decline') {
      const shown = founderChangeSubmitInputSchema.safeParse({
        requestId: body.requestId,
        merchantId: lower(body.merchantId),
        change: body.change,
        reason: body.reason,
        expectedVersion: body.expectedVersion,
      });
      if (!shown.success) throw bad();
      const input = founderChangeConfirmInputSchema.safeParse({
        requestId: shown.data.requestId,
        decision: action === 'confirm' ? 'confirm' : 'reject',
        reason: shown.data.reason,
        expectedChangeHash: founderChangeHash(
          { scope: 'merchant', merchantId: shown.data.merchantId, change: shown.data.change },
          shown.data.expectedVersion,
        ),
      });
      if (!input.success) throw bad();
      const result = await payRecordCall(ctx, PAY_FOUNDER_ADMIN_CHANGES_CONFIRM, input.data);
      if (result.kind !== 'ok') return fromFailure(result, { notBuilt: RESERVE_NOT_BUILT, notFoundCode: 'pay.change_not_found' });
      return json({ ok: true, result: result.data });
    }

    if (action === 'tiers') {
      const tiers = await payRecordRead(ctx, PAY_FOUNDER_ADMIN_CONTROL_TIERS_LIST, {}, (raw) => asList(raw, asTier));
      if (tiers.kind !== 'ok') return fromFailure(tiers);
      return json({ ok: true, tiers: tiers.data });
    }

    if (action === 'decide') {
      const reason = payReasonSchema.safeParse(body.reason);
      const decision = body.decision === 'approve' || body.decision === 'reject' ? body.decision : null;
      if (
        !reason.success ||
        !decision ||
        typeof body.approvalId !== 'string' ||
        !UUID.test(body.approvalId) ||
        typeof body.expectedPayloadHash !== 'string' ||
        !SHA.test(body.expectedPayloadHash)
      )
        throw bad();
      const result = await payRecordCall(ctx, PAY_FOUNDER_ADMIN_CONTROL_APPROVALS_DECIDE, {
        approvalId: body.approvalId.toLowerCase(),
        decision,
        expectedPayloadHash: body.expectedPayloadHash,
        reason: reason.data,
      });
      if (result.kind !== 'ok') return fromFailure(result, { notFoundCode: 'pay.approval_not_found' });
      return json({ ok: true, approval: result.data });
    }

    throw bad();
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}

const RESERVE_NOT_BUILT = {
  title: 'This change is not switched on',
  body: 'The service behind it is not switched on for this deployment. For a reserve, the ledger side of withholding money is not connected.',
  next: 'Nothing was changed. This control is not connected here.',
};
