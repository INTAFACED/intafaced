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

export interface DepthSource {
  markets(): Promise<readonly string[]>;

  snapshot(marketId: string, limit: number): Promise<DepthSnapshot>;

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
}
