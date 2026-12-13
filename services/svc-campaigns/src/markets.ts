export interface MarketNames {
  symbolOf(marketId: string): Promise<string | null>;
}

const MAX_MARKETS = 500;
const REREAD_MS = 60_000;

export function createMarketNames(options: {
  tradeUrl: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
}): MarketNames {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const known = new Map<string, string>();
  let lastRead = -Infinity;
  let reading: Promise<void> | null = null;
  const read = async () => {
    const res = await doFetch(new URL(`/api/v1/markets?limit=${MAX_MARKETS}`, options.tradeUrl), {
      signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
    });
    if (!res.ok) throw new Error(`market list read failed: HTTP ${res.status}`);
    const body: unknown = await res.json();
    if (!Array.isArray(body)) throw new Error('market list read failed: not a list');
    for (const m of body as { id?: unknown; symbol?: unknown }[]) {
      if (typeof m.id === 'string' && typeof m.symbol === 'string') known.set(m.id, m.symbol);
    }
    lastRead = now();
  };
  return {
    async symbolOf(marketId) {
      if (!known.has(marketId) && now() - lastRead >= REREAD_MS) {
        reading ??= read().finally(() => {
          reading = null;
        });
        await reading;
      }
      return known.get(marketId) ?? null;
    },
  };
}
