/* oxlint-disable typescript/no-explicit-any -- open JSON from the service and fakes with only some of its parts */
import { sleep } from '@intafaced/contracts/sleep';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Approval, LineInput, Payout, Statement, TypedData } from '@intafaced/payout-desk-contract';
import { parseAmount, SCALE } from '@intafaced/money-math';
import postgres from 'postgres';
import { parseAbiItem, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { TOKEN } from '../../src/chain/network.js';
import type { StopPoint } from '../../src/stop-point.js';
import { giveTables } from './database.js';
import { FirmServer } from './firm-server.js';
import { freePort } from '@intafaced/feature-test-kit';
import { localKey, startLocalChain, type LocalChain } from './local-chain.js';
import { startPretendChain } from './pretend-chain.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
/** Three blocks of the local chain, the payout's own included: it puts a second between two blocks that are mined together. */
export const PAID_AFTER_SECONDS = 2;
/** Whole USDC, or a decimal string, in the token's smallest units. */
export const usdc = (amount: number | string): bigint => {
  const units = parseAmount(String(amount));
  return units / (SCALE / 1_000_000n);
};

/** How often is looked again for what has to come, and how often the chain moves on meanwhile. */
const LOOK_MS = 20;
const BLOCK_MS = 50;

export interface Reply<T> {
  status: number;
  body: T & { error?: { code: string; message: string } };
}

/** What a server has from its first moment. Everything else it is told when it starts. */
const begin = (): ChildProcessWithoutNullStreams => {
  const child = spawn(process.execPath, ['test/support/ready-server.mjs'], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
    stdio: 'pipe',
  });
  // It has been killed, or could not begin: whoever wants it to start hears of that by its exit.
  child.stdin.on('error', () => undefined);
  return child;
};

/** One running server process. */
export class ServerProcess {
  /** The next ones, which load their code while the last one still works. Each is a process of its own and is started once. */
  private static readonly next: ChildProcessWithoutNullStreams[] = [];
  /** No server will be started any more. */
  static noMore(): void {
    for (const child of ServerProcess.next.splice(0)) child.kill('SIGKILL');
  }

  output = '';
  private constructor(
    readonly url: string,
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly gone: Promise<void>,
  ) {}

  static async start(env: Record<string, string>): Promise<ServerProcess> {
    const port = Number(env.HTTP_PORT ?? (await freePort()));
    const child = ServerProcess.next.shift() ?? begin();
    while (ServerProcess.next.length < 2) ServerProcess.next.push(begin());
    child.stdin.end(`${JSON.stringify({ APP_ENV: 'test', LOG_LEVEL: 'warn', HTTP_PORT: String(port), ...env })}\n`);
    const server = new ServerProcess(`http://127.0.0.1:${port}`, child, new Promise((resolve) => child.once('close', () => resolve())));
    child.stdout.on('data', (chunk: Buffer) => (server.output += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (server.output += chunk.toString('utf8')));
    for (const end = Date.now() + 120_000; ;) {
      // Why it ended can still be on its way to us when it has.
      if (child.exitCode !== null) await server.gone;
      // Something else on this machine took the port between looking and listening.
      if (child.exitCode !== null && env.HTTP_PORT === undefined && server.output.includes('EADDRINUSE')) return ServerProcess.start(env);
      if (child.exitCode !== null) throw new Error(`the server did not start:\n${server.output}`);
      // Its own word, not an answer on the port: there another test's server may answer, which took the port in between. Then this one ends.
      if (server.output.includes('LISTENING\n')) return server;
      // A stop point can be reached before the server listens: it reads the chain once first.
      if (server.output.includes('STOPPED ')) return server;
      if (Date.now() > end) throw new Error(`the server did not listen:\n${server.output}`);
      await sleep(LOOK_MS);
    }
  }

  isStoppedAt = (name: StopPoint): boolean => this.output.includes(`STOPPED ${name}\n`);

  async kill(): Promise<void> {
    this.child.kill('SIGKILL');
    await this.gone;
  }
}

export interface TestFirm {
  id: string;
  /** The wallet the money comes from. */
  wallet: Address;
  /** Who signs, in any order. */
  signers: PrivateKeyAccount[];
  key: string;
  hook: string;
}
export interface Person {
  address: Address;
  amount: string;
  reference: string;
  name: string;
}
export interface StartOptions {
  stopAt?: StopPoint;
  relayer?: boolean;
  env?: Record<string, string>;
}

const newAccount = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());

