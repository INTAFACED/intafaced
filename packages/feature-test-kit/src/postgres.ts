import { execFile } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { chown, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';
import EmbeddedPostgres from 'embedded-postgres';
import { until } from './wait.js';

/** The folder of the package with the Postgres for this kind of computer. */
function binaries(): string {
  const embedded = createRequire(import.meta.url).resolve('embedded-postgres');
  const name = `@embedded-postgres/${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`;
  return join(dirname(createRequire(embedded).resolve(name)), '..');
}

/**
 * Makes `embedded-postgres` start on Linux when its install step was blocked. It does what that step does, by the package's own list, and
 * nothing on Windows or where it has been done already.
 */
async function linkLibraries(): Promise<void> {
  if (process.platform === 'win32') return;
  const root = binaries();
  const links: { source: string; target: string }[] = JSON.parse(await readFile(join(root, 'native', 'pg-symlinks.json'), 'utf8'));
  for (const { source, target } of links) {
    const at = join(root, target);
    await symlink(relative(dirname(at), join(root, source)), at).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EEXIST') throw err;
    });
  }
}

/** Between the local test stacks (up to 28000) and what the system hands out by itself: from 32768 on Linux, from 49152 on a Mac. */
const PORTS = { from: 28_100, count: 4_600 };
let nextPort = randomInt(PORTS.count);

/**
 * A port nobody uses. The system gives none of these to a server that asks for any port, nor to a connection, and this process goes through
 * all of them before it gives one again. Another process that looks for one here can still take it before its server listens: each begins
 * somewhere else, and nobody tells the others. `startPostgres` then takes the next one.
 */
export async function freePort(): Promise<number> {
  for (let tried = 0; tried < PORTS.count; tried++) {
    const port = PORTS.from + nextPort;
    nextPort = (nextPort + 1) % PORTS.count;
    if (await canListen(port)) return port;
  }
  throw new Error('no port is free');
}
const canListen = (port: number): Promise<boolean> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', (err: NodeJS.ErrnoException) => (err.code === 'EADDRINUSE' ? resolve(false) : reject(err)));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });

export interface StartOptions {
  /**
   * Says on stderr which statement took more than three seconds, who waited more than two for a lock, and what a deadlock was about. A test on
   * a fast computer passes in spite of them. Off, unless `POSTGRES_REPORTS=1` is set.
   */
  readonly reports?: boolean;
}
const REPORTS = ['log_min_duration_statement=3000', 'log_lock_waits=on', 'deadlock_timeout=2s'];

export interface LocalPostgres {
  /** The address of a new, empty database on this server. */
  database(name: string): Promise<string>;
  stop(): Promise<void>;
}

/** What Postgres says last when somebody else has its port: on the network, or as a Postgres in the folder both keep their socket in. */
const PORT_TAKEN = /could not create any TCP\/IP sockets|lock file ".*\.s\.PGSQL\.\d+\.lock" already exists/;
/** Two in a row are chance. After this many something else is wrong, and its words say what. */
const PORTS_TRIED = 5;

const OWNER = 'owner.pid';
const run = promisify(execFile);
const remove = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

interface User {
  readonly uid: number;
  readonly gid: number;
}
const isRoot = (): boolean => process.platform === 'linux' && process.getuid?.() === 0;
/** Postgres refuses to run as root, as everything does in some cloud sessions. There it runs as `nobody`, whom every Linux has. */
async function withoutRights(): Promise<User | undefined> {
  if (!isRoot()) return undefined;
  const id = async (which: '-u' | '-g'): Promise<number> => Number((await run('id', [which, 'nobody'])).stdout);
  return { uid: await id('-u'), gid: await id('-g') };
}

