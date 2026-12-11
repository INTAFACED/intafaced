import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROMETHEUS_CONTENT_TYPE, REQUESTS_TOTAL, REQUEST_DURATION_SECONDS, parseExposition } from '@intafaced/telemetry';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRYPOINT = join(HERE, 'index.ts');

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

interface Booted {
  child: ChildProcess;
  base: string;
}

async function waitForBoot(proc: ChildProcess, url: string, log: () => string): Promise<void> {
  const exited = new AbortController();
  const closed = new Promise<void>((resolve) => {
    if (proc.exitCode !== null) {
      exited.abort();
      resolve();
      return;
    }
    proc.once('close', () => {
      exited.abort();
      resolve();
    });
  });
  const deadline = Date.now() + 60_000;
  let last = '';
  while (Date.now() < deadline) {
    if (exited.signal.aborted) {
      await closed;
      throw new Error(`svc-edge exited with ${proc.exitCode ?? proc.signalCode} before listening:\n${log()}`);
    }
    try {
      const res = await fetch(`${url}/health`, {
        signal: AbortSignal.any([AbortSignal.timeout(2_000), exited.signal]),
      });
      if (res.ok) return;
      last = `status ${res.status}`;
    } catch (err) {
      if (exited.signal.aborted) continue;
      last = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`svc-edge never became reachable (${last}):\n${log()}`);
}

const isAddressInUse = (output: string): boolean => /\bEADDRINUSE\b/.test(output);

async function bootEdge(pickPort: () => Promise<number> = freePort, attempts = 5): Promise<Booted> {
  for (let attempt = 1; ; attempt++) {
    const port = await pickPort();
    const url = `http://127.0.0.1:${port}`;

    let output = '';
    const log = () => output;

    const proc = spawn(process.execPath, ['--import', 'tsx', ENTRYPOINT], {
      cwd: join(HERE, '..'),
      env: {
        ...process.env,
        APP_ENV: 'test',
        NODE_ENV: 'test',
        SERVICE_NAME: 'svc-edge',
        HTTP_HOST: '127.0.0.1',
        HTTP_PORT: String(port),
        LOG_LEVEL: 'fatal',
        OTEL_ENABLED: 'false',
        JWT_ACCESS_SECRET: 'test-only-signing-secret-at-least-32-characters-long',
        EDGE_PRINCIPAL_SECRET: 'test-only-edge-principal-secret-at-least-32-chars',
        EDGE_RATE_LIMIT_MAX: '300',
        EDGE_RATE_LIMIT_WINDOW_MS: '60000',
        EDGE_BODY_LIMIT_BYTES: '1048576',
        INTAFACED_SANCTIONS_REGIONS: 'AA:test-fixture-not-a-real-list',
        EDGE_KILL_STATE_PATH: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    proc.stdout?.on('data', (d: Buffer) => {
      output += d.toString();
    });
    proc.stderr?.on('data', (d: Buffer) => {
      output += d.toString();
    });

    try {
      await waitForBoot(proc, url, log);
      return { child: proc, base: url };
    } catch (err) {
      if (proc.exitCode === null) proc.kill();
      if (attempt >= attempts || proc.exitCode === null || !isAddressInUse(output)) throw err;
    }
  }
}

let child: ChildProcess | null = null;
let base = '';

beforeAll(async () => {
  ({ child, base } = await bootEdge());
}, 90_000);

afterAll(async () => {
  child?.kill();
  child = null;
});

describe('the deployed svc-edge serves /metrics', () => {
  it('answers 200 with the Prometheus content type from the real process', async () => {
    const res = await fetch(`${base}/metrics`);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(PROMETHEUS_CONTENT_TYPE);
  });

  it('emits both metric families through the real module-scope wiring', async () => {
    const parsed = parseExposition(await (await fetch(`${base}/metrics`)).text());

    expect(parsed.type[REQUESTS_TOTAL]).toBe('counter');
    expect(parsed.type[REQUEST_DURATION_SECONDS]).toBe('histogram');
  });

  it('labels its samples with the SERVICE_NAME the process was given', async () => {
    await fetch(`${base}/ready`);

    const parsed = parseExposition(await (await fetch(`${base}/metrics`)).text());
    const samples = parsed.samples.filter((s) => s.name === REQUESTS_TOTAL);

    expect(samples.length).toBeGreaterThan(0);
    expect(samples.every((s) => s.labels.service === 'svc-edge')).toBe(true);
  });
});

describe('the deployed /ready does not leak the halt list', () => {
  it('answers ready with routes/screening/cors and without disabledModules', async () => {
    const res = await fetch(`${base}/ready`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ready).toBe(true);
    expect(Array.isArray(body.routes)).toBe(true);
    expect(body.screening).toBeTypeOf('object');
    expect(body.cors).toBeTypeOf('object');
    expect(body.bodyLimitBytes).toBeTypeOf('number');
    expect(Object.prototype.hasOwnProperty.call(body, 'disabledModules')).toBe(false);
  });

  it('still returns 502 with edge.upstream_unavailable when an upstream is absent', async () => {
    const res = await fetch(`${base}/api/trade/trpc/orders.list`, { method: 'GET' });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('edge.upstream_unavailable');
  });

  it('returns 404 edge.no_route for an unlisted prefix', async () => {
    const res = await fetch(`${base}/api/ledger/trpc/post`, { method: 'POST' });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('edge.no_route');
  });

  it('counts a failed proxy attempt — the outage goes in the denominator', async () => {
    const proxied = await fetch(`${base}/api/trade/markets`);
    expect(proxied.status).toBe(502);

    const parsed = parseExposition(await (await fetch(`${base}/metrics`)).text());
    const trade = parsed.samples.find((s) => s.name === REQUESTS_TOTAL && s.labels.module === 'trade');

    expect(trade).toBeDefined();
    expect(trade?.labels.status).toBe('5xx');
    expect(trade?.labels.outcome).toBe('anonymous');

    const count = parsed.samples.find((s) => s.name === `${REQUEST_DURATION_SECONDS}_count` && s.labels.module === 'trade');
    expect(count?.value).toBeGreaterThanOrEqual(1);
  });

  it('does not expose a module label for a path it never routed', async () => {
    await fetch(`${base}/api/definitely-not-a-module/x`);

    const parsed = parseExposition(await (await fetch(`${base}/metrics`)).text());
    const modules = new Set(parsed.samples.map((s) => s.labels.module));

    expect(modules).toContain('_unrouted');
    for (const m of modules) {
      expect(m).not.toContain('definitely-not-a-module');
    }
  });
});
