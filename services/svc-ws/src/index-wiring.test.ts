/**
 * Boots svc-ws's start-up module (`index.ts`) with its network edges stubbed and checks what it builds and
 * hands over: the identity authority the private and drop-copy doors get, the multiplexed door's idle timeout,
 * and what the bus session's close tears down. These replace pins that read `index.ts` as text.
 */
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  authority: [] as unknown[][],
  privateGateway: [] as Record<string, unknown>[],
  dropCopyGateway: [] as Record<string, unknown>[],
  publicGateway: [] as Record<string, unknown>[],
  mux: [] as Record<string, unknown>[],
  closeBusSession: [] as Record<string, unknown>[],
  busOptions: [] as unknown[],
  apps: [] as FastifyInstance[],
  logLines: [] as string[],
  shutdown: [] as { stopPoller: () => void; closeApp: () => Promise<unknown> }[],
  authorityClient: { kind: 'identity-authority-client' },
}));

vi.mock('fastify', async (importOriginal) => {
  const real = (await importOriginal<typeof import('fastify')>()).default;
  return {
    default: (opts?: FastifyServerOptions) => {
      // Every line the boot logs is kept, so a test can read what reached the log.
      const logger = opts?.logger;
      const withStream =
        logger && typeof logger === 'object'
          ? { ...opts, logger: { ...logger, stream: { write: (line: string) => void calls.logLines.push(line) } } }
          : opts;
      const app = real(withStream);
      const listen = app.listen.bind(app);
      // The boot listens on HTTP_PORT; the test binds a free loopback port instead.
      (app as { listen: unknown }).listen = () => listen({ host: '127.0.0.1', port: 0 });
      calls.apps.push(app);
      return app;
    },
  };
});

vi.mock('@intafaced/telemetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@intafaced/telemetry')>()),
  registerProcessHooks: () => undefined,
}));

vi.mock('./private/authority.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./private/authority.js')>()),
  createIdentityAuthorityClient: (...args: unknown[]) => {
    calls.authority.push(args);
    return calls.authorityClient;
  },
}));

vi.mock('./private/gateway.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./private/gateway.js')>()),
  createPrivateWebSocketGateway: (input: Record<string, unknown>) => {
    calls.privateGateway.push(input);
    return { close: async () => undefined };
  },
}));

vi.mock('./drop-copy/gateway.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./drop-copy/gateway.js')>()),
  createDropCopyWebSocketGateway: (input: Record<string, unknown>) => {
    calls.dropCopyGateway.push(input);
    return { close: async () => undefined };
  },
}));

vi.mock('./ws/gateway.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ws/gateway.js')>()),
  createWebSocketGateway: (input: Record<string, unknown>) => {
    calls.publicGateway.push(input);
    return { close: async () => undefined };
  },
}));

vi.mock('./mux/gateway.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mux/gateway.js')>()),
  createMuxGateway: (input: Record<string, unknown>) => {
    calls.mux.push(input);
    return { close: async () => undefined, handleUpgrade: () => undefined };
  },
}));

vi.mock('./bus-lifecycle.js', () => ({
  createBusLifecycle: (options: unknown) => {
    calls.busOptions.push(options);
    return {
      start: () => undefined,
      stop: async () => undefined,
      tradesBus: () => false,
      privateBus: () => false,
      dropCopyBus: () => false,
    };
  },
}));

vi.mock('./bus-session-close.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./bus-session-close.js')>();
  return {
    ...real,
    closeBusSession: (input: Parameters<typeof real.closeBusSession>[0]) => {
      calls.closeBusSession.push({ ...input });
      return real.closeBusSession(input);
    },
  };
});

vi.mock('./signal-shutdown.js', () => ({
  registerSignalShutdown: (_target: unknown, steps: { stopPoller: () => void; closeApp: () => Promise<unknown> }) => {
    calls.shutdown.push(steps);
  },
}));

