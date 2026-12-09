/**
 * svc-pay's real entry, `index.ts`, booted in this process against a migrated throwaway database. Nothing is stood in:
 * the modules named in `vi.mock` below are the real ones, each export wrapped so the test can see what the boot built
 * and what it handed to whom. The ledger, the bus and identity are absent (dead addresses), as on a stack where they
 * have not come up yet. The doors are asked over `app.inject`, the logs read from the boot's own logger.
 */
import { createServer } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  encodeForwardedPrincipal,
  encodePrincipal,
  generateEdgePrincipalKeyPair,
  serviceAuthHeadersForBody,
  signPrincipalHeader,
  signPrincipalHeaderEd25519,
} from '@intafaced/contracts';
import { bootDatabase, bootEnv, BOOT_INTERNAL_SECRET, BOOT_SECRET, type BootDatabase } from './boot.testkit.js';
import { loadHaltAutoTripConfig } from './halts/config.js';

const seen = vi.hoisted(() => {
  /** `at` is the order the call began in, across every wrapped export, so the test can say which came first. */
  type Call = { args: unknown[]; result: unknown; at: number };
  const calls = new Map<string, Call[]>();
  let clock = 0;
  const log = (name: string, call: Call) => {
    const list = calls.get(name) ?? [];
    list.push(call);
    calls.set(name, list);
  };
  /** The module with the named exports wrapped: a class records each construction, a function each call. */
  const wrap = (mod: Record<string, unknown>, names: readonly string[]) => {
    const out: Record<string, unknown> = { ...mod };
    for (const name of names) {
      const original = mod[name] as ((...args: unknown[]) => unknown) & (new (...args: unknown[]) => object);
      if (typeof original !== 'function') throw new Error(`${name} is not exported as a function or class`);
      if (/^class\b/.test(Function.prototype.toString.call(original))) {
        const wrapped = class extends original {
          constructor(...args: unknown[]) {
            const at = clock++;
            super(...args);
            log(name, { args, result: this, at });
          }
        };
        Object.defineProperty(wrapped, 'name', { value: original.name });
        out[name] = wrapped;
      } else {
        out[name] = function (this: unknown, ...args: unknown[]) {
          const at = clock++;
          const result = original.apply(this, args);
          log(name, { args, result, at });
          return result;
        };
      }
    }
    return out;
  };
  const state: { app: FastifyInstance | null } = { app: null };
  const logs: Array<Record<string, unknown>> = [];
  const w = (names: readonly string[]) => async (original: () => Promise<unknown>) =>
    wrap((await original()) as Record<string, unknown>, names);
  return { calls, w, state, logs, of: (name: string): Call[] => calls.get(name) ?? [] };
});

