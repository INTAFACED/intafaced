import { z } from 'zod';
import { createApiClient, type ApiResult, callAs } from '../../shared/api';
import { forgetDeviceSessionKeys } from '../../shared/device-session-key';
import { REFRESH_LOCK, REFRESH_TIMEOUT_MS, SESSION_CHANNEL, type takeEarlyAnswer } from '../../shared/early-question';
import {
  IDENTITY_AUTH_SUB_ACCOUNT_SESSION,
  IDENTITY_AUTH_REFRESH,
  IDENTITY_AUTH_LOGOUT,
} from '@intafaced/contracts/identity-auth-procedures';
import { sessionSchema } from '@intafaced/contracts/customer-session-session-restore';
import { opensAhead } from '../../data/page-away';
import { lentTurn } from './lent-turn';
import { channelMessage, tabChoice } from './session-restore-stored';
export { sessionSchema } from '@intafaced/contracts/customer-session-session-restore';

export type Session = z.infer<typeof sessionSchema>;

export { REFRESH_TIMEOUT_MS };
export const REFRESH_RETRY_MS = 1_500;
const BACKOFF_FIRST_MS = 5_000;
const BACKOFF_MAX_MS = 60_000;

export type SessionNotice = 'reused' | 'frozen' | 'idle' | 'subaccount_ended' | 'freeze';
function noticeFor(code: string | undefined): SessionNotice | null {
  if (code === 'auth.session_reused') return 'reused';
  if (code === 'auth.account_frozen') return 'frozen';
  if (code === 'auth.session_ended_by_freeze') return 'freeze';
  return code === 'auth.session_idle' ? 'idle' : null;
}

function watchUse(onUse: (at: number) => void, now: () => number = Date.now): () => void {
  const target = globalThis.window;
  if (!target?.addEventListener) return () => undefined;
  let last = 0;
  const used = () => {
    const at = now();
    if (at - last < 5_000) return;
    last = at;
    onUse(at);
  };
  const events = ['pointerdown', 'keydown', 'touchstart'] as const;
  for (const name of events) target.addEventListener(name, used, { capture: true, passive: true });
  used();
  return () => {
    for (const name of events) target.removeEventListener(name, used, { capture: true });
  };
}

export type RefreshOutcome =
  { kind: 'session'; session: Session } | { kind: 'signed_out'; code?: string } | { kind: 'refused' } | { kind: 'unavailable' };

export type LockManagerLike = { request: <T>(name: string, callback: () => Promise<T>) => Promise<T> };

export function mapRefreshResult(result: ApiResult<Session>): RefreshOutcome {
  if (result.ok)
    return Number.isFinite(Date.parse(result.data.expiresAt)) ? { kind: 'session', session: result.data } : { kind: 'unavailable' };
  if (result.reason === 'unauthorized' || result.reason === 'forbidden')
    return { kind: 'signed_out', ...(result.code ? { code: result.code } : {}) };
  if (definiteRefusal(result)) return { kind: 'refused' };
  return { kind: 'unavailable' };
}

/** A refusal of this moment, such as too many requests from one address. It says nothing about the person who asks. */
const RETRYABLE_4XX: ReadonlySet<number | undefined> = new Set([408, 409, 423, 425, 429]);

function definiteRefusal(result: Extract<ApiResult<Session>, { ok: false }>): boolean {
  if (result.reason === 'not_mounted' || result.reason === 'not_supported') return true;
  const status = result.status;
  return result.reason === 'error' && status !== undefined && status >= 400 && status < 500 && !RETRYABLE_4XX.has(status);
}

function browserLocks(): LockManagerLike | undefined {
  try {
    if (typeof navigator === 'undefined' || !navigator.locks) return undefined;
    const own: LockManagerLike = { request: (name, callback) => navigator.locks.request(name, callback) };
    return opensAhead() ? lentTurn(own) : own;
  } catch {
    return undefined;
  }
}

