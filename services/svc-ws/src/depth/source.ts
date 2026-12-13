import type { DepthSnapshot, WireLevel } from '@intafaced/market-data';
import {
  DEPTH_VENUE_HALTED,
  parseMatchingBoard,
  parseMatchingTrading,
  matchingTradingOpenEvidence,
  type MatchingTradingOpenEvidence,
  tradingFromBoard,
  type DepthMatchingTradingCode,
  type MatchingTradingBoard,
} from '../matching-trading.js';

export type NativeL3Order = {
  readonly orderId: string;
  readonly remaining: string;
  readonly sequence: number;
};

export type NativeL3Level = {
  readonly price: string;
  readonly orders: readonly NativeL3Order[];
};

export type NativeL3Queue = {
  readonly level: 'L3';
  readonly marketId: string;
  readonly bids: readonly NativeL3Level[];
  readonly asks: readonly NativeL3Level[];
};

export interface DepthSource {
  markets(): Promise<readonly string[]>;

  snapshot(marketId: string, limit: number): Promise<DepthSnapshot>;

  l3Queue?(marketId: string, limit: number): Promise<NativeL3Queue>;

  trading?(marketId: string): DepthMatchingTradingCode | null;

  tradingOpenEvidence?(marketId: string): MatchingTradingOpenEvidence;

  venueHalted?(): boolean;
}

export class DepthSourceError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'DepthSourceError';
  }
}

export class DepthNoBookError extends DepthSourceError {
  constructor(readonly marketId: string) {
    super(`${marketId}: matching holds no book`, 404);
    this.name = 'DepthNoBookError';
  }
}

export class DepthL3UnavailableError extends DepthSourceError {
  constructor(readonly marketId: string) {
    super(`${marketId}: matching native L3 unavailable`, 409);
    this.name = 'DepthL3UnavailableError';
  }
}

const DECIMAL = /^\d+(\.\d{1,18})?$/;

function parseLevels(raw: unknown, side: string, marketId: string): WireLevel[] {
  if (!Array.isArray(raw)) throw new DepthSourceError(`${marketId}: ${side} is not an array`, null);

  return raw.map((level) => {
    if (!Array.isArray(level) || level.length !== 2) {
      throw new DepthSourceError(`${marketId}: ${side} level is not a [price, quantity] pair`, null);
    }
    const [price, quantity] = level as [unknown, unknown];
    if (typeof price !== 'string' || typeof quantity !== 'string' || !DECIMAL.test(price) || !DECIMAL.test(quantity)) {
      throw new DepthSourceError(`${marketId}: ${side} level is not a pair of decimal strings`, null);
    }
    return [price, quantity] as WireLevel;
  });
}

function isL2TupleRow(row: unknown): boolean {
  return Array.isArray(row) && row.length >= 2;
}

function sideLooksLikeL2(side: unknown): boolean {
  if (!Array.isArray(side)) return false;
  return side.some((row) => {
    if (isL2TupleRow(row)) return true;
    if (row !== null && typeof row === 'object' && !Array.isArray(row)) {
      const rec = row as { orders?: unknown; size?: unknown };
      return rec.size !== undefined && rec.orders === undefined;
    }
    return false;
  });
}

function l3RefuseCode(body: unknown): string | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  const rec = body as { accepted?: unknown; rejected?: { code?: unknown } };
  if (rec.accepted !== false) return null;
  const code = rec.rejected?.code;
  return typeof code === 'string' ? code : 'l3_unavailable';
}

function parseL3Orders(raw: unknown, marketId: string, side: string): NativeL3Order[] {
  if (!Array.isArray(raw)) {
    throw new DepthSourceError(`${marketId}: L3 ${side} orders is not an array`, null);
  }
  return raw.map((row) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      throw new DepthL3UnavailableError(marketId);
    }
    const rec = row as { orderId?: unknown; remaining?: unknown; sequence?: unknown; accountId?: unknown };
    if (typeof rec.accountId === 'string') {
      throw new DepthSourceError(`${marketId}: L3 order carries accountId`, null);
    }
    if (typeof rec.orderId !== 'string' || rec.orderId.length === 0) {
      throw new DepthSourceError(`${marketId}: L3 orderId is not a string`, null);
    }
    if (typeof rec.remaining !== 'string' || !DECIMAL.test(rec.remaining)) {
      throw new DepthSourceError(`${marketId}: L3 remaining is not a decimal string`, null);
    }
    if (typeof rec.sequence !== 'number' || !Number.isInteger(rec.sequence)) {
      throw new DepthSourceError(`${marketId}: L3 order sequence is not an integer`, null);
    }
    return { orderId: rec.orderId, remaining: rec.remaining, sequence: rec.sequence };
  });
}

