import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_TEST_FIXTURE_REFUSE_CODE } from '@intafaced/config';
import { describe, expect, it } from 'vitest';

/**
 * svc-mining-pool's direct entrypoint (`server.ts`) must refuse local-test
 * stand-ins outside explicit dev/test APP_ENV.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRYPOINT = join(HERE, 'server.ts');

const ZZ_LIST = 'ZZ:local-test-stand-in';
const REAL_LIST = 'KP:UN resolution ref,XK:counsel-reviewed ref';
const REAL_SOURCE = 'counsel-reviewed-2026-10';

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

type Outcome = { listened: boolean; exitCode: number | null; output: string };

/**
 * Loaded into the child before `server.ts`: when one of the child's own HTTP servers is bound, it says so on the IPC
 * channel with the port it holds. "Listened" is that word from the child, never a /health answer on a port this test
 * only probed free: between the probe closing and the child binding, another test's server can take the port and
 * answer (issue #14789).
 */
const REPORT_LISTENING = `data:text/javascript,${encodeURIComponent(`
import net from 'node:net';
import http from 'node:http';
process.channel?.unref();
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (this instanceof http.Server) {
    this.once('listening', () => {
      const address = this.address();
      process.send?.({ listening: typeof address === 'object' && address ? address.port : null });
    });
  }
  return listen.apply(this, args);
};
`)}`;

async function boot(extra: Record<string, string | undefined>, port?: number): Promise<Outcome> {
  const httpPort = port ?? (await freePort());
  const childEnv: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    SERVICE_NAME: 'svc-mining-pool',
    HTTP_HOST: '127.0.0.1',
    HTTP_PORT: String(httpPort),
    LOG_LEVEL: 'fatal',
    OTEL_ENABLED: 'false',
    EDGE_PRINCIPAL_SECRET: 'e'.repeat(48),
  };
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) childEnv[k] = v;

  let output = '';
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', '--import', REPORT_LISTENING, ENTRYPOINT], {
    cwd: join(HERE, '..'),
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  child.stdout?.on('data', (d: Buffer) => (output += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (output += d.toString()));

  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const bound = new Promise<boolean>((resolve) => {
    child.on('message', (message: unknown) => {
      if ((message as { listening?: unknown }).listening === httpPort) resolve(true);
    });
    void exited.then(() => resolve(false));
  });
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), 60_000);
  });
  let listened = await Promise.race([bound, timedOut]);
  clearTimeout(timer);
  if (listened) {
    // The child holds the port now, so this answer is its own.
    const res = await fetch(`http://127.0.0.1:${httpPort}/health`).catch(() => null);
    listened = res?.ok === true;
  }
  if (child.exitCode === null) child.kill();
  await exited;
  return { listened, exitCode: child.exitCode, output };
}

const REFUSING_ENVS: ReadonlyArray<readonly [string, string | undefined]> = [
  ['staging', 'staging'],
  ['prod', 'prod'],
  ['unset', undefined],
  ['empty', ''],
];

describe('svc-mining-pool boot refuses local-test stand-ins outside explicit dev/test (#4611)', () => {
  describe.each(REFUSING_ENVS)('APP_ENV=%s', (_label, appEnv) => {
    it('refuses to start on a ZZ screening list', async () => {
      const out = await boot({ APP_ENV: appEnv, INTAFACED_SANCTIONS_REGIONS: ZZ_LIST, INTAFACED_SANCTIONS_LIST_SOURCE: REAL_SOURCE });
      expect(out.listened).toBe(false);
      expect(out.exitCode).not.toBe(0);
      expect(out.output).toContain(LOCAL_TEST_FIXTURE_REFUSE_CODE);
    }, 90_000);

    it('refuses to start with INTAFACED_SCREENING_FAIL_CLOSED=off', async () => {
      const out = await boot({
        APP_ENV: appEnv,
        INTAFACED_SANCTIONS_REGIONS: REAL_LIST,
        INTAFACED_SANCTIONS_LIST_SOURCE: REAL_SOURCE,
        INTAFACED_SCREENING_FAIL_CLOSED: 'off',
      });
      expect(out.listened).toBe(false);
      expect(out.exitCode).not.toBe(0);
      expect(out.output).toContain(LOCAL_TEST_FIXTURE_REFUSE_CODE);
    }, 90_000);
  });

  it('a stranger answering /health on its port is not the service starting (#14789)', async () => {
    const stranger = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"ok"}');
    });
    await new Promise<void>((resolve) => stranger.listen(0, '127.0.0.1', resolve));
    const { port } = stranger.address() as AddressInfo;
    try {
      const out = await boot(
        { APP_ENV: 'staging', INTAFACED_SANCTIONS_REGIONS: ZZ_LIST, INTAFACED_SANCTIONS_LIST_SOURCE: REAL_SOURCE },
        port,
      );
      expect(out.listened).toBe(false);
      expect(out.exitCode).not.toBe(0);
      expect(out.output).toContain(LOCAL_TEST_FIXTURE_REFUSE_CODE);
    } finally {
      await new Promise<void>((resolve) => stranger.close(() => resolve()));
    }
  }, 90_000);

  it.each(['dev', 'test'])(
    'starts under APP_ENV=%s with a ZZ list and fail-closed off',
    async (appEnv) => {
      const out = await boot({
        APP_ENV: appEnv,
        INTAFACED_SANCTIONS_REGIONS: ZZ_LIST,
        INTAFACED_SCREENING_FAIL_CLOSED: 'off',
      });
      expect(out.output).not.toContain(LOCAL_TEST_FIXTURE_REFUSE_CODE);
      expect(out.listened).toBe(true);
    },
    90_000,
  );
});
