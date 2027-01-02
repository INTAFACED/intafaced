import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEdgeContext } from '@intafaced/contracts/edge';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import {
  freePort,
  pretendFrontDoor,
  startPostgres,
  until as untilThen,
  type LocalPostgres,
  type Patience,
} from '@intafaced/feature-test-kit';
import * as call from '@intafaced/get-paid-contract';
import postgres from 'postgres';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { z } from 'zod';
import { readSettings } from '../../src/env.js';
import { browserOf } from '../../src/ids.js';
import { TOKEN_ABI } from '../../src/network.js';
import { build, type Running } from '../../src/server.js';
import { newKey, signWith } from '../practice-town/people.js';
import { startChain, USD, type Chain } from './chain.js';
import { Money } from './money.js';

const HERE = fileURLToPath(new URL('../..', import.meta.url));
export const usd = (dollars: number): bigint => BigInt(Math.round(dollars * 100)) * 10_000n;
/** It ends a test that waits for something that never comes. */
export const until = <T>(what: string, read: () => T | Promise<T>, how: Patience & { readonly good: (value: T) => boolean }): Promise<T> =>
  untilThen<T>(what, read, { seconds: 45, ...how });

/** A test that is cut off leaves no program behind. */
function endsWithUs(child: ChildProcess): void {
  const end = () => void child.kill('SIGKILL');
  process.once('exit', end);
  child.once('exit', () => process.removeListener('exit', end));
}

/** Somebody with an account of ours. */
export interface Human {
  /** What the pretend front door calls them. */
  readonly key: string;
  readonly id: string;
  readonly handle: string;
  readonly wallet: PrivateKeyAccount;
}
/** Somebody without one: a browser with a key of its own, a wallet, and the account they have in the chat. */
export interface Stranger {
  readonly browser: string;
  readonly wallet: PrivateKeyAccount;
  /** Who they are in the chat, where that isn't the same text. */
  readonly account?: string;
}
const accountOf = (who: Human | Stranger): string => ('browser' in who ? (who.account ?? who.browser) : newKey());
type Asked = { params?: Record<string, string>; body?: unknown; query?: string };

/** As the beta gives a room its database (`roleSql` in tooling/beta/beta-rooms.mjs): one schema, few connections, and no right to anything else. */
async function itsOwn(url: string): Promise<string> {
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  await sql`CREATE ROLE svc_get_paid LOGIN PASSWORD 'test' CONNECTION LIMIT 5`;
  await sql`CREATE SCHEMA get_paid AUTHORIZATION svc_get_paid`;
  await sql.end();
  return Object.assign(new URL(url), { username: 'svc_get_paid', password: 'test' }).href;
}

/** Whoever pressed “Freeze everything”, and when somebody pressed the other one. */
class Frozen extends Set<string> {
  readonly thawed = new Map<string, Date>();
  override delete(id: string): boolean {
    if (this.has(id)) this.thawed.set(id, new Date());
    return super.delete(id);
  }
  override clear(): void {
    this.forEach((id) => this.delete(id));
  }
}
/** A real Postgres, a real chain, the real service, the practice town beside it, and a stand-in for who people are, which believes the front door alone. */
/** As on the beta: the exchange takes dollars in at this address, and sends from it what somebody takes out. */
export const TRADING = '0x00000000000000000000000000000000de905170';

export class World {
  readonly door = pretendFrontDoor();
  readonly people = new Map<string, Human>();
  readonly frozen = new Frozen();
  /** When the service last heard of somebody that they haven't. */
  readonly cleared = new Map<string, number>();
  /** Nobody says whether anybody has. */
  silent = false;
  /** Other wallets of theirs, by address in small letters, and whose each is. The app made none of them. */
  readonly second = new Map<string, string>();
  /** Nobody says whose a wallet is. */
  unowned = false;
  running: Running | null = null;
  url = '';
  private count = 0;
  money: Money | null = null;
  private town: ChildProcess | null = null;
  private apart: ChildProcess | null = null;
  /** What svc-ledger says of payments for everybody. Null: it says nothing. */
  halted: boolean | null = false;
  /** Everything that the service as a program of its own has written. */
  log = '';
  private constructor(
    readonly chain: Chain,
    private readonly postgres: LocalPostgres,
    readonly database: string,
    private readonly who: Server,
    private readonly dir: string,
    readonly env: Record<string, string>,
  ) {}