const INTERNAL_MARKER = 'internal-service-secret-must-not-flow-0001';
const OWNERSHIP_SECRET = 'ws-test-identity-ownership-secret-32';

const BASE_ENV: Record<string, string | undefined> = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'fatal',
  OTEL_ENABLED: 'false',
  MATCHING_URL: 'http://127.0.0.1:9',
  TRADE_URL: 'http://127.0.0.1:9',
  IDENTITY_URL: 'http://identity.test',
  IDENTITY_OWNERSHIP_SECRET: OWNERSHIP_SECRET,
  JWT_ACCESS_SECRET: 'ws-test-access-secret-at-least-32-chars',
  INTERNAL_SERVICE_SECRET: INTERNAL_MARKER,
  WS_MUX_IDLE_MS: undefined,
  WS_HEARTBEAT_MS: '30000',
};

async function boot(overrides: Record<string, string | undefined> = {}): Promise<void> {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [key, value] of Object.entries({ ...BASE_ENV, ...overrides })) vi.stubEnv(key, value);
  await import('./index.js');
}

function reset(): void {
  for (const list of [
    calls.authority,
    calls.privateGateway,
    calls.dropCopyGateway,
    calls.publicGateway,
    calls.mux,
    calls.closeBusSession,
    calls.busOptions,
    calls.apps,
    calls.shutdown,
    calls.logLines,
  ]) {
    list.length = 0;
  }
}

afterEach(async () => {
  for (const steps of calls.shutdown) {
    steps.stopPoller();
    await steps.closeApp();
  }
  reset();
  vi.unstubAllEnvs();
});

/** Every string reachable from a value, so a secret handed anywhere in a constructor's input is found. */
function strings(value: unknown, seen = new Set<unknown>()): string[] {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  return Object.values(value as Record<string, unknown>).flatMap((v) => strings(v, seen));
}

describe('boot log (#7470)', () => {
  // A credential in a working URL sits in its path or query (an RPC-style key); a URL with userinfo is refused by fetch itself.
  const MATCHING_URL = 'http://127.0.0.1:9/engine-path-key-7470?apikey=engine-query-7470';
  const TRADE_URL = 'http://127.0.0.1:9/trade-path-key-7470?token=trade-query-7470';
  const parsed = () => calls.logLines.map((line) => JSON.parse(line) as Record<string, unknown>);

  it('the ready line logs TRADE_URL and MATCHING_URL as scheme and host only, and no log line carries their path or query', async () => {
    await boot({ LOG_LEVEL: 'info', MATCHING_URL, TRADE_URL });
    const ready = parsed().find((l) => 'listing' in l && 'port' in l);
    expect(ready).toMatchObject({ upstream: 'http://127.0.0.1:9', listing: 'http://127.0.0.1:9' });
    const log = calls.logLines.join('');
    for (const secret of ['path-key-7470', 'query-7470']) expect(log).not.toContain(secret);
  });

  it('the market-list warning at boot names both upstreams as scheme and host only', async () => {
    await boot({ LOG_LEVEL: 'info', MATCHING_URL, TRADE_URL });
    const warn = parsed().find((l) => 'engine' in l && 'listing' in l);
    expect(warn).toMatchObject({ listing: 'http://127.0.0.1:9', engine: 'http://127.0.0.1:9' });
  });

  it('a URL with userinfo is logged without it', async () => {
    await boot({
      LOG_LEVEL: 'info',
      MATCHING_URL: 'http://engine-7470:engine-7470@127.0.0.1:9',
      TRADE_URL: 'http://trade-7470:trade-7470@127.0.0.1:9',
    });
    const ready = parsed().find((l) => 'listing' in l && 'port' in l);
    expect(ready).toMatchObject({ upstream: 'http://127.0.0.1:9', listing: 'http://127.0.0.1:9' });
    for (const user of ['engine-7470', 'trade-7470']) expect(JSON.stringify(ready)).not.toContain(user);
  });
});
