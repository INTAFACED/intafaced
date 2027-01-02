import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hexOf, sure } from '@intafaced/feature-kit';
import {
  freePort,
  pretendFrontDoor,
  pretendIdentity,
  startPostgres,
  type LocalPostgres,
  type PretendIdentity,
} from '@intafaced/feature-test-kit';
import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import {
  dayDoor,
  leavesDoor,
  MONEY_DAY,
  MONEY_FOR,
  MONEY_OFF,
  MONEY_ON,
  MONEY_OPEN,
  MONEY_RECEIPTS,
  moneyDoor,
  ROOMS,
  toSeconds,
  toUnits,
  type DayDoor,
  type LeavesDoor,
  type MoneyDoor,
  type Receipt,
  type Room,
  type Terms,
} from '@intafaced/money-contract';
import type { MoneyWorld, Payer } from '@intafaced/money-contract/laws';
import { anyMix, CALM, Provider, Usdc, USDC_ABI, World, type ProviderOptions } from '@intafaced/pretend-chain';
import postgres from 'postgres';
import { encodeFunctionData, erc20Abi, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { readSettings } from '../../src/env.js';
import { build, type Running } from '../../src/server.js';
import { PretendCards } from './cards.js';
import { pretendNotify, type PretendNotify } from './notify.js';
import { PretendSavings } from './savings.js';

const HERE = fileURLToPath(new URL('../..', import.meta.url));
export const USD: Address = '0x000000000000000000000000000000000000d011';
const ANYBODY: Address = '0x00000000000000000000000000000000000a11ce';
const SERVICE = {
  'people-pay': 'svc-personal-pay',
  'get-paid': 'svc-get-paid',
  save: 'svc-savings',
  payouts: 'svc-payout-desk',
} as const satisfies Record<Room, string>;
const MOVE = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'nonce', type: 'bytes32' },
] as const;
const CANCEL = [
  { name: 'authorizer', type: 'address' },
  { name: 'nonce', type: 'bytes32' },
] as const;

/** As the beta gives a room its database: one schema, few connections, and no right to anything else. */
async function itsOwn(url: string, copies: number): Promise<string> {
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  await sql`CREATE ROLE svc_money LOGIN PASSWORD 'test' CONNECTION LIMIT ${sql.unsafe(String(6 * copies))}`;
  await sql`CREATE SCHEMA money AUTHORIZATION svc_money`;
  await sql.end();
  return Object.assign(new URL(url), { username: 'svc_money', password: 'test' }).href;
}

export interface Options {
  /** Several nodes behind one address, of which some are wrong: a number for the mix. */
  readonly shaky?: number;
  /** Which nodes, and what goes wrong with them. */
  readonly mix?: ProviderOptions;
  /** So many copies of the service on the same tables. One, if nothing is said. */
  readonly copies?: number;
  /** Nobody has said yet what they had promised before. */
  readonly notCarried?: boolean;
  /** So many seconds the network's clock is behind ours at the start. */
  readonly behind?: number;
  /** Other settings of the service. */
  readonly env?: Readonly<Record<string, string>>;
}

/** The real service with a Postgres of its own, asked over HTTP, and the pretend network with Circle's dollars. */
export class Service implements MoneyWorld {
  running!: Running;
  /** The others, each with an address of its own. */
  readonly others: { readonly url: string; readonly running: Running }[] = [];
  private readonly keys = new Map<string, PrivateKeyAccount>();
  private readonly people = new Map<string, string>();
  private constructor(
    readonly network: World,
    readonly usdc: Usdc,
    readonly savings: PretendSavings,
    readonly cards: PretendCards,
    readonly provider: Provider,
    readonly database: string,
    private readonly server: LocalPostgres,
    readonly env: Record<string, string>,
    private readonly front: ReturnType<typeof pretendFrontDoor>,
    readonly whoFroze: PretendIdentity,
    /** Whoever knows on which devices and addresses somebody hears. */
    readonly ways: PretendNotify,
  ) {}

