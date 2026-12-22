import { createSessionController } from '../../features/session/session-restore';
import { createApiClient, type ApiClient } from '../../shared/api';
import type { Who } from '../plug';
import { cell } from './cell';

/** Who is signed in, and the client that speaks for them. The sign-in itself is the one the whole app shares. */
export function createPerson() {
  const controller = createSessionController();
  const who = cell<Who>();
  let token: string | undefined;
  let api: ApiClient = clientFor(undefined);
  function clientFor(accessToken: string | undefined): ApiClient {
    return createApiClient({
      token: () => accessToken,
      canWrite: () => {
        const now = controller.getState();
        return now.session?.accessToken === accessToken && !now.subAccountWaiting;
      },
      onUnauthorized: (asked) => controller.unauthorized(asked),
    });
  }
  const tell = () => {
    const { session, restoring } = controller.getState();
    if (session?.accessToken !== token) {
      token = session?.accessToken;
      api = clientFor(token);
    }
    if (restoring) return;
    who.set({
      is: 'known',
      value: { as: session ? 'person' : 'visitor', name: null, blocked: session ? null : 'Sign in first.' },
      at: Date.now(),
    });
  };
  controller.subscribe(tell);
  return {
    who,
    api: () => api,
    userId: () => controller.getState().session?.userId ?? null,
    watch: controller.subscribe,
    start(): () => void {
      void controller.start().then(tell);
      return controller.stop;
    },
  };
}
export type Person = ReturnType<typeof createPerson>;
