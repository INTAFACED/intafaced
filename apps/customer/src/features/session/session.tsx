import { TraceMemory, type Workspace } from '../../shared/trace';
import { createContext, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createApiClient, type ApiClient, type ApiResult } from '../../shared/api';
import { createSessionController, sessionSchema, type RefreshOutcome, type Session, type SessionNotice } from './session-restore';
import { useProfiles, type Profiles } from './use-profiles';
import { useRunning } from '../../shared/running';
import { deskArrivals } from '../../app/early-reads';
import { frontKeeper } from '../../app/front';

export { sessionSchema, type Session };
export type SessionContext = {
  session: Session | null;
  api: ApiClient;
  commit: (session: Session) => void;
  clear: () => void;
  logout: () => Promise<ApiResult<{ ok: true }>>;
  renew: () => Promise<void>;
  restoring: boolean;
  restoreFailed: boolean;
  retryRestore: () => void;
  notice: SessionNotice | null;
  retryLogout: () => Promise<ApiResult<{ ok: true }>>;
  subAccountWaiting: boolean;
  enterSubAccount: (subAccountId: string) => Promise<ApiResult<Session>>;
  leaveSubAccount: () => Promise<RefreshOutcome>;
  mode: 'Personal' | 'Business';
  profiles: Profiles;
  userId: string | null;
};
export const SessionReactContext = createContext<SessionContext | null>(null);
const Context = SessionReactContext;

export function SessionProvider({ children }: { children: ReactNode }) {
  const inherited = useContext(Context);
  if (inherited) return <>{children}</>;
  return <SessionProviderLive>{children}</SessionProviderLive>;
}

function SessionProviderLive({ children }: { children: ReactNode }) {
  const [controller] = useState(createSessionController);
  const { session, restoring, restoreFailed, notice, subAccountWaiting } = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  const accessToken = session?.accessToken;
  useRunning(useMemo(() => deskArrivals(controller), [controller]));
  useRunning(useMemo(() => frontKeeper(controller), [controller]));
  useRunning(controller);
  const api = useMemo(
    () =>
      createApiClient({
        token: () => accessToken,
        canWrite: () => {
          const now = controller.getState();
          return now.session?.accessToken === accessToken && !now.subAccountWaiting;
        },
        onUnauthorized: (requestToken) => controller.unauthorized(requestToken),
      }),
    [accessToken, controller],
  );
  const signedIn = Boolean(session);
  const memory = useMemo(() => (signedIn ? new Map<string, Workspace>() : null), [signedIn]);
  const profiles = useProfiles(api, session?.userId ?? null);
  return (
    <Context.Provider
      value={{
        session,
        api,
        commit: controller.commit,
        clear: controller.clear,
        logout: controller.logout,
        renew: controller.renew,
        restoring,
        restoreFailed,
        retryRestore: () => void controller.retryRestore(),
        notice,
        subAccountWaiting: subAccountWaiting === true,
        retryLogout: controller.retryLogout,
        enterSubAccount: controller.enterSubAccount,
        leaveSubAccount: controller.leaveSubAccount,
        mode: profiles.business ? 'Business' : 'Personal',
        profiles,
        userId: session?.userId ?? null,
      }}
    >
      <TraceMemory.Provider value={memory}>{children}</TraceMemory.Provider>
    </Context.Provider>
  );
}
export function useSession() {
  const context = useContext(Context);
  if (!context) throw new Error('SessionProvider is required');
  return context;
}
export function useApi() {
  return useSession().api;
}
