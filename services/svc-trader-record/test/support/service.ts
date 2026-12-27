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
  /** Somebody waits for a record now, so the rest between two rounds ends at once. Only where the server was `ready`. */
  endRest(): void;
  /** At once, as if the power went. */
  kill(): Promise<void>;
  /** The way a person stops it. */
  stop(): Promise<void>;
}

/** How often is looked again for what a server is about to do. */
const LOOK_MS = 5;

/** Megabytes for what is new in memory. With as few as Node takes by itself, a tenth of the loading is clearing them up again and again. */
const ROOM = ['--min-semi-space-size=32', '--max-semi-space-size=32'];

/** Servers that load their code while the last one still works. Each is a process of its own, is started once, and can be killed at any time. */
export class ReadyServers {
  private readonly next: ChildProcess[] = [];

  take(settings: Record<string, string>): ChildProcess {
    const child = this.next.shift() ?? this.begin();
    this.fill();
    child.stdin!.write(`${JSON.stringify(settings)}\n`);
    return child;
  }
  /** One is enough: a second would only take from the test that is working. The first is begun ahead of the first test. */
  fill(): void {
    if (this.next.length === 0) this.next.push(this.begin());
  }
  /** No server will be started any more. */
  stop(): void {
    for (const child of this.next.splice(0)) child.kill('SIGKILL');
  }
  private begin(): ChildProcess {
    const program = fileURLToPath(new URL('./ready-server.mjs', import.meta.url));
    const child = spawn(process.execPath, [...ROOM, program], { cwd, stdio: 'pipe' });
    // It has ended before it was told anything: whoever wants it to start hears of that by its exit.
    child.stdin.on('error', () => undefined);
    return child;
  }
}

/** The real server process. `ready`: where one is taken that has loaded its code already. */
export async function startService(port: number, env: Record<string, string>, ready?: ReadyServers): Promise<Service> {
  const settings = { LOG_LEVEL: 'info', HTTP_PORT: String(port), ...env };
  const child: ChildProcess =
    ready?.take(settings) ??
    spawn(process.execPath, ['dist/index.js'], { cwd, env: { ...process.env, ...settings }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
  // One that has loaded its code long ago can have ended long ago.
  let over = child.exitCode !== null || child.signalCode !== null;
  const gone = new Promise<void>((resolve) => {
    if (over) return resolve();
    child.once('exit', () => {
      over = true;
      resolve();
    });
  });
  const url = `http://127.0.0.1:${port}`;
  const answers = async (): Promise<boolean> => {
    if (over) throw new Error(`the service stopped while starting:\n${out}`);
    return fetch(`${url}/health`, { signal: AbortSignal.timeout(60_000) }).then(
      (r) => r.ok,
      () => false,
    );
  };
  await until('the service to start', answers, { good: (is) => is, seconds: 600, everyMs: LOOK_MS, told: () => out }).catch(
    (error: unknown) => {
      child.kill('SIGKILL');
      throw error;
    },
  );
  const endRest = (): void => {
    if (ready !== undefined && !over) child.stdin!.write('\n');
  };
  return {
    url,
    log: () => out,
    stoppedAt: async (point) => {
      // A round leads there, unless the test itself deletes something at this moment.
      if (!point.startsWith('delete.')) endRest();
      const there = (): boolean => {
        const is = out.includes(`STOPPED ${point}`);
        if (!is && over) throw new Error(`the service never got to ${point}:\n${out.slice(-3_000)}`);
        return is;
      };
      const how = { good: (is: boolean) => is, seconds: 600, everyMs: LOOK_MS, told: () => out.slice(-3_000) };
      await until(`the service to get to ${point}`, there, how);
    },
    endRest,
    kill: async () => {
      child.kill('SIGKILL');
      await gone;
    },
    stop: async () => {
      child.kill('SIGTERM');
      // It sits out the rest it is in before it ends, and nobody waits for a round any more.
      const hurry = setInterval(endRest, LOOK_MS);
      await gone.finally(() => clearInterval(hurry));
    },
  };
}
