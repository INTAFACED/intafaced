import {
  adminSessionConfig,
  adminSessionErrorResponse,
  AdminSessionError,
  assertAdminOrigin,
  adminDeviceKey,
  founderEdgeRecordSend,
  founderSignedIn,
  founderEdgeRecordCall,
} from '@/lib/founder-session';
import { readAdminJson } from '@/lib/admin-json';
import { IDENTITY_WEBAUTHN_AUTH_OPTIONS, IDENTITY_WEBAUTHN_AUTH_VERIFY } from '@intafaced/contracts/identity-webauthn-procedures';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let device: { key: string; cookie: string } | undefined;
  try {
    const config = adminSessionConfig();
    assertAdminOrigin(request, config, true);
    const input = await readAdminJson(request);
    if (
      Object.keys(input).some((key) => !['action', 'identifier', 'credential'].includes(key)) ||
      typeof input.identifier !== 'string' ||
      !input.identifier.trim() ||
      input.identifier.length > 254
    )
      throw new AdminSessionError('admin.login_input', 400);
    if (input.action === 'options' && !('credential' in input)) {
      const options = await founderEdgeRecordCall(config, IDENTITY_WEBAUTHN_AUTH_OPTIONS, { identifier: input.identifier });
      return Response.json(options, { headers: { 'cache-control': 'no-store' } });
    }
    if (input.action !== 'authenticate' || !input.credential || typeof input.credential !== 'object' || Array.isArray(input.credential))
      throw new AdminSessionError('admin.login_input', 400);
    device = adminDeviceKey(request.headers.get('cookie'));
    const raw = await founderEdgeRecordSend(
      config,
      IDENTITY_WEBAUTHN_AUTH_VERIFY,
      { identifier: input.identifier, credential: input.credential, deviceKey: device.key },
      { userAgent: request.headers.get('user-agent') },
    );
    return await founderSignedIn(raw, config, device.cookie);
  } catch (error) {
    const response = adminSessionErrorResponse(error);
    if (device && error instanceof AdminSessionError && error.deviceAuthorisation) response.headers.append('set-cookie', device.cookie);
    return response;
  }
}