function alive(pid: number): boolean {
  if (!(pid > 0)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The number is the first thing in either file. */
const pidIn = async (file: string): Promise<number> => parseInt(await readFile(file, 'utf8').catch(() => ''), 10);
export const serverOf = (dir: string): Promise<number> => pidIn(join(dir, 'data', 'postmaster.pid'));

export interface PostgresProcess {
  readonly pid: number;
  readonly parent: number;
  readonly command: string;
}
/** Every Postgres process on this computer. The helpers of a server name no folder: only their parent says whose they are. */
export async function postgresProcesses(): Promise<PostgresProcess[]> {
  const [program, args]: [string, string[]] =
    process.platform === 'win32'
      ? [
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `Get-CimInstance Win32_Process -Filter "Name='postgres.exe'" | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)" }`,
          ],
        ]
      : ['ps', ['-A', '-o', 'pid=,ppid=,args=']];
  const { stdout } = await run(program, args, { maxBuffer: 1 << 26, windowsHide: true });
  return (
    [...stdout.matchAll(/^\s*(\d+)\s+(\d+)\s+(.*postgres.*)$/gim)]
      .map(([, pid, parent, command = '']) => ({ pid: Number(pid), parent: Number(parent), command }))
      // It has ended. Only its number stays until process 1 has asked after it, which takes a while in some containers.
      .filter(({ command }) => !command.trimEnd().endsWith('<defunct>'))
  );
}

/**
 * Ends the server that runs on this folder, and its helpers. Postgres has a way of its own to do that, and only that ends all of them. By
 * force, which is all that `embedded-postgres` knows on Windows, helpers can stay behind for ever.
 */
async function shutDown(dir: string): Promise<void> {
  const pid = await serverOf(dir);
  if (pid > 0) await askToStop(dir, pid);
  // The program that makes the folder, and a server that has not written its number down yet, are only known by the folder in their command.
  const none = (left: number): boolean => left === 0;
  await until('every process on this folder to be gone', () => endAll(basename(dir), pid), { good: none, seconds: 30, everyMs: 20 });
}

/** The way of its own. By force only what that has left. */
async function askToStop(dir: string, pid: number): Promise<void> {
  if (alive(pid)) {
    const control = join(binaries(), 'native', 'bin', process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl');
    // `pg_ctl` refuses root too, and only listens to the user whose folder it is.
    const folder = isRoot() ? await stat(dir).catch(() => undefined) : undefined;
    const args = ['stop', '-D', join(dir, 'data'), '-m', 'fast', '-W'];
    // It only asks. The waiting is done here: `pg_ctl` would look ten times a second, and a stop takes less.
    const asked = await run(control, args, { windowsHide: true, uid: folder?.uid, gid: folder?.gid }).then(
      () => true,
      () => false,
    );
    const off = { good: (on: boolean) => !on, everyMs: 5 };
    if (asked) {
      // Its file goes last. Then only the process itself has to end, or, in some containers, process 1 has to ask after it, which can take long.
      await until('the server to stop', async () => alive(pid) && (await serverOf(dir)) === pid, { ...off, seconds: 30 }).catch(
        () => undefined,
      );
      await until('its process to end', () => alive(pid), { ...off, seconds: 0.5 }).catch(() => undefined);
    }
  }
  end([pid]);
}

/** Ends by force what runs on this folder, helpers included, and says how many there were. */
async function endAll(name: string, server: number): Promise<number> {
  const left = await postgresProcesses().catch(() => null);
  // This computer cannot start one more process now, so nobody knows. What `askToStop` did has to do.
  if (left === null) return 0;
  return end(left.filter((p) => p.pid !== process.pid && (p.parent === server || p.command.includes(name))).map((p) => p.pid));
}
function end(pids: number[]): number {
  const left = pids.filter(alive);
  for (const pid of left) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // It has just ended by itself.
    }
  }
  return left.length;
}

/**
 * A server that was ended by force leaves its piece of shared memory, and a Mac allows 32 of them in all. Only its file still names it, and
 * that goes with the folder: so this comes before. One that stopped in its own way has taken both with it. The key is the number of the
 * folder on the disk, so while that is there it is nobody else's.
 */
async function freeMemory(dir: string): Promise<void> {
  if (process.platform === 'win32') return;
  const file = await readFile(join(dir, 'data', 'postmaster.pid'), 'utf8').catch(() => '');
  const key = /^\s*([1-9]\d*)\s+\d+\s*$/.exec(file.split('\n')[6] ?? '')?.[1];
  if (key) await run('ipcrm', ['-M', key]).catch(() => undefined);
}

/** A run that was killed, by a timeout for example, cannot clean up. The next one does: only folders of these tests whose run is gone. */
async function sweep(prefix: string): Promise<void> {
  for (const name of await readdir(tmpdir())) {
    if (!name.startsWith(prefix)) continue;
    const dir = join(tmpdir(), name);
    const owner = await pidIn(join(dir, OWNER));
    if (!(owner > 0) || alive(owner)) continue;
    try {
      // The number may belong to somebody else by now. Then there is nothing of ours to end.
      const server = await serverOf(dir);
      const taken = alive(server) && !(await postgresProcesses()).some((p) => p.pid === server && p.command.includes(name));
      if (!taken) await shutDown(dir);
      await freeMemory(dir);
      await remove(dir);
    } catch {
      // The run after this one tries again.
    }
  }
}

