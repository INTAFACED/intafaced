import type { ModuleId } from '@intafaced/config';

export interface Upstream {
  readonly prefix: string;
  readonly module: ModuleId;
  readonly envVar: string;
  /** Where it stands while its setting is blank on a developer's machine. A room has none: blank is off everywhere. */
  readonly devUrl: string | null;
  /** Stands beside the app and answers a signed-in person only: no key of a program, nobody who isn't signed in. */
  readonly room?: true;
  /** What of a room anybody may ask, by the beginning of its path there: somebody who pays by a link has no account here. The room itself knows whose is what. */
  readonly open?: `/${string}/`;
  readonly preservePath?: boolean;
}

export const UPSTREAMS: readonly Upstream[] = [
  { prefix: '/api/identity', module: 'identity', envVar: 'IDENTITY_URL', devUrl: 'http://localhost:4002' },
  { prefix: '/api/trade', module: 'trade', envVar: 'TRADE_URL', devUrl: 'http://localhost:4004' },
  { prefix: '/api/v1', module: 'trade', envVar: 'TRADE_URL', devUrl: 'http://localhost:4004', preservePath: true },
  { prefix: '/api/v1/stream/token', module: 'trade', envVar: 'IDENTITY_URL', devUrl: 'http://localhost:4002', preservePath: true },
  { prefix: '/api/agents', module: 'agents', envVar: 'AGENTS_URL', devUrl: 'http://localhost:4008' },
  { prefix: '/api/bank', module: 'bank', envVar: 'BANK_URL', devUrl: 'http://localhost:4009' },
  { prefix: '/api/p2p', module: 'p2p', envVar: 'P2P_URL', devUrl: 'http://localhost:4007' },
  { prefix: '/api/pay', module: 'pay', envVar: 'PAY_URL', devUrl: 'http://localhost:4006' },
  { prefix: '/api/protocol', module: 'protocol', envVar: 'PROTOCOL_URL', devUrl: 'http://localhost:4012' },
  { prefix: '/api/indexer', module: 'indexer', envVar: 'INDEXER_URL', devUrl: 'http://localhost:4013' },
  { prefix: '/api/notify', module: 'notify', envVar: 'NOTIFY_URL', devUrl: 'http://localhost:4015' },
  { prefix: '/api/support', module: 'support', envVar: 'SUPPORT_URL', devUrl: 'http://localhost:4017' },
  { prefix: '/api/tax', module: 'tax', envVar: 'TAX_URL', devUrl: 'http://localhost:4020' },
  { prefix: '/api/ops', module: 'core-ops', envVar: 'OPS_URL', devUrl: 'http://localhost:4022' },
  { prefix: '/api/lab', module: 'lab', envVar: 'LAB_URL', devUrl: null, room: true },
  { prefix: '/api/follow', module: 'follow', envVar: 'FOLLOW_URL', devUrl: null, room: true },
  { prefix: '/api/people-pay', module: 'personal-pay', envVar: 'PERSONAL_PAY_URL', devUrl: null, room: true },
  { prefix: '/api/get-paid', module: 'get-paid', envVar: 'GET_PAID_URL', devUrl: null, room: true, open: '/v1/open/' },
  { prefix: '/api/savings', module: 'savings', envVar: 'SAVINGS_URL', devUrl: null, room: true },
  { prefix: '/api/firm-payouts', module: 'payouts', envVar: 'PAYOUTS_URL', devUrl: null, room: true },
  { prefix: '/api/money', module: 'money', envVar: 'MONEY_URL', devUrl: null, room: true },
  { prefix: '/api/onchain', module: 'onchain-desk', envVar: 'ONCHAIN_DESK_URL', devUrl: null, room: true },
] as const;

export const ENFORCEABLE_MODULES: ReadonlySet<ModuleId> = new Set(UPSTREAMS.map((u) => u.module));

export const OUTSIDE_THE_DOOR: Readonly<Record<string, string>> = {
  ws: 'svc-ws is reached directly by the browser on its own port, not through this edge (SOCKET §13 socket.ws-behind-the-edge)',

  ledger: 'the money plane is halted with POST /admin/ledger/freeze (durable, attributed, admin:treasury) — not with a module flag',
};

export interface Resolved {
  readonly upstream: Upstream;
  readonly path: string;
}

/** Whether somebody who isn't signed in may ask this. Everything of a room is closed to them but what its line above opens. */
export const opensToAnybody = ({ upstream, path }: Resolved): boolean =>
  !upstream.room || (upstream.open !== undefined && path.startsWith(upstream.open));

const SORTED_UPSTREAMS: readonly Upstream[] = [...UPSTREAMS].sort((a, b) => b.prefix.length - a.prefix.length);

export function resolve(pathname: string): Resolved | null {
  for (const upstream of SORTED_UPSTREAMS) {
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
  if (upstream.devUrl === null || (UPSTREAM_ENFORCED_ENVS as readonly string[]).includes(appEnv)) {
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
