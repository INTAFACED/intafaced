import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import { freePort, postgresProcesses, serverOf, startPostgres } from './postgres.js';
import { until } from './wait.js';

/** The one folder of this name, and every process of the server that runs on it. */
async function running(feature: string): Promise<{ dir: string; pids: number[] }> {
  const names = (await readdir(tmpdir())).filter((name) => name.startsWith(`${feature}-pg-`));
  expect(names).toHaveLength(1);
  const dir = join(tmpdir(), names[0]!);
  const server = await serverOf(dir);
  const pids = (await postgresProcesses()).filter((p) => p.pid === server || p.parent === server).map((p) => p.pid);
  // The server and its helpers.
  expect(pids).toContain(server);
  expect(pids.length).toBeGreaterThan(1);
  return { dir, pids };
}
const stillThere = async (pids: number[]): Promise<number[]> =>
  (await postgresProcesses()).map((p) => p.pid).filter((pid) => pids.includes(pid));
/** The number of a server's shared memory, and of all there is on this computer. */
const memoryOf = async (dir: string): Promise<string> =>
  (await readFile(join(dir, 'data', 'postmaster.pid'), 'utf8')).split('\n')[6]!.trim().split(/\s+/)[1]!;
const memoryNow = (): string[] =>
  process.platform === 'win32'
    ? []
    : execFileSync('ipcs', ['-m'], { encoding: 'utf8' })
        .split('\n')
        .map((line) => line.split(/\s+/)[1] ?? '');

// Catches: a port that the system or this process gives to somebody else before its server listens there.
it('a free port is not one that is taken, is given once, and is none that the system hands out by itself', async () => {
  const next = (await freePort()) + 1;
  const taken = createServer();
  await new Promise<void>((resolve) => taken.once('error', () => resolve()).listen(next, '127.0.0.1', resolve));
  const ports: number[] = [];
  for (let i = 0; i < 50; i++) ports.push(await freePort());
  taken.close();
  expect(ports).not.toContain(next);
  expect(new Set(ports).size).toBe(50);
  const [first] = (await readFile('/proc/sys/net/ipv4/ip_local_port_range', 'utf8').catch(() => '49152')).split(/\s/);
  expect(Math.max(...ports)).toBeLessThan(Number(first));
});

it('starts, takes a table, and leaves neither a process nor a folder', async () => {
  const server = await startPostgres('feature-test-kit');
  const url = await server.database('try_me');
  const sql = postgres(url, { max: 1 });
  await sql`CREATE TABLE numbers (n int PRIMARY KEY)`;
  await sql`INSERT INTO numbers VALUES (7)`;
  expect((await sql`SELECT n FROM numbers`).map((row) => row.n)).toEqual([7]);
  const { dir, pids } = await running('feature-test-kit');
  // With a connection still open, as a test that failed leaves it.
  await server.stop();
  expect(await stillThere(pids)).toEqual([]);
  expect(existsSync(dir)).toBe(false);
  await sql.end({ timeout: 1 });
});

// Catches: a database that cannot start, or is only ended by force, where everything runs as root (#19310); CI is not root, so nothing else sees it.
it('runs under a user without rights, also when the tests run as root, and ends in its own way', async () => {
  const server = await startPostgres('feature-test-kit-user');
  const sql = postgres(await server.database('try_me'), { max: 1 });
  try {
    const { dir } = await running('feature-test-kit-user');
    // Windows has no such numbers.
    if (process.platform !== 'win32') {
      const mine = process.getuid!();
      const { uid } = await stat(join(dir, 'data'));
      if (mine === 0) expect(uid).not.toBe(0);
      else expect(uid).toBe(mine);
      expect((await stat(dir)).uid).toBe(uid);
    }
    const kill = vi.spyOn(process, 'kill');
    try {
      await sql.end({ timeout: 5 });
      await server.stop();
      // Force is only for what Postgres's own way has left.
      if (process.platform !== 'win32') expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGKILL')).toEqual([]);
    } finally {
      kill.mockRestore();
    }
    expect(existsSync(dir)).toBe(false);
  } finally {
    await sql.end({ timeout: 1 });
    await server.stop();
  }
});

/** Somebody else takes the port just before the server would listen there, the first `times` times. */
async function withPortsTaken(times: number, work: (taken: number[]) => Promise<void>): Promise<void> {
  const others: Server[] = [];
  const taken: number[] = [];
  const { start } = EmbeddedPostgres.prototype;
  const spy = vi.spyOn(EmbeddedPostgres.prototype, 'start').mockImplementation(async function (this: EmbeddedPostgres) {
    if (taken.length < times) {
      const { port } = Reflect.get(this, 'options') as { port: number };
      const other = createServer((socket) => socket.destroy());
      await new Promise<void>((resolve, reject) => other.once('error', reject).listen(port, '127.0.0.1', resolve));
      others.push(other);
      taken.push(port);
    }
    return start.call(this);
  });
  try {
    await work(taken);
  } finally {
    spy.mockRestore();
    for (const other of others) other.close();
  }
}