/** Empties a database of this test run and gives it the service's tables. */
export async function migrate(databaseUrl: string): Promise<void> {
  const admin = postgres(databaseUrl, { infer: true, max: 1, onnotice: () => undefined });
  await admin.unsafe('DROP SCHEMA IF EXISTS payout_desk CASCADE');
  await admin.end();
  giveTables(databaseUrl);
}

export class World {
  private static open = 0;
  readonly sql: postgres.Sql;
  readonly servers = new Set<ServerProcess>();
  /** Every server there was, also those that are gone: what they wrote is kept when a test is red. */
  readonly started: ServerProcess[] = [];
  /** The server that requests go to. */
  server!: ServerProcess;

  private constructor(
    readonly chain: LocalChain,
    readonly databaseUrl: string,
    readonly firmServer: FirmServer,
    private readonly dir: string,
    readonly serverSecret: string,
  ) {
    this.sql = postgres(databaseUrl, { infer: true, max: 2, onnotice: () => undefined, connection: { search_path: 'payout_desk' } });
  }

  /**
   * `databaseUrl` must be an empty database of this test run, or one that `hasTables`. The chain is Anvil with the real contracts, or with
   * `PAYOUT_DESK_TEST_CHAIN=pretend` the one in memory, which needs no Foundry.
   */
  static async create(databaseUrl: string, chain: Parameters<typeof startLocalChain>[0] = {}, hasTables = false): Promise<World> {
    if (!hasTables) await migrate(databaseUrl);
    const firmServer = new FirmServer();
    await firmServer.start();
    const serverSecret = randomBytes(32).toString('hex');
    const dir = mkdtempSync(join(tmpdir(), 'payout-desk-keys-'));
    writeFileSync(join(dir, 'keys.json'), JSON.stringify({ serverSecret, payout_relayer: localKey(0) }));
    const network = process.env.PAYOUT_DESK_TEST_CHAIN === 'pretend' ? await startPretendChain(chain) : await startLocalChain(chain);
    World.open++;
    return new World(network, databaseUrl, firmServer, dir, serverSecret);
  }

  /** Starts a server and makes it the one that requests go to. */
  async start(options: StartOptions = {}): Promise<ServerProcess> {
    const keys = join(this.dir, 'keys.json');
    this.server = await ServerProcess.start({
      DATABASE_URL: this.databaseUrl,
      PAYOUT_DESK_RPC_URL: this.chain.url,
      PAYOUT_DESK_CONTRACT: this.chain.contract,
      // TEST values. The owner sets the real ones.
      PAYOUT_DESK_MAX_PEOPLE: '400',
      PAYOUT_DESK_MAX_USDC_PER_PERSON: '10000',
      PAYOUT_DESK_MAX_USDC_PER_PAYOUT: '1000000',
      PAYOUT_DESK_RELAY_MAX_GAS: '16000000',
      PAYOUT_DESK_RELAY_MAX_ETH_PER_DAY: '100',
      PAYOUT_DESK_RELAY_MAX_ETH_PER_FIRM_PER_DAY: '50',
      PAYOUT_DESK_PAID_AFTER_SECONDS: String(PAID_AFTER_SECONDS),
      // The local chain calls a block final after a number of blocks, seconds after it was made.
      PAYOUT_DESK_TEST_FINAL_SECONDS: '0',
      PAYOUT_DESK_SIGN_IN_REQUESTS_PER_HOUR: '10000',
      PAYOUT_DESK_NEW_DESKS_PER_DAY: '10000',
      PAYOUT_DESK_SECRET_FILE: keys,
      ...(options.relayer === false ? {} : { PAYOUT_DESK_RELAYER_KEY_FILE: keys }),
      PAYOUT_DESK_POLL_MS: '50',
      PAYOUT_DESK_RELAY_RETRY_SECONDS: '1',
      PAYOUT_DESK_WEBHOOK_RETRY_SECONDS: '1,1,1',
      PAYOUT_DESK_TEST_WEBHOOK_HOSTS: this.firmServer.host,
      ...(options.stopAt === undefined ? {} : { PAYOUT_DESK_STOP_AT: options.stopAt }),
      ...options.env,
    });
    this.servers.add(this.server);
    this.started.push(this.server);
    return this.server;
  }

