import { staffAcceptResultSchema } from '@intafaced/contracts/identity-staff';
import { readAdminJson } from '@/lib/admin-json';
import {
  AdminSessionError,
  adminDeviceKey,
  adminSessionConfig,
  adminSessionErrorResponse,
  assertAdminOrigin,
  founderEdgeRecordCall,
} from '@/lib/founder-session';
import { IDENTITY_STAFF_ACCEPT_INVITE } from '@intafaced/contracts/identity-staff-procedures';

export const dynamic = 'force-dynamic';

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

export async function POST(request: Request) {
  try {
    const config = adminSessionConfig();
    assertAdminOrigin(request, config, true);
    const input = await readAdminJson(request);
    if (
      Object.keys(input).some((key) => key !== 'token' && key !== 'password') ||
      typeof input.token !== 'string' ||
      !TOKEN.test(input.token) ||
      typeof input.password !== 'string' ||
      input.password.length < 1 ||
      input.password.length > 256
    )
      throw new AdminSessionError('admin.request_invalid', 400);
    const device = adminDeviceKey(request.headers.get('cookie'));
    const raw = await founderEdgeRecordCall(config, IDENTITY_STAFF_ACCEPT_INVITE, {
      token: input.token,
      password: input.password,
      deviceKey: device.key,
    });
    const parsed = staffAcceptResultSchema.safeParse(raw);
    if (!parsed.success) throw new AdminSessionError('admin.upstream_invalid', 502);
    const { staff } = parsed.data;
    return Response.json(
      { ok: true, email: staff.email, displayName: staff.displayName, status: staff.status },
      { headers: { 'cache-control': 'no-store', 'set-cookie': device.cookie } },
    );
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
