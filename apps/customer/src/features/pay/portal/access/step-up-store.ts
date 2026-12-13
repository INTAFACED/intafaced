import { z } from 'zod';
import { setScopedBearer, type ApiClient, type ApiResult, callAs } from '../../../../shared/api';
import { MONEY_SCOPE, type MoneyKind } from './money-step';
import type { PasskeyAssertion } from '../../../session';
import { IDENTITY_AUTH_STEP_UP_PAY } from '@intafaced/contracts/identity-auth-procedures';
import { mintedSchema } from '@intafaced/contracts/customer-pay-portal-access-step-up-store';

const MONEY_CALLS: Readonly<Record<string, MoneyKind>> = {
  'payment.refund': 'refund',
  'settlement.payout': 'payout',
  'merchantControl.approvals.request': 'payout',
  'merchantControl.approvals.cancel': 'payout',
  'conversion.execute': 'payout',
};

const REUSE_MARGIN_MS = 20_000;
const TOKEN_MAX_MS = 600_000;

function lifetimeOf(token: string): number | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const claims: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    const { exp, iat } = (claims ?? {}) as { exp?: unknown; iat?: unknown };
    return typeof exp === 'number' && typeof iat === 'number' ? (exp - iat) * 1000 : null;
  } catch {
    return null;
  }
}

export type FactorProof = { totpCode: string } | { webauthn: PasskeyAssertion };

type Held = { token: string; expiresAt: number; timer: ReturnType<typeof setTimeout> | null };
type Ask = { id: number; kind: MoneyKind; expired: boolean; waiters: Array<(confirmed: boolean) => void> };
type Binding = { userId: string; merchantId: string };

export type StepUpSnapshot = { version: number; ask: { id: number; kind: MoneyKind; expired: boolean } | null };

function createStepUpStore(clock: () => number = Date.now) {
  let bound: Binding | null = null;
  let owner: Binding | null = null;
  const held: Partial<Record<MoneyKind, Held>> = {};
  let ask: Ask | null = null;
  let asks = 0;
  let version = 0;
  let snapshot: StepUpSnapshot = { version, ask: null };
  let leaving: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();

  function publish() {
    version += 1;
    snapshot = { version, ask: ask ? { id: ask.id, kind: ask.kind, expired: ask.expired } : null };
    for (const listener of [...listeners]) listener();
  }
  function forget(kind: MoneyKind, notify = true) {
    const was = held[kind];
    if (!was) return;
    if (was.timer) clearTimeout(was.timer);
    delete held[kind];
    if (notify) publish();
  }
  function dropAll() {
    const had = Object.keys(held).length > 0;
    for (const kind of Object.keys(held) as MoneyKind[]) forget(kind, false);
    owner = null;
    if (had) publish();
  }
  function settle(confirmed: boolean) {
    const current = ask;
    if (!current) return;
    ask = null;
    publish();
    for (const waiter of current.waiters) waiter(confirmed);
  }
  function valid(kind: MoneyKind, margin = 0): Held | null {
    const found = held[kind];
    if (!found || !bound || !owner || owner.userId !== bound.userId || owner.merchantId !== bound.merchantId) return null;
    if (found.expiresAt - clock() <= margin) {
      if (found.expiresAt <= clock()) forget(kind);
      return null;
    }
    return found;
  }

  const store = {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => snapshot,

    bind(next: { userId: string | null; merchantId: string | null }) {
      if (leaving) clearTimeout(leaving);
      leaving = null;
      if (!next.userId || !next.merchantId) {
        bound = null;
        dropAll();
        settle(false);
        return;
      }
      if (owner && (owner.userId !== next.userId || owner.merchantId !== next.merchantId)) {
        dropAll();
        settle(false);
      }
      bound = { userId: next.userId, merchantId: next.merchantId };
      setScopedBearer((module, procedure) => (module === 'pay' ? store.bearerFor(procedure) : undefined));
    },
    unbind() {
      settle(false);
      if (leaving) clearTimeout(leaving);
      leaving = setTimeout(() => {
        leaving = null;
        bound = null;
        dropAll();
        setScopedBearer(null);
      }, 0);
    },
    get canAsk() {
      return bound !== null;
    },

    bearerFor(procedure: string): string | undefined {
      const kind = MONEY_CALLS[procedure];
      return kind ? (valid(kind)?.token ?? undefined) : undefined;
    },
    minutesLeft(kind: MoneyKind): number | null {
      const found = valid(kind);
      return found ? Math.max(1, Math.ceil((found.expiresAt - clock()) / 60_000)) : null;
    },
    holds: (kind: MoneyKind) => valid(kind, REUSE_MARGIN_MS) !== null,
    drop(kind: MoneyKind) {
      forget(kind);
    },
    dropAll,

    remember(kind: MoneyKind, reply: unknown): boolean {
      const parsed = mintedSchema.safeParse(reply);
      if (!parsed.success || !bound) return false;
      if (!parsed.data.scopes.includes(MONEY_SCOPE[kind])) return false;
      if (!Number.isFinite(Date.parse(parsed.data.expiresAt))) return false;
      const lifetime = Math.min(TOKEN_MAX_MS, lifetimeOf(parsed.data.accessToken) ?? TOKEN_MAX_MS);
      if (lifetime <= 0) return false;
      const expiresAt = clock() + lifetime;
      forget(kind, false);
      owner = { ...bound };
      const timer = setTimeout(() => forget(kind), Math.max(0, expiresAt - clock()) + 50);
      held[kind] = { token: parsed.data.accessToken, expiresAt, timer };
      publish();
      return true;
    },

    async ensure(kind: MoneyKind, expired = false): Promise<boolean> {
      if (store.holds(kind)) return true;
      if (!bound) return false;
      if (ask) {
        const current = ask;
        const answer = await new Promise<boolean>((resolve) => current.waiters.push(resolve));
        if (current.kind === kind) return answer && store.holds(kind);
        if (store.holds(kind)) return true;
        if (!bound || ask) return false;
      }
      return new Promise<boolean>((resolve) => {
        asks += 1;
        ask = { id: asks, kind, expired, waiters: [resolve] };
        publish();
      });
    },
    confirmed() {
      settle(true);
    },
    declined() {
      settle(false);
    },

    async run<T>(kind: MoneyKind, send: () => Promise<ApiResult<T>>, words: StepUpWords): Promise<ApiResult<T>> {
      if (!(await store.ensure(kind))) return words.required();
      const first = await send();
      if (first.ok || !isTokenRefused(first)) return first;
      store.drop(kind);
      if (!(await store.ensure(kind, true))) return words.expired();
      return send();
    },
  };
  return store;
}

export type StepUpWords = {
  required: <T>() => ApiResult<T>;
  expired: <T>() => ApiResult<T>;
};

export function isTokenRefused(result: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  return result.reason === 'unauthorized' || result.code === 'auth.step_up_expired' || result.code === 'auth.step_up_required';
}

export async function mintPayStepUp(
  api: ApiClient,
  input: { merchantId: string; kind: MoneyKind; proof: FactorProof },
  signal?: AbortSignal,
): Promise<ApiResult<z.infer<typeof mintedSchema>>> {
  return callAs(
    api,
    IDENTITY_AUTH_STEP_UP_PAY,
    { merchantId: input.merchantId, scopes: [MONEY_SCOPE[input.kind]], factorProof: input.proof },
    mintedSchema,
    { signal, keepSessionFor: ['auth.mfa_invalid', 'auth.webauthn_invalid'] },
  );
}

export const payStepUp = createStepUpStore();
