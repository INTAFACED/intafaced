import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { connect, createServer as createLine } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { hexOf } from '@intafaced/feature-kit';
import {
  freePort,
  pretendFrontDoor,
  startPostgres,
  until as untilThen,
  type LocalPostgres,
  type Patience,
} from '@intafaced/feature-test-kit';
import * as call from '@intafaced/personal-pay-contract';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import postgres from 'postgres';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { z } from 'zod';
import { readSettings } from '../../src/env.js';
import { build, type Running } from '../../src/server.js';
import { TOKEN_ABI } from '../../src/network.js';
import { startChain, USD, type Chain } from './chain.js';
import { Money } from './money.js';
import { Savings } from './savings.js';

const HERE = fileURLToPath(new URL('../..', import.meta.url));
export const usd = (dollars: number): bigint => BigInt(Math.round(dollars * 100)) * 10_000n;

/** It ends a test that waits for something that never comes. */
export const until = <T>(what: string, read: () => T | Promise<T>, how: Patience & { readonly good: (value: T) => boolean }): Promise<T> =>
  untilThen<T>(what, read, { seconds: 45, ...how });

export interface Human {
  /** What the pretend front door calls them. It never changes, whatever their name is. */
  readonly key: string;
  readonly id: string;
  readonly wallet: PrivateKeyAccount;
}
interface Card {
  handle: string;
  hidden: boolean;
  human: Human;
  hasWallet: boolean;
}

/** As the beta gives a room its database (`roleSql` in tooling/beta/beta-rooms.mjs): one schema, few connections, and no right to anything else. */
async function itsOwn(url: string, services: number): Promise<string> {
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  await sql.unsafe(`CREATE ROLE svc_personal_pay LOGIN PASSWORD 'test' CONNECTION LIMIT ${5 * services}`);
  await sql`CREATE SCHEMA personal_pay AUTHORIZATION svc_personal_pay`;
  await sql.end();
  return Object.assign(new URL(url), { username: 'svc_personal_pay', password: 'test' }).href;
}

/** A real Postgres, a real chain, the real service, and stand-ins for who people are, which believe the front door and nobody else. */
export class World {
  readonly door = pretendFrontDoor();
  /** Whoever has a name now, by the name in small letters. */
  readonly names = new Map<string, Card>();
  running: Running | null = null;
  /** The wallets that somebody brought and connected, by their id, as svc-protocol knows it. `connectedAt`: of this very connection, and each new one has another. */
  readonly brought = new Map<
    string,
    readonly { readonly address: string; readonly status: 'live' | 'expired'; readonly connectedAt?: string }[]
  >();
  /** svc-protocol doesn't say whether a wallet still stands. */
  walletsSilent = false;
  /** As `freezeAsked`, for a wallet that somebody brought. */
  walletAsked: ((id: string) => unknown) | null = null;
  /** Whose account is frozen, by their id, as svc-identity knows it. */
  readonly frozen = new Set<string>();
  /** What it knows our services by. A copy that was started before svc-money stood beside it still has the first one. */
  private readonly secrets: string[] = [];
  /** When they last came back. */
  readonly thawed = new Map<string, Date>();
  /** What svc-ledger says of payments for everybody. Null: it says nothing. */
  halted: boolean | null = false;
  /** It doesn't say whether an account is frozen. */
  freezeSilent = false;
  /** Runs once it has made up its mind and before anybody hears it. Nobody hears it before that is done. */
  freezeAsked: ((id: string) => unknown) | null = null;
  /** Null: people-pay is alone, and asks nobody. */
  money: Money | null = null;
  /** Null: nobody has savings that could pay a part. */
  savings: Savings | null = null;
  private count = 0;
  private readonly lines: Server[] = [];
  url = '';
  private constructor(
    readonly chain: Chain,
    private readonly postgres: LocalPostgres,
    readonly database: string,
    private readonly people: Server,
    readonly dir: string,
    readonly env: Record<string, string>,
  ) {}

  get app(): Running['app'] {
    if (this.running === null) throw new Error('the service doesn’t run');
    return this.running.app;
  }