function parseL3Levels(raw: unknown, side: string, marketId: string): NativeL3Level[] {
  if (!Array.isArray(raw)) throw new DepthSourceError(`${marketId}: L3 ${side} is not an array`, null);
  if (sideLooksLikeL2(raw)) throw new DepthL3UnavailableError(marketId);
  return raw.map((row) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      throw new DepthL3UnavailableError(marketId);
    }
    const rec = row as { price?: unknown; orders?: unknown };
    if (typeof rec.price !== 'string' || !DECIMAL.test(rec.price)) {
      throw new DepthSourceError(`${marketId}: L3 ${side} price is not a decimal string`, null);
    }
    return { price: rec.price, orders: parseL3Orders(rec.orders, marketId, side) };
  });
}

export function parseNativeL3(body: unknown, marketId: string): NativeL3Queue {
  if (l3RefuseCode(body) !== null) throw new DepthL3UnavailableError(marketId);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new DepthL3UnavailableError(marketId);
  }
  const raw = body as { level?: unknown; bids?: unknown; asks?: unknown };
  if (sideLooksLikeL2(raw.bids) || sideLooksLikeL2(raw.asks)) {
    throw new DepthL3UnavailableError(marketId);
  }
  if (raw.level !== 'L3') throw new DepthL3UnavailableError(marketId);
  return {
    level: 'L3',
    marketId,
    bids: parseL3Levels(raw.bids, 'bids', marketId),
    asks: parseL3Levels(raw.asks, 'asks', marketId),
  };
}

export interface HttpDepthSourceOptions {
  readonly baseUrl: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
}

export class HttpDepthSource implements DepthSource {
  readonly #baseUrl: string;
  readonly #timeoutMs: number;
  readonly #fetch: typeof globalThis.fetch;
  readonly #depthTrading = new Map<string, { code: DepthMatchingTradingCode | null; openEvidence: MatchingTradingOpenEvidence }>();
  #board: MatchingTradingBoard | null = null;

  constructor(options: HttpDepthSourceOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.#timeoutMs = options.timeoutMs ?? 5_000;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  trading(marketId: string): DepthMatchingTradingCode | null {
    if (this.#depthTrading.has(marketId)) return this.#depthTrading.get(marketId)?.code ?? null;
    return tradingFromBoard(this.#board, marketId);
  }

  tradingOpenEvidence(marketId: string): MatchingTradingOpenEvidence {
    const depth = this.#depthTrading.get(marketId);
    if (depth) return depth.openEvidence;
    return { market: this.#board?.openMarkets.has(marketId) === true, venue: this.#board?.venueConfirmedOpen === true };
  }

  venueHalted(): boolean {
    if (this.#board?.venueHalted === true) return true;
    for (const status of this.#depthTrading.values()) if (status.code === DEPTH_VENUE_HALTED) return true;
    return false;
  }

  async #get(path: string): Promise<unknown | null> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}${path}`, { signal: AbortSignal.timeout(this.#timeoutMs) });
    } catch (err) {
      throw new DepthSourceError(`svc-matching unreachable: ${err instanceof Error ? err.message : String(err)}`, null);
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new DepthSourceError(`svc-matching answered ${response.status} for ${path}`, response.status);
    let body: unknown;
    try {
      body = await response.json();
    } catch (err) {
      throw new DepthSourceError(
        `svc-matching returned a body that is not JSON for ${path}: ${err instanceof Error ? err.message : String(err)}`,
        null,
      );
    }
    if (body === null) {
      throw new DepthSourceError(`svc-matching returned a null JSON body for ${path}`, null);
    }
    return body;
  }

  async markets(): Promise<readonly string[]> {
    const body = await this.#get('/markets');
    this.#board = body === null ? null : parseMatchingBoard(body);
    const markets = (body as { markets?: unknown } | null)?.markets;
    if (!Array.isArray(markets) || markets.some((m) => typeof m !== 'string')) {
      throw new DepthSourceError('svc-matching returned no market list', null);
    }
    return markets as readonly string[];
  }

  async snapshot(marketId: string, limit: number): Promise<DepthSnapshot> {
    const body = await this.#get(`/markets/${encodeURIComponent(marketId)}/depth?limit=${limit}`);
    if (body === null) {
      this.#depthTrading.delete(marketId);
      throw new DepthNoBookError(marketId);
    }
    const raw = body as { marketId?: unknown; sequence?: unknown; bids?: unknown; asks?: unknown };

    if (typeof raw.sequence !== 'number' || !Number.isInteger(raw.sequence)) {
      throw new DepthSourceError(`${marketId}: depth response carries no integer sequence`, null);
    }
    const bids = parseLevels(raw.bids, 'bids', marketId);
    const asks = parseLevels(raw.asks, 'asks', marketId);
    this.#depthTrading.set(marketId, { code: parseMatchingTrading(body), openEvidence: matchingTradingOpenEvidence(body) });
    return {
      type: 'snapshot',
      marketId,
      sequence: raw.sequence,
      bids,
      asks,
    };
  }

  async l3Queue(marketId: string, limit: number): Promise<NativeL3Queue> {
    const body = await this.#get(`/markets/${encodeURIComponent(marketId)}/depth/l3?limit=${limit}`);
    if (body === null) throw new DepthNoBookError(marketId);
    return parseNativeL3(body, marketId);
  }
}
