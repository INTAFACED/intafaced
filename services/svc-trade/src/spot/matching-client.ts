import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';

export type EngineOrderType = 'market' | 'limit' | 'stop' | 'stop_limit' | 'option';
export type EngineSide = 'buy' | 'sell';
export type EngineTif = 'GTC' | 'IOC' | 'FOK' | 'PO' | 'MOC' | 'GTD' | 'GTT';

export interface EngineSubmitRequest {
  readonly orderId: string;
  readonly accountId: string;
  readonly type: EngineOrderType;
  readonly side: EngineSide;
  readonly qty: string;
  readonly price?: string | null;
  readonly stopPrice?: string | null;
  readonly stopPx?: string | null;
  readonly tif: EngineTif;
  readonly expireAt?: string;
  readonly reduceOnly?: boolean;
  readonly iceberg?: boolean;
  readonly displayQty?: string | null;
  readonly trail?: string | null;
  readonly mark?: string | null;
  readonly minQty?: string | null;
  readonly aon?: boolean;
  readonly peg?: boolean;
  readonly midpoint?: boolean;
  readonly relative?: boolean;
  readonly auction?: boolean;
  readonly benchmark?: boolean;
  readonly collar?: boolean;
  readonly min?: string | null;
  readonly max?: string | null;
  readonly strike?: string | null;
  readonly expiry?: string | null;
  readonly exercise?: boolean;
  readonly assign?: boolean;
  readonly combo?: boolean;
  readonly legs?: readonly EngineComboLeg[] | null;
  readonly lifecycleProof?: LifecycleAdmissionProof;
}

export interface EngineComboLeg {
  readonly name: string | null;
  readonly ratio: string | null;
  readonly strike: string | null;
  readonly expiry: string | null;
}

export interface EngineFill {
  readonly sequence: number;
  readonly makerOrderId: string;
  readonly makerAccountId: string;
  readonly takerOrderId: string;
  readonly takerAccountId: string;
  readonly takerSide: EngineSide;
  readonly price: string;
  readonly qty: string;
}

export interface EngineResting {
  readonly kind: 'book' | 'stop';
  readonly orderId: string;
  readonly accountId: string;
  readonly side: EngineSide;
  readonly price: string;
  readonly remaining: string;
  readonly sequence: number;
  readonly version?: number;
}

export interface EngineCancellation {
  readonly orderId: string;
  readonly accountId: string;
  readonly remainingQty: string;
  readonly sequence: number;
  readonly reason: string;
}

export interface EngineRejection {
  readonly code: string;
  readonly message: string;
}

export interface EngineTriggerOutcome {
  readonly orderId: string;
  readonly sequence: number;
  readonly fills: readonly EngineFill[];
  readonly resting: EngineResting | null;
  readonly cancellations: readonly EngineCancellation[];
  readonly rejected: EngineRejection | null;
}

export interface EngineSubmitResult {
  readonly accepted: boolean;
  readonly sequence: number | null;
  readonly fills: readonly EngineFill[];
  readonly resting: EngineResting | null;
  readonly rejected: EngineRejection | null;
  readonly cancellations: readonly EngineCancellation[];
  readonly triggered: readonly EngineTriggerOutcome[];
}

export interface EngineCancelResult {
  readonly cancelled: boolean;
  readonly orderId: string;
  readonly sequence: number | null;
  readonly cancellation: EngineCancellation | null;
  readonly rejected?: EngineRejection | null;
}

export const SESSION_UNSUPPORTED = 'session_unsupported' as const;

export type EngineMassCancelRefuse = typeof SESSION_UNSUPPORTED | 'missing_account';

export interface EngineMassCancelRequest {
  readonly accountId: string;
}

export interface EngineMassCancelResult {
  readonly accepted: boolean;
  readonly accountId: string;
  readonly cancellations: readonly EngineCancellation[];
  readonly rejected: EngineRejection | null;
}

