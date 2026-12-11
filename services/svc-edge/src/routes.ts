import type { ModuleId } from '@intafaced/config';

/**
 * The route table — which path prefix reaches which service.
 *
 * Kept as data, and kept exhaustive on purpose. An edge that forwards anything
 * it does not recognise is a proxy for the whole internal network: one
 * unlisted service, one debug endpoint, one Actuator, and the perimeter is
 * decoration. **Unknown prefix → 404, never a pass-through.**
 *
 * `svc-ledger` and `svc-matching` are deliberately ABSENT from `/api/*`. They
 * serve service-to-service HTTP authenticated by a shared secret (#50, #55),
 * and no browser has business reaching either — `ledger.post` moves value on a
 * module's own authority, which is exactly why there is no `ledger:write`
 * scope for a user token to carry. The ledger's OPERATOR surface (the durable
 * posting freeze) is reached instead through the explicit, non-proxied
 * `/admin/ledger/*` routes in `admin-api.ts`, which forward one named
 * procedure each rather than opening a path to the money plane.
 */

export interface Upstream {
  readonly prefix: string;
  readonly module: ModuleId;
  readonly envVar: string;
  readonly devUrl: string;
  readonly preservePath?: boolean;
}

export const UPSTREAMS: readonly Upstream[] = [
  { prefix: '/api/identity', module: 'identity', envVar: 'IDENTITY_URL', devUrl: 'http://localhost:4002' },
  { prefix: '/api/trade', module: 'trade', envVar: 'TRADE_URL', devUrl: 'http://localhost:4004' },
  { prefix: '/api/v1', module: 'trade', envVar: 'TRADE_URL', devUrl: 'http://localhost:4004', preservePath: true },
  { prefix: '/api/v1/stream/token', module: 'trade', envVar: 'IDENTITY_URL', devUrl: 'http://localhost:4002', preservePath: true },
  { prefix: '/api/token', module: 'token', envVar: 'TOKEN_URL', devUrl: 'http://localhost:4003' },
  { prefix: '/api/agents', module: 'agents', envVar: 'AGENTS_URL', devUrl: 'http://localhost:4008' },
  { prefix: '/api/bank', module: 'bank', envVar: 'BANK_URL', devUrl: 'http://localhost:4009' },
  { prefix: '/api/p2p', module: 'p2p', envVar: 'P2P_URL', devUrl: 'http://localhost:4007' },
  { prefix: '/api/pay', module: 'pay', envVar: 'PAY_URL', devUrl: 'http://localhost:4006' },
  { prefix: '/api/blueprint', module: 'blueprint', envVar: 'BLUEPRINT_URL', devUrl: 'http://localhost:4011' },
  { prefix: '/api/protocol', module: 'protocol', envVar: 'PROTOCOL_URL', devUrl: 'http://localhost:4012' },
  { prefix: '/api/dex', module: 'dex', envVar: 'DEX_URL', devUrl: 'http://localhost:4010' },
  { prefix: '/api/indexer', module: 'indexer', envVar: 'INDEXER_URL', devUrl: 'http://localhost:4013' },
  { prefix: '/api/notify', module: 'notify', envVar: 'NOTIFY_URL', devUrl: 'http://localhost:4015' },
  { prefix: '/api/academy', module: 'academy', envVar: 'ACADEMY_URL', devUrl: 'http://localhost:4016' },
  { prefix: '/api/mining', module: 'mining-pool', envVar: 'MINING_POOL_URL', devUrl: 'http://localhost:4023' },
  { prefix: '/api/support', module: 'support', envVar: 'SUPPORT_URL', devUrl: 'http://localhost:4017' },
  { prefix: '/api/market', module: 'market', envVar: 'MARKET_URL', devUrl: 'http://localhost:4018' },
  { prefix: '/api/execution', module: 'execution', envVar: 'EXECUTION_URL', devUrl: 'http://localhost:4019' },
  { prefix: '/api/tax', module: 'tax', envVar: 'TAX_URL', devUrl: 'http://localhost:4020' },
  { prefix: '/api/quant', module: 'quant', envVar: 'QUANT_URL', devUrl: 'http://localhost:4021' },
  { prefix: '/api/campaigns', module: 'campaigns', envVar: 'CAMPAIGNS_URL', devUrl: 'http://localhost:4024' },
  { prefix: '/api/ops', module: 'core-ops', envVar: 'OPS_URL', devUrl: 'http://localhost:4022' },
] as const;

export const ENFORCEABLE_MODULES: ReadonlySet<ModuleId> = new Set(UPSTREAMS.map((u) => u.module));

export const OUTSIDE_THE_DOOR: Readonly<Record<string, string>> = {
  ws: 'svc-ws is reached directly by the browser on its own port, not through this edge (SOCKET §13 socket.ws-behind-the-edge)',

  ledger: 'the money plane is halted with POST /admin/ledger/freeze (durable, attributed, admin:treasury) — not with a module flag',

  matching:
    'svc-matching is not in the catch-all proxy. Operators reach named controls through /admin/trade-ops/matching and /admin/trade-ops/surveillance. Halt `trade` to stop new order risk at this door',
};