  static async start({ shaky, mix, copies = 1, notCarried = false, behind = 0, env = {} }: Options = {}): Promise<Service> {
    const network = new World({ chainId: 84532, speed: 'brisk', seed: shaky ?? 1, start: Math.floor(Date.now() / 1000) - behind });
    const usdc = new Usdc(network, USD);
    const savings = new PretendSavings(network, usdc);
    const cards = new PretendCards(network, usdc);
    await network.blocks(40);
    const provider = new Provider(network, mix ?? (shaky === undefined ? CALM : { ...anyMix(shaky), seed: shaky }));
    // It has to be there at the start. What goes wrong goes wrong later.
    provider.calm = true;
    const [node, server, port] = await Promise.all([provider.listen(), startPostgres('money'), freePort()]);
    const database = await itsOwn(await server.database('money_test'), copies);
    const done = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      cwd: HERE,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: database },
    });
    if (done.status !== 0) throw new Error(`the tables could not be made:\n${done.stdout}${done.stderr}`);
    const [front, secret] = [pretendFrontDoor(), randomBytes(32).toString('hex')];
    const [whoFroze, ways] = await Promise.all([pretendIdentity(secret), pretendNotify(secret)]);
    const own = {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'fatal',
      HTTP_PORT: String(port),
      DATABASE_URL: database,
      MONEY_RPC_URL: node,
      MONEY_TOKEN: USD,
      MONEY_ROOMS: ROOMS.join(','),
      MONEY_POLL_MS: '60000',
      INTERNAL_SERVICE_SECRET: secret,
      IDENTITY_URL: whoFroze.url,
      NOTIFY_URL: ways.url,
      INTERNAL_SERVICE_BODY_BIND: 'require',
      ...front.settings,
      ...env,
    };
    const service = new Service(network, usdc, savings, cards, provider, database, server, own, front, whoFroze, ways);
    service.running = await service.serve(port);
    for (let left = copies - 1; left > 0; left--) {
      const its = await freePort();
      service.others.push({ url: `http://127.0.0.1:${its}`, running: await service.serve(its) });
    }
    if (!notCarried) for (const room of ROOMS) await service.door(room).carry({ rows: [], last: true });
    provider.calm = false;
    await service.look();
    return service;
  }
  private async serve(port: number): Promise<Running> {
    const old = { ...process.env };
    Object.assign(process.env, this.env, { HTTP_PORT: String(port) });
    const running = await build(readSettings());
    process.env = old;
    await running.server.listen({ host: '127.0.0.1', port });
    return running;
  }
  /** The process ends in the middle of whatever it does, and another one begins on the same tables. */
  async again(url = this.url): Promise<void> {
    const other = this.others.findIndex((one) => one.url === url);
    if (other < 0) {
      await this.running.close();
      this.running = await this.serve(Number(this.env.HTTP_PORT));
    } else {
      await sure(this.others[other]).running.close();
      this.others[other] = { url, running: await this.serve(Number(new URL(url).port)) };
    }
  }
  async stop(): Promise<void> {
    await Promise.all([this.running, ...this.others.map(({ running }) => running)].map((one) => one.close()));
    await Promise.all([this.provider.close(), this.whoFroze.close(), this.ways.close()]);
    await this.server.stop();
  }

  get url(): string {
    return `http://127.0.0.1:${this.env.HTTP_PORT}`;
  }
  get secret(): string {
    return sure(this.env.INTERNAL_SERVICE_SECRET);
  }
  /** `url`: at another copy than the first one. */
  door = (room: Room, url = this.url, timeoutMs = 20_000): MoneyDoor =>
    moneyDoor({ s2s: undefined, url, service: SERVICE[room], secret: this.secret, timeoutMs });

  spending = (): DayDoor => dayDoor({ s2s: undefined, url: this.url, secret: this.secret, timeoutMs: 20_000 });
  /** What a wallet asks before it signs a payment of its own. */
  leaves = (): LeavesDoor => leavesDoor({ s2s: undefined, url: this.url, secret: this.secret, timeoutMs: 20_000 });
  /** A plain transfer that the wallet itself sends. */
  transfer(wallet: string, to: string, amount: string): void {
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [hexOf(to), toUnits(amount)] });
    this.network.send({ from: hexOf(wallet), to: USD, data });
  }
  someone = (): string => {
    const name = `p${this.people.size}`;
    const id = this.front.account(name);
    this.people.set(id, name);
    return id;
  };
  /** Through the front door, as the app asks. */
  payer(userId: string): Payer {
    const sign = () => this.front.says(sure(this.people.get(userId)));
    const errorOf = (path: string, status: number, body: string) => new Error(`${path} answered ${status} ${body}`);
    // The app sends `{}` with a call that takes nothing.
    const fetcher: typeof fetch = (to, init) => fetch(to, init?.method === 'POST' ? { ...init, body: init.body ?? '{}' } : init);
    const at = { baseUrl: this.url, sign, errorOf, fetcher };
    return {
      whatFor: (transaction) =>
        callHttpRecord(MONEY_FOR, {
          ...at,
          input: undefined,
          fetcher: (to, init) => fetch(`${String(to)}?transaction=${transaction}`, init),
        }),
      receipts: async () => {
        const all: Receipt[] = [];
        for (let next: string | null = null; ;) {
          const query: string = next === null ? '' : `?before=${next}`;
          const page = await callHttpRecord(MONEY_RECEIPTS, {
            ...at,
            input: undefined,
            fetcher: (to, init) => fetch(`${String(to)}${query}`, init),
          });
          all.push(...page.receipts);
          next = page.next;
          if (next === null) return all;
        }
      },
      open: () => callHttpRecord(MONEY_OPEN, { ...at, input: undefined }),
      off: () => callHttpRecord(MONEY_OFF, { ...at, input: undefined }),
      on: () => callHttpRecord(MONEY_ON, { ...at, input: undefined }),
      day: (day) => callHttpRecord(MONEY_DAY, { ...at, input: { day } }),
    };
  }

  // ---------------------------------------------------------------- MoneyWorld

  get now(): string {
    return new Date(Number(this.network.newest.ms)).toISOString().replace(/\.\d+Z$/, '.000Z');
  }
  wallet = (): string => {
    const account = privateKeyToAccount(generatePrivateKey());
    this.keys.set(account.address.toLowerCase(), account);
    return account.address.toLowerCase();
  };
  give = (wallet: string, amount: string): void => this.usdc.give(hexOf(wallet), toUnits(amount));

  /** Signed by the wallet and sent by anybody, as every payment of ours is. */
  async send(wallet: string, terms: Pick<Terms, 'amount' | 'to' | 'nonce' | 'validFrom' | 'diesAt'>): Promise<void> {
    const message = {
      from: hexOf(wallet),
      to: hexOf(terms.to),
      value: toUnits(terms.amount),
      validAfter: terms.validFrom === null ? 0n : toSeconds(terms.validFrom),
      validBefore: toSeconds(terms.diesAt),
      nonce: hexOf(terms.nonce),
    };
    const signature = await sure(this.keys.get(wallet)).signTypedData({
      domain: this.usdc.domain,
      types: { TransferWithAuthorization: MOVE },
      primaryType: 'TransferWithAuthorization',
      message,
    });
    const { from, to, value, validAfter, validBefore, nonce } = message;
    const args = [from, to, value, validAfter, validBefore, nonce, signature] as const;
    this.network.send({
      from: ANYBODY,
      to: USD,
      data: encodeFunctionData({ abi: USDC_ABI, functionName: 'transferWithAuthorization', args }),
    });
  }
  async pay(wallet: string, terms: Terms): Promise<void> {
    await this.send(wallet, terms);
    await this.network.blocks(1);
  }
  async cancel(wallet: string, nonce: string): Promise<void> {
    const signature = await sure(this.keys.get(wallet)).signTypedData({
      domain: this.usdc.domain,
      types: { CancelAuthorization: CANCEL },
      primaryType: 'CancelAuthorization',
      message: { authorizer: hexOf(wallet), nonce: hexOf(nonce) },
    });
    const data = encodeFunctionData({
      abi: USDC_ABI,
      functionName: 'cancelAuthorization',
      args: [hexOf(wallet), hexOf(nonce), signature],
    });
    this.network.send({ from: ANYBODY, to: USD, data });
    await this.network.blocks(1);
  }
  async pass(seconds: number): Promise<void> {
    // A day in one go, and then enough blocks for the one before to be final.
    if (seconds > 200) {
      await this.network.jump(seconds - 100);
      await this.network.pass(100);
    } else await this.network.pass(seconds);
    await this.look();
  }
  async takeBack(blocks: number): Promise<void> {
    await this.network.replace({ blocks: Math.min(blocks, this.network.replaceable), keep: 'none' });
    await this.network.blocks(1);
  }
  private seen = true;
  see(sees: boolean): void {
    this.seen = sees;
    this.provider.aim = sees ? null : () => ({ fault: 'error' });
  }
  freeze = (userId: string, frozen: boolean): void => this.whoFroze[frozen ? 'freeze' : 'thaw'](userId);
  identity = (says: boolean): void => this.whoFroze.is(says ? 'fine' : 'broken');
  /** Two rounds: what is seen in one is certain in the next. */
  async look(): Promise<void> {
    if (!this.seen) return;
    for (let left = 60, good = 0; good < 2; left--) {
      if (left === 0) throw new Error('the watch never had a whole round');
      if ((await this.running.watch.look().catch(() => null)) === 0) good++;
    }
  }
}
