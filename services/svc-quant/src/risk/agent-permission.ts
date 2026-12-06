import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import { EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER } from '@intafaced/contracts/edge';
import { TRADE_LIVE_RUNS_LIST, type LiveRunPermission } from '@intafaced/contracts/trade-live-runs-procedures';
import { QUANT_AGENT_PERMISSION_UNAVAILABLE, QuantError } from '../errors.js';

/**
 * Whether the person's wallet has signed the venue's agent permission for one strategy version on its sub-account, and
 * the venue lists it (J-algo-dev-06 #5). svc-trade holds that fact (its live runs, `permission: 'active'`); svc-quant asks
 * it as the person, through svc-trade's record `TRADE_LIVE_RUNS_LIST`, passing the person's own edge-signed principal on
 * byte for byte, so svc-trade answers only that person's runs. svc-quant keeps no copy: it reads per switch press.
 *
 * Unwired (TRADE_URL unset), down, a refusal or an answer outside the record all refuse
 * `quant.agent_permission_unavailable`: a permission that can't be read is never read as signed.
 */
export interface AgentPermissionRead {
  /** The active permission for this strategy version, or null when the wallet has signed none the venue lists. */
  activeFor(forwarded: Readonly<Record<string, string>>, strategyId: string, version: number): Promise<LiveRunPermission | null>;
}

const READ_MS = 3_000;

const unavailable = (why: string) =>
  new QuantError(
    QUANT_AGENT_PERMISSION_UNAVAILABLE,
    `the trading switch stays off — svc-trade ${why}, so the agent permission can't be read`,
  );

/** The edge principal headers of the person's own request, byte for byte; empty when the request carried none. */
export function forwardedPrincipal(headers: Readonly<Record<string, string | string[] | undefined>>): Record<string, string> {
  const one = (name: string) => {
    const v = headers[name];
    return Array.isArray(v) ? v[0] : v;
  };
  const raw = one(EDGE_PRINCIPAL_HEADER);
  const sig = one(EDGE_SIGNATURE_HEADER);
  if (!raw || !sig) return {};
  return { [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: sig, 'x-intafaced-region': one('x-intafaced-region') ?? 'XX' };
}

/** The person's own headers as index.ts put them on the tRPC context (`QuantContext.forwarded`); empty when absent. */
export function forwardedOfContext(ctx: object): Record<string, string> {
  const value: unknown = 'forwarded' in ctx ? ctx.forwarded : undefined;
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

/** The pick: an active permission for exactly this strategy and version. Revoked or still signing is not signed. */
function activePermission(runs: readonly LiveRunPermission[], strategyId: string, version: number): LiveRunPermission | null {
  return runs.find((r) => r.strategyId === strategyId && r.strategyVersion === version && r.permission === 'active') ?? null;
}

export function tradeAgentPermissionRead(options: {
  readonly tradeUrl: string;
  readonly fetchFn?: typeof globalThis.fetch;
}): AgentPermissionRead {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const fetcher: typeof fetch = (input, init) => fetchFn(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(READ_MS) });
  return {
    async activeFor(forwarded, strategyId, version) {
      if (!forwarded[EDGE_PRINCIPAL_HEADER]) throw unavailable('can only be asked as the signed-in person');
      let reply;
      try {
        reply = await callHttpRecord(TRADE_LIVE_RUNS_LIST, {
          baseUrl: options.tradeUrl,
          input: undefined,
          sign: () => ({ ...forwarded }),
          errorOf: (_path, status) => unavailable(`refused the read (${status})`),
          fetcher,
        });
      } catch (err) {
        if (err instanceof QuantError) throw err;
        throw unavailable('did not answer within its record');
      }
      return activePermission(reply.runs, strategyId, version);
    },
  };
}

/** TRADE_URL unset: nothing to ask, so nothing is read as signed. */
export function missingAgentPermissionRead(): AgentPermissionRead {
  return {
    async activeFor() {
      throw unavailable('is not wired (TRADE_URL is unset)');
    },
  };
}

/** For tests: the active permissions by person token, as svc-trade would list them. */
export function memoryAgentPermissionRead(rows: LiveRunPermission[] = []): AgentPermissionRead & {
  readonly rows: LiveRunPermission[];
  down: boolean;
} {
  const read = {
    rows,
    down: false,
    async activeFor(_forwarded: Readonly<Record<string, string>>, strategyId: string, version: number) {
      if (read.down) throw unavailable('is down (TEST)');
      return activePermission(read.rows, strategyId, version);
    },
  };
  return read;
}
