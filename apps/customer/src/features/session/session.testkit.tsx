import { createContext, useContext, type ReactNode } from 'react';
import { createApiClient, type ApiClient } from '../../shared/api';
import { SessionReactContext, type Session, type SessionContext } from './session';
import type { Profiles } from './use-profiles';

const DEFAULT_PROFILES: Profiles = {
  status: 'ready',
  businesses: [],
  active: 'personal',
  unproved: false,
  business: null,
  notice: null,
  reload: () => undefined,
};

const DEFAULT_API: ApiClient = createApiClient({
  token: () => undefined,
  canWrite: () => true,
  onUnauthorized: () => undefined,
});

export type TestSessionValue = Omit<Partial<SessionContext>, 'api' | 'profiles' | 'session'> & {
  api?: unknown;
  profiles?: unknown;
  session?: Partial<Session> | null;
};

function mergeSession(session: Partial<Session> | null | undefined, userId: string | null | undefined): Session | null {
  if (!session) return null;
  return {
    accessToken: session.accessToken ?? 'test-token',
    expiresAt: session.expiresAt ?? '2099-01-01T00:00:00.000Z',
    userId: session.userId ?? userId ?? '',
    ...(session.subAccountId !== undefined ? { subAccountId: session.subAccountId } : {}),
    ...(session.subAccountLabel !== undefined ? { subAccountLabel: session.subAccountLabel } : {}),
  };
}

export function TestSessionProvider({ value = {}, children }: { value?: TestSessionValue; children: ReactNode }) {
  const api: ApiClient = value.api && typeof value.api === 'object' ? Object.assign({}, DEFAULT_API, value.api) : DEFAULT_API;
  const profiles: Profiles =
    value.profiles && typeof value.profiles === 'object' ? Object.assign({}, DEFAULT_PROFILES, value.profiles) : DEFAULT_PROFILES;
  const session = mergeSession(value.session, value.userId);
  const merged: SessionContext = {
    session,
    api,
    commit: value.commit ?? (() => undefined),
    clear: value.clear ?? (() => undefined),
    logout: value.logout ?? (async () => ({ ok: true as const, data: { ok: true as const } })),
    renew: value.renew ?? (async () => undefined),
    restoring: value.restoring ?? false,
    restoreFailed: value.restoreFailed ?? false,
    retryRestore: value.retryRestore ?? (() => undefined),
    notice: value.notice ?? null,
    retryLogout: value.retryLogout ?? (async () => ({ ok: true as const, data: { ok: true as const } })),
    subAccountWaiting: value.subAccountWaiting ?? false,
    enterSubAccount: value.enterSubAccount ?? (async () => ({ ok: false as const, reason: 'unreachable', message: 'TEST' })),
    leaveSubAccount: value.leaveSubAccount ?? (async () => ({ kind: 'unavailable' as const })),
    mode: value.mode ?? (profiles.business ? 'Business' : 'Personal'),
    profiles,
    userId: value.userId ?? session?.userId ?? null,
  };
  return <SessionReactContext.Provider value={merged}>{children}</SessionReactContext.Provider>;
}

const FALLBACK_SESSION_CONTEXT = createContext<SessionContext | null>(null);

export function FallbackSessionProvider({ children }: { children: ReactNode }) {
  const existing = useContext(SessionReactContext ?? FALLBACK_SESSION_CONTEXT);
  if (!SessionReactContext || existing) return <>{children}</>;
  return <TestSessionProvider>{children}</TestSessionProvider>;
}
