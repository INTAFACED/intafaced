import { adminSessionErrorResponse, authorizeAdminRequest, type AdminSessionConfig, type FounderSession } from './founder-session';

export async function adminBffGate(request: Request): Promise<Response | null> {
  try {
    await authorizeAdminRequest(request);
    return null;
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}

export async function adminBffSession(request: Request): Promise<{ session: FounderSession; config: AdminSessionConfig } | Response> {
  try {
    return await authorizeAdminRequest(request);
  } catch (error) {
    return adminSessionErrorResponse(error);
  }
}