  async kill(server: ServerProcess = this.server): Promise<void> {
    await server.kill();
    this.servers.delete(server);
  }

  async stop(): Promise<void> {
    if (--World.open === 0) ServerProcess.noMore();
    for (const server of this.servers) await server.kill();
    await this.sql.end();
    await this.firmServer.stop();
    await this.chain.stop();
    rmSync(this.dir, { recursive: true, force: true });
  }

  async call<T = Record<string, any>>(
    method: 'GET' | 'POST',
    path: string,
    options: { body?: unknown; key?: string; idempotencyKey?: string; server?: ServerProcess } = {},
  ): Promise<Reply<T>> {
    const response = await fetch(`${(options.server ?? this.server).url}${path}`, {
      method,
      headers: {
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options.key ? { authorization: `Bearer ${options.key}` } : {}),
        ...(options.idempotencyKey ? { 'idempotency-key': options.idempotencyKey } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      // Longer than a test waits for a server to come to its stop point: a question that hangs there ends when the server is killed.
      signal: AbortSignal.timeout(300_000),
    });
    return { status: response.status, body: (await response.json()) as Reply<T>['body'] };
  }

  /** The same, for calls that must succeed. */
  async ok<T = Record<string, any>>(method: 'GET' | 'POST', path: string, options: Parameters<World['call']>[2] = {}): Promise<T> {
    const reply = await this.call<T>(method, path, options);
    if (reply.status !== 200) throw new Error(`${method} ${path}: ${reply.status} ${JSON.stringify(reply.body)}`);
    return reply.body;
  }

  /**
   * Waits for something, mining a block every round so that the chain moves on as a real one does. The time limit only ends a test that
   * hangs. How long something takes proves nothing: that is the computer. What a test wants to know it looks up in the order of things.
   */
  async until<T>(
    what: string,
    look: () => Promise<T | null | undefined | false>,
    options: { mine?: boolean | (() => Promise<boolean>); seconds?: number } = {},
  ): Promise<T> {
    const end = Date.now() + (options.seconds ?? 240) * 1000;
    for (let block = 0; ;) {
      const found = await look();
      if (found) return found;
      if (Date.now() > end) throw new Error(`waited too long for: ${what}\n${this.server.output.slice(-3000)}`);
      if (options.mine !== false && Date.now() >= block && (typeof options.mine !== 'function' || (await options.mine()))) {
        await this.chain.client.mine({ blocks: 1 });
        block = Date.now() + BLOCK_MS;
      }
      await sleep(LOOK_MS);
    }
  }

  /** Whether the server has read everything up to this block. */
  private async hasRead(block: bigint): Promise<boolean> {
    const [cursor] = await this.sql<{ head: string; whole: boolean }[]>`SELECT head_number::text AS head, whole FROM scan_cursor`;
    return cursor !== undefined && cursor.whole && BigInt(cursor.head) >= block;
  }
  /** Waits until the server has read everything up to the block that is the newest now. */
  async caughtUp(): Promise<void> {
    const tip = await this.chain.client.getBlockNumber({ cacheTime: 0 });
    await this.until(`block ${tip} to be read`, () => this.hasRead(tip), { mine: false });
  }

  /** After a test that failed: nothing of it is left to the next one. */
  async tidy(): Promise<void> {
    for (const server of Array.from(this.servers)) await this.kill(server);
    this.firmServer.failures = 0;
    await this.chain.client.setAutomine(true);
  }

  /**
   * Waits until a server stands still at its stop point. Requests that hang there are the caller's to let go.
   *
   * The chain moves on only when the server has read its newest block. With a block every so many milliseconds, a server on a busy machine
   * finds a payout under so many blocks that it is paid, or even final, the first time it is read, and never passes the points before that.
   * To be only seen there may be no block on top at all, so then only the payouts themselves make blocks.
   */
  stopped(server: ServerProcess, name: StopPoint, mine = name !== 'scan.seen'): Promise<boolean> {
    const whenRead = async () => this.hasRead(await this.chain.client.getBlockNumber({ cacheTime: 0 }));
    return this.until(`the stop at ${name}`, async () => server.isStoppedAt(name), { mine: mine && whenRead });
  }

  async sign(wallet: PrivateKeyAccount, data: TypedData): Promise<Hex> {
    const typed: any = data;
    return wallet.signTypedData(typed);
  }

  async signIn(wallet: PrivateKeyAccount, safe?: Address) {
    const { message } = await this.ok('POST', '/v1/sign-in', { body: { wallet: wallet.address, ...(safe ? { safe } : {}) } });
    return { message, signature: await wallet.signMessage({ message }) };
  }

  /** A firm with money. `kind`: one plain wallet, a plain wallet with a second approver, or a Safe where two of three must sign. */
  async newFirm(kind: 'one' | 'two' | 'safe' = 'one', holds: bigint = usdc(100_000)): Promise<TestFirm> {
    const signers = kind === 'one' ? [newAccount()] : [newAccount(), newAccount()];
    const owners = kind === 'safe' ? [...signers, newAccount()] : [];
    const safe =
      kind === 'safe'
        ? await this.chain.newSafe(
            owners.map((o) => o.address),
            2,
          )
        : undefined;
    const wallet = safe ?? signers[0]!.address;
    const opened = await this.ok('POST', '/v1/firms', { body: { name: 'Test firm', ...(await this.signIn(signers[0]!, safe)) } });
    if (kind === 'two') await this.settings({ signers }, { secondApprover: signers[1]!.address });
    if (holds > 0n) await this.chain.mint(wallet, holds);
    const firm: TestFirm = { id: opened.firm.id, wallet, signers, key: opened.sessionKey, hook: '' };
    firm.hook = this.firmServer.url(firm.id);
    const endpoint = await this.ok('POST', '/v1/webhooks', { key: firm.key, body: { url: firm.hook } });
    this.firmServer.secrets.set(firm.id, endpoint.secret);
    return firm;
  }

  async settings(firm: Pick<TestFirm, 'signers'>, change: Record<string, unknown>) {
    const settings = { name: 'Test firm', secondApprover: null, maxPerPerson: null, maxPerPayout: null, ...change };
    const wallet = firm.signers[0]!;
    const start = await this.call('POST', '/v1/sign-in', { body: { wallet: wallet.address, settings } });
    if (start.status !== 200) return start;
    const { message } = start.body;
    return this.call('POST', '/v1/firm/settings', { body: { message, signature: await wallet.signMessage({ message }) } });
  }

  /** People who never had money before, each with another amount. */
  people(count: number): Person[] {
    const tag = randomBytes(4).toString('hex');
    return Array.from({ length: count }, (_, i) => ({
      address: `0x${randomBytes(20).toString('hex')}` as Address,
      amount: `${(i % 50) + 1}.${String((i + 1) % 100).padStart(2, '0')}`.replace(/\.?0+$/, ''),
      reference: `${tag}-${i + 1}`,
      name: `Person ${i + 1}`,
    }));
  }

  create(firm: TestFirm, people: readonly LineInput[], idempotencyKey = randomBytes(8).toString('hex'), title = 'December') {
    return this.ok<Payout>('POST', '/v1/payouts', { key: firm.key, idempotencyKey, body: { title, list: { lines: people } } });
  }
  /**
   * While the newest blocks are read, the service says "try again in a moment". A firm does that, and so do we. Any other answer is the test's.
   */
  request(firm: TestFirm, payout: Payout): Promise<Payout> {
    const path = `/v1/payouts/${payout.id}/request`;
    const body = { version: payout.version, acceptWarnings: payout.warnings };
    return this.until(
      'the newest blocks to be read',
      async () => {
        const reply = await this.call<Payout>('POST', path, { key: firm.key, body });
        if (reply.status === 200) return reply.body;
        if (reply.status === 503 && reply.body.error?.code === 'payout_desk.not_up_to_date') return null;
        throw new Error(`POST ${path}: ${reply.status} ${JSON.stringify(reply.body)}`);
      },
      { mine: false },
    );
  }
  /** A list that is stored and fixed, ready to be signed. */
  async asked(firm: TestFirm, people: readonly LineInput[]): Promise<Payout> {
    return this.request(firm, await this.create(firm, people));
  }

  approvalOf = (payout: Payout) => this.ok<Approval>('GET', `/v1/approvals/${codeOf(payout.approveUrl!)}`);
  /** What this signer sends to approve. */
  async approvalBody(payout: Payout, signer: PrivateKeyAccount) {
    const page = await this.approvalOf(payout);
    const mine = page.toSign.find((s) => s.address === signer.address);
    if (!mine) throw new Error(`nothing to sign for ${signer.address}`);
    return { version: page.payout.version, wallet: signer.address, signature: await this.sign(signer, mine.typedData) };
  }
  async approve(payout: Payout, signer: PrivateKeyAccount): Promise<Approval> {
    const body = await this.approvalBody(payout, signer);
    return this.ok<Approval>('POST', `/v1/approvals/${codeOf(payout.approveUrl!)}`, { body });
  }
  async approveAll(firm: TestFirm, payout: Payout): Promise<void> {
    for (const signer of firm.signers) await this.approve(payout, signer);
  }

  payout = (firm: TestFirm, id: string) => this.ok<Payout>('GET', `/v1/payouts/${id}`, { key: firm.key });
  statement = (firm: TestFirm, id: string) => this.ok<Statement>('GET', `/v1/payouts/${id}/statement`, { key: firm.key });
  untilState(firm: TestFirm, id: string, state: Payout['state'], options: Parameters<World['until']>[2] = {}): Promise<Payout> {
    return this.until(
      `payout ${state}`,
      async () => {
        const payout = await this.payout(firm, id);
        return payout.state === state && payout;
      },
      options,
    );
  }

  /** Makes everything that is in a block now final, so that nothing can take it back. */
  async finalize(): Promise<void> {
    await this.chain.client.mine({ blocks: this.chain.finalAfter + 2 });
  }
  /** Waits until nothing can change this payout any more. */
  async untilFinal(firm: TestFirm, id: string): Promise<Payout> {
    await this.finalize();
    return this.until('a final payout', async () => {
      const payout = await this.payout(firm, id);
      return payout.final && payout;
    });
  }

  events(firm: TestFirm, type?: string) {
    return this.firmServer.received.filter((e) => e.path === firm.id && (type === undefined || e.type === type));
  }

  /** Puts every table and what every server wrote into a folder that stays. For a red test: the database and the chain go with it. */
  async keep(name: string): Promise<string> {
    const folder = mkdtempSync(join(process.env.KEEP_IN ?? tmpdir(), `payout-desk-red-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}-`));
    const text = (rows: unknown) => JSON.stringify(rows, (_, v) => (typeof v === 'bigint' ? String(v) : v), 1);
    const tables = await this.sql<
      { name: string }[]
    >`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'payout_desk'`;
    for (const t of tables) writeFileSync(join(folder, `${t.name}.json`), text(await this.sql`SELECT * FROM ${this.sql(t.name)}`));
    this.started.forEach((server, i) => writeFileSync(join(folder, `server-${i + 1}.txt`), server.output));
    writeFileSync(join(folder, 'transfers.json'), text([...(await this.received())]));
    return folder;
  }

  /** What the chain itself says went to each address from the contract. Not read from our tables. */
  async received(): Promise<Map<string, bigint[]>> {
    const range = { fromBlock: 0n, toBlock: 'latest' } as const;
    const logs = await this.chain.client.getLogs({ address: TOKEN, event: TRANSFER, args: { from: this.chain.contract }, ...range });
    const all = new Map<string, bigint[]>();
    for (const { args } of logs) all.set(args.to!.toLowerCase(), [...(all.get(args.to!.toLowerCase()) ?? []), args.value!]);
    return all;
  }
  /** What the chain itself says went from a firm to the contract. */
  async takenFrom(firm: TestFirm): Promise<bigint[]> {
    const args = { from: firm.wallet, to: this.chain.contract };
    const logs = await this.chain.client.getLogs({ address: TOKEN, event: TRANSFER, args, fromBlock: 0n, toBlock: 'latest' });
    return logs.map((l) => l.args.value!);
  }
  async balance(of: Address): Promise<bigint> {
    return this.chain.client.readContract({
      address: TOKEN,
      abi: [parseAbiItem('function balanceOf(address) view returns (uint256)')],
      functionName: 'balanceOf',
      args: [of],
    });
  }
}

export const codeOf = (url: string): string => url.split('/').at(-1)!;
