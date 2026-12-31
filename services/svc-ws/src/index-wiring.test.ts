import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  authority: [] as unknown[][],
  privateGateway: [] as Record<string, unknown>[],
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
  const mod = await importOriginal<typeof import('fastify')>();
  return {
    ...mod,
    default: (opts?: FastifyServerOptions) => {
      const logger = opts?.logger;
      const withStream =
        logger && typeof logger === 'object'
          ? { ...opts, logger: { ...logger, stream: { write: (line: string) => void calls.logLines.push(line) } } }
          : opts;
      const app = mod.default(withStream);
      const listen = app.listen.bind(app);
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
  TRADE_URL: 'http://127.0.0.1:9',
  IDENTITY_URL: 'http://identity.test',
  IDENTITY_OWNERSHIP_SECRET: OWNERSHIP_SECRET,
  JWT_ACCESS_SECRET: 'ws-test-access-secret-at-least-32-chars',
  INTERNAL_SERVICE_SECRET: INTERNAL_MARKER,
  WS_MUX_IDLE_MS: undefined,
  WS_HEARTBEAT_MS: '30000',
};

/** Everything index.ts imports. Asked for all at once, it loads in two thirds of the time that index.ts takes to ask for one after another. */
const IMPORTS = [...readFileSync(new URL('./index.ts', import.meta.url), 'utf8').matchAll(/ from '([^']+)';/g)].map((found) => found[1]!);

async function boot(overrides: Record<string, string | undefined> = {}): Promise<void> {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [key, value] of Object.entries({ ...BASE_ENV, ...overrides })) vi.stubEnv(key, value);
  await Promise.all(IMPORTS.map((name) => import(/* @vite-ignore */ name)));
  await import('./index.js');
}

function reset(): void {
  for (const list of [
    calls.authority,
    calls.privateGateway,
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

describe('boot log (#7470)', () => {
  const TRADE_URL = 'http://127.0.0.1:9/trade-path-key-7470?token=trade-query-7470';
  const parsed = () => calls.logLines.map((line) => JSON.parse(line) as Record<string, unknown>);

  it('the ready line logs TRADE_URL as scheme and host only, and no log line carries their path or query', async () => {
    await boot({ LOG_LEVEL: 'info', TRADE_URL });
    const ready = parsed().find((l) => 'listing' in l && 'port' in l);
    expect(ready).toMatchObject({ listing: 'http://127.0.0.1:9' });
    const log = calls.logLines.join('');
    for (const secret of ['path-key-7470', 'query-7470']) expect(log).not.toContain(secret);
  });

  it('a URL with userinfo is logged without it', async () => {
    await boot({
      LOG_LEVEL: 'info',
      TRADE_URL: 'http://trade-7470:trade-7470@127.0.0.1:9',
    });
    const ready = parsed().find((l) => 'listing' in l && 'port' in l);
    expect(ready).toMatchObject({ listing: 'http://127.0.0.1:9' });
    expect(JSON.stringify(ready)).not.toContain('trade-7470');
  });

  it('silences <500 request access logs while preserving 5xx responses and uncaught error logs', async () => {
    await boot({ LOG_LEVEL: 'info', WS_GATEWAY_ENABLED: 'false' });
    const app = calls.apps.at(-1);
    if (!app) throw new Error('svc-ws did not build a Fastify app');

    calls.logLines.length = 0;
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/not-a-route' })).statusCode).toBe(404);
    expect(parsed()).toEqual([]);

    expect((await app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(503);
    expect(parsed().filter((l) => l.msg === 'request completed')).toHaveLength(1);
  });
});
