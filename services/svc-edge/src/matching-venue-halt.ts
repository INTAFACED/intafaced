import type { FastifyInstance } from 'fastify';
import {
  ALWAYS_ALLOWED_PROCEDURES,
  ALWAYS_ALLOWED_REST,
  MODULE_BY_PREFIX,
  procedureLeaf,
  proceduresOf,
  resolvedPathname,
} from './kill-switch.js';
import { userCopy } from './user-copy.js';

export class MatchingVenueHaltError extends Error {
  constructor(
    message: string,
    readonly code: 'edge.venue_halted' | 'edge.venue_halt_unavailable',
  ) {
    super(message);
    this.name = 'MatchingVenueHaltError';
  }
}

export function optionalVenueHalted(body: unknown): boolean | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  const raw = rec.venueHalted ?? rec.halted;
  if (typeof raw !== 'boolean') return undefined;
  return raw;
}

export function venueIsHalted(halted: boolean | null | undefined): boolean {
  return halted === true;
}

export function assertMatchingHaltSource(halted: boolean | null | undefined): void {
  if (halted === true) {
    throw new MatchingVenueHaltError('all markets are halted — new submits are refused', 'edge.venue_halted');
  }
  if (halted === false) return;
  throw new MatchingVenueHaltError('matching halt-all status is missing', 'edge.venue_halt_unavailable');
}

export function readMatchingUrl(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed.replace(/\/+$/, '');
}

export function isNewOrderTraffic(pathname: string, method: string): boolean {
  const prefixes = [...MODULE_BY_PREFIX.entries()].filter(([, module]) => module === 'trade').map(([prefix]) => prefix);
  const prefix = prefixes.sort((a, b) => b.length - a.length).find((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!prefix) return false;

  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return false;

  const procedures = proceduresOf(pathname);
  if (procedures !== null && procedures.length > 0 && procedures.every((p) => ALWAYS_ALLOWED_PROCEDURES.includes(procedureLeaf(p)))) {
    return false;
  }

  const path = pathname.split('?')[0] ?? pathname;
  if (ALWAYS_ALLOWED_REST.some((r) => r.method === verb && r.pattern.test(path))) return false;

  return true;
}

export interface LoadMatchingVenueHaltOptions {
  readonly matchingUrl: string;
  readonly fetch?: typeof globalThis.fetch;
}

export async function assertMatchingVenueNotHaltAll(options: LoadMatchingVenueHaltOptions): Promise<void> {
  const base = readMatchingUrl(options.matchingUrl);
  if (!base) {
    throw new MatchingVenueHaltError('matching halt-all source is missing', 'edge.venue_halt_unavailable');
  }
  const fetchFn = options.fetch ?? globalThis.fetch;
  let response: Response;
  try {
    response = await fetchFn(`${base}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new MatchingVenueHaltError('matching halt-all source is missing', 'edge.venue_halt_unavailable');
  }
  if (!response.ok) {
    throw new MatchingVenueHaltError('matching halt-all source is missing', 'edge.venue_halt_unavailable');
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new MatchingVenueHaltError('matching halt-all source is missing', 'edge.venue_halt_unavailable');
  }
  assertMatchingHaltSource(optionalVenueHalted(body));
}

export interface MatchingVenueHaltGuardOptions {
  readonly matchingUrl?: string | null;
  readonly fetch?: typeof globalThis.fetch;
}

export function registerMatchingVenueHaltGuard(app: FastifyInstance, options: MatchingVenueHaltGuardOptions = {}): void {
  const matchingUrl = readMatchingUrl(options.matchingUrl);
  app.addHook('onRequest', async (req, reply) => {
    const pathname = resolvedPathname(req.url);
    if (pathname === null) return;
    if (!isNewOrderTraffic(pathname, req.method)) return;
    if (!matchingUrl) return;

    try {
      await assertMatchingVenueNotHaltAll({ matchingUrl, fetch: options.fetch });
    } catch (err) {
      const code = err instanceof MatchingVenueHaltError ? err.code : 'edge.venue_halt_unavailable';
      req.log.warn({ path: pathname, code }, 'edge: refused — matching venue halt-all');
      return reply
        .code(503)
        .header('retry-after', '30')
        .send({
          error: userCopy(code),
          code,
        });
    }
  });
}