vi.mock('fastify', async (original) => {
  const mod = (await original()) as { default: (...args: unknown[]) => FastifyInstance };
  // The boot's logger writes into `seen.logs` as well as nowhere else: every line it logs is kept, parsed.
  const fastify = (options: { logger?: Record<string, unknown> } = {}, ...rest: unknown[]) => {
    const logger = options.logger
      ? { ...options.logger, stream: { write: (line: string) => void seen.logs.push(JSON.parse(line)) } }
      : options.logger;
    const app = mod.default({ ...options, logger }, ...rest);
    seen.state.app ??= app;
    return app;
  };
  return { ...mod, default: Object.assign(fastify, mod.default) };
});
vi.mock('./rails/broadcast-store.js', seen.w(['PostgresBroadcastStore', 'MemoryBroadcastStore']));
vi.mock('./rails/deposit-address-store.js', seen.w(['PostgresDepositAddressStore', 'MemoryDepositAddressStore']));
vi.mock('./rails/chain-port.js', seen.w(['MemoryChain']));
vi.mock('./rails/posture.js', seen.w(['defaultChainFor']));
vi.mock('./rails/chain-watcher.js', seen.w(['CryptoChainWatcher', 'PostgresChainWatcherCursorStore', 'MemoryChainWatcherCursorStore']));
vi.mock('./affiliate-accrue.js', seen.w(['createAffiliateAccrueClient']));
vi.mock('./affiliate-payout.js', seen.w(['createAffiliatePayoutClient']));
vi.mock('./payment-service.js', seen.w(['PayService']));
vi.mock('./user-money-service.js', seen.w(['UserMoneyService']));
vi.mock('./conversion/service.js', seen.w(['ConversionService']));
vi.mock('./merchant-webhooks.js', seen.w(['MerchantWebhookService']));
vi.mock('./seams/registry.js', seen.w(['buildPayGuards']));
vi.mock('./seams/guards.js', seen.w(['composeGuards']));
vi.mock('./withdrawals/allowlist/guard.js', seen.w(['createAllowlistGuards']));
vi.mock('./withdrawals/approvals/guard.js', seen.w(['createWithdrawalApprovalGuards']));
vi.mock('./withdrawals/allowlist/service.js', seen.w(['AllowlistService']));
vi.mock('./withdrawals/approvals/service.js', seen.w(['WithdrawalApprovalService']));
vi.mock('./withdrawals/allowlist/router.js', seen.w(['createAllowlistRouter']));
vi.mock('./namespaces/index.js', seen.w(['createPayNamespaces']));
vi.mock('./halts/store.js', seen.w(['PayHaltStore']));
vi.mock('./halts/adopt-boot.js', seen.w(['retryAdoptConfig']));
vi.mock('./halts/autotrip-log.js', seen.w(['setAutoTripAccountErrorSink']));
vi.mock('./control/index.js', seen.w(['ControlService', 'teamAccessPorts']));
vi.mock('./control/mode.js', seen.w(['resolveMerchantControlsMode']));
vi.mock('./limits/identity-tier.js', seen.w(['createIdentityKycTierClient']));
vi.mock('./limits/guards.js', seen.w(['createWithdrawalLimitGuards']));
vi.mock('./merchant-team-read.js', seen.w(['teamReadFromSql']));
vi.mock('./ledger-client.js', seen.w(['createReceiptAssetPlaces']));
vi.mock('./action-approval-consume.js', seen.w(['createIdentityApprovalClient']));
vi.mock('./withdrawals/quotes/service.js', seen.w(['WithdrawalQuoteService']));
vi.mock('./metrics/index.js', seen.w(['createMetricsRuntime', 'startMetricsRefresher']));
vi.mock('./capture-reconcile.js', seen.w(['setCaptureReconcileLogger']));
vi.mock('./control/guards.js', seen.w(['setOverCapNoticeLogger']));
vi.mock('./control/over-cap-signal.js', seen.w(['onCapturedOverCap']));
vi.mock('./capture-reconcile-routes.js', seen.w(['registerCaptureReconcileRoutes']));
vi.mock('./agents/merchant-watch-metrics-routes.js', seen.w(['registerMerchantWatchMetricsRoutes']));
vi.mock('./subscriptions/index.js', seen.w(['registerSubscriptionCycleRoutes', 'SubscriptionService']));
vi.mock('@intafaced/contracts/raw-body', seen.w(['retainRawBody']));
vi.mock('./payout-reconciler.js', seen.w(['startPayoutReconciler']));
vi.mock('./router.js', seen.w(['createPayRouter']));
vi.mock('./merchant-state-router.js', seen.w(['createMerchantStateRouter']));
vi.mock('./kyb-router.js', seen.w(['createKybPspRouter']));
vi.mock('./submerchant-router.js', seen.w(['createSubMerchantRouter']));
vi.mock('./merchant-account-controls.js', seen.w(['MerchantAccountControls']));
vi.mock('./public-rest.js', seen.w(['registerPublicPayRest']));
vi.mock('./founder-authority.js', seen.w(['createFounderAuthority']));

const USER = '11111111-1111-4111-8111-111111111111';
const IDENTITY_URL = 'http://127.0.0.1:9';
const edge = generateEdgePrincipalKeyPair();

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const one = (name: string) => {
  const list = seen.of(name);
  expect(list, `${name} calls`).toHaveLength(1);
  return list[0]!;
};
const argOf = <T = Record<string, unknown>>(name: string, index = 0): T => one(name).args[index] as T;

let database: BootDatabase;
let app: FastifyInstance;
const envBefore = { ...process.env };
/** The boot's warnings, as its logger wrote them (pino level 40). */
const warnings = () => seen.logs.filter((line) => line.level === 40);
const intervals: Array<{ ms: number | undefined; run: () => void; handle: unknown }> = [];
const cleared: unknown[] = [];
let shutdown: (() => void) | undefined;