  /** What the practice chat keeps, all of it. */
  get townFile(): string {
    return join(this.dir, 'town.json');
  }
  get app(): Running['app'] {
    if (this.running === null) throw new Error('the service doesn’t run');
    return this.running.app;
  }

  static async create({ town = true } = {}): Promise<World> {
    const [chain, server, port, whoPort, townPort] = await Promise.all([
      startChain(),
      startPostgres('get-paid'),
      freePort(),
      freePort(),
      freePort(),
    ]);
    const database = await itsOwn(await server.database('get_paid_test'));
    const done = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      cwd: HERE,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: database },
    });
    if (done.status !== 0) throw new Error(`the tables could not be made:\n${done.stdout}${done.stderr}`);
    const dir = mkdtempSync(join(tmpdir(), 'get-paid-test-'));
    const keyFile = join(dir, 'key.json');
    writeFileSync(keyFile, JSON.stringify({ relayer: generatePrivateKey() }));
    chmodSync(keyFile, 0o600);
    const who = createServer();
    const [at, chat] = [`http://127.0.0.1:${whoPort}`, `http://127.0.0.1:${townPort}`];
    const world = new World(chain, server, database, who, dir, {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: process.env.GET_PAID_TEST_LOG ?? 'fatal',
      HTTP_PORT: String(port),
      DATABASE_URL: database,
      GET_PAID_RPC_URL: chain.url,
      GET_PAID_TOKEN: USD,
      GET_PAID_TRADING_PAYS_FROM: TRADING,
      GET_PAID_KEY_FILE: keyFile,
      GET_PAID_PRACTICE: 'on',
      GET_PAID_POLL_MS: '60',
      GET_PAID_RETRY_SECONDS: '1',
      GET_PAID_TELEGRAM_API: `${chat}/telegram`,
      GET_PAID_TELEGRAM_LINK: `${chat}/telegram`,
      GET_PAID_DISCORD_API: `${chat}/discord/api`,
      GET_PAID_DISCORD_LINK: `${chat}/discord`,
      GET_PAID_DISCORD_BACK: chat,
      GET_PAID_TOWN_URL: chat,
      IDENTITY_URL: at,
      LEDGER_URL: at,
      PROTOCOL_URL: at,
      INTERNAL_SERVICE_SECRET: randomBytes(32).toString('hex'),
    });
    Object.assign(world.env, world.door.settings);
    world.answerForPeople();
    await new Promise<void>((ready) => who.listen(whoPort, '127.0.0.1', ready));
    if (town) await world.startTown();
    return world;
  }

  /** From the next start on it promises what our own people sign at svc-money. */
  async withMoney(how: { readonly pollMs?: number } = {}): Promise<Money> {
    this.money = await Money.on(await this.postgres.database('money_test'), {
      network: { url: this.chain.url, token: USD },
      identity: this.env.IDENTITY_URL ?? '',
      secret: this.env.INTERNAL_SERVICE_SECRET ?? '',
      front: this.door.settings,
      ...how,
    });
    Object.assign(this.env, this.money.settings);
    return this.money;
  }

  /** Whose key sends from the next start on. Null: nobody here can send. */
  sender(key: `0x${string}` | null): void {
    writeFileSync(this.env.GET_PAID_KEY_FILE ?? '', JSON.stringify(key === null ? {} : { relayer: key }));
  }
  async startTown(): Promise<void> {
    const at = this.env.GET_PAID_TOWN_URL ?? '';
    this.town = spawn(process.execPath, ['--import', 'tsx', 'test/practice-town/server.ts'], {
      cwd: HERE,
      stdio: ['ignore', 'ignore', process.env.GET_PAID_TEST_LOG ? 'inherit' : 'ignore'],
      env: {
        ...process.env,
        TOWN_PORT: new URL(at).port,
        TOWN_SERVICE: `http://127.0.0.1:${this.env.HTTP_PORT}`,
        TOWN_KEEP: join(this.dir, 'town.json'),
      },
    });
    const child = this.town;
    endsWithUs(child);
    await until(
      'the town to open',
      () =>
        fetch(`${at}/ready`).then(
          (r) => r.status,
          () => 0,
        ),
      { good: (s) => s === 200 },
    );
  }
  async stopTown(): Promise<void> {
    const child = this.town;
    if (child === null) return;
    this.town = null;
    const gone = new Promise((done) => child.once('exit', done));
    child.kill('SIGTERM');
    await gone;
  }

  /** svc-identity and svc-protocol, as far as this service asks them. */
  private answerForPeople(): void {
    const { settings } = this.door;
    const read = createEdgeContext({
      edgePublicKey: settings.EDGE_PRINCIPAL_PUBLIC_KEY,
      principalLimits: {
        maxLifetimeSeconds: Number(settings.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
        clockSkewSeconds: Number(settings.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
      },
      serviceName: 'svc-test',
    });
    this.who.on('request', (req, res) => {
      const say = (status: number, body: unknown) =>
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.url === '/health') return void (this.halted === null ? res.destroy() : say(200, { ok: true, postingEnabled: !this.halted }));
      const owned = /^\/internal\/wallet-owners\/(0x[0-9a-f]{40})(?:\?made=1)?$/.exec(req.url ?? '')?.[1];
      if (owned !== undefined) {
        const owners = [...this.people.values()].filter((p) => p.wallet.address.toLowerCase() === owned).map((p) => p.id);
        const made = req.url?.endsWith('?made=1') ? { made: owners.length > 0 } : {};
        owners.push(...[this.second.get(owned) ?? []].flat());
        return void (this.unowned ? say(503, { code: 'protocol.unavailable' }) : say(200, { wallet: owned, owners, ...made }));
      }
      const [, asked, freeze] = /^\/internal\/(self-freeze|account-pause)\/([^/]+)$/.exec(req.url ?? '') ?? [];
      if (freeze !== undefined) {
        const asks = verifyServiceHeaders(req.headers, this.env.INTERNAL_SERVICE_SECRET ?? '', {
          rawBody: { retained: true, bytes: Buffer.alloc(0) },
          mode: 'require',
        });
        if (this.silent) return void req.socket.destroy();
        if (asks.service !== 'svc-get-paid' && asks.service !== 'svc-money') return void say(401, { code: 'identity.unauthenticated' });
        const theirs = [...this.people.values()].find((p) => p.id === freeze);
        if (theirs === undefined) return void say(404, { code: 'identity.account_not_found' });
        const frozen = this.frozen.has(freeze);
        if (!frozen) this.cleared.set(freeze, Date.now());
        const since = frozen ? '2026-12-31T00:00:00.000Z' : null;
        if (asked === 'self-freeze') return void say(200, { userId: freeze, frozen, since });
        return void say(200, { userId: freeze, now: frozen, changedAt: since ?? this.frozen.thawed.get(freeze)?.toISOString() ?? null });
      }
      const me = this.people.get(read({ headers: req.headers }).principal?.userId ?? '');
      if (me === undefined) return void say(401, { error: { data: { code: 'UNAUTHORIZED' } } });
      const { pathname } = new URL(req.url ?? '/', 'http://people');
      if (pathname === '/trpc/me') return void say(200, { result: { data: { userId: me.id, handle: me.handle } } });
      return void say(200, { result: { data: { ...WALLET_STATUS, wallet: { ...WALLET, address: me.wallet.address } } } });
    });
  }

  async start(): Promise<void> {
    const port = this.env.HTTP_PORT ?? '';
    const old = { ...process.env };
    Object.assign(process.env, this.env);
    const running = await build(readSettings());
    process.env = old;
    await running.server.listen({ host: '127.0.0.1', port: Number(port) });
    [this.running, this.url] = [running, `http://127.0.0.1:${port}`];
    running.start();
    await until(
      'the service to see the network',
      () => fetch(`${this.url}/ready`, { signal: AbortSignal.timeout(5_000) }).then((r) => r.status),
      {
        good: (s) => s === 200,
      },
    );
  }
  /** The service as a program of its own, which can be killed. `at`: it ends by itself when it gets there, as in a power cut. */
  async startApart(at: 'written' | 'sent' | 'never' = 'never', { log = 'warn' } = {}): Promise<ChildProcess> {
    const child = spawn(process.execPath, ['--import', 'tsx', 'test/support/killed-at.ts', at], {
      cwd: HERE,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...this.env, LOG_LEVEL: log },
    });
    const from = this.log.length;
    for (const out of [child.stdout, child.stderr]) out.on('data', (some) => (this.log += String(some)));
    const said = () => this.log.slice(from).slice(-2_000);
    this.apart = child;
    this.url = `http://127.0.0.1:${this.env.HTTP_PORT}`;
    endsWithUs(child);
    const answers = () =>
      fetch(`${this.url}/ready`, { signal: AbortSignal.timeout(5_000) }).then(
        (r) => r.status === 200,
        () => false,
      );
    // One that has something to send may have come to its end before it says that it is ready. One that can't start at all is a fault.
    await until('the service to see the network', async () => child.signalCode !== null || child.exitCode !== null || (await answers()), {
      good: (ready) => ready,
      seconds: 120,
      told: said,
    });
    if (child.exitCode !== null) throw new Error(`the service could not start:\n${said()}`);
    return child;
  }
  /** Whether the service as a program of its own is there. One that got to its end isn't. */
  get lives(): boolean {
    return this.apart !== null && this.apart.exitCode === null && this.apart.signalCode === null;
  }
  async killApart(): Promise<void> {
    const child = this.apart;
    this.apart = null;
    if (child === null || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((done) => child.once('exit', done));
    child.kill('SIGKILL');
    await gone;
  }
  async stop(): Promise<void> {
    await this.killApart();
    await this.running?.close();
    await this.stopTown();
    await this.money?.kill();
    this.who.close();
    this.who.closeAllConnections();
    this.chain.stop();
    await this.postgres.stop();
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** Somebody with an account, a wallet and this many dollars, who has opened this part of the app once. */
  async person(handle: string, dollars = 0): Promise<Human> {
    const key = `${handle.toLowerCase().replaceAll('_', '-')}-${++this.count}`;
    const human = { key, id: this.door.account(key), handle, wallet: privateKeyToAccount(generatePrivateKey()) };
    this.people.set(human.id, human);
    if (dollars > 0) await this.chain.mint(human.wallet.address, usd(dollars));
    await this.ok(human, call.MORNING_READ);
    return human;
  }
  /** The same, and their links pay a wallet of their own that the app didn't make, as they have to where the money is real. */
  async seller(handle: string): Promise<Human> {
    const human = await this.person(handle);
    const wallet = privateKeyToAccount(generatePrivateKey());
    const { network } = await this.ok(human, call.MORNING_READ);
    const at = Math.floor(Date.now() / 1000);
    const signature = await signWith(wallet, call.paidIntoData({ wallet: wallet.address, seller: handle, at, network }));
    await this.ok(human, call.PAID_INTO_SET, { body: { wallet: wallet.address, at, signature } });
    return { ...human, wallet };
  }
  async stranger(dollars = 0): Promise<Stranger> {
    const stranger = { browser: newKey(), wallet: privateKeyToAccount(generatePrivateKey()) };
    if (dollars > 0) await this.chain.mint(stranger.wallet.address, usd(dollars));
    return stranger;
  }

  /** One call as this person, straight to the service: in the front door's name, or with the key of a browser, or as nobody. */
  async ask(who: Human | Stranger | null, record: ProcedureRecord, asked: Asked = {}): Promise<{ status: number; json: unknown }> {
    const said = await this.askOnce(who, record, asked);
    if (who === null || !('browser' in who) || !JSON.stringify(said.json).includes('"get_paid.prove_wallet"')) return said;
    // As the page does it: their own wallet says that it is theirs, and the same call goes on.
    const body = { ...(asked.body as object), proof: await this.proof(who, asked.params?.['code'] ?? '') };
    return this.askOnce(who, record, { ...asked, body });
  }
  /** What a wallet signs for one link and one browser before it pays real money. */
  async proof({ browser, wallet }: Stranger, code: string, at = Math.floor(Date.now() / 1000)) {
    const { chainId, token } = this.app.network.at;
    const network = { chainId, token, name: '', coin: '' };
    return {
      at,
      signature: await signWith(wallet, call.proveData({ wallet: wallet.address, code, browser: browserOf(browser), at, network })),
    };
  }
  async askOnce(who: Human | Stranger | null, record: ProcedureRecord, { params = {}, body, query = '' }: Asked = {}) {
    if (record.transport !== 'http') throw new Error('not an http call');
    const path = record.path.replace(/:(\w+)/g, (_, name: string) => params[name] ?? '');
    const answer = await fetch(`${this.url}${path}${query}`, {
      method: record.method,
      signal: AbortSignal.timeout(60_000),
      headers: {
        ...(who === null ? {} : 'browser' in who ? { [call.BUYER_KEY_HEADER]: who.browser } : this.door.says(who.key)),
        ...(record.method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(record.method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const json: unknown = await answer.json();
    return { status: answer.status, json };
  }
  /** One call as another service of ours. */
  async says(service: ServiceName | null, record: ProcedureRecord, body: unknown) {
    const text = JSON.stringify(body);
    const url = new URL(`${this.url}${record.transport === 'http' ? record.path : ''}`);
    const kind = 'application/json';
    const legacySecret = this.env.INTERNAL_SERVICE_SECRET ?? '';
    const sign = service === null ? null : serviceCallSigner({ service, audience: 'svc-get-paid', legacySecret, s2s: undefined });
    const answer = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': kind, ...sign?.(text, { method: 'POST', url, contentType: kind }) },
      body: text,
    });
    const json: unknown = await answer.json();
    return { status: answer.status, json, code: `${answer.status} ${JSON.stringify(json).match(/"code":"([^"]+)"/)?.[1] ?? ''}` };
  }
  async ok<T>(who: Human | Stranger | null, record: ProcedureRecord & { readonly output: z.ZodType<T> }, more: Asked = {}): Promise<T> {
    const { status, json } = await this.ask(who, record, more);
    if (status !== 200) throw new Error(`${record.name} answered ${status}: ${JSON.stringify(json)}`);
    return record.output.parse(json);
  }
  /** The status and the name of the refusal. */
  async no(who: Human | Stranger | null, record: ProcedureRecord, more: Asked = {}): Promise<string> {
    const { status, json } = await this.ask(who, record, more);
    if (status === 200) throw new Error(`${record.name} was meant to refuse and answered ${JSON.stringify(json)}`);
    return `${status} ${JSON.stringify(json).match(/"code":"([^"]+)"/)?.[1] ?? ''}`;
  }

  async signed(wallet: PrivateKeyAccount, toSign: readonly call.ToSign[]) {
    return {
      signatures: await Promise.all(toSign.map(async ({ id, typedData }) => ({ id, signature: await signWith(wallet, typedData) }))),
    };
  }
  balance(of: { readonly wallet: PrivateKeyAccount }): Promise<bigint> {
    return this.chain.read.readContract({ address: USD, abi: TOKEN_ABI, functionName: 'balanceOf', args: [of.wallet.address] });
  }

  // What people do.

  offer(leader: Human, more: Record<string, unknown> = {}): Promise<call.Offer> {
    return this.ok(leader, call.OFFERS_CREATE, { body: { id: randomUUID(), title: 'One hour', amount: '50', kind: 'once', ...more } });
  }
  /** A group with the doorman in it, and a membership for it. */
  async club(
    leader: Human,
    more: Record<string, unknown> = {},
    chat: call.Chat = 'telegram',
  ): Promise<{ offer: call.Offer; group: call.Group; leaderIn: string }> {
    const waits = await this.ok(leader, call.GROUPS_CREATE, { body: { id: randomUUID(), chat } });
    const leaderIn = newKey();
    if (chat === 'discord') await this.sayYes(leaderIn, waits.door ?? '', leader);
    else await this.chat(leaderIn, waits.door ?? '', 'open');
    const group = await until('the doorman to stand at the door', () => this.ok(leader, call.GROUP_READ, { params: { id: waits.id } }), {
      good: (g) => g.state === 'ready',
    });
    return {
      offer: await this.offer(leader, { kind: 'member', every: 'month', title: 'Alpha', group: group.id, ...more }),
      group,
      leaderIn,
    };
  }
  chat(account: string, door: string, what: string): Promise<call.PracticeChat> {
    return this.ok(null, call.PRACTICE_CHAT, { body: { door, account, do: what } });
  }
  /** Opens a door of Discord, says yes there and comes back to our page. `leader`: signed in, to let the bot into a server. */
  async sayYes(account: string, door: string, leader?: Human): Promise<call.Arrived> {
    const { back } = await this.chat(account, door, 'open');
    if (back === null) throw new Error('Discord sent nobody back');
    return this.ok(leader ?? null, leader ? call.GROUP_ARRIVE : call.OPEN_ARRIVE, { body: back });
  }
  async buy(
    who: Human | Stranger,
    code: string,
    { id = randomUUID(), ...more }: { id?: string; [more: string]: unknown } = {},
    /** What happens between reading it and signing it. */
    meanwhile?: () => Promise<unknown>,
  ): Promise<string> {
    const open = 'browser' in who;
    const { toSign } = await this.ok(who, open ? call.OPEN_BUYS_CREATE : call.BUYS_CREATE, {
      params: { code },
      body: { id, ...(open ? { wallet: who.wallet.address, name: '@sam' } : {}), ...more },
    });
    await meanwhile?.();
    await this.sign(who, id, toSign);
    return id;
  }
  async sign(who: Human | Stranger, id: string, toSign: readonly call.ToSign[]): Promise<call.Purchase> {
    return this.ok(who, 'browser' in who ? call.OPEN_BUY_SIGN : call.BUY_SIGN, {
      params: { id },
      body: await this.signed(who.wallet, toSign),
    });
  }
  read = (who: Human | Stranger, id: string): Promise<call.Purchase> =>
    this.ok(who, 'browser' in who ? call.OPEN_BUY_READ : call.BUY_READ, { params: { id } });
  /** Goes through the door of the chat as this buyer, who is `account` there. */
  async join(who: Human | Stranger, id: string, account = accountOf(who)): Promise<void> {
    const at = await this.read(who, id);
    const door = at.seat?.door ?? '';
    await this.chat(account, door, 'open');
    await until('the doorman to say where', () => this.chat(account, door, 'look'), {
      good: (c) => c.said.some((s) => s.words.includes('/+')),
    });
    await this.chat(account, door, 'join');
  }
  until = (what: string, who: Human | Stranger, id: string, good: (p: call.Purchase) => boolean) =>
    until(what, () => this.read(who, id), { good });

  /** The network's clock goes on by this much, and the service has seen it. */
  async wait(seconds: bigint): Promise<void> {
    const time = await this.chain.wait(seconds);
    await until('the service to see the new time', () => this.app.head?.time ?? 0n, { good: (now) => now >= time, everyMs: 5 });
  }
  /** They were told of the wallet they asked for and a day went by, so it counts. */
  async nextWalletCounts({ id }: Human): Promise<void> {
    const { sql } = this.app;
    await sql`UPDATE notices SET told_at = now() WHERE user_id = ${id} AND told_at IS NULL`;
    await sql`UPDATE paid_into_asks SET counts_at = now() WHERE user_id = ${id} AND ended_at IS NULL`;
    const open = () => sql`SELECT 1 FROM paid_into_asks WHERE user_id = ${id} AND ended_at IS NULL`;
    await until('the next wallet to count', open, { good: (rows) => rows.length === 0 });
  }
  /** One round of the service that began after this. */
  async rounds(count = 2): Promise<void> {
    const { app } = this;
    for (let i = 0; i < count; i++) {
      const before = app.sawAt;
      await until('a round of the service', () => app.sawAt, { good: (at) => at > before, everyMs: 5 });
    }
  }
  async finish(): Promise<void> {
    await this.chain.finish();
    await this.rounds(3);
  }
}

/** What svc-protocol says besides the address. */
const TEST_PROVIDER = { id: 'test', displayName: 'TEST', test: true, capabilities: { export: false, recovery: false } };
const WALLET = {
  providerWalletId: 'w',
  provider: 'test',
  idempotencyKey: 'k',
  createdAt: '2026-12-30T00:00:00.000Z',
  test: true,
  holdsKey: false,
};
const WALLET_STATUS = { provider: TEST_PROVIDER, gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' } };
