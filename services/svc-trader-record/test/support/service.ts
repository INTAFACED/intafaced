import { until } from '@intafaced/feature-test-kit';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Another checkout of this service can be put to the same tests, an older one for example. */
const cwd = process.env.TRADER_RECORD_SERVICE_DIR ?? fileURLToPath(new URL('../..', import.meta.url));
const run = (args: string[], env: NodeJS.ProcessEnv = process.env): void => {
  const done = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env });
  if (done.status !== 0) throw new Error(`${args.join(' ')} failed:\n${done.stdout}${done.stderr}`);
};

/** The tests and the demo run what is built, not the sources. */
export const buildService = (): void => run(['../../tooling/scripts/tsc.mjs', '-p', 'tsconfig.json']);
export const migrate = (databaseUrl: string): void =>
  run(['--import', 'tsx', 'scripts/migrate.ts'], { ...process.env, DATABASE_URL: databaseUrl });

export interface Service {
  readonly url: string;
  readonly log: () => string;
  /** Resolves when the process stands still at this stop point. */
  stoppedAt(point: string): Promise<void>;
  /** At once, as if the power went. */
  kill(): Promise<void>;
  /** The way a person stops it. */
  stop(): Promise<void>;
}

/** The real server process. */
export async function startService(port: number, env: Record<string, string>): Promise<Service> {
  const child: ChildProcess = spawn(process.execPath, ['dist/index.js'], {
    cwd,
    env: { ...process.env, LOG_LEVEL: 'info', HTTP_PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
  let over = false;
  const gone = new Promise<void>((resolve) =>
    child.once('exit', () => {
      over = true;
      resolve();
    }),
  );
  const url = `http://127.0.0.1:${port}`;
  const answers = async (): Promise<boolean> => {
    if (over) throw new Error(`the service stopped while starting:\n${out}`);
    return fetch(`${url}/health`, { signal: AbortSignal.timeout(60_000) }).then(
      (r) => r.ok,
      () => false,
    );
  };
  await until('the service to start', answers, { good: (is) => is, seconds: 600, told: () => out }).catch((error: unknown) => {
    child.kill('SIGKILL');
    throw error;
  });
  return {
    url,
    log: () => out,
    stoppedAt: async (point) => {
      const there = (): boolean => {
        const is = out.includes(`STOPPED ${point}`);
        if (!is && over) throw new Error(`the service never got to ${point}:\n${out.slice(-3_000)}`);
        return is;
      };
      await until(`the service to get to ${point}`, there, { good: (is) => is, seconds: 600, told: () => out.slice(-3_000) });
    },
    kill: async () => {
      child.kill('SIGKILL');
      await gone;
    },
    stop: async () => {
      child.kill('SIGTERM');
      await gone;
    },
  };
}