// Catches: a run that goes red, without a word why, because another process chose the same port while this one made its folder (#21820).
it('takes another port when somebody has taken the first one in the meantime', async () => {
  await withPortsTaken(1, async (taken) => {
    const server = await startPostgres('feature-test-kit-port');
    try {
      const url = await server.database('try_me');
      expect(taken).toHaveLength(1);
      expect(Number(new URL(url).port)).not.toBe(taken[0]);
      const sql = postgres(url, { max: 1 });
      expect((await sql`SELECT current_database() AS name`).map((row) => row.name)).toEqual(['try_me']);
      await sql.end({ timeout: 5 });
    } finally {
      await server.stop();
    }
  });
});

it('says what the server wrote when it does not start, and leaves no folder', async () => {
  await withPortsTaken(Infinity, async () => {
    await expect(startPostgres('feature-test-kit-port')).rejects.toThrow(/could not bind IPv4 address "127\.0\.0\.1"/);
  });
  expect(await foldersOf('feature-test-kit-port')).toEqual([]);
});

// From here on the tests run side by side: each has databases and folders of its own. Those above stay alone, because they listen to every
// `process.kill` of this process, or change how its servers start.
it.concurrent('reports a slow statement, a long wait for a lock and a deadlock, and only when it is asked to', async () => {
  const said: string[] = [];
  const spy = vi.spyOn(process.stderr, 'write').mockImplementation((text) => said.push(String(text)) > 0);
  const LIMITS = ['deadlock_timeout', 'log_lock_waits', 'log_min_duration_statement'];
  let limits: Iterable<{ name: string; value: string }> = [];
  const limitsNow = () => Object.fromEntries([...limits].map((row) => [row.name, row.value]));
  /** Two that want what the other one holds. Postgres ends one of them. */
  const quarrel = async (reports?: boolean): Promise<string[]> => {
    said.length = 0;
    const server = await startPostgres('feature-test-kit', reports === undefined ? {} : { reports });
    const url = await server.database('try_me');
    const settings = postgres(url, { max: 1 });
    // What the kit has set is whole seconds, and is compared below. This one database then gets less, so that nobody has to sit them out.
    limits = await settings<
      { name: string; value: string }[]
    >`SELECT name, current_setting(name) AS value FROM pg_settings WHERE name IN ${settings(LIMITS)} ORDER BY name`;
    await settings`ALTER DATABASE try_me SET deadlock_timeout = '50ms'`;
    await settings`ALTER DATABASE try_me SET log_min_duration_statement = '100ms'`;
    await settings.end({ timeout: 5 });
    const sql = postgres(url, { max: 2 });
    try {
      await sql`CREATE TABLE rows (id int PRIMARY KEY, n int)`;
      await sql`INSERT INTO rows VALUES (1, 0), (2, 0)`;
      // Each holds its own row before either asks for the other's.
      let holding = 0;
      const both = [
        [1, 2],
        [2, 1],
      ].map(([first, second]) =>
        sql.begin(async (tx) => {
          await tx`UPDATE rows SET n = 1 WHERE id = ${first!}`;
          holding += 1;
          await until(
            'both to hold a row',
            () => holding,
            (n) => n === 2,
          );
          await tx`UPDATE rows SET n = 2 WHERE id = ${second!}`;
        }),
      );
      expect((await Promise.allSettled(both)).map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      await sql.begin(async (tx) => {
        await tx`UPDATE rows SET n = 3 WHERE id = 1`;
        const waits = sql`UPDATE rows SET n = 4 WHERE id = 1`.execute();
        await until('the other one to wait for the row', async () => (await tx`SELECT 1 FROM pg_locks WHERE NOT granted`).length, {
          good: (n) => n > 0,
          everyMs: 5,
        });
        await tx`SELECT pg_sleep(0.3)`;
        void waits;
      });
    } finally {
      await sql.end({ timeout: 5 });
      await server.stop();
    }
    return said.filter((line) => line.startsWith('POSTGRES '));
  };
  try {
    const lines = (await quarrel(true)).join('');
    for (const what of ['deadlock detected', 'still waiting for', 'duration: ']) expect(lines).toContain(what);
    expect(limitsNow()).toEqual({ deadlock_timeout: '2s', log_lock_waits: 'on', log_min_duration_statement: '3s' });
    expect(await quarrel()).toEqual([]);
    expect(limitsNow()).toEqual({ deadlock_timeout: '1s', log_lock_waits: 'off', log_min_duration_statement: '-1' });
  } finally {
    spy.mockRestore();
  }
});

it.concurrent('what a killed run has left is gone when the next one has started', async () => {
  const feature = 'feature-test-kit-killed';
  const code = `import { startPostgres } from ${JSON.stringify(new URL('./postgres.ts', import.meta.url).href)};
    await startPostgres('${feature}'); console.log('READY'); setInterval(() => undefined, 1000);`;
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const gone = new Promise((resolve) => child.once('exit', resolve));
  await new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => chunk.toString().includes('READY') && resolve());
    child.once('exit', () => reject(new Error('it ended by itself')));
  });
  const { dir, pids } = await running(feature);
  child.kill('SIGKILL');
  await gone;
  // On Windows the server goes with its run, elsewhere it stays. The folder stays everywhere.
  expect(existsSync(dir)).toBe(true);
  const next = await startPostgres(feature);
  expect(await stillThere(pids)).toEqual([]);
  expect(existsSync(dir)).toBe(false);

  // A server that did outlive its run: this one, once its folder names the run that is gone.
  const old = await running(feature);
  await writeFile(join(old.dir, 'owner.pid'), String(child.pid));
  const last = await startPostgres(feature);
  expect(await stillThere(old.pids)).toEqual([]);
  expect(existsSync(old.dir)).toBe(false);
  await next.stop();

  // A server that was killed with its run. Its shared memory stayed for ever, and after 32 of them no database starts on a Mac.
  const killed = await running(feature);
  const memory = process.platform === 'win32' ? [] : [await memoryOf(killed.dir)];
  expect(memoryNow()).toEqual(expect.arrayContaining(memory));
  await writeFile(join(killed.dir, 'owner.pid'), String(child.pid));
  for (const pid of killed.pids) process.kill(pid, 'SIGKILL');
  await until(
    'the server to be gone',
    () => stillThere(killed.pids),
    (left) => left.length === 0,
  );
  const after = await startPostgres(feature);
  expect(memoryNow().filter((id) => memory.includes(id))).toEqual([]);
  expect(existsSync(killed.dir)).toBe(false);
  await last.stop();
  await after.stop();
});

