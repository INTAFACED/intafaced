import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { freePort, pretendFrontDoor, startPostgres as postgresServer, until as askUntil } from '@intafaced/feature-test-kit';
import { STRATEGY_LAB_PROCEDURES, refusalSchema } from '@intafaced/strategy-lab-contract';
import type { StopPoint } from '../../src/stop-point.js';

/** Real processes for the tests: Postgres and the lab, with people who are signed in at a pretend front door. */

const LAB = fileURLToPath(new URL('../..', import.meta.url));

type Missing = false | null | undefined;
/** Asks again until there is an answer. What fails meanwhile, as a lab that does not listen yet, is only not there yet. */
export async function until<T>(what: string, ask: () => Promise<T | Missing>, ms = 60_000, everyMs = 25): Promise<T> {
  let failed = '';
  const read = async (): Promise<T | Missing> => {
    try {
      return await ask();
    } catch (error) {
      failed = String(error);
      return null;
    }
  };
  const there = (value: T | Missing): value is T => value !== false && value !== null && value !== undefined;
  return askUntil<T | Missing, T>(what, read, { good: there, seconds: ms / 1_000, everyMs, told: () => failed });
}

export class Proc {
  output = '';
  private readonly exited: Promise<void>;
  constructor(readonly child: ChildProcess) {
    child.stdout?.on('data', (d: Buffer) => (this.output += d.toString()));
    child.stderr?.on('data', (d: Buffer) => (this.output += d.toString()));
    this.exited = new Promise((resolve) => child.once('exit', () => resolve()));
  }
  get alive(): boolean {
    return this.child.exitCode === null && this.child.signalCode === null;
  }
  /** SIGKILL: the process gets no chance to finish anything. */
  async kill(): Promise<void> {
    if (this.alive) this.child.kill('SIGKILL');
    await this.exited;
  }
}

