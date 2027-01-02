/* oxlint-disable typescript/no-explicit-any -- open JSON from the service */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sleep } from '@intafaced/contracts/sleep';
import { hexOf } from '@intafaced/feature-kit';
import { freePort, pretendFrontDoor } from '@intafaced/feature-test-kit';
import {
  NETWORK,
  type CowOrderWire,
  type OrderTerms,
  type OrderView,
  type PlanView,
  type Step,
  type TypedData,
  type WalletView,
} from '@intafaced/onchain-desk-contract';
import postgres from 'postgres';
import { createWalletClient, http, parseAbi, parseEther, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { CHAIN, COW } from '../../src/chain/network.js';
import { ACCOUNTS_ABI } from '../../src/cow/abi.js';
import type { StopPoint } from '../../src/stop-point.js';
import { ownDatabase } from './database.js';
import { FakeCow } from './fake-cow.js';
import { PretendIdentity } from './identity.js';
import { LocalChain, LOOK_MS, USDC, WETH } from './local-chain.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TRANSFER = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);
const WETH_TRANSFER = parseAbi(['event Transfer(address indexed src, address indexed dst, uint256 wad)']);

/** TEST values. The real ones are the owner's. */
export const FEE_BPS = NETWORK.fee.mostBps;
export const FEE_RECIPIENT = NETWORK.fee.recipient;
export const MAX_OFF_MARKET_BPS = 500;
export const usdc = (whole: number): bigint => BigInt(Math.round(whole * 1e6));
export const eth = (whole: number): bigint => parseEther(String(whole));
export const HOUR = 3_600;
export const DAY = 86_400;

export interface Reply<T> {
  status: number;
  body: T & { error?: { code: string; message: string } };
}

/** One running process of ours: the server, or the relay by itself. */
export class OurProcess {
  output = '';
  private constructor(
    readonly url: string,
    private readonly child: ChildProcess,
    private readonly gone: Promise<void>,
  ) {}

  static spawn(file: string, env: Record<string, string>, url = ''): OurProcess {
    const child = spawn(process.execPath, [file], {
      cwd: ROOT,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const ours = new OurProcess(url, child, new Promise((resolve) => child.once('exit', () => resolve())));
    child.stdout.on('data', (chunk: Buffer) => (ours.output += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (ours.output += chunk.toString('utf8')));
    return ours;
  }

  static async server(env: Record<string, string>): Promise<OurProcess> {
    const port = Number(env.HTTP_PORT ?? (await freePort()));
    const ours = OurProcess.spawn(
      'dist/index.js',
      { APP_ENV: 'test', LOG_LEVEL: 'warn', HTTP_PORT: String(port), ...env },
      `http://127.0.0.1:${port}`,
    );
    for (let left = 600; ; left--) {
      // It may stand still at its stop point before it listens.
      // It may stand still at its stop point before it listens, or while we ask. Then no answer ever comes, so no question waits for long.
      if (ours.output.includes('STOPPED ')) return ours;
      if (ours.child.exitCode !== null) throw new Error(`the server did not start:\n${ours.output}`);
      const up = await fetch(`${ours.url}/health`, { signal: AbortSignal.timeout(2_000) }).then(
        (r) => r.ok,
        () => false,
      );
      if (up) return ours;
      if (left === 0) throw new Error(`the server did not answer:\n${ours.output}`);
      await sleep(LOOK_MS);
    }
  }

  /** Waits until the process stands still at the stop point it was started with. */
  async stoppedAt(name: StopPoint): Promise<void> {
    for (let left = 800; left > 0; left--) {
      if (this.output.includes(`STOPPED ${name}\n`)) return;
      await sleep(LOOK_MS / 2);
    }
    throw new Error(`never came to ${name}:\n${this.output}`);
  }

  async kill(): Promise<void> {
    this.child.kill('SIGKILL');
    await this.gone;
  }
}

export interface RepeatInput {
  sellToken?: string;
  buyToken?: string;
  sellPerPart?: string;
  parts?: number;
  everySeconds?: number;
  openForSeconds?: number;
  toleranceBps?: number;
  firstAt?: number | null;
  leastPerPart?: string | null;
}

/** A person with a wallet. Everything they do goes through their own key; the service only tells them what to sign. */
export class Customer {
  readonly address: Address;
  private readonly sends;
  constructor(
    private readonly world: World,
    readonly account: PrivateKeyAccount,
  ) {
    this.address = account.address;
    this.sends = createWalletClient({ account, chain: CHAIN, transport: http(world.chain.url) });
  }

  sign(data: TypedData): Promise<Hex> {
    const { verifyingContract: contract, ...domain } = data.domain;
    return this.account.signTypedData({
      ...data,
      domain: { ...domain, ...(contract === undefined ? {} : { verifyingContract: hexOf(contract) }) },
    });
  }

  async send(to: string, data: string): Promise<{ status: 'success' | 'reverted'; hash: Hex; block: bigint }> {
    const hash = await this.sends.sendTransaction({ to: to as Address, data: data as Hex, gas: 3_000_000n });
    const receipt = await this.world.chain.client.waitForTransactionReceipt({ hash });
    return { status: receipt.status, hash, block: receipt.blockNumber };
  }
  async do(steps: readonly Step[]): Promise<void> {
    for (const step of steps) {
      const { status } = await this.send(step.to, step.data);
      if (status !== 'success') throw new Error(`the customer's transaction failed: ${step.label}`);
    }
  }

  units = (token: { address: Address }, owner: Address = this.address): Promise<bigint> => this.world.cow.balance(token.address, owner);
  /** Asked from CoW's factory, not from us. */
  orderAccount = (): Promise<Address> =>
    this.world.chain.client.readContract({
      address: COW.accounts.address,
      abi: ACCOUNTS_ABI,
      functionName: 'proxyOf',
      args: [this.address],
    });
  view = () => this.world.ok<WalletView>('GET', `/v1/wallets/${this.address}`);
  /** The view once every order is read. Until the newest block is, it says that it doesn't know whether a permission is right. */
  judged = () =>
    this.world.until(
      'every order to be read',
      async () => {
        const view = await this.view();
        return view.balances.every((b) => b.planApproval !== 'unknown') && view;
      },
      { mine: false },
    );

  async draft(input: { sellToken?: string; buyToken?: string; sellAmount: string; atLeast: string; validForSeconds?: number }) {
    return this.world.ok<{ uid: Hex; terms: OrderTerms; order: CowOrderWire; typedData: TypedData; steps: Step[] }>(
      'POST',
      '/v1/orders/draft',
      {
        wallet: this.address,
        sellToken: USDC.address,
        buyToken: WETH.address,
        validForSeconds: 600,
        ...input,
      },
    );
  }
  /** Everything a person does for a swap or a limit order: look, approve, sign, hand it in. */
  async order(input: Parameters<Customer['draft']>[0]): Promise<OrderView> {
    const { order, typedData, steps } = await this.draft(input);
    await this.do(steps);
    return this.world.ok('POST', '/v1/orders', { wallet: this.address, order, signature: await this.sign(typedData) });
  }

  draftRepeat(input: RepeatInput = {}) {
    return this.world.ok<{ planId: Hex; terms: OrderTerms; leastPerPart: string; firstAt: number; steps: Step[] }>(
      'POST',
      '/v1/plans/repeat',
      {
        wallet: this.address,
        sellToken: USDC.address,
        buyToken: WETH.address,
        sellPerPart: '100',
        parts: 3,
        everySeconds: DAY,
        openForSeconds: HOUR,
        toleranceBps: 100,
        firstAt: null,
        leastPerPart: null,
        ...input,
      },
    );
  }
  async repeat(input: RepeatInput = {}) {
    const plan = await this.draftRepeat(input);
    await this.do(plan.steps);
    return plan;
  }
  draftStop(input: { sellAmount?: string; trigger?: string; slippageBps?: number; validForSeconds?: number } = {}) {
    return this.world.ok<{ planId: Hex; terms: OrderTerms; steps: Step[] }>('POST', '/v1/plans/stop', {
      wallet: this.address,
      sellToken: WETH.address,
      buyToken: USDC.address,
      sellAmount: '1',
      trigger: '1800',
      slippageBps: 300,
      validForSeconds: 30 * DAY,
      ...input,
    });
  }
  async stop(input: { sellAmount?: string; trigger?: string; slippageBps?: number; validForSeconds?: number } = {}) {
    const plan = await this.draftStop(input);
    await this.do(plan.steps);
    return plan;
  }

  untilPlan(
    id: string,
    what: string,
    look: (plan: PlanView) => boolean,
    options: { mine?: boolean; seconds?: number } = {},
  ): Promise<PlanView> {
    return this.world.until(
      what,
      async () => {
        const plan = (await this.view()).plans.find((p) => p.id === id);
        return plan !== undefined && look(plan) && plan;
      },
      options,
    );
  }
  untilOrder(uid: string, state: OrderView['state']): Promise<OrderView> {
    return this.world.until(`order ${state}`, async () => {
      const order = await this.world.ok<OrderView>('GET', `/v1/orders/${uid}`);
      return order.state === state && order;
    });
  }
}

export class World {
  readonly processes = new Set<OurProcess>();
  readonly door = pretendFrontDoor();
  readonly identity = new PretendIdentity();
  /** Whose each wallet is. */
  readonly people = new Map<string, string>();
  /** The server that requests go to. */
  server!: OurProcess;

  private constructor(
    readonly chain: LocalChain,
    readonly cow: FakeCow,
    readonly sql: postgres.Sql,
    private readonly databaseUrl: string,
  ) {}

  /** `beside`: the database of this test run. The world makes one of its own next to it. */
  static async create(beside: string, chain: Parameters<typeof LocalChain.start>[0] = {}, cowPort = 0): Promise<World> {
    const databaseUrl = await ownDatabase(beside);
    const migrate = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      encoding: 'utf8',
    });
    if (migrate.status !== 0) throw new Error(`migrations failed:\n${migrate.stdout}${migrate.stderr}`);
    const local = await LocalChain.start(chain);
    const cow = new FakeCow(local);
    await cow.start(cowPort);
    const sql = postgres(databaseUrl, { infer: true, max: 2, onnotice: () => undefined, connection: { search_path: 'onchain_desk' } });
    const world = new World(local, cow, sql, databaseUrl);
    await world.identity.start();
    return world;
  }

  /** Starts a server and makes it the one that requests go to. */
  async start(options: { stopAt?: StopPoint; env?: Record<string, string> } = {}): Promise<OurProcess> {
    this.server = await OurProcess.server({
      ...this.door.settings,
      ...this.identity.settings,
      DATABASE_URL: this.databaseUrl,
      ONCHAIN_DESK_RPC_URL: this.chain.url,
      ONCHAIN_DESK_ORDER_BOOK_URL: this.cow.url,
      ONCHAIN_DESK_FEE_BPS: String(FEE_BPS),
      ONCHAIN_DESK_FEE_RECIPIENT: FEE_RECIPIENT,
      ONCHAIN_DESK_MAX_OFF_MARKET_BPS: String(MAX_OFF_MARKET_BPS),
      ONCHAIN_DESK_START_BLOCK: '0',
      ONCHAIN_DESK_READS_PER_MINUTE: '100000',
      ONCHAIN_DESK_READS_PER_MINUTE_IN_ALL: '100000',
      ONCHAIN_DESK_POLL_MS: '100',
      ONCHAIN_DESK_RETRY_SECONDS: '1',
      ONCHAIN_DESK_REQUESTS_PER_MINUTE: '10000',
      ONCHAIN_DESK_REQUESTS_PER_MINUTE_IN_ALL: '10000',
      ...(options.stopAt === undefined ? {} : { ONCHAIN_DESK_STOP_AT: options.stopAt }),
      ...options.env,
    });
    this.processes.add(this.server);
    return this.server;
  }

  /** Lets the server count everything there is, and leaves it behind, so that the next one starts with nothing to read. */
  async settled(): Promise<void> {
    const until = await this.chain.client.getBlockNumber();
    await this.chain.client.mine({ blocks: 15 });
    await this.until('everything to be counted', async () => BigInt((await this.ok('GET', '/v1/desk')).countedTo) >= until + 12n);
  }

  /** Does `work` while the server goes on answering but counts no block: it waits for the row that every count starts with. */
  async whileNothingIsCounted(work: () => Promise<void>): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`SELECT 1 FROM scan_cursor FOR UPDATE`;
      await work();
    });
  }

  /**
   * Everybody who could act has had their turn `times` over: the server has counted a new block, and the solver has gone through all orders.
   * For seeing that nothing happened.
   */
  async rounds(times = 6): Promise<void> {
    for (let i = 0; i < times; i++) {
      const [head, solved] = [await this.chain.client.getBlockNumber(), this.cow.rounds];
      await this.until(
        'the server and the solver to go round',
        async () => this.cow.rounds > solved + 1 && BigInt((await this.ok('GET', '/v1/desk')).countedTo) > head,
      );
    }
  }

  /** The relay anybody can run: no database and nothing of ours but the program. */
  relayAlone(fromBlock: bigint, env: Record<string, string> = {}): OurProcess {
    const relay = OurProcess.spawn('dist/relay-only.js', {
      RELAY_RPC_URL: this.chain.url,
      RELAY_ORDER_BOOK_URL: this.cow.url,
      RELAY_FROM_BLOCK: fromBlock.toString(),
      RELAY_POLL_MS: '150',
      RELAY_RETRY_SECONDS: '1',
      ...env,
    });
    this.processes.add(relay);
    return relay;
  }

  async kill(ours: OurProcess = this.server): Promise<void> {
    await ours.kill();
    this.processes.delete(ours);
  }

  async stop(): Promise<void> {
    for (const ours of this.processes) await ours.kill();
    await this.sql.end();
    await this.cow.stop();
    this.identity.stop();
    await this.chain.stop();
  }

  /** Makes a wallet somebody's, as their proof would. That the proof itself works is seen in `owners.test.ts`. */
  async link(wallet: Address, name: string): Promise<void> {
    this.people.set(wallet.toLowerCase(), name);
    await this.sql`
      INSERT INTO wallet_owners (wallet, person, signed_at) VALUES (${wallet.toLowerCase()}, ${this.door.account(name)}, 1)
      ON CONFLICT (wallet) DO UPDATE SET person = excluded.person`;
  }
  /** The owner of the wallet that a question names, in its path, its body or the number of an order. */
  private whose(path: string, body: unknown): string {
    const uid = /0x[0-9a-fA-F]{112}/.exec(path)?.[0];
    const wallet = uid
      ? `0x${uid.slice(66, 106)}`
      : (/wallets\/(0x[0-9a-fA-F]{40})/.exec(path)?.[1] ?? (body as { wallet?: string } | undefined)?.wallet);
    return this.people.get(String(wallet).toLowerCase()) ?? 'nobody';
  }

  /** `as`: who asks. The owner of the wallet, when it is not said. */
  async call<T = Record<string, any>>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    as: string = this.whose(path, body),
  ): Promise<Reply<T>> {
    const response = await fetch(`${this.server.url}${path}`, {
      method,
      headers: { ...this.door.says(as), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Reply<T>['body'] };
  }

  /** The same, but as the page does it: it waits until the last transaction is counted. */
  async counted<T = Record<string, any>>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Reply<T>> {
    let reply = await this.call<T>(method, path, body);
    for (let left = 200; reply.body.error?.code === 'onchain_desk.still_counting' && left > 0; left--) {
      await this.chain.client.mine({ blocks: 1 });
      await sleep(LOOK_MS);
      reply = await this.call<T>(method, path, body);
    }
    return reply;
  }

  /** The same, for calls that must succeed. */
  async ok<T = Record<string, any>>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const reply = await this.counted<T>(method, path, body);
    if (reply.status !== 200)
      throw new Error(`${method} ${path}: ${reply.status} ${JSON.stringify(reply.body)}\n${this.server.output.slice(-1500)}`);
    return reply.body;
  }

  /** Waits for something, mining a block every round so that the chain moves on as a real one does. */
  async until<T>(
    what: string,
    look: () => Promise<T | null | undefined | false>,
    options: { mine?: boolean; seconds?: number } = {},
  ): Promise<T> {
    const end = Date.now() + (options.seconds ?? 60) * 1000;
    for (;;) {
      const found = await look();
      if (found) return found;
      if (Date.now() > end) throw new Error(`waited too long for: ${what}\n${this.server?.output.slice(-3000)}`);
      if (options.mine !== false) await this.chain.client.mine({ blocks: 1 });
      await sleep(LOOK_MS);
    }
  }

  async customer(holds: { usdc?: number; weth?: number } = { usdc: 1_000, weth: 5 }): Promise<Customer> {
    const account = privateKeyToAccount(generatePrivateKey());
    await this.chain.client.setBalance({ address: account.address, value: parseEther('10') });
    if (holds.usdc) await this.chain.give(account.address, USDC.address, usdc(holds.usdc));
    if (holds.weth) await this.chain.give(account.address, WETH.address, eth(holds.weth));
    await this.link(account.address, `person-${this.people.size + 1}`);
    return new Customer(this, account);
  }

  /** This person presses "Freeze everything", or opens their account again. */
  freeze(who: Customer, on = true): void {
    const id = this.door.account(this.people.get(who.address.toLowerCase()) ?? 'nobody');
    if (on) this.identity.frozen.add(id);
    else this.identity.frozen.delete(id);
  }

  /** What the token itself says left one address, or came to it. Not read from our tables. */
  async moved(token: { address: Address }, who: { from?: Address; to?: Address }): Promise<bigint[]> {
    const range = { address: token.address, fromBlock: 0n, toBlock: 'latest' } as const;
    if (token.address === WETH.address) {
      const args = { ...(who.from ? { src: who.from } : {}), ...(who.to ? { dst: who.to } : {}) };
      return (await this.chain.client.getLogs({ ...range, event: WETH_TRANSFER[0], args })).map((l) => l.args.wad!);
    }
    return (await this.chain.client.getLogs({ ...range, event: TRANSFER[0], args: who })).map((l) => l.args.value!);
  }
}
