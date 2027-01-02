import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { ApiError } from './api-error.js';
import { freePort, startPostgres as startServer, until } from '@intafaced/feature-test-kit';

export const SERVICE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Another build of the service to run the same tests against, for example an older commit unpacked beside this one. It has to say that it listens: see `src/parent.ts`. */
const BUILD = process.env.PARTNER_DESK_BUILD ?? '.';

export { freePort };

export interface OwnPostgres {
  url(database: string): string;
  createDatabase(name: string): Promise<void>;
  stop(): Promise<void>;
}

/** Our own Postgres on a free port, in a folder of its own. Never the one already running on this computer. */
export async function startPostgres(): Promise<OwnPostgres> {
  const server = await startServer('partner-desk');
  const first = await server.database('partner_desk_first');
  return {
    url: (database) => first.replace(/partner_desk_first$/, database),
    createDatabase: async (name) => void (await server.database(name)),
    stop: server.stop,
  };
}

type Answer = {
  id: string;
  listening?: boolean;
  view?: FullStatement;
  refused?: { status: number; code: string; message: string; details?: Record<string, unknown> };
};

/** A Node process of ours. `node` is started directly, so killing it kills the process itself and not a shell around it. */
export class Running {
  output = '';
  readonly child: ChildProcess;
  /** It said itself that it listens. Only a service of ours says so: see `src/parent.ts`. */
  listening = false;
  /** It has ended, and all it wrote has arrived here. */
  private readonly closed: Promise<unknown>;

  constructor(
    private readonly name: string,
    args: readonly string[],
    env: NodeJS.ProcessEnv,
    canBeAsked = false,
  ) {
    this.child = spawn(process.execPath, args, {
      cwd: SERVICE_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe', ...(canBeAsked ? (['ipc'] as const) : [])],
      windowsHide: true,
    });
    this.closed = new Promise((done) => this.child.once('close', done));
    this.child.on('message', (answer: Answer) => {
      if (answer.listening) this.listening = true;
      this.asked.get(answer.id)?.(answer);
      this.asked.delete(answer.id);
    });
    this.child.once('exit', () => {
      for (const [id, tell] of this.asked) tell({ id });
      this.asked.clear();
    });
    this.child.stdout!.on('data', (d: Buffer) => (this.output += d.toString()));
    this.child.stderr!.on('data', (d: Buffer) => (this.output += d.toString()));
  }

  private readonly asked = new Map<string, (answer: Answer) => void>();
  private questions = 0;
  /** The full statement, which no answer over the network holds: see `src/parent.ts`. */
  async statement(leader: string, deskId: string, query: Record<string, string>): Promise<FullStatement> {
    const id = String((this.questions += 1));
    const answer = await new Promise<Answer>((tell) => {
      if (this.ended || !this.child.connected) return void tell({ id });
      this.asked.set(id, tell);
      this.child.send({ ...query, id, leader, deskId });
    });
    if (answer.view) return answer.view;
    const { status, code, message, details } = answer.refused ?? { status: 0, code: 'none', message: `${this.name} is gone` };
    throw new ApiError(status, code, message, details);
  }

  get ended(): boolean {
    return this.child.exitCode !== null || this.child.signalCode !== null;
  }

  /** Waits until this very process listens (true) or has ended (false). Whoever else answers on its port doesn't count. */
  async listens(seconds: number): Promise<boolean> {
    // On a PC with a full disk line a start can take more than a minute.
    await until(`${this.name} to listen`, () => this.listening || this.ended, {
      good: (is) => is,
      seconds,
      everyMs: 5,
      told: () => this.output,
    });
    if (!this.ended) return true;
    // Why it ended can still be on its way to us when it has.
    await this.closed;
    return false;
  }

  async says(pattern: RegExp, timeoutMs = 60_000): Promise<RegExpExecArray> {
    const look = (): RegExpExecArray | null => {
      const found = pattern.exec(this.output);
      if (!found && this.ended) throw new Error(`${this.name} ended and never said ${pattern}:\n${this.output.slice(-3000)}`);
      return found;
    };
    const told = () => this.output.slice(-3000);
    return until(`${this.name} to say ${pattern}`, look, { good: (found) => found !== null, seconds: timeoutMs / 1_000, everyMs: 5, told });
  }

  /** SIGKILL: nothing in the process gets to clean up. */
  async kill(): Promise<void> {
    if (this.ended) return;
    const exit = once(this.child, 'exit');
    this.child.kill('SIGKILL');
    await exit;
  }

  async finish(): Promise<void> {
    // What it said last can still be on its way to us when it has ended.
    await this.closed;
    if (this.child.exitCode !== 0) throw new Error(`${this.name} failed:\n${this.output.slice(-3000)}`);
  }
}

/** This machine's own basics and nothing else, so no key or setting of someone else's leaks into a run. */
export function plainEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const keep = ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA'];
  return { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]]))), ...extra };
}

export async function migrate(databaseUrl: string, ...args: string[]): Promise<void> {
  await new Running(
    'migrate',
    ['--import', 'tsx', `${BUILD}/scripts/migrate.ts`, ...args],
    plainEnv({ DATABASE_URL: databaseUrl }),
  ).finish();
}

export const FAKE_VENUE = 'test/fake-venue/server.ts';
/** `keep`: a file, and then it is the one that the beta's guests practise on. `bundle`: the same program made into one file, see `global-setup.ts`. */
export async function startFakeVenue(port = 0, keep = '', bundle = ''): Promise<{ process: Running; url: string }> {
  const process = new Running(
    'fake venue',
    bundle ? [bundle] : ['--import', 'tsx', FAKE_VENUE],
    plainEnv({ FAKE_VENUE_PORT: String(port), PRACTICE_KEEP: keep }),
  );
  const [, url] = await process.says(/FAKE_VENUE (\S+)/);
  return { process, url: url! };
}

const services = new Map<string, Running>();
/** The service that answers at this address: the one that said it listens there, not one that only tried to. */
export function serviceAt(url: string): Running {
  const service = services.get(url);
  if (!service) throw new Error(`no service of ours answers at ${url}`);
  return service;
}

/** The built service, `node dist/index.js`, as it runs anywhere else, but for the channel to whoever started it. */
export function startService(env: Record<string, string>): Running {
  const service = new Running(
    'svc-partner-desk',
    [`${BUILD}/dist/index.js`],
    plainEnv({ HTTP_HOST: '127.0.0.1', DATABASE_POOL_MAX: '10', ...env }),
    true,
  );
  service.child.on('message', (said: Answer) => {
    if (said.listening) services.set(`http://127.0.0.1:${env.HTTP_PORT}`, service);
  });
  return service;
}

/**
 * Starts the service on a free port and comes back when it listens there itself. Another one can take the port in between: then ours ends, and
 * is started again on the next one. `begun` is told of every try at once, so that whoever closes a world also ends one that never got so far.
 */
export async function startOnFreePort(
  env: (port: number) => Record<string, string>,
  begun: (service: Running, url: string) => void,
  tries = 5,
): Promise<void> {
  const port = await freePort();
  const service = startService(env(port));
  begun(service, `http://127.0.0.1:${port}`);
  if (await service.listens(180)) return;
  if (tries > 1 && service.output.includes('EADDRINUSE')) return startOnFreePort(env, begun, tries - 1);
  throw new Error(`the service did not start:\n${service.output}`);
}
