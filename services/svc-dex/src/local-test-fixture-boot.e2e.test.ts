import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_TEST_FIXTURE_REFUSE_CODE } from '@intafaced/config';
import { describe, expect, it, vi } from 'vitest';

/**
 * THE SHIPPED ENTRYPOINT, BOOTED, MUST REFUSE LOCAL-TEST STAND-INS.
 *
 * svc-dex relies on `loadEnv` running `assertNoLocalTestFixtures` before schema
 * defaults turn unset APP_ENV into dev. Spawning the real entrypoint proves the
 * service exits non-zero, never listens, and prints the stable refusal code
 * across staging, prod, unset, and empty APP_ENV.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRYPOINT = join(HERE, 'index.ts');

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

async function boot(extra: Record<string, string | undefined>): Promise<Outcome> {
  const port = await freePort();
  const childEnv: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    SERVICE_NAME: 'svc-dex',
    HTTP_HOST: '127.0.0.1',
    HTTP_PORT: String(port),
    LOG_LEVEL: 'fatal',
    OTEL_ENABLED: 'false',
    EDGE_PRINCIPAL_SECRET: 'e'.repeat(48),
  };
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) childEnv[k] = v;

  let output = '';
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', ENTRYPOINT], {
    cwd: join(HERE, '..'),
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (d: Buffer) => (output += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (output += d.toString()));

  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  let listened = false;
  try {
    await vi.waitFor(
      async () => {
        if (child.exitCode !== null) return;
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (!res.ok) throw new Error(`health status ${res.status}`);
        listened = true;
      },
      { timeout: 60_000, interval: 200 },
    );
  } catch {
    // Timed out waiting for either exit or /health.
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

describe('svc-dex boot refuses local-test stand-ins outside explicit dev/test (#4611)', () => {
  describe.each(REFUSING_ENVS)('APP_ENV=%s', (_label, appEnv) => {
    it('refuses to start on a ZZ screening list', async () => {
      const out = await boot({ APP_ENV: appEnv, INTAFACED_SANCTIONS_REGIONS: ZZ_LIST, INTAFACED_SANCTIONS_LIST_SOURCE: REAL_SOURCE });
      expect(out.listened).toBe(false);
      expect(out.exitCode).not.toBe(0);
      expect(out.output).toContain(LOCAL_TEST_FIXTURE_REFUSE_CODE);
    }, 90_000);

    it('refuses to start with INTAFACED_SCREENING_FAIL_CLOSED=off even on a real list', async () => {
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