export function readSessionId(cmd: { readonly sessionId?: string | null }): string | null {
  const raw = cmd.sessionId;
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function massCancelSessionRefuse(
  sessionId: string | null,
): { readonly code: EngineMassCancelRefuse; readonly message: string } | null {
  if (sessionId === null) return null;
  return {
    code: SESSION_UNSUPPORTED,
    message: 'session mass-cancel is unsupported; trade does not invent a session',
  };
}

export function massCancelAccountRefuse(
  authenticatedAccountId: string,
  claimedAccountId: string | null,
): { readonly code: 'missing_account' | 'not_owner'; readonly message: string } | null {
  if (authenticatedAccountId.length === 0) {
    return { code: 'missing_account', message: 'missing account cannot mass-cancel; trade does not invent an owner' };
  }
  if (claimedAccountId === null) return null;
  if (claimedAccountId.length === 0) {
    return { code: 'missing_account', message: 'missing account cannot mass-cancel; trade does not invent an owner' };
  }
  if (claimedAccountId !== authenticatedAccountId) {
    return { code: 'not_owner', message: 'mass-cancel is the authenticated account only' };
  }
  return null;
}

export type EngineAmendPriority = 'retained' | 'lost';

export interface EngineAmendRequest {
  readonly expectedVersion: number;
  readonly expectedRemaining?: string;
  readonly qty?: string;
  readonly price?: string;
  readonly stopPrice?: string;
  readonly tif?: EngineTif;
  readonly lifecycleProof: LifecycleAdmissionProof;
}

export interface EngineAmendResult {
  readonly accepted: boolean;
  readonly orderId: string;
  readonly sequence: number | null;
  readonly version: number | null;
  readonly priority: EngineAmendPriority | null;
  readonly fills: readonly EngineFill[];
  readonly resting: EngineResting | null;
  readonly rejected: EngineRejection | null;
  readonly cancellations: readonly EngineCancellation[];
  readonly triggered: readonly EngineTriggerOutcome[];
}

export interface EngineDepth {
  readonly bids: ReadonlyArray<readonly [string, string]>;
  readonly asks: ReadonlyArray<readonly [string, string]>;
  readonly sequence: number;
}

export interface EngineLiveOrder {
  readonly marketId: string;
  readonly orderId: string;
  readonly accountId: string;
  readonly kind: 'book' | 'stop';
  readonly side: EngineSide;
  readonly price: string;
  readonly remaining: string;
  readonly sequence: number;
  readonly version?: number;
}

export interface EngineLiveOrders {
  readonly marketId: string;
  readonly orders: readonly EngineLiveOrder[];
}

export type CounterpartOrderState = 'pending' | 'open' | 'terminal';

export interface CounterpartOrder {
  readonly orderId: string;
  readonly marketId: string;
  readonly state: CounterpartOrderState;
  readonly remaining: string;
  readonly funded: boolean;
  readonly detail?: string;
}

export type ReconcileVerdict = 'clean' | 'auto' | 'refuse';

export interface ReconcileFinding {
  readonly orderId: string;
  readonly case: string;
  readonly verdict: ReconcileVerdict;
  readonly engine: string;
  readonly counterpart: string;
  readonly reason: string;
}

export interface ReconcileReport {
  readonly checked: number;
  readonly agreed: number;
  readonly findings: readonly ReconcileFinding[];
  readonly refusals: number;
  readonly ok: boolean;
}

export interface EngineMarketList {
  readonly markets: readonly string[];
  readonly venueHalted?: boolean;
  readonly halted?: readonly string[];
  readonly haltedSince?: Readonly<Record<string, string>>;
  readonly venueHaltedSince?: string | null;
}

export function bookHaltFromBoard(
  board: EngineMarketList,
  marketId: string,
): { halted: boolean; venueHalted: boolean; haltedSince: string | null; venueHaltedSince: string | null } {
  if (board.halted === undefined && board.venueHalted === undefined) throw new Error('matching reports no halt state');
  const since = board.haltedSince?.[marketId];
  return {
    halted: board.halted?.includes(marketId) === true,
    venueHalted: board.venueHalted === true,
    haltedSince: typeof since === 'string' ? since : null,
    venueHaltedSince: typeof board.venueHaltedSince === 'string' ? board.venueHaltedSince : null,
  };
}

export interface EngineMarkResult {
  readonly accepted: boolean;
  readonly applied: boolean;
  readonly rejected: { readonly code: string; readonly message: string } | null;
}

export interface MatchingClient {
  submit(marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult>;
  cancel(marketId: string, orderId: string): Promise<EngineCancelResult>;
  massCancel(marketId: string, request: EngineMassCancelRequest): Promise<EngineMassCancelResult>;
  amend(marketId: string, orderId: string, request: EngineAmendRequest): Promise<EngineAmendResult>;
  depth(marketId: string, limit: number): Promise<EngineDepth>;
  listOrders(marketId: string, orderId?: string): Promise<EngineLiveOrders>;
  l3Queue?(marketId: string, limit: number): Promise<EngineL3Queue>;
  listMarkets(): Promise<EngineMarketList>;
  reconcile(orders: readonly CounterpartOrder[]): Promise<ReconcileReport>;
  markTrailingStops(marketId: string, mark: string): Promise<EngineMarkResult>;
}

export function publishedMatchingDepthLimit(value: number | undefined | null): number {
  if (value === undefined || value === null) {
    throw new Error('MatchingClient depth limit is unset — refuse to invent 1');
  }
  return value;
}

export interface EngineL3Order {
  readonly orderId: string;
  readonly remaining: string;
  readonly sequence: number;
}

export interface EngineL3Queue {
  readonly level: 'L3';
  readonly marketId: string;
  readonly sequence: number;
  readonly bids: ReadonlyArray<{ readonly price: string; readonly orders: readonly EngineL3Order[] }>;
  readonly asks: ReadonlyArray<{ readonly price: string; readonly orders: readonly EngineL3Order[] }>;
}

export const TRADE_QUEUE_UNAVAILABLE = 'trade.queue_unavailable' as const;

export class MatchingUnavailableError extends Error {
  readonly upstreamDetail?: string;

  constructor(
    message: string,
    readonly code = 'trade.matching_unavailable',
    upstreamDetail?: string,
  ) {
    super(message);
    this.name = 'MatchingUnavailableError';
    if (upstreamDetail !== undefined) this.upstreamDetail = upstreamDetail;
  }
}

export class MatchingNoBookError extends Error {
  constructor(
    readonly marketId: string,
    message = `matching holds no book for ${marketId}`,
    readonly code = 'trade.no_book',
  ) {
    super(message);
    this.name = 'MatchingNoBookError';
  }
}

export const MATCHING_RESTING_ORDERS_PAGE = 500;

export const MATCHING_FETCH_MS = 5_000;

export function createMatchingClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
  options: { timeoutMs?: number } = {},
): MatchingClient {
  const url = baseUrl.replace(/\/$/, '');
  const timeoutMs = options.timeoutMs ?? MATCHING_FETCH_MS;
  const send = (target: string, init: RequestInit) => fetch(target, { ...init, signal: AbortSignal.timeout(timeoutMs) });

  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-matching', legacySecret: internalSecret, s2s });
  const authHeaders = (method: string, path: string, payload?: string) =>
    sign(payload ?? '', {
      method,
      url: new URL(`${url}${path}`),
      contentType: payload === undefined ? '' : 'application/json',
    });

  async function call<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await send(`${url}${path}`, init);
    } catch (err) {
      throw new MatchingUnavailableError(`svc-matching ${path} is unreachable`, undefined, (err as Error).message);
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new MatchingUnavailableError(`svc-matching ${path} failed (${response.status})`, undefined, detail || undefined);
    }

    return (await response.json()) as T;
  }

  return {
    async submit(marketId, request) {
      const payload = JSON.stringify(request);
      const path = `/markets/${encodeURIComponent(marketId)}/orders`;
      return call<EngineSubmitResult>(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders('POST', path, payload) },
        body: payload,
      });
    },

    async cancel(marketId, orderId) {
      const path = `/markets/${encodeURIComponent(marketId)}/orders/${encodeURIComponent(orderId)}`;
      let response: Response;
      try {
        response = await send(`${url}${path}`, { method: 'DELETE', headers: authHeaders('DELETE', path) });
      } catch (err) {
        throw new MatchingUnavailableError(`svc-matching ${path} is unreachable`, undefined, (err as Error).message);
      }

      if (response.status === 404) {
        return { cancelled: false, orderId, sequence: null, cancellation: null };
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new MatchingUnavailableError(`svc-matching ${path} failed (${response.status})`, undefined, detail || undefined);
      }

      return (await response.json()) as EngineCancelResult;
    },

    async massCancel(marketId, request) {
      const path = `/markets/${encodeURIComponent(marketId)}/orders/mass-cancel`;
      const payload = JSON.stringify({ accountId: request.accountId });
      let response: Response;
      try {
        response = await send(`${url}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...authHeaders('POST', path, payload) },
          body: payload,
        });
      } catch (err) {
        throw new MatchingUnavailableError(`svc-matching ${path} is unreachable`, undefined, (err as Error).message);
      }

      if (response.status === 400) {
        return {
          accepted: false,
          accountId: request.accountId,
          cancellations: [],
          rejected: { code: 'missing_account', message: 'missing account cannot mass-cancel; the engine does not invent an owner' },
        };
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new MatchingUnavailableError(`svc-matching ${path} failed (${response.status})`, undefined, detail || undefined);
      }

      const body = (await response.json()) as EngineMassCancelResult;
      return {
        accepted: body.accepted,
        accountId: body.accountId,
        cancellations: body.cancellations ?? [],
        rejected: body.rejected ?? null,
      };
    },

    async amend(marketId, orderId, request) {
      const path = `/markets/${encodeURIComponent(marketId)}/orders/${encodeURIComponent(orderId)}`;
      const payload = JSON.stringify(request);
      let response: Response;
      try {
        response = await send(`${url}${path}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', ...authHeaders('PATCH', path, payload) },
          body: payload,
        });
      } catch (err) {
        throw new MatchingUnavailableError(`svc-matching ${path} is unreachable`, undefined, (err as Error).message);
      }

      if (response.status === 404) {
        return {
          accepted: false,
          orderId,
          sequence: null,
          version: null,
          priority: null,
          fills: [],
          resting: null,
          rejected: { code: 'order_not_found', message: `order ${orderId} is not live` },
          cancellations: [],
          triggered: [],
        };
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new MatchingUnavailableError(`svc-matching ${path} failed (${response.status})`, undefined, detail || undefined);
      }

      return (await response.json()) as EngineAmendResult;
    },

    async depth(marketId, limit) {
      const published = publishedMatchingDepthLimit(limit);
      const path = `/markets/${encodeURIComponent(marketId)}/depth?limit=${published}`;
      let response: Response;
      try {
        response = await send(`${url}${path}`, { method: 'GET', headers: authHeaders('GET', path) });
      } catch (err) {
        throw new MatchingUnavailableError(`svc-matching ${path} is unreachable`, undefined, (err as Error).message);
      }

      if (response.status === 404) throw new MatchingNoBookError(marketId);

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new MatchingUnavailableError(`svc-matching ${path} failed (${response.status})`, undefined, detail || undefined);
      }

      try {
        return (await response.json()) as EngineDepth;
      } catch (err) {
        throw new MatchingUnavailableError(`svc-matching ${path} returned a body that is not JSON`, undefined, (err as Error).message);
      }
    },

    async l3Queue(marketId, limit) {
      const published = publishedMatchingDepthLimit(limit);
      const path = `/markets/${encodeURIComponent(marketId)}/depth/l3?limit=${published}`;
      let response: Response;
      try {
        response = await send(`${url}${path}`, { method: 'GET', headers: authHeaders('GET', path) });
      } catch (err) {
        throw new MatchingUnavailableError(`svc-matching ${path} is unreachable`, TRADE_QUEUE_UNAVAILABLE, (err as Error).message);
      }
      if (response.status === 404) throw new MatchingNoBookError(marketId);
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new MatchingUnavailableError(
          `svc-matching ${path} failed (${response.status})`,
          TRADE_QUEUE_UNAVAILABLE,
          detail || undefined,
        );
      }
      let body: Partial<EngineL3Queue> & { accepted?: boolean; rejected?: { code?: string } };
      try {
        body = (await response.json()) as typeof body;
      } catch (err) {
        throw new MatchingUnavailableError(
          `svc-matching ${path} returned a body that is not JSON`,
          TRADE_QUEUE_UNAVAILABLE,
          (err as Error).message,
        );
      }
      if (body.accepted === false || body.level !== 'L3' || !Array.isArray(body.bids) || !Array.isArray(body.asks)) {
        throw new MatchingUnavailableError(
          `svc-matching ${path} did not answer the native L3 queue`,
          TRADE_QUEUE_UNAVAILABLE,
          body.rejected?.code ?? 'no level',
        );
      }
      if (typeof body.sequence !== 'number') {
        throw new MatchingUnavailableError(`svc-matching ${path} answered no book sequence`, TRADE_QUEUE_UNAVAILABLE);
      }
      return body as EngineL3Queue;
    },

    async listOrders(marketId, orderId) {
      const path = `/markets/${encodeURIComponent(marketId)}/orders?limit=${MATCHING_RESTING_ORDERS_PAGE}`;
      let response: Response;
      try {
        response = await send(`${url}${path}`, { method: 'GET', headers: authHeaders('GET', path) });
      } catch (err) {
        throw new MatchingUnavailableError(`svc-matching ${path} is unreachable`, undefined, (err as Error).message);
      }

      if (response.status === 404) throw new MatchingNoBookError(marketId);
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new MatchingUnavailableError(`svc-matching ${path} failed (${response.status})`, undefined, detail || undefined);
      }

      const listed = (await response.json()) as EngineLiveOrders;
      if (listed.orders.length >= MATCHING_RESTING_ORDERS_PAGE && !(orderId && listed.orders.some((o) => o.orderId === orderId))) {
        throw new MatchingUnavailableError(`svc-matching ${path} returned a full page; absence cannot be proven`);
      }
      return listed;
    },

    async listMarkets() {
      return call<EngineMarketList>('/markets', {
        method: 'GET',
        headers: authHeaders('GET', '/markets'),
      });
    },

    async reconcile(orders) {
      const payload = JSON.stringify({ orders });
      return call<ReconcileReport>('/reconcile', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders('POST', '/reconcile', payload) },
        body: payload,
      });
    },

    async markTrailingStops(marketId, mark) {
      const path = `/markets/${encodeURIComponent(marketId)}/mark`;
      const payload = JSON.stringify({ mark });
      return call<EngineMarkResult>(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders('POST', path, payload) },
        body: payload,
      });
    },
  };
}