describe('svc-pay boot (index.ts)', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    database = await bootDatabase();
    const env = bootEnv(database.db.url, await freePort(), {
      PATH: undefined,
      LOG_LEVEL: 'warn',
      IDENTITY_URL,
      EDGE_PRINCIPAL_PUBLIC_KEY: edge.publicKey,
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '120',
      EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '10',
      PAY_CRYPTO_WATCHER_ENABLED: 'true',
      // Not the default (accept-both), so the test can tell the boot handed the setting on rather than leaving it out.
      INTERNAL_SERVICE_BODY_BIND: 'require',
    });
    for (const [key, value] of Object.entries(env)) process.env[key] = value;
    const setInterval = globalThis.setInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void, ms?: number) => {
      const handle = setInterval(run, ms);
      intervals.push({ ms, run, handle });
      return handle;
    }) as typeof globalThis.setInterval);
    const clearInterval = globalThis.clearInterval;
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(((handle: Parameters<typeof clearInterval>[0]) => {
      cleared.push(handle);
      clearInterval(handle);
    }) as typeof globalThis.clearInterval);
    const before = new Set(process.listeners('SIGTERM'));
    await import('./index.js');
    app = seen.state.app!;
    shutdown = process.listeners('SIGTERM').find((listener) => !before.has(listener)) as (() => void) | undefined;
  }, 240_000);

  afterAll(async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    try {
      if (shutdown) {
        process.removeListener('SIGTERM', shutdown);
        shutdown();
        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0), { timeout: 20_000 });
      }
    } finally {
      exit.mockRestore();
      for (const { handle } of intervals) clearTimeout(handle as NodeJS.Timeout);
      vi.restoreAllMocks();
      for (const key of Object.keys(process.env)) if (!(key in envBefore)) delete process.env[key];
      Object.assign(process.env, envBefore);
      await database?.stop();
    }
  }, 60_000);

  const principal = () =>
    ({
      sub: USER,
      userId: USER,
      sid: '55555555-5555-4555-8555-555555555555',
      scopes: ['pay:read'],
      tier: 'basic',
      mfa: false,
      expiresAt: new Date(Date.now() + 600_000),
    }) as Parameters<typeof encodeForwardedPrincipal>[0];
  const edgeSigned = () => {
    const raw = encodeForwardedPrincipal(principal(), 60);
    return {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeaderEd25519(raw, edge.privateKey, 'DE'),
      'x-intafaced-region': 'DE',
    };
  };
  const foreignSigned = () => {
    const raw = encodeForwardedPrincipal(principal(), 60);
    return {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeaderEd25519(raw, generateEdgePrincipalKeyPair().privateKey, 'DE'),
      'x-intafaced-region': 'DE',
    };
  };
  const secretSigned = () => {
    const raw = encodePrincipal(principal());
    return {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, BOOT_SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    };
  };
  const service = (body: string) => ({
    'content-type': 'application/json',
    ...serviceAuthHeadersForBody('svc-cron', BOOT_INTERNAL_SECRET, body),
  });
  const procedures = () => Object.keys((one('createPayNamespaces').result as { _def: { procedures: object } })._def.procedures);

  describe('composition', () => {
    it('src/index.ts still composes the routers this fixture mirrors, with the one live founder authority', async () => {
      const sql = argOf('PayService', 0);
      const pay = one('PayService').result;
      const rails = one('PayService').args[2];
      const userMoney = one('UserMoneyService').result;
      const founderAuthority = one('createFounderAuthority').result;
      const router = one('createPayRouter').args;
      expect(router.slice(0, 3)).toEqual([pay, rails, userMoney]);
      const subMerchants = router[3];
      expect(seen.of('createMerchantStateRouter')).toHaveLength(1);
      expect(seen.of('createKybPspRouter')).toHaveLength(1);
      expect(one('createSubMerchantRouter').args).toEqual([subMerchants, pay, sql]);
      expect(one('MerchantAccountControls').args.slice(0, 2)).toEqual([sql, founderAuthority]);
      expect(one('createMetricsRuntime').args[0]).toEqual({ sql, pay, trees: subMerchants, rails });
      expect(one('createMetricsRuntime').args[1]).toHaveProperty('settlementAssets');
      expect(one('registerPublicPayRest').args[0]).toBe(app);
      const haltStore = one('PayHaltStore');
      expect(haltStore.args[0]).toBe(sql);
      expect(haltStore.args[1]).toEqual(loadHaltAutoTripConfig(process.env));
      expect(haltStore.args[2]).toBe(rails);
      const ns = argOf('createPayNamespaces');
      expect(ns).toMatchObject({
        founderAuthority,
        metrics: one('createMetricsRuntime').result,
        registries: { sql },
        sql,
        payHalts: { store: haltStore.result, merchants: pay, team: expect.anything() },
        treasury: { sql },
        control: one('ControlService').result,
      });
      // The approvals are the identity approval client, the same one the pay router consumes.
      const approvals = one('createIdentityApprovalClient');
      // Third: the service's S2S key; this boot sets no S2S mode, so the call stays on the shared secret alone.
      expect(approvals.args).toEqual([IDENTITY_URL, BOOT_INTERNAL_SECRET, undefined]);
      expect(ns.registries).toEqual({ sql, approvals: approvals.result });
      expect(router[5]).toBe(approvals.result);
      // Receipt places come from the ledger's published asset registry.
      const places = one('createReceiptAssetPlaces');
      expect(places.args.slice(0, 2)).toEqual([process.env.LEDGER_URL, BOOT_INTERNAL_SECRET]);
      expect(ns.receiptPlaces).toBe(places.result);
      // The halt team read and the router's team read are the team read on the service database.
      const teamReads = seen.of('teamReadFromSql');
      expect(teamReads.length).toBeGreaterThanOrEqual(2);
      for (const call of teamReads) expect(call.args).toEqual([sql]);
      expect(teamReads.map((c) => c.result)).toContain((ns.payHalts as { team: unknown }).team);
      expect(teamReads.map((c) => c.result)).toContain(router[6]);
      // The control service gets the service database and the team access ports on it.
      const ports = one('teamAccessPorts');
      expect(ports.args).toEqual([sql]);
      expect(one('ControlService').args).toEqual([sql, ports.result]);
      // The pay router's last three: the withdrawal quotes, the direct withdrawal door and the merchant terms.
      // index.ts builds one on the service database; the quotes router builds its own, with a clock.
      const quotes = seen.of('WithdrawalQuoteService').filter((c) => c.result === router[10]);
      expect(quotes).toHaveLength(1);
      expect(quotes[0]!.args).toEqual([{ sql }]);
      expect(router[11]).toEqual(expect.objectContaining({ assertDirectAllowed: expect.any(Function) }));
      const { readMerchantTerms } = await import('./merchant-portal/terms.js');
      expect(router[12]).toEqual(readMerchantTerms(process.env));
      expect(router).toHaveLength(13);
      expect(one('ControlService').args[0]).toBe(sql);
      expect(one('startMetricsRefresher').args[0]).toBe((one('createMetricsRuntime').result as { projector: unknown }).projector);
      expect(seen.of('retryAdoptConfig')).toHaveLength(1);
      // What it retries is the halt store's own config adoption.
      const adopt = vi.spyOn(haltStore.result as { adoptConfig: () => Promise<unknown> }, 'adoptConfig').mockResolvedValue(undefined);
      try {
        void (one('retryAdoptConfig').args[0] as () => Promise<unknown>)();
        expect(adopt).toHaveBeenCalledTimes(1);
      } finally {
        adopt.mockRestore();
      }
      expect(seen.of('setAutoTripAccountErrorSink')).toHaveLength(1);
    });
  });

  describe('logs and timers', () => {
    it('drains merchant webhooks 25 at a time and says once that no retry policy is set', async () => {
      const webhooks = one('MerchantWebhookService').result as { processDue: (limit: number) => Promise<{ paused?: string }> };
      const due = vi.spyOn(webhooks, 'processDue');
      try {
        const drain = intervals.find((i) => i.ms === 15_000);
        expect(drain).toBeDefined();
        // One tick at a time: a tick skips while a pass runs (webhook-drain-door.ts), so the second waits for the first.
        drain!.run();
        await vi.waitFor(() => expect(due.mock.calls.length).toBeGreaterThanOrEqual(1));
        await due.mock.results[0]!.value;
        drain!.run();
        await vi.waitFor(() => expect(due.mock.calls.length).toBeGreaterThanOrEqual(2));
        expect(due.mock.calls.every((call) => call.length === 1 && call[0] === 25)).toBe(true);
        await vi.waitFor(() =>
          expect(warnings().filter((w) => w.msg === 'merchant webhooks: no retry policy set, nothing is sent')).toHaveLength(1),
        );
      } finally {
        due.mockRestore();
      }
    });
  });
});
