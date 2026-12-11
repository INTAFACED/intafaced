import type { HubLogger } from './hub.js';

export interface MarketRegistry {
  markets(): Promise<readonly string[]>;
}

class MarketRegistryError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'MarketRegistryError';
  }
}

const WS_MARKETS_LIST_LIMIT_UNSET = 'ws.markets_list_limit_unset' as const;
const MARKETS_LIST_LIMIT_MAX = 500;

class MarketsListLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof WS_MARKETS_LIST_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'MarketsListLimitUnsetError';
  }
}

export function publishedMarketsListLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > MARKETS_LIST_LIMIT_MAX) {
    throw new MarketsListLimitUnsetError('markets list limit is unset — refuse to invent 50', WS_MARKETS_LIST_LIMIT_UNSET);
  }
  return value;
}

export interface HttpMarketRegistryOptions {
  /** The listing service's base, e.g. `http://svc-trade:4004`. */
  readonly baseUrl: string;
  readonly path?: string;
  readonly marketsLimit?: number;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
}

export class HttpMarketRegistry implements MarketRegistry {
  readonly #url: string;
  readonly #marketsLimit: number | undefined;
  readonly #timeoutMs: number;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: HttpMarketRegistryOptions) {
    this.#url = `${options.baseUrl.replace(/\/+$/, '')}${options.path ?? '/api/v1/markets'}`;
    this.#marketsLimit = options.marketsLimit;
    this.#timeoutMs = options.timeoutMs ?? 5_000;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  async markets(): Promise<readonly string[]> {
    const limit = publishedMarketsListLimit(this.#marketsLimit);
    const sep = this.#url.includes('?') ? '&' : '?';
    const url = `${this.#url}${sep}limit=${encodeURIComponent(String(limit))}`;
    let response: Response;
    try {
      response = await this.#fetch(url, { signal: AbortSignal.timeout(this.#timeoutMs) });
    } catch (err) {
      throw new MarketRegistryError(`market registry unreachable: ${err instanceof Error ? err.message : String(err)}`, null);
    }
    if (!response.ok) throw new MarketRegistryError(`market registry answered ${response.status}`, response.status);

    const body: unknown = await response.json();
    const rows = Array.isArray(body) ? body : (body as { markets?: unknown }).markets;
    if (!Array.isArray(rows)) throw new MarketRegistryError('market registry returned no market list', null);

    const ids: string[] = [];
    for (const row of rows) {
      if (typeof row === 'string') {
        ids.push(row);
        continue;
      }
      const id = (row as { id?: unknown }).id;
      if (typeof id === 'string' && id !== '') ids.push(id);
    }
    if (ids.length === 0 && rows.length > 0) throw new MarketRegistryError('market registry returned rows with no ids', null);
    return ids;
  }
}

export interface RegistryPart {
  readonly name: string;
  readonly registry: MarketRegistry;
}

export class UnionMarketRegistry implements MarketRegistry {
  readonly #parts: readonly RegistryPart[];
  readonly #log: HubLogger;

  constructor(parts: readonly RegistryPart[], log: HubLogger) {
    this.#parts = parts;
    this.#log = log;
  }

  async markets(): Promise<readonly string[]> {
    const settled = await Promise.allSettled(this.#parts.map((part) => part.registry.markets()));

    const ids = new Set<string>();
    const failures: string[] = [];

    settled.forEach((result, index) => {
      const part = this.#parts[index];
      if (!part) return;
      if (result.status === 'fulfilled') {
        for (const id of result.value) ids.add(id);
        return;
      }
      failures.push(`${part.name}: ${String(result.reason)}`);
      this.#log.warn({ source: part.name, err: String(result.reason) }, 'ws: a market registry source failed — using the others');
    });

    if (failures.length === this.#parts.length) {
      throw new MarketRegistryError(`every market registry source failed — ${failures.join('; ')}`, null);
    }
    return [...ids];
  }
}
