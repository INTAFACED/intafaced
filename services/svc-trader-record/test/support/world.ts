/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RecordEvent, RecordResult, TraderRecord, Verification } from '@intafaced/trader-record-contract';
import { freePort, until } from '@intafaced/feature-test-kit';
import { build } from 'esbuild';
import postgres from 'postgres';
import { ReadyServers, startService, type Service } from './service.js';
import { writeTestKey } from './test-key.js';
import type { Account } from './trader.js';

/**
 * An answer that nobody wants late is given at once. A timer of 0 ms takes a whole one, and a record asks some thirty questions, one after
 * the other. Any other wait of the stand-in stays as it is.
 */
const AT_ONCE = `const later = globalThis.setTimeout;
globalThis.setTimeout = Object.assign((what, ms, ...more) => (ms === 0 ? setImmediate(what, ...more) : later(what, ms, ...more)), later);`;

/** The real server, a real Postgres and a stand-in venue in a process of its own. */
export class World {
  service!: Service;
  /** Only where the test itself has set it. */
  private followSeconds: number | null = null;
  /** Of every record made here, as the browser that made it keeps it. */
  readonly deleteKeys = new Map<string, string>();
  readonly sql: postgres.Sql;
  private constructor(
    private readonly databaseUrl: string,
    private readonly venue: ChildProcess,
    readonly venueUrl: string,
    private readonly dir: string,
    private readonly keyFile: string,
    private readonly ready: ReadyServers,
  ) {
    this.sql = postgres(databaseUrl, { infer: true, max: 2, connection: { search_path: 'trader_record' } });
  }

