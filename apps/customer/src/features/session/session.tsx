import { createContext, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createApiClient, type ApiClient, type ApiResult } from '../../shared/api';
import { createSessionController, sessionSchema, type RefreshOutcome, type Session, type SessionNotice } from './session-restore';
import { useProfiles, type Profiles } from './use-profiles';
import { useRunning } from '../../shared/running';
import { primeOpeningReads } from '../../app/early-reads';
import { useWhenSet } from '../../shared/outside';

export { sessionSchema, type Session };
type SessionContext = {
  session: Session | null;
  api: ApiClient;
  commit: (session: Session) => void;
  clear: () => void;
  logout: () => Promise<ApiResult<{ ok: true }>>;
  /** Take a new access token now, because the account has just changed (the trading checks cleared it). */
  renew: () => Promise<void>;
  /** True until the boot refresh has answered. A private room waits; a public room does not. */
  restoring: boolean;
  /** The boot refresh could not reach the service: show Retry, not a sign-in prompt. The cookie is untouched. */
  restoreFailed: boolean;
  retryRestore: () => void;
  /** Why the server ended the session, when it said (sign-in used elsewhere, frozen account). */
  notice: SessionNotice | null;
  /** Ask the server again to end the session after a logout it did not confirm. */
  retryLogout: () => Promise<ApiResult<{ ok: true }>>;
  /** This tab acts as a sub-account and is confirming it again after a refresh; actions on the old token are refused. */
  subAccountWaiting: boolean;
  /** Act as one of the person's own sub-accounts in this tab (main account only). */
  enterSubAccount: (subAccountId: string) => Promise<ApiResult<Session>>;
  /** Back to the main account in this tab. */
  leaveSubAccount: () => Promise<RefreshOutcome>;
  /** Derived from the profile in view: Business only while the person has picked a business they belong to. */
  mode: 'Personal' | 'Business';
  /** The profiles the person can pick and the one in view. */
  profiles: Profiles;
  userId: string | null;
};
const Context = createContext<SessionContext | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(createSessionController);
  const { session, restoring, restoreFailed, notice, subAccountWaiting } = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  const accessToken = session?.accessToken;
  useRunning(controller);
  const api = useMemo(
    () =>
      createApiClient({
        token: () => accessToken,
        // No write goes out while a tab acting as a sub-account is confirming it again (the bar says so).
        canWrite: () => {
          const now = controller.getState();
          return now.session?.accessToken === accessToken && !now.subAccountWaiting;
        },
        onUnauthorized: (requestToken) => controller.unauthorized(requestToken),
      }),
    [accessToken, controller],
  );
  // The page's first session sends the opening desk's reads together (app/early-reads.ts).
  useWhenSet(accessToken ? api : null, primeOpeningReads);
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
      {children}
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