const BASE = { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '' };
const run = (cwd: string, args: readonly string[], env: Record<string, string>): Proc =>
  new Proc(spawn(process.execPath, [...args], { cwd, env: { ...BASE, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }));

const BASE_DATABASE = 'lab_base';
/**
 * What a room gets on the beta (`roleSql` in tooling/beta/beta-rooms.mjs): its own schema, and no right to make another. The one process that
 * makes it is not the one a test runs in, so both have to know the same password. The server is there for one run, on this computer only.
 */
const ROOM_ROLE = 'svc_strategy_lab';
async function asRoom(url: string): Promise<string> {
  const sql = postgres(url, { infer: true, max: 1, onnotice: () => undefined });
  try {
    await sql.unsafe(`CREATE ROLE ${ROOM_ROLE} LOGIN PASSWORD '${ROOM_ROLE}'; CREATE SCHEMA strategy_lab AUTHORIZATION ${ROOM_ROLE};`);
  } finally {
    await sql.end();
  }
  return withRole(url);
}
const withRole = (url: string): string => Object.assign(new URL(url), { username: ROOM_ROLE, password: ROOM_ROLE }).toString();

/** One Postgres for the whole run, with one database that every test copies, migrated by the role the lab runs as. */
export async function startPostgres(): Promise<{ url: string; stop: () => Promise<void> }> {
  const server = await postgresServer('strategy-lab');
  try {
    const url = await server.database(BASE_DATABASE);
    const proc = run(LAB, ['--import', 'tsx', 'scripts/migrate.ts'], { DATABASE_URL: await asRoom(url) });
    await new Promise<void>((resolve) => proc.child.once('exit', () => resolve()));
    if (proc.child.exitCode !== 0) throw new Error(`the migration failed: ${proc.output}`);
    return { url, stop: () => server.stop() };
  } catch (error) {
    await server.stop();
    throw error;
  }
}

const at = (url: string, database: string): string => {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
};
/** A copy of the migrated database for one test. */
export async function labDatabase(baseUrl: string): Promise<string> {
  const name = `lab_${randomUUID().replaceAll('-', '')}`;
  const sql = postgres(at(baseUrl, 'postgres'), { infer: true, max: 1, onnotice: () => undefined });
  try {
    await sql.unsafe(`CREATE DATABASE "${name}" TEMPLATE ${BASE_DATABASE}`);
  } finally {
    await sql.end();
  }
  return withRole(at(baseUrl, name));
}

export interface Reply {
  readonly status: number;
  // oxlint-disable-next-line typescript/no-explicit-any -- held against the contract in `http`; the tests then read whatever came back, right or wrong
  readonly body: any;
}
/** What the contract says comes back from here. */
function promised(method: string, path: string) {
  const parts = path.split('/');
  const found = STRATEGY_LAB_PROCEDURES.find((p) => {
    if (p.transport !== 'http') return false;
    const named = p.path.split('/');
    return p.method === method && named.length === parts.length && named.every((n, i) => n.startsWith(':') || n === parts[i]);
  });
  if (found === undefined) throw new Error(`the contract knows no ${method} ${path}`);
  return found.output;
}
/** Every answer is held against the contract on the way, and a "no" is then read as `error` and `detail`. */
export async function http(
  base: string,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Reply> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const said: unknown = await response.json();
  if (response.status < 400) return { status: response.status, body: promised(method, path).parse(said) };
  const { code, error, problems } = refusalSchema.parse(said);
  if (code !== error.code) throw new Error(`a "no" with two names: ${code} and ${error.code}`);
  return { status: response.status, body: { error: code, detail: error.message, problems } };
}

/** The same for every lab of this run, so that a person keeps their number. */
export const door = pretendFrontDoor();

export class Lab {
  private readonly dir = mkdtempSync(join(tmpdir(), 'strategy-lab-'));
  private readonly stopFile = join(this.dir, 'stopped-at');
  url = '';
  /** Who asks. */
  person = 'anna';
  proc: Proc | null = null;
  private port = 0;

  constructor(
    readonly database: string,
    private readonly env: Record<string, string>,
  ) {}

  async start(options: { stopAt?: StopPoint } = {}): Promise<void> {
    if (this.port === 0) this.port = await freePort();
    this.url = `http://127.0.0.1:${this.port}`;
    rmSync(this.stopFile, { force: true });
    const proc = run(LAB, ['dist/index.js'], {
      APP_ENV: 'test',
      LOG_LEVEL: 'warn',
      HTTP_PORT: String(this.port),
      DATABASE_URL: this.database,
      LAB_APP_FEE_BPS: '2',
      LAB_APP_FEE_LABEL: 'TEST',
      ...door.settings,
      ...this.env,
      ...(options.stopAt === undefined ? {} : { LAB_STOP_AT: options.stopAt, LAB_STOP_FILE: this.stopFile }),
    });
    this.proc = proc;
    await until(
      'the lab answers',
      async () => !proc.alive || (await fetch(`${this.url}/ready`, { signal: AbortSignal.timeout(5_000) })).ok,
    );
    if (!proc.alive) throw new Error(`it ended: ${proc.output}`);
  }
  /** Until the process has frozen at its stop point. */
  async frozenAt(point: StopPoint, ms = 60_000): Promise<void> {
    await until(
      `the lab freezes at ${point}`,
      async () => existsSync(this.stopFile) && readFileSync(this.stopFile, 'utf8') === point,
      ms,
      5,
    );
  }
  get(path: string, person = this.person): Promise<Reply> {
    return http(this.url, 'GET', path, undefined, door.says(person));
  }
  /** What the lab says at once. */
  send(path: string, body: unknown = {}, person = this.person): Promise<Reply> {
    return http(this.url, 'POST', path, body, door.says(person));
  }
  /**
   * With the result of a test, when it was one. The lab answers "running" when working it out takes longer than a caller should wait, and is
   * asked again. Not for ever: a lab that hangs must not look like a slow computer.
   */
  async post(path: string, body: unknown = {}, person = this.person): Promise<Reply> {
    const first = await this.send(path, body, person);
    const { state, testId, repeated } = first.body;
    if (state !== 'running' || testId === undefined) return first;
    const ended = async (): Promise<Reply | false> => {
      const now = await this.get(`/v1/tests/${testId}`, person);
      return now.body.state === 'running' ? false : now;
    };
    const { status, body: result } = await until('the test is worked out', ended, 180_000, 250);
    return { status, body: { ...result, repeated } };
  }
  /** From a text to a confirmed strategy. */
  async strategy(body: Record<string, unknown>): Promise<string> {
    const draft = await this.post('/v1/drafts', body);
    if (draft.status !== 200) throw new Error(JSON.stringify(draft.body));
    const confirmed = await this.post(`/v1/drafts/${draft.body.draftId}/confirm`, { hash: draft.body.hash });
    if (confirmed.status !== 200) throw new Error(JSON.stringify(confirmed.body));
    return confirmed.body.strategyId;
  }
  async sql<T>(work: (sql: postgres.Sql) => Promise<T>): Promise<T> {
    const sql = postgres(this.database, { infer: true, max: 1, onnotice: () => undefined, connection: { search_path: 'strategy_lab' } });
    try {
      return await work(sql);
    } finally {
      await sql.end();
    }
  }
  async stop(): Promise<void> {
    await this.proc?.kill();
    rmSync(this.dir, { recursive: true, force: true });
  }
}