/**
 * A Postgres of its own on a free port, in a folder of its own that is gone afterwards. Never the one that is already running on this machine.
 * `feature`: whose it is, so that one feature never clears away what belongs to another.
 */
export async function startPostgres(
  feature: string,
  { reports = process.env.POSTGRES_REPORTS === '1' }: StartOptions = {},
): Promise<LocalPostgres> {
  const prefix = `${feature}-pg-`;
  await sweep(prefix);
  await linkLibraries();
  const user = await withoutRights();
  const dir = await mkdtemp(join(tmpdir(), prefix));
  await writeFile(join(dir, OWNER), String(process.pid));
  if (user) await chown(dir, user.uid, user.gid);
  let port = await freePort();
  /** What the server has written since it was last started, until it runs. The library throws nothing at all when it ends before that. */
  let said: string | undefined;
  const server = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'),
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: true,
    // Nobody needs this database after the computer itself has gone down, so nothing waits for the disk: neither here nor in `fsync` below.
    initdbFlags: ['--encoding=UTF8', '--locale=C', '--no-sync'],
    // Nobody copies this database, so it need not write everything twice.
    postgresFlags: [
      // The one address `database` gives out. With `localhost` it would also start on `::1` alone, and who has the port here would answer.
      'listen_addresses=127.0.0.1',
      'fsync=off',
      'wal_level=minimal',
      'max_wal_senders=0',
      'max_wal_size=64MB',
      'min_wal_size=32MB',
      ...(reports ? REPORTS : []),
    ].flatMap((flag) => ['-c', flag]),
    onLog: (text: string) => {
      if (said !== undefined) said += text;
      if (!reports) return;
      for (const line of text.split('\n'))
        if (/duration:|still waiting|deadlock/.test(line)) process.stderr.write(`POSTGRES ${line.trim()}\n`);
    },
    onError: () => undefined,
  });
  // As root the library looks for a user `postgres`, whom not every computer has. This is where it asks who that is.
  if (user) Reflect.set(server, 'getUidAndGid', () => Promise.resolve(user));
  /**
   * The library listens for the first Ctrl+C only. With nobody listening, a second one ends the program in the middle of its cleaning up. The
   * library stops listening just before it calls us, and writes out what was said after we are through. So this listens from before the first
   * one until the program is gone.
   */
  const hold = (): void => undefined;
  process.on('SIGINT', hold);
  let ending = false;
  let stopped: Promise<void> | undefined;
  const cleanUp = async (): Promise<void> => {
    try {
      await shutDown(dir);
      await freeMemory(dir);
      Reflect.set(server, 'process', undefined);
      // `owner.pid` goes last. Without it the next start would not know that it may clear this folder away.
      await remove(join(dir, 'data'));
      await remove(dir);
    } finally {
      if (!ending) process.off('SIGINT', hold);
    }
  };
  /** Once, however often and by whomever it is asked for. */
  const stop = (): Promise<void> => (stopped ??= cleanUp());
  /**
   * This reaches into the library, so its version is pinned exactly: `embedded-postgres` 16.16.0-beta.19. Whoever updates it looks at both of
   * these, at `getUidAndGid` above and at `options.port` below again, and runs the tests of Ctrl+C.
   * - On Ctrl+C it calls `stop` of every server and ends the program when they are through, after five seconds at the latest. It does not wait
   *   for anything else. So its `stop` has to be ours, or the folder stays.
   * - `process` is the server it has started. It would end it once more, by its number, and wait for an exit that has passed.
   */
  server.stop = () => {
    ending = true;
    return stop().catch(() => undefined);
  };
  try {
    await server.initialise();
    for (let tried = 1; ; tried++) {
      said = '';
      const failed = await server.start().then(
        () => undefined,
        (err: unknown) => err ?? new Error(`Postgres ended before it was ready, on port ${port}. It wrote:\n${said?.trim() || 'nothing'}`),
      );
      if (failed === undefined) break;
      if (stopped || tried === PORTS_TRIED || !PORT_TAKEN.test(said)) throw failed;
      port = await freePort();
      Reflect.set(Reflect.get(server, 'options'), 'port', port);
    }
    said = undefined;
  } catch (err) {
    await stop().catch(() => undefined);
    // On Ctrl+C the library ends the program now. An error would do that first, with a page of text about nothing.
    if (ending) await new Promise(() => undefined);
    throw err;
  }
  return {
    database: async (name) => {
      await server.createDatabase(name);
      return `postgres://postgres:postgres@127.0.0.1:${port}/${name}`;
    },
    stop,
  };
}
