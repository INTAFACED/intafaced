import { createApiClient, type ApiClient } from '../../shared/api';
import type { SessionController } from './session-restore';

/** The client one sign-in calls with. It writes only while that sign-in is the one this tab shows. `by`: another way out than the browser's own. */
export function sessionApi(controller: SessionController, accessToken: string | undefined, by?: typeof fetch): ApiClient {
  return createApiClient({
    ...(by ? { fetch: by } : {}),
    token: () => accessToken,
    canWrite: () => {
      const now = controller.getState();
      return now.session?.accessToken === accessToken && !now.subAccountWaiting;
    },
    onUnauthorized: (requestToken) => controller.unauthorized(requestToken),
  });
}