export const MATCHING_OPERATOR_EDGE_PATHS = {
  halt: '/admin/trade-ops/matching/markets/:marketId/halt',
  resume: '/admin/trade-ops/matching/markets/:marketId/resume',
  reduceOnlyOn: '/admin/trade-ops/matching/markets/:marketId/reduce-only',
  reduceOnlyOff: '/admin/trade-ops/matching/markets/:marketId/reduce-only/off',
  postOnlyOn: '/admin/trade-ops/matching/markets/:marketId/post-only',
  postOnlyOff: '/admin/trade-ops/matching/markets/:marketId/post-only/off',
  delist: '/admin/trade-ops/matching/markets/:marketId/delist',
  haltAll: '/admin/trade-ops/matching/halt-all',
  resumeAll: '/admin/trade-ops/matching/resume-all',
  health: '/admin/trade-ops/matching/health',
  surveillanceCases: '/admin/trade-ops/surveillance/cases',
} as const;

export interface Resolved {
  readonly upstream: Upstream;
  readonly path: string;
}

export function resolve(pathname: string): Resolved | null {
  const candidates = [...UPSTREAMS].sort((a, b) => b.prefix.length - a.prefix.length);

  for (const upstream of candidates) {
    if (pathname === upstream.prefix || pathname.startsWith(`${upstream.prefix}/`)) {
      if (upstream.preservePath) {
        return { upstream, path: pathname };
      }
      const rest = pathname.slice(upstream.prefix.length);
      return { upstream, path: rest === '' ? '/' : rest };
    }
  }
  return null;
}

const SERVICE_ONLY_TRPC_PROCEDURES: Readonly<Partial<Record<ModuleId, ReadonlySet<string>>>> = {
  protocol: new Set(['embeddedwallet.spend', 'embeddedwallet.outcome', 'venuewallet.check', 'venuewallet.screen']),
};

export function isS2sPath(path: string, module?: ModuleId): boolean {
  const segments = decodedPathSegments(path);
  if (segments === null) return true;
  const first = normalizeSegment(segments[0] ?? '');
  if (first === 'internal' || isTestDoorName(first)) return true;
  const second = segments[1];
  if (first === 'trpc' && second !== undefined) {
    const restricted: ReadonlySet<string>[] = [];
    if (module !== undefined) {
      const forModule = SERVICE_ONLY_TRPC_PROCEDURES[module];
      if (forModule !== undefined) restricted.push(forModule);
    } else {
      for (const set of Object.values(SERVICE_ONLY_TRPC_PROCEDURES)) {
        if (set !== undefined) restricted.push(set);
      }
    }
    if (restricted.length > 0) {
      for (const proc of second.split(',')) {
        const name = normalizeSegment(proc);
        if (restricted.some((set) => set.has(name))) return true;
      }
    }
  }
  return false;
}

function isTestDoorName(name: string): boolean {
  return name === 'test' || name.startsWith('test-') || name.startsWith('test_');
}

function normalizeSegment(segment: string): string {
  const [beforeParam = ''] = segment.split(';');
  return beforeParam
    .normalize('NFKC')
    .toLowerCase()
    .replace(/^[\s.]+|[\s.]+$/g, '');
}

function decodedPathSegments(path: string): string[] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  return decoded.split(/[\\/]+/).filter((segment) => segment.length > 0);
}

export const UPSTREAM_ENFORCED_ENVS = ['staging', 'prod'] as const;

export function upstreamOff(upstream: Upstream, envLookup: (name: string) => string | undefined): boolean {
  const raw = envLookup('EDGE_UPSTREAMS_OFF') ?? '';
  return raw.split(',').some((name) => name.trim() === upstream.envVar);
}

export function isUpstreamConfigured(upstream: Upstream, envLookup: (name: string) => string | undefined): boolean {
  if (upstreamOff(upstream, envLookup)) return false;
  const raw = envLookup(upstream.envVar);
  return typeof raw === 'string' && raw.trim().length > 0;
}

export function resolveUpstreamBase(
  upstream: Upstream,
  envLookup: (name: string) => string | undefined,
  appEnv: string,
): { readonly base: string } | { readonly unwired: true } {
  if (upstreamOff(upstream, envLookup)) return { unwired: true };
  const raw = envLookup(upstream.envVar);
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return { base: raw.replace(/\/$/, '') };
  }
  if ((UPSTREAM_ENFORCED_ENVS as readonly string[]).includes(appEnv)) {
    return { unwired: true };
  }
  return { base: upstream.devUrl.replace(/\/$/, '') };
}

export interface ReadyRoute {
  readonly prefix: string;
  readonly module: ModuleId;
  readonly configured: boolean;
}

export function readyRoutes(envLookup: (name: string) => string | undefined): readonly ReadyRoute[] {
  return UPSTREAMS.map((u) => ({
    prefix: u.prefix,
    module: u.module,
    configured: isUpstreamConfigured(u, envLookup),
  }));
}