export function createSessionRefresher(
  options: {
    fetch?: typeof fetch;
    locks?: LockManagerLike | null;
    timeoutMs?: number;
    retryDelayMs?: number;
    early?: typeof takeEarlyAnswer;
  } = {},
) {
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  let answered: Promise<Response> | null = null;
  const api = createApiClient({
    credentials: 'include',
    timeoutMs: options.timeoutMs ?? REFRESH_TIMEOUT_MS,
    fetch: (...asked) => {
      const answer = answered ?? fetcher(...asked);
      answered = null;
      return answer;
    },
  });
  const retryDelayMs = options.retryDelayMs ?? REFRESH_RETRY_MS;
  let flight: Promise<RefreshOutcome> | null = null;
  const attempt = async (idle: boolean) =>
    mapRefreshResult(await callAs(api, IDENTITY_AUTH_REFRESH, idle ? { idle: true } : {}, sessionSchema));
  async function once(idle: boolean): Promise<RefreshOutcome> {
    const first = await attempt(idle);
    if (first.kind !== 'unavailable') return first;
    if (retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    return attempt(idle);
  }
  async function locked(turn: () => Promise<RefreshOutcome>): Promise<RefreshOutcome> {
    // the page's head asked already and holds this tab's turn
    const early = options.early?.();
    if (early) {
      answered = early.answer;
      return turn().finally(() => {
        answered = null;
        early.free();
      });
    }
    const locks = options.locks === undefined ? browserLocks() : (options.locks ?? undefined);
    if (!locks) return turn();
    let started = false;
    try {
      return await locks.request(REFRESH_LOCK, async () => {
        started = true;
        return turn();
      });
    } catch {
      return started ? { kind: 'unavailable' } : turn();
    }
  }
  return {
    /**
     * `given` is asked when this tab's turn comes: a sign-in it got while it waited is used as it is, because renewing again would end it.
     * `share` hears the new sign-in before the next tab gets its turn.
     */
    refresh(
      options: { unused?: () => boolean; given?: () => Session | null; share?: (session: Session) => void } = {},
    ): Promise<RefreshOutcome> {
      if (!flight) {
        const turn = async (): Promise<RefreshOutcome> => {
          const session = options.given?.();
          if (session) return { kind: 'session', session };
          const outcome = await once(options.unused?.() === true);
          if (outcome.kind === 'session') options.share?.(outcome.session);
          return outcome;
        };
        const started: Promise<RefreshOutcome> = locked(turn).finally(() => {
          if (flight === started) flight = null;
        });
        flight = started;
      }
      return flight;
    },
    async idle(): Promise<void> {
      if (flight) await flight.catch(() => undefined);
    },
    async noTabRefreshing(): Promise<void> {
      if (flight) await flight.catch(() => undefined);
      const locks = options.locks === undefined ? browserLocks() : (options.locks ?? undefined);
      if (locks)
        await Promise.resolve(REFRESH_LOCK)
          .then((name) => locks.request(name, async () => undefined))
          .catch(() => undefined);
    },
  };
}
export type SessionRefresher = ReturnType<typeof createSessionRefresher>;

async function requestSubAccountSession(
  main: Session,
  subAccountId: string,
  options: { fetch?: typeof fetch } = {},
): Promise<ApiResult<Session>> {
  const api = createApiClient({ token: () => main.accessToken, ...(options.fetch ? { fetch: options.fetch } : {}) });
  const result = await api.call(IDENTITY_AUTH_SUB_ACCOUNT_SESSION, { subAccountId });
  if (!result.ok) return result;
  const { label, ...rest } = result.data;
  return { ok: true, data: { ...rest, subAccountLabel: label } };
}

export function requestLogout(options: { fetch?: typeof fetch } = {}) {
  return createApiClient({ credentials: 'include', ...(options.fetch ? { fetch: options.fetch } : {}) }).call(IDENTITY_AUTH_LOGOUT, {});
}

export type SessionState = {
  session: Session | null;
  restoring: boolean;
  restoreFailed: boolean;
  notice: SessionNotice | null;
  subAccountWaiting?: boolean;
};

export type ChannelLike = {
  postMessage: (message: unknown) => void;
  close: () => void;
  onmessage: ((event: { data: unknown }) => void) | null;
};
function browserChannel(): ChannelLike | null {
  try {
    if (typeof BroadcastChannel === 'undefined') return null;
    const ch = new BroadcastChannel(SESSION_CHANNEL);
    let handler: ChannelLike['onmessage'] = null;
    return {
      postMessage: (message) => ch.postMessage(message),
      close: () => ch.close(),
      get onmessage() {
        return handler;
      },
      set onmessage(next) {
        handler = next;
        ch.onmessage = next ? (event) => next({ data: event.data }) : null;
      },
    };
  } catch {
    return null;
  }
}

export type TabChoice = { userId: string; subAccountId: string };
export type TabMemory = { read: () => TabChoice | null; write: (choice: TabChoice | null) => void };
const TAB_SUBACCOUNT_KEY = 'ifc-subaccount';
function browserTabMemory(): TabMemory {
  return {
    read() {
      try {
        const value = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(TAB_SUBACCOUNT_KEY);
        const parsed = value ? tabChoice.safeParse(JSON.parse(value)) : null;
        return parsed?.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    write(choice) {
      try {
        if (typeof sessionStorage === 'undefined') return;
        if (choice) sessionStorage.setItem(TAB_SUBACCOUNT_KEY, JSON.stringify(choice));
        else if (sessionStorage.getItem(TAB_SUBACCOUNT_KEY) !== null) sessionStorage.removeItem(TAB_SUBACCOUNT_KEY);
      } catch {}
    },
  };
}

function refusedByIdentity(result: ApiResult<unknown>): boolean {
  if (result.ok) return false;
  return result.reason === 'forbidden' || (typeof result.code === 'string' && result.code.startsWith('auth.'));
}

const REFRESH_LEAD_MS = 30_000;
const MAX_TIMER_MS = 2_147_483_647;
const MIN_REFRESH_GAP_MS = 60_000;
const REPLACED_TOKEN_WAIT_MS = 1_000;
const ROTATIONS_KEPT = 8;

export function createSessionController(
  options: {
    refresher?: SessionRefresher;
    logout?: () => Promise<ApiResult<{ ok: true }>>;
    now?: () => number;
    openChannel?: () => ChannelLike | null;
    enterSubAccount?: (main: Session, subAccountId: string) => Promise<ApiResult<Session>>;
    tabMemory?: TabMemory;
  } = {},
) {
  const memory = options.tabMemory ?? browserTabMemory();
  const askSubAccount = options.enterSubAccount ?? requestSubAccountSession;
  const refresher = options.refresher ?? createSessionRefresher();
  const logoutRequest = options.logout ?? (() => requestLogout());
  const now = options.now ?? Date.now;
  const openChannel = options.openChannel ?? browserChannel;
  let state: SessionState = { session: null, restoring: true, restoreFailed: false, notice: null };
  let epoch = 0;
  let active = false;
  let stopWatchingUse: (() => void) | null = null;
  let stopWake: (() => void) | null = null;
  let usedAt: number | null = null;
  let refreshedAt: number | null = null;
  const unused = () => usedAt !== null && refreshedAt !== null && usedAt <= refreshedAt;
  function used(at: number) {
    usedAt = Math.max(usedAt ?? 0, at);
    tell({ type: 'used', at });
  }
  let failures = 0;
  let healing: Promise<void> | null = null;
  let cookieGaveInPlaceOfRefused: { token: string; at: number } | null = null;
  let tiedWord: Session | null = null;
  let heardToken: string | null = null;
  let lastSilentAt = Number.NEGATIVE_INFINITY;
  let boot: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let channel: ChannelLike | null = null;
  const listeners = new Set<() => void>();
  let wanted: TabChoice | null = null;
  let latestMain: Session | null = null;
  let reentry: Promise<ApiResult<Session>> | null = null;
  let reentryTimer: ReturnType<typeof setTimeout> | undefined;
  let reentryFailures = 0;
  let bootRetryTimer: ReturnType<typeof setTimeout> | undefined;
  let bootFailures = 0;
  function stopBootRetry() {
    if (bootRetryTimer !== undefined) clearTimeout(bootRetryTimer);
    bootRetryTimer = undefined;
  }
  function bootOutage() {
    set({ session: null, restoring: false, restoreFailed: true, notice: null });
    stopBootRetry();
    if (!active) return;
    const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** bootFailures);
    bootFailures += 1;
    bootRetryTimer = setTimeout(() => {
      bootRetryTimer = undefined;
      if (active && !state.session && state.restoreFailed) boot = bootRefresh();
    }, delay);
  }

  const rotatedFrom = new Map<string, string>();
  function set(next: SessionState) {
    const before = state.session;
    const after = next.session;
    if (
      before &&
      after &&
      before.accessToken !== after.accessToken &&
      !before.subAccountId &&
      !after.subAccountId &&
      before.userId === after.userId
    ) {
      rotatedFrom.set(before.accessToken, before.userId);
      for (const old of rotatedFrom.keys()) if (rotatedFrom.size > ROTATIONS_KEPT) rotatedFrom.delete(old);
    }
    state = next;
    for (const listener of Array.from(listeners)) listener();
  }
  function tell(message: z.infer<typeof channelMessage>) {
    try {
      channel?.postMessage(message);
    } catch {}
  }
  function disarm() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }
  function arm(retryDelay?: number) {
    disarm();
    const session = state.session;
    if (!active || !session) return;
    const deadline = Date.parse(session.expiresAt);
    if (!Number.isFinite(deadline)) {
      signOut(null);
      return;
    }
    const due = Math.max(0, Math.min(MAX_TIMER_MS, deadline - now() - REFRESH_LEAD_MS));
    const delay = retryDelay ?? Math.max(due, lastSilentAt + MIN_REFRESH_GAP_MS - now());
    timer = setTimeout(() => void startSilent(session), delay);
  }
  function startSilent(forSession: Session): Promise<void> {
    if (healing) return healing;
    const run = silent(forSession).finally(() => {
      if (healing === run) healing = null;
    });
    healing = run;
    return run;
  }
  async function silent(forSession: Session) {
    timer = undefined;
    lastSilentAt = now();
    const started = epoch;
    const main = latestMain;
    const given = () =>
      main && latestMain && latestMain.userId === main.userId && latestMain.accessToken !== main.accessToken ? latestMain : null;
    const share = (session: Session) => {
      if (state.session?.userId === session.userId) tell({ type: 'session', session });
    };
    const outcome = await refresher.refresh({ unused, given, share });
    if (outcome.kind === 'session') refreshedAt = now();
    if (epoch !== started || state.session?.accessToken !== forSession.accessToken) {
      if (outcome.kind === 'session') keepLast(outcome.session);
      return;
    }
    if (outcome.kind === 'session' && outcome.session.userId !== forSession.userId) signOut(null);
    else if (outcome.kind === 'session') {
      if (forSession.subAccountId && wanted) {
        latestMain = outcome.session;
        await reenter('keep');
      } else if (wanted?.userId === outcome.session.userId) {
        adopt(sessionSchema.parse(outcome.session));
      } else commit(outcome.session);
    } else if (outcome.kind === 'signed_out') ended(outcome.code);
    else {
      arm(Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** failures));
      failures += 1;
    }
  }
  /** Tabs renew one after the other, so what this one got after another tab's word replaced that word's sign-in: it is the live one. */
  function keepLast(renewed: Session) {
    const known = latestMain;
    if (!state.session || !known || known.accessToken !== heardToken) return;
    if (renewed.userId !== known.userId || renewed.accessToken === known.accessToken) return;
    if (Date.parse(renewed.expiresAt) < Date.parse(known.expiresAt)) return;
    take(state.session, renewed);
  }
  function take(current: Session, main: Session) {
    if (current.subAccountId && wanted) {
      latestMain = main;
      void reenter('keep');
    } else if (!current.subAccountId) adopt(main);
  }
  function want(choice: TabChoice | null) {
    wanted = choice;
    if (!choice) {
      memory.write(null);
      if (reentryTimer !== undefined) clearTimeout(reentryTimer);
      reentryTimer = undefined;
      reentryFailures = 0;
    }
  }
  function reenter(mode: 'enter' | 'keep' | 'boot'): Promise<ApiResult<Session>> {
    if (reentry) return reentry;
    const run = (async (): Promise<ApiResult<Session>> => {
      const superseded: ApiResult<Session> = {
        ok: false,
        reason: 'aborted',
        message: 'This tab’s sign-in changed while switching. Nothing was switched; try again.',
      };
      let refreshed = false;
      const maxSteps = 16;
      for (let step = 0; step < maxSteps; step += 1) {
        const target = wanted;
        const main = latestMain;
        if (!target || !main || target.userId !== main.userId) return superseded;
        if (mode === 'keep' && !state.subAccountWaiting) set({ ...state, subAccountWaiting: true });
        let answer: ApiResult<Session>;
        try {
          answer = await askSubAccount(main, target.subAccountId);
        } catch {
          answer = { ok: false, reason: 'invalid_response', message: 'The sub-account answer could not be read.' };
        }
        if (wanted !== target) return superseded;
        if (latestMain !== main) continue;
        if (answer.ok) {
          const sub = sessionSchema.safeParse(answer.data);
          if (sub.success && sub.data.subAccountId === target.subAccountId && sub.data.userId === main.userId) {
            reentryFailures = 0;
            adopt(sub.data);
            return { ok: true, data: sub.data };
          }
          answer = { ok: false, reason: 'invalid_response', message: 'The sub-account answer could not be read.' };
        }
        if (answer.reason === 'unauthorized' && !refreshed) {
          refreshed = true;
          const outcome = await refresher.refresh();
          if (wanted !== target) return superseded;
          if (outcome.kind === 'session') {
            tell({ type: 'session', session: outcome.session });
            latestMain = outcome.session;
            if (mode === 'enter') adopt(outcome.session);
            continue;
          }
          if (outcome.kind === 'signed_out') {
            ended(outcome.code);
            return answer;
          }
          answer = { ok: false, reason: 'unreachable', message: 'The main account could not be reached.' };
        }
        if (mode === 'enter') {
          want(null);
          return answer;
        }
        if (refusedByIdentity(answer)) {
          want(null);
          adopt(main, 'subaccount_ended');
          return answer;
        }
        if (mode === 'boot') {
          bootOutage();
          return answer;
        }
        if (reentryTimer !== undefined) clearTimeout(reentryTimer);
        const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** reentryFailures);
        reentryFailures += 1;
        reentryTimer = setTimeout(() => {
          reentryTimer = undefined;
          if (active) void reenter('keep');
        }, delay);
        return answer;
      }
      return superseded;
    })().finally(() => {
      if (reentry === run) reentry = null;
    });
    reentry = run;
    return run;
  }
  function adopt(value: Session, notice: SessionNotice | null = null) {
    // Another person signed in over the last one, without a sign-out between them.
    if (state.session && state.session.userId !== value.userId) forgetDeviceSessionKeys();
    if (!value.subAccountId) latestMain = value;
    else if (wanted) memory.write(wanted);
    epoch += 1;
    failures = 0;
    tiedWord = null;
    stopBootRetry();
    bootFailures = 0;
    set({ session: value, restoring: false, restoreFailed: false, notice });
    arm();
  }
  function commit(value: Session) {
    const session = sessionSchema.parse(value);
    want(session.subAccountId ? { userId: session.userId, subAccountId: session.subAccountId } : null);
    adopt(session);
  }
  function signOut(notice: SessionNotice | null) {
    want(null);
    latestMain = null;
    tiedWord = null;
    epoch += 1;
    failures = 0;
    disarm();
    stopBootRetry();
    bootFailures = 0;
    forgetDeviceSessionKeys();
    set({ session: null, restoring: false, restoreFailed: false, notice });
  }
  /** Our service ended this sign-in. It says only once that a freeze did, so the tab that heard it tells the others. */
  function ended(code: string | undefined) {
    const notice = noticeFor(code);
    if (notice === 'freeze') tell({ type: 'logout', by: 'freeze' });
    signOut(notice);
  }
  function clear() {
    signOut(null);
  }
  function heard(data: unknown) {
    const message = channelMessage.safeParse(data);
    if (!message.success) return;
    if (message.data.type === 'used') {
      usedAt = Math.max(usedAt ?? 0, Math.min(message.data.at, now()));
      return;
    }
    if (message.data.type === 'session') refreshedAt = now();
    const current = state.session;
    if (message.data.type === 'logout') {
      if (current || state.restoring) signOut(message.data.by ?? null);
      return;
    }
    if (!current) return;
    const rotated = message.data.session;
    const known = latestMain ?? current;
    if (rotated.subAccountId || rotated.userId !== current.userId) return;
    const after = Date.parse(rotated.expiresAt);
    const held = Date.parse(known.expiresAt);
    if (after === held && rotated.accessToken !== known.accessToken && !current.subAccountId) tiedWord = rotated;
    if (after <= held) return;
    heardToken = rotated.accessToken;
    take(current, rotated);
  }
  function replacedWithin(token: string, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(wait);
        listeners.delete(check);
        resolve();
      };
      const check = () => {
        if (state.session?.accessToken !== token) done();
      };
      const wait = setTimeout(done, ms);
      listeners.add(check);
      check();
    });
  }
  async function replaced(session: Session) {
    const started = epoch;
    const still = () => epoch === started && state.session?.accessToken === session.accessToken;
    await refresher.noTabRefreshing();
    if (still()) await replacedWithin(session.accessToken, REPLACED_TOKEN_WAIT_MS);
    if (!still()) return;
    const tied = tiedWord;
    if (
      tied &&
      tied.userId === session.userId &&
      tied.accessToken !== session.accessToken &&
      Date.parse(tied.expiresAt) >= Date.parse(session.expiresAt)
    ) {
      adopt(tied);
      return;
    }
    const given = cookieGaveInPlaceOfRefused;
    if (given?.token === session.accessToken && now() - given.at < MIN_REFRESH_GAP_MS) {
      clear();
      return;
    }
    if (now() - lastSilentAt < BACKOFF_FIRST_MS) return;
    disarm();
    await silent(session);
    const next = state.session;
    if (next && next.accessToken !== session.accessToken && next.accessToken !== heardToken && !next.subAccountId)
      cookieGaveInPlaceOfRefused = { token: next.accessToken, at: now() };
  }
  async function bootRefresh() {
    if (state.session) return;
    const started = epoch;
    const outcome = await refresher.refresh();
    if (outcome.kind === 'session') refreshedAt = now();
    if (epoch !== started || state.session) return;
    if (outcome.kind === 'session') {
      tell({ type: 'session', session: outcome.session });
      const remembered = memory.read();
      if (remembered && remembered.userId === outcome.session.userId) {
        wanted = remembered;
        latestMain = outcome.session;
        await reenter('boot');
      } else {
        if (remembered) want(null);
        commit(outcome.session);
      }
    } else if (outcome.kind === 'signed_out') ended(outcome.code);
    else if (outcome.kind === 'refused') signOut(null);
    else bootOutage();
  }
  async function serverLogout(): Promise<ApiResult<{ ok: true }>> {
    await refresher.idle();
    return logoutRequest();
  }
  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    commit,
    clear,
    async renew(): Promise<void> {
      if (!state.session) return;
      disarm();
      await startSilent(state.session);
    },
    unauthorized(requestToken: string | undefined): Promise<string | undefined> {
      const successor = () => {
        const held = state.session;
        return requestToken && held && !held.subAccountId && rotatedFrom.get(requestToken) === held.userId ? held.accessToken : undefined;
      };
      if (!requestToken || state.session?.accessToken !== requestToken) return Promise.resolve(successor());
      const session = state.session;
      if (!session.subAccountId || !wanted) {
        if (!(Date.parse(session.expiresAt) <= now())) {
          healing ??= replaced(session).finally(() => {
            healing = null;
          });
        } else if (!healing && now() - lastSilentAt >= BACKOFF_FIRST_MS) {
          disarm();
          void startSilent(session);
        }
        return (healing ?? Promise.resolve()).then(successor, successor);
      } else if (!reentry && reentryTimer === undefined) void reenter('keep');
      return Promise.resolve(undefined);
    },
    start(): Promise<void> {
      active = true;
      stopWatchingUse ??= watchUse(used, now);
      if (!stopWake) {
        const onWake = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          const current = state.session;
          if (!active || !current || healing) return;
          const main = current.subAccountId ? latestMain : current;
          if (!main || Date.parse(main.expiresAt) - now() > REFRESH_LEAD_MS) return;
          if (now() - lastSilentAt < BACKOFF_FIRST_MS) return;
          disarm();
          void startSilent(current);
        };
        const doc = typeof document !== 'undefined' && typeof document.addEventListener === 'function' ? document : null;
        const win = typeof window !== 'undefined' && typeof window.addEventListener === 'function' ? window : null;
        doc?.addEventListener('visibilitychange', onWake);
        win?.addEventListener('online', onWake);
        stopWake = () => {
          doc?.removeEventListener('visibilitychange', onWake);
          win?.removeEventListener('online', onWake);
        };
      }
      if (!channel) {
        channel = openChannel();
        if (channel) channel.onmessage = (event) => heard(event.data);
      }
      boot ??= bootRefresh();
      arm();
      return boot;
    },
    stop() {
      active = false;
      stopWatchingUse?.();
      stopWatchingUse = null;
      stopWake?.();
      stopWake = null;
      disarm();
      if (reentryTimer !== undefined) clearTimeout(reentryTimer);
      reentryTimer = undefined;
      stopBootRetry();
      if (channel) {
        channel.onmessage = null;
        channel.close();
        channel = null;
      }
    },
    retryRestore(): Promise<void> {
      if (state.restoring || state.session) return boot ?? Promise.resolve();
      stopBootRetry();
      set({ session: null, restoring: true, restoreFailed: false, notice: null });
      boot = bootRefresh();
      return boot;
    },
    async logout(): Promise<ApiResult<{ ok: true }>> {
      const previous = state.session;
      clear();
      if (!previous) return { ok: true, data: { ok: true } };
      tell({ type: 'logout' });
      return serverLogout();
    },
    retryLogout: serverLogout,
    async enterSubAccount(subAccountId: string): Promise<ApiResult<Session>> {
      const current = state.session;
      if (!current || current.subAccountId || wanted) {
        return { ok: false, reason: 'forbidden', message: 'Switch back to the main account first.', code: 'auth.sub_account_denied' };
      }
      if (reentry) return { ok: false, reason: 'aborted', message: 'The previous switch is still finishing. Try again.' };
      want({ userId: current.userId, subAccountId });
      latestMain = current;
      return reenter('enter');
    },
    async leaveSubAccount(): Promise<RefreshOutcome> {
      const outcome = await refresher.refresh();
      const current = state.session;
      if (!current) return outcome;
      if (outcome.kind === 'session' && outcome.session.userId === current.userId) {
        tell({ type: 'session', session: outcome.session });
        want(null);
        adopt(sessionSchema.parse(outcome.session));
      } else if (outcome.kind === 'signed_out') ended(outcome.code);
      return outcome;
    },
  };
}
export type SessionController = ReturnType<typeof createSessionController>;