  static async create(databaseUrl: string): Promise<World> {
    const ready = new ReadyServers();
    ready.fill();
    const dir = await mkdtemp(join(tmpdir(), 'trader-record-test-'));
    const port = await freePort();
    // One file of plain JavaScript, which starts sooner than its sources do.
    const outfile = join(dir, 'fake-venue.mjs');
    const source = fileURLToPath(new URL('./fake-venue.ts', import.meta.url));
    await build({
      entryPoints: [source],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      logLevel: 'error',
      banner: { js: AT_ONCE },
    });
    const venue = spawn(process.execPath, [outfile, String(port)], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    await new Promise<void>((resolve, reject) => {
      venue.stdout!.on('data', (chunk: Buffer) => chunk.toString().includes('READY') && resolve());
      venue.once('exit', () => reject(new Error('the fake venue stopped')));
    });
    return new World(databaseUrl, venue, `http://127.0.0.1:${port}`, dir, await writeTestKey(join(dir, 'key.json')), ready);
  }

  /** `null` in `env` leaves a setting out. With a `port`, for a person to look at, it is started as in earnest. */
  async start(env: Record<string, string | null> = {}, port?: number): Promise<Service> {
    const settings: Record<string, string | null> = {
      APP_ENV: 'test',
      DATABASE_URL: this.databaseUrl,
      TRADER_RECORD_VENUE_URL: this.venueUrl,
      TRADER_RECORD_APP_FILES_URL: this.venueUrl,
      TRADER_RECORD_EXPLORER_URL: this.venueUrl,
      TRADER_RECORD_ARBITRUM_URL: `${this.venueUrl}/arbitrum`,
      TRADER_RECORD_SIGNING_KEY_FILE: this.keyFile,
      TRADER_RECORD_OUR_PERP_FEE_BPS: '3',
      TRADER_RECORD_OUR_SPOT_FEE_BPS: '8',
      TRADER_RECORD_RECORDS_PER_HOUR: '1000',
      TRADER_RECORD_WEIGHT_PER_MINUTE: '1000000',
      // How often it looks again stays as it is, only not how long it rests in between.
      TRADER_RECORD_RECHECK_MS: '10',
      TRADER_RECORD_PUBLIC_URL: 'https://record.example',
      ...env,
    };
    const follow = settings.TRADER_RECORD_FOLLOW_SECONDS;
    this.followSeconds = follow ? Number(follow) : null;
    this.service = await startService(
      port ?? (await freePort()),
      Object.fromEntries(Object.entries(settings).filter((e): e is [string, string] => e[1] !== null)),
      port === undefined ? this.ready : undefined,
    );
    return this.service;
  }

  async stop(): Promise<void> {
    this.ready.stop();
    await this.service?.kill();
    await this.sql.end({ timeout: 1 });
    this.venue.kill('SIGKILL');
    await rm(this.dir, { recursive: true, force: true });
  }

  async put(account: Account, rules: Record<string, number> = {}): Promise<void> {
    await fetch(`${this.venueUrl}/control/account`, { method: 'POST', body: JSON.stringify({ account, rules }) });
  }
  /** From now on the venue answers nothing about these until `release`. What waits by then gets the answer of that moment. */
  async hold(...addresses: string[]): Promise<void> {
    await fetch(`${this.venueUrl}/control/hold`, { method: 'POST', body: JSON.stringify({ addresses }) });
  }
  async release(): Promise<void> {
    await fetch(`${this.venueUrl}/control/release`);
  }
  /** `most`: about how many people questions were open at one time, since nothing was held back. */
  async held(): Promise<{ questions: number; most: number }> {
    return (await (await fetch(`${this.venueUrl}/control/held`)).json()) as { questions: number; most: number };
  }
  /** Until so many questions wait for an answer that is held back. */
  async heldUp(questions = 1): Promise<void> {
    await this.until(async () => (await this.held()).questions >= questions, 'an answer is held back');
  }
  /** What was asked about whom since the last time: "userFillsByTime 0x...". */
  async asked(): Promise<string[]> {
    const asked = (await (await fetch(`${this.venueUrl}/control/asked`)).json()) as string[];
    // Nothing yet, so whoever looks again and again waits for the next round.
    if (asked.length === 0) await this.nextRound();
    return asked;
  }
  /**
   * Where a test follows somebody every second, that second is jumped over as well: every address was last read exactly so long ago as is set,
   * and never longer. So the service still decides who is read, by its own setting. One that waits for more than that is still found out, and
   * so is one that reads somebody who is no longer followed.
   */
  private async nextRound(): Promise<void> {
    if (this.followSeconds !== null)
      await this.sql`UPDATE accounts SET last_read_at = now() - make_interval(secs => ${this.followSeconds})
        WHERE last_read_at > now() - make_interval(secs => ${this.followSeconds})`;
    this.service.endRest();
  }
  /** However long this computer takes. */
  async until(isSo: () => Promise<boolean>, what: string): Promise<void> {
    this.service.endRest();
    await until(what, isSo, { good: (is) => is, seconds: 600, everyMs: 5, told: () => this.told() });
  }
  /** What was asked of the venue since the last time. */
  async reads(): Promise<string[]> {
    return (await (await fetch(`${this.venueUrl}/control/reads`)).json()) as string[];
  }

  /** `key`: of a request that is sent again. Otherwise every call is a new one. Null: none at all. */
  async call(path: string, body?: object, key: string | null = randomUUID()): Promise<{ status: number; body: any }> {
    const headers = { 'content-type': 'application/json', ...(key === null ? {} : { 'idempotency-key': key }) };
    const response = await fetch(this.service.url + path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : {});
    return { status: response.status, body: await response.json() };
  }
  async ask(address: string, more: object = {}): Promise<string> {
    const { status, body } = await this.call('/v1/records', { address, ...more });
    if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`);
    this.deleteKeys.set(body.id, body.deleteKey);
    return body.id;
  }
  /** The same from another address of this computer. */
  async askAs(localAddress: string, address: string): Promise<string> {
    const body = JSON.stringify({ address });
    const text = await new Promise<string>((resolve, reject) => {
      const headers = {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'idempotency-key': randomUUID(),
      };
      const req = request(`${this.service.url}/v1/records`, { method: 'POST', localAddress, headers }, (res) => {
        let out = '';
        res.on('data', (chunk: Buffer) => (out += chunk.toString()));
        res.on('end', () => resolve(out));
      });
      req.on('error', reject);
      req.end(body);
    });
    return JSON.parse(text).id;
  }
  /** What the service itself logged, without the calls we made. */
  told(): string {
    const lines = this.service.log().split('\n');
    return lines
      .filter((line) => !line.includes('"reqId"'))
      .slice(-40)
      .join('\n');
  }
  async finished(id: string): Promise<TraderRecord> {
    this.service.endRest();
    const how = { seconds: 1_000, told: () => this.told() };
    // The table is asked first, because every look through the service is work for the server that is making the record.
    const isBeingRead = async (): Promise<boolean> =>
      (await this.sql`SELECT 1 FROM records WHERE id = ${id} AND state = 'reading'`).length > 0;
    await until(`record ${id} to be made`, isBeingRead, { ...how, good: (is) => !is, everyMs: 5 });
    const read = async (): Promise<TraderRecord> => (await this.call(`/v1/records/${id}`)).body;
    return until(`record ${id} to be finished`, read, { ...how, good: (r) => r.state !== 'reading' });
  }
  async result(address: string, more: object = {}): Promise<RecordResult & { id: string }> {
    const id = await this.ask(address, more);
    const record = await this.finished(id);
    if (record.result === null) throw new Error(`no result: ${JSON.stringify(record.failure)}\n${this.service.log().slice(-3_000)}`);
    return { ...record.result, id };
  }
  async events(id: string): Promise<RecordEvent[]> {
    const events: RecordEvent[] = [];
    for (let cursor: string | null = '0'; cursor !== null;) {
      const { body } = await this.call(`/v1/records/${id}/events?cursor=${cursor}`);
      events.push(...body.events);
      cursor = body.next;
    }
    return events;
  }
  async file(id: string, format: 'csv' | 'pdf'): Promise<Buffer> {
    const response = await fetch(`${this.service.url}/v1/records/${id}/file?format=${format}`);
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
    return Buffer.from(await response.arrayBuffer());
  }
  /** The answer to asking for a file, whatever it is. */
  async askFile(id: string, format: 'csv' | 'pdf', path = 'file'): Promise<{ status: number; bytes: Buffer }> {
    const response = await fetch(`${this.service.url}/v1/records/${id}/${path}?format=${format}`);
    return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) };
  }
  async verify(file: Buffer): Promise<Verification> {
    return (await this.call('/v1/verify', { fileBase64: file.toString('base64') })).body;
  }
}