  /** `services`: how many of ours run at once. The beta's limit is for one. Two that share it are refused now and then, and then see nothing. */
  static async create(services = 1): Promise<World> {
    const [chain, server, port, peoplePort] = await Promise.all([startChain(), startPostgres('personal-pay'), freePort(), freePort()]);
    const database = await itsOwn(await server.database('personal_pay_test'), services);
    const done = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      cwd: HERE,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: database },
    });
    if (done.status !== 0) throw new Error(`the tables could not be made:\n${done.stdout}${done.stderr}`);
    const dir = mkdtempSync(join(tmpdir(), 'personal-pay-test-'));
    const keyFile = join(dir, 'key.json');
    writeFileSync(keyFile, JSON.stringify({ relayer: generatePrivateKey() }));
    chmodSync(keyFile, 0o600);
    const people = createServer();
    const at = `http://127.0.0.1:${peoplePort}`;
    const word = randomBytes(32).toString('hex');
    const world = new World(chain, server, database, people, dir, {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'fatal',
      HTTP_PORT: String(port),
      DATABASE_URL: database,
      PERSONAL_PAY_RPC_URL: chain.url,
      PERSONAL_PAY_TOKEN: USD,
      PERSONAL_PAY_RELAYER_KEY_FILE: keyFile,
      PERSONAL_PAY_PRACTICE: 'on',
      PERSONAL_PAY_ADDRESSES: 'on',
      PERSONAL_PAY_POLL_MS: '40',
      PERSONAL_PAY_RETRY_SECONDS: '1',
      IDENTITY_URL: at,
      LEDGER_URL: at,
      INTERNAL_SERVICE_SECRET: word,
      INTERNAL_SERVICE_BODY_BIND: 'require',
      PROTOCOL_URL: at,
    });
    Object.assign(world.env, world.door.settings);
    world.secrets.push(word);
    world.answerForPeople();
    await new Promise<void>((ready) => people.listen(peoplePort, '127.0.0.1', ready));
    // Every test here holds with the other parts of the app beside it as well: `BESIDE_MONEY=1`.
    if (process.env.BESIDE_MONEY === '1') await world.withMoney();
    return world;
  }
  /** From the next start on it promises its payments at svc-money. */
  async withMoney(more: Readonly<Record<string, string>> = {}): Promise<Money> {
    // Both ask the same svc-identity whether somebody froze their account.
    const front = { ...this.door.settings, IDENTITY_URL: this.env.IDENTITY_URL ?? '' };
    this.money = await Money.on(await this.postgres.database('money_test'), { url: this.chain.url, token: USD }, front, { more });
    this.secrets.push(this.money.secret);
    Object.assign(this.env, this.money.settings);
    return this.money;
  }

  /** From the next start on what the wallet lacks for a partner can come out of savings. svc-money has to be there. */
  async withSavings(): Promise<Savings> {
    this.savings = await Savings.beside(this, await this.postgres.database('savings_test'));
    this.env.PERSONAL_PAY_SAVINGS_URL = this.savings.url;
    return this.savings;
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
    this.people.on('request', (req, res) => {
      const say = (status: number, body: unknown) =>
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.url === '/health') return void (this.halted === null ? res.destroy() : say(200, { ok: true, postingEnabled: !this.halted }));
      const [, asks, about] = /^\/internal\/(self-freeze|account-pause)\/([^/]+)$/.exec(req.url ?? '') ?? [];
      if (about !== undefined) {
        const signed = { rawBody: { retained: true, bytes: Buffer.alloc(0) }, mode: 'require' } as const;
        const [service] = this.secrets.flatMap((one) => verifyServiceHeaders(req.headers, one, signed).service ?? []);
        if (service !== 'svc-personal-pay' && service !== 'svc-money' && service !== 'svc-savings') return void say(401, {});
        if (this.freezeSilent) return void res.destroy();
        const frozen = this.frozen.has(about);
        const since = frozen ? '2026-12-31T00:00:00.000Z' : null;
        const answer = () =>
          asks === 'self-freeze'
            ? say(200, { userId: about, frozen, since })
            : say(200, { userId: about, now: frozen, changedAt: since ?? this.thawed.get(about)?.toISOString() ?? null });
        return void Promise.resolve(service === 'svc-personal-pay' && this.freezeAsked?.(about)).then(answer, answer);
      }
      const [, holder, wallet] = /^\/internal\/wallet-stands\/([^/]+)\/([^/]+)$/.exec(req.url ?? '') ?? [];
      if (holder !== undefined && wallet !== undefined) {
        const signed = { rawBody: { retained: true, bytes: Buffer.alloc(0) }, mode: 'require' } as const;
        if (!this.secrets.some((one) => verifyServiceHeaders(req.headers, one, signed).service === 'svc-personal-pay'))
          return void say(401, {});
        if (this.walletsSilent) return void res.destroy();
        const its = (this.brought.get(holder) ?? []).find((one) => one.address.toLowerCase() === wallet && one.status === 'live');
        const answer = () =>
          say(200, { userId: holder, wallet, stands: its !== undefined, since: its === undefined ? null : (its.connectedAt ?? CONNECTED) });
        return void Promise.resolve(this.walletAsked?.(holder)).then(answer, answer);
      }
      const [, account] = /^\/internal\/open-account\/([^/]+)$/.exec(req.url ?? '') ?? [];
      if (account !== undefined) {
        const signed = { rawBody: { retained: true, bytes: Buffer.alloc(0) }, mode: 'require' } as const;
        if (!this.secrets.some((one) => verifyServiceHeaders(req.headers, one, signed).service === 'svc-personal-pay'))
          return void say(401, {});
        const theirs = [...this.names.values()].find((c) => c.human.id === account);
        return void (theirs ? say(200, { userId: account, handle: theirs.handle }) : say(404, {}));
      }
      const me = read({ headers: req.headers }).principal?.userId;
      const card = [...this.names.values()].find((c) => c.human.id === me);
      if (me === undefined || card === undefined) return void say(401, { error: { data: { code: 'UNAUTHORIZED' } } });
      const url = new URL(req.url ?? '/', 'http://people');
      const good = (data: unknown) => say(200, { result: { data } });
      if (url.pathname === '/trpc/me') return void good({ userId: me, handle: card.handle });
      if (url.pathname === '/trpc/embeddedWallet.status')
        return void good({ ...WALLET_STATUS, wallet: card.hasWallet ? { ...WALLET, address: card.human.wallet.address } : null });
      if (url.pathname === '/trpc/venueWallet.status') {
        const at = { connectedAt: CONNECTED, expiresAt: '2027-02-01T00:00:00.000Z', revokedAt: null };
        const connections = (this.brought.get(me) ?? []).map((one) => ({ ...at, chainId: 31_337, holdsKey: false, ...one }));
        return void good({ connections, made: null });
      }
      const { handle } = JSON.parse(url.searchParams.get('input') ?? '{}');
      const hit = this.names.get(String(handle).toLowerCase());
      if (!hit || (hit.hidden && hit.human.id !== me)) return void good({ found: false });
      return void good({ found: true, userId: hit.human.id, handle: hit.handle, self: hit.human.id === me });
    });
  }

  private async serve(port: string): Promise<{ running: Running; url: string }> {
    const old = { ...process.env };
    Object.assign(process.env, this.env, { HTTP_PORT: port });
    const running = await build(readSettings());
    process.env = old;
    await running.server.listen({ host: '127.0.0.1', port: Number(port) });
    const url = `http://127.0.0.1:${port}`;
    running.watch.start();
    running.abroad?.start();
    running.passes?.start();
    await until(
      'the service to see the network',
      () => fetch(`${url}/ready`, { signal: AbortSignal.timeout(5_000) }).then((r) => r.status),
      {
        good: (s) => s === 200,
      },
    );
    return { running, url };
  }
  async start(): Promise<void> {
    const { running, url } = await this.serve(this.env.HTTP_PORT ?? '');
    [this.running, this.url] = [running, url];
  }
  /** The service in a process of its own, until it is dead or a test ends it. */
  process(...words: string[]) {
    const child = spawn(process.execPath, ['--import', 'tsx', ...words], {
      cwd: HERE,
      env: { ...process.env, ...this.env },
      stdio: 'ignore',
    });
    const gone = new Promise<string | null>((resolve) => child.once('exit', (_, signal) => resolve(signal)));
    const url = `http://127.0.0.1:${this.env.HTTP_PORT}`;
    const asked = () =>
      fetch(`${url}/ready`, { signal: AbortSignal.timeout(5_000) }).then(
        (r) => r.status,
        () => 0,
      );
    return {
      gone,
      end: () => child.kill('SIGKILL'),
      ready: () => until('the service to be ready', asked, { good: (s) => s === 200, seconds: 60 }),
    };
  }
  /** One more of the same, on the same database and with the same key. Whoever starts it ends it. */
  another = async () => this.serve(String(await freePort()));
  async stop(): Promise<void> {
    await this.running?.close();
    await Promise.all([this.money?.kill(), this.savings?.kill()]);
    for (const server of [this.people, ...this.lines]) {
      server.close();
      server.closeAllConnections();
    }
    this.chain.stop();
    await this.postgres.stop();
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** Somebody new, with a name, a wallet and this many dollars, who has opened the app's payments once. */
  async person(handle: string, { dollars = 0, wallet = true, opened = true } = {}): Promise<Human> {
    // Two people can have the same name one after the other.
    const key = `${handle.toLowerCase().replaceAll('_', '-')}-${++this.count}`;
    const human = { key, id: this.door.account(key), wallet: privateKeyToAccount(generatePrivateKey()) };
    this.names.set(handle.toLowerCase(), { handle, hidden: false, human, hasWallet: wallet });
    if (dollars > 0) await this.chain.mint(human.wallet.address, usd(dollars));
    if (opened) await this.ok(human, call.OVERVIEW_READ);
    return human;
  }
  rename(human: Human, handle: string): void {
    const [old] = [...this.names].find(([, c]) => c.human.id === human.id) ?? [];
    const card = old === undefined ? undefined : this.names.get(old);
    if (old === undefined || card === undefined) throw new Error('nobody to rename');
    this.names.delete(old);
    this.names.set(handle.toLowerCase(), { ...card, handle });
  }

  /** One call as this person, straight to the service, in the front door's name. */
  async ask(
    who: Human | null,
    record: ProcedureRecord,
    { at = {}, body, by = this.url, query = '' }: { at?: Record<string, string>; body?: unknown; by?: string; query?: string } = {},
  ) {
    if (record.transport !== 'http') throw new Error('not an http call');
    const path = record.path.replace(/:(\w+)/g, (_, name: string) => at[name] ?? '');
    const answer = await fetch(`${by}${path}${query}`, {
      method: record.method,
      signal: AbortSignal.timeout(60_000),
      headers: {
        ...(who === null ? {} : this.door.says(who.key)),
        ...(record.method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(record.method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const json: unknown = await answer.json();
    return { status: answer.status, json };
  }
  async ok<T>(who: Human, record: ProcedureRecord & { readonly output: z.ZodType<T> }, more: Parameters<World['ask']>[2] = {}): Promise<T> {
    const { status, json } = await this.ask(who, record, more);
    if (status !== 200) throw new Error(`${record.name} answered ${status}: ${JSON.stringify(json)}`);
    return record.output.parse(json);
  }
  /** Asks as `ask` does, by a line that is cut once the service has answered: whoever asked never hears it. */
  async losingAnswers() {
    const line = createServer((req, res) => {
      const on = request(`${this.url}${req.url}`, { method: req.method, headers: req.headers }, (answer) => {
        answer.resume().once('end', () => res.destroy());
      });
      req.pipe(on);
    });
    this.lines.push(line);
    const port = await freePort();
    await new Promise<void>((ready) => line.listen(port, '127.0.0.1', ready));
    return (who: Human, record: ProcedureRecord, more: Parameters<World['ask']>[2]) =>
      this.ask(who, record, { ...more, by: `http://127.0.0.1:${port}` });
  }
  /** The service starts anew with a line to its database that can break after the database did what it was told, before it can say so. */
  async losingTheDatabase() {
    const real = new URL(this.env.DATABASE_URL ?? '');
    let after: RegExp | null = null;
    const line = createLine((client) => {
      const database = connect(Number(real.port), real.hostname);
      let [heard, broken] = [false, false];
      client.on('data', (asked) => {
        const words = asked.toString('latin1');
        // The rounds of the watch commit too, on lines of their own. Only the one that was told this counts.
        if (after?.test(words)) heard = true;
        if (after && heard && /\bcommit\b/i.test(words)) [after, broken] = [null, true];
        database.write(asked);
      });
      database.on('data', (said) => void (broken ? client.destroy() : client.write(said)));
      for (const [one, other] of [
        [client, database],
        [database, client],
      ] as const)
        one.on('error', () => other.destroy()).on('close', () => other.destroy());
    });
    const port = await freePort();
    await new Promise<void>((ready) => line.listen(port, '127.0.0.1', ready));
    await this.running?.close();
    this.env.DATABASE_URL = Object.assign(new URL(real), { port: String(port) }).href;
    await this.start();
    return {
      /** Once this is written down for good: after the `commit` on the line that was told it. */
      breakAfter: (what: RegExp) => void (after = what),
      broke: () => after === null,
    };
  }
  /** Asks by a line that keeps every question to itself until it lets go. */
  async lateLine() {
    let letGo: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => (letGo = resolve));
    let held = 0;
    const line = createServer((req, res) => {
      held++;
      void promise.then(() => {
        const on = request(`${this.url}${req.url}`, { method: req.method, headers: req.headers }, (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        });
        req.pipe(on);
      });
    });
    this.lines.push(line);
    const port = await freePort();
    await new Promise<void>((ready) => line.listen(port, '127.0.0.1', ready));
    return {
      letGo,
      waiting: (n: number) => until('the line to hold them', () => held, { good: (now) => now === n }),
      ask: (who: Human, record: ProcedureRecord, more: Parameters<World['ask']>[2]) =>
        this.ask(who, record, { ...more, by: `http://127.0.0.1:${port}` }),
    };
  }
  /** The name of the refusal. */
  async no(who: Human | null, record: ProcedureRecord, more: { at?: Record<string, string>; body?: unknown } = {}): Promise<string> {
    const { status, json } = await this.ask(who, record, more);
    if (status === 200) throw new Error(`${record.name} was meant to refuse and answered ${JSON.stringify(json)}`);
    return `${status} ${JSON.stringify(json).match(/"code":"([^"]+)"/)?.[1] ?? ''}`;
  }

  /** As the app's wallet signs what it is given. */
  async sign(human: Human, toSign: readonly call.ToSign[]): Promise<{ signatures: call.Signed[] }> {
    return {
      signatures: await Promise.all(toSign.map(async ({ id, typedData }) => ({ id, signature: await signWith(human.wallet, typedData) }))),
    };
  }
  balance(of: Human): Promise<bigint> {
    return this.chain.read.readContract({ address: USD, abi: TOKEN_ABI, functionName: 'balanceOf', args: [of.wallet.address] });
  }

  async send(from: Human, body: { to: string; amount: string; note?: string; sawChange?: string }): Promise<string> {
    const id = randomUUID();
    const { toSign } = await this.ok(from, call.SENDS_CREATE, { body: { id, note: '', ...body } });
    await this.ok(from, call.PAYMENT_SIGN, { at: { id }, body: await this.sign(from, toSign) });
    return id;
  }
  payment = (who: Human, id: string) => this.ok(who, call.PAYMENT_READ, { at: { id } });
  repeat = (who: Human, id: string) => this.ok(who, call.REPEAT_READ, { at: { id } });
  link = async (who: Human, code: string) => (await this.ok(who, call.LINK_READ, { at: { code } })).link;
  until = <T extends { state: string }>(what: string, read: () => Promise<T>, state: string) =>
    until(what, read, { good: (it) => it.state === state });
  /** The network's clock goes on by this much, and the service has seen it. */
  async wait(seconds: bigint): Promise<void> {
    const time = await this.chain.wait(seconds);
    await until('the service to see the new time', () => this.app.head?.time ?? 0n, { good: (now) => now >= time, everyMs: 5 });
  }
  /** One round of the service that began after this. */
  async rounds(count = 2): Promise<void> {
    const { app } = this;
    for (let i = 0; i < count; i++) {
      const before = app.sawAt;
      await until('a round of the service', () => app.sawAt, { good: (at) => at > before, everyMs: 5 });
    }
  }
}

export async function signWith(wallet: PrivateKeyAccount, data: call.ToSign['typedData']): Promise<`0x${string}`> {
  const { EIP712Domain: _, ...types } = data.types;
  const domain = { ...data.domain, verifyingContract: hexOf(data.domain.verifyingContract) };
  return wallet.signTypedData({ domain, types, primaryType: data.primaryType, message: data.message });
}
const CONNECTED = '2027-01-01T00:00:00.000Z';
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