/**
 * A program with a database, in a process of its own, and Ctrl+C for it. On Windows nobody can send that to another process, so there it does
 * itself what Node does: whoever listens is called, and when nobody does, the program ends at once.
 *
 * The library ends the program after five seconds, whatever is still to be done. How fast this computer is proves nothing, so here it waits
 * longer. What is left when they are up, the next start clears away: that is the test above.
 */
function program(feature: string) {
  const code = `import { startPostgres } from ${JSON.stringify(new URL('./postgres.ts', import.meta.url).href)};
    const later = globalThis.setTimeout;
    globalThis.setTimeout = (what, ms, ...more) => later(what, ms === 5000 ? 200_000 : ms, ...more);
    process.on('removeListener', (what) => { if (what === 'SIGINT' && process.listenerCount(what) === 0) console.log('NOBODY LISTENS'); });
    process.stdin.on('data', (keys) => { for (const _ of keys) if (!process.emit('SIGINT')) process.exit(130); });
    await startPostgres('${feature}'); console.log('READY');`;
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'pipe'] });
  const said: string[] = [];
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => said.push(chunk.toString()));
  child.stdin.on('error', () => undefined);
  const ended = new Promise<number | null>((resolve) => child.once('exit', resolve));
  return {
    ended,
    said: () => said.join(''),
    interrupt: () => void (process.platform === 'win32' ? child.stdin.write('c') : child.kill('SIGINT')),
  };
}
const foldersOf = async (feature: string): Promise<string[]> =>
  (await readdir(tmpdir())).filter((name) => name.startsWith(`${feature}-pg-`));
/** Looks very often: what is wanted here is there for a moment only. */
const comes = <T>(look: () => T | Promise<T>): Promise<NonNullable<T>> =>
  until('what this waits for', look, { good: (found): found is NonNullable<T> => Boolean(found), everyMs: 5 });

it.concurrent.each([
  ['once the database runs', 'ready', 'a'],
  ['while the folder of the database is being made', 'initdb', 'b'],
  ['while the server is starting', 'start', 'c'],
] as const)('Ctrl+C %s, and once more while it cleans up: neither a process nor a folder is left', async (_, moment, letter) => {
  const feature = `feature-test-kit-ctrl-c-${letter}`;
  // A run of this test that went red can have left one, and it stays while its number belongs to somebody else's program.
  const before = await foldersOf(feature);
  const { ended, said, interrupt } = program(feature);
  const name = await comes(async () => (await foldersOf(feature)).find((folder) => !before.includes(folder)));
  const dir = join(tmpdir(), name);
  if (moment === 'initdb') await comes(() => existsSync(join(dir, 'data')));
  if (moment === 'start') await comes(() => existsSync(join(dir, 'data', 'postmaster.pid')));
  if (moment === 'ready') await comes(() => said().includes('READY'));
  const server = moment === 'ready' ? await serverOf(dir) : null;
  interrupt();
  interrupt();
  expect(await ended, said()).toBe(130);
  // The second one ended the program at once in a moment without a listener, on main on 26 Dec. Too short a moment to hit it here at will.
  expect(said()).not.toContain('NOBODY LISTENS');
  expect(existsSync(dir)).toBe(false);
  expect((await postgresProcesses()).filter((p) => p.pid === server || p.parent === server || p.command.includes(name))).toEqual([]);
});
