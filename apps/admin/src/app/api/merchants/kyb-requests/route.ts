import { readAdminJson } from '@/lib/admin-json';
import { adminSessionErrorResponse, AdminSessionError, authorizeAdminRequest } from '@/lib/founder-session';
import { kybRequestFileBytesSchema, kybRequestResultSchema } from '@intafaced/contracts/kyb-information-requests';
import { fromFailure, json } from '@/lib/merchants/bff';
import { type PayCallContext, payRecordRead } from '@/lib/merchants/pay-call';
import { isUuid } from '@/lib/founder-ops/read-model';
import { KYB_CLOSE_NOTE_MAX, KYB_REASON_MIN, KYB_REQUEST_TEXT_MAX, kybRequestKey, reasonLength } from '@/lib/merchants/kyb-review-model';
import { moduleDisabledResponse } from '@/lib/modules';
import { PAY_KYB_REQUESTS_FILE, PAY_KYB_REQUESTS_CREATE, PAY_KYB_REQUESTS_CLOSE } from '@intafaced/contracts/pay-kyb-procedures';

export const dynamic = 'force-dynamic';

const bad = () => new AdminSessionError('admin.merchants_input', 400);
const id = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
const words = (value: unknown, max: number) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (reasonLength(text) < KYB_REASON_MIN || reasonLength(text) > max) throw bad();
  return text;
};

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
    const parseResult = (raw: unknown) => {
      const parsed = kybRequestResultSchema.safeParse(raw);
      return parsed.success ? parsed.data : null;
    };

    if (body.action === 'create') {
      const merchantId = id(body.merchantId);
      if (!isUuid(merchantId)) throw bad();
      const text = words(body.text, KYB_REQUEST_TEXT_MAX);
      const due = typeof body.dueAt === 'string' ? new Date(body.dueAt) : null;
      if (!due || Number.isNaN(due.getTime())) throw bad();
      const dueAt = due.toISOString();
      const requestKey = await kybRequestKey(merchantId, text, dueAt);
      const result = await payRecordRead(ctx, PAY_KYB_REQUESTS_CREATE, { merchantId, requestKey, text, dueAt }, parseResult);
      if (result.kind !== 'ok') return fromFailure(result, { notFoundCode: 'pay.merchant_not_found' });
      return json({ ok: true, request: result.data.request });
    }

    const requestId = id(body.requestId);
    if (!isUuid(requestId)) throw bad();

    if (body.action === 'close') {
      const note = words(body.note, KYB_CLOSE_NOTE_MAX);
      const result = await payRecordRead(ctx, PAY_KYB_REQUESTS_CLOSE, { requestId, note }, parseResult);
      if (result.kind !== 'ok') return fromFailure(result, { notFoundCode: 'pay.kyb_request_not_found' });
      return json({ ok: true, request: result.data.request });
    }

    if (body.action === 'file') {
      const result = await payRecordRead(ctx, PAY_KYB_REQUESTS_FILE, { requestId }, (raw) => {
        const parsed = kybRequestFileBytesSchema.safeParse(raw);
        return parsed.success ? parsed.data : null;
      });
      if (result.kind !== 'ok') return fromFailure(result, { notFoundCode: 'pay.kyb_request_file_not_found' });
      return json({ ok: true, file: result.data });
    }

    throw bad();
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
