import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, '..');
const ENTRYPOINT = join(HERE, 'index.ts');

const cred = (scheme: string, user: string, password: string, rest: string) => [scheme, '://', user, ':', password, '@', rest].join('');
const UNREACHABLE_DB = cred('postgres', 'svc_notify', 'Zr7LpT4nBw9Kq2Xs', '127.0.0.1:1/intafaced_notify_test');

const PAST_THE_GATE = 'notify schema is missing';

const REFUSED_AT_THE_GATE = 'Invalid environment for svc-notify';

const SMS_CREDS = {
  NOTIFY_SMS_GATEWAY_URL: 'https://gateway.invalid/sms',
  NOTIFY_SMS_GATEWAY_TOKEN: 's'.repeat(24),
};

function boot(over: Record<string, string>): Promise<{ code: number | null; signal: NodeJS.Signals | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', ENTRYPOINT], {
      cwd: PKG,
      env: {
        PATH: process.env.PATH ?? '',
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        SERVICE_NAME: 'svc-notify',
        DATABASE_URL: UNREACHABLE_DB,
        DATABASE_POOL_MAX: '10',
        EDGE_PRINCIPAL_SECRET: 'e'.repeat(40),
        ...over,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, signal, stderr });
    };

    timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(null, 'SIGKILL');
    }, BOOT_TIMEOUT_MS);

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code, signal) => {
      finish(code, signal);
    });
  });
}

const BOOT_TIMEOUT_MS = 30_000;

function assertExitedByItself(code: number | null, signal: NodeJS.Signals | null): void {
  expect(signal).toBeNull();
  expect(code).not.toBeNull();
  expect(code).not.toBe(0);
}

describe('svc-notify does not start when a channel it depends on has no credentials', () => {
  it(
    'refuses to boot, names both missing variables, and never reaches the database',
    async () => {
      const { code, signal, stderr } = await boot({ APP_ENV: 'prod', NOTIFY_REQUIRED_CHANNELS: 'sms' });

      assertExitedByItself(code, signal);
      expect(stderr).toContain(REFUSED_AT_THE_GATE);
      expect(stderr).toContain('NOTIFY_SMS_GATEWAY_URL');
      expect(stderr).toContain('NOTIFY_SMS_GATEWAY_TOKEN');
      expect(stderr).not.toContain(PAST_THE_GATE);
    },
    BOOT_TIMEOUT_MS,
  );

  it(
    'gets past the gate once the credentials are set — proving the gate is what stopped it',
    async () => {
      const { code, signal, stderr } = await boot({
        APP_ENV: 'prod',
        NOTIFY_REQUIRED_CHANNELS: 'sms',
        ...SMS_CREDS,
      });

      assertExitedByItself(code, signal);
      expect(stderr).not.toContain(REFUSED_AT_THE_GATE);
      expect(stderr).toContain(PAST_THE_GATE);
    },
    BOOT_TIMEOUT_MS,
  );

  it(
    'refuses in prod when nothing is declared at all',
    async () => {
      const { code, signal, stderr } = await boot({ APP_ENV: 'prod' });

      assertExitedByItself(code, signal);
      expect(stderr).toContain(REFUSED_AT_THE_GATE);
      expect(stderr).toContain('must state which out-of-app channels');
      expect(stderr).not.toContain(PAST_THE_GATE);
    },
    BOOT_TIMEOUT_MS,
  );

  it(
    'refuses a declaration made of separators — punctuation is not a stated posture',
    async () => {
      const { code, signal, stderr } = await boot({ APP_ENV: 'prod', NOTIFY_REQUIRED_CHANNELS: ',' });

      assertExitedByItself(code, signal);
      expect(stderr).toContain(REFUSED_AT_THE_GATE);
      expect(stderr).toContain('NOTIFY_REQUIRED_CHANNELS');
      expect(stderr).not.toContain(PAST_THE_GATE);
    },
    BOOT_TIMEOUT_MS,
  );

  it(
    'boots past the gate on an explicit `none` — a decision is allowed to be recorded',
    async () => {
      const { code, signal, stderr } = await boot({ APP_ENV: 'prod', NOTIFY_REQUIRED_CHANNELS: 'none' });

      assertExitedByItself(code, signal);
      expect(stderr).not.toContain(REFUSED_AT_THE_GATE);
      expect(stderr).toContain(PAST_THE_GATE);
    },
    BOOT_TIMEOUT_MS,
  );

  it(
    'leaves dev frictionless — no gateway credentials are needed to run the stack',
    async () => {
      const { code, signal, stderr } = await boot({ APP_ENV: 'dev' });

      assertExitedByItself(code, signal);
      expect(stderr).not.toContain(REFUSED_AT_THE_GATE);
      expect(stderr).toContain(PAST_THE_GATE);
    },
    BOOT_TIMEOUT_MS,
  );
});
