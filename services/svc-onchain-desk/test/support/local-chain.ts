import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sleep } from '@intafaced/contracts/sleep';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import {
  concatHex,
  createTestClient,
  encodeAbiParameters,
  encodeFunctionData,
  getCreate2Address,
  http,
  pad,
  parseAbi,
  parseEther,
  publicActions,
  walletActions,
  zeroHash,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { mnemonicToAccount, type HDAccount } from 'viem/accounts';
import { CHAIN, COW, TOKENS } from '../../src/chain/network.js';
import { ONE } from '../../src/money.js';
import { must } from '../../src/must.js';
import { note } from './leftovers.js';
import { realCode, REAL } from './real-code.js';

/**
 * A local chain with Sepolia's chain id, and at Sepolia's addresses the real code of CoW Protocol, WETH and Circle's USDC. Ours are
 * the price feeds (their prices are set by the test), the market a solver trades with, and our two contracts. So the
 * server under test runs with exactly the settings it has on the real test network.
 */
const tokenNamed = (symbol: string) =>
  must(
    TOKENS.find((t) => t.symbol === symbol),
    symbol,
  );
export const [USDC, WETH] = [tokenNamed('USDC'), tokenNamed('WETH')];
/** TEST values. The real ones are the owner's. */
export const MAX_OPEN_FOR = 3_600;
export const MAX_TOLERANCE_BPS = 500;

interface Artifact {
  abi: Abi;
  bytecode: Hex;
  code?: Hex;
}
const artifact = (name: string): Artifact =>
  JSON.parse(
    readFileSync(new URL(`../../../../packages/onchain-desk-solidity/artifacts/${name}.json`, import.meta.url), 'utf8'),
  ) as Artifact;

const SETUP = parseAbi([
  'function initialize(string tokenName, string tokenSymbol, string tokenCurrency, uint8 tokenDecimals, address newMasterMinter, address newPauser, address newBlacklister, address newOwner)',
  'function configureMinter(address minter, uint256 minterAllowedAmount) returns (bool)',
  'function mint(address to, uint256 amount) returns (bool)',
  'function deposit() payable',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function addSolver(address solver)',
  'function push(int256 answer)',
  'function setPrice(address sell, address buy, uint256 up, uint256 down)',
]);
const PROXY_CODE_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

/** Foundry's public test phrase. These accounts are known to everybody and exist only on local chains. */
const PHRASE = 'test test test test test test test test test test test junk';
export const localAccount = (index: number) => mnemonicToAccount(PHRASE, { addressIndex: index });
export const SOLVER = 8;
/** How long to wait before looking again. */
export const LOOK_MS = 100;
export const ADMIN = 9;

const ANVIL_IMAGE = 'ghcr.io/foundry-rs/foundry:v1.5.1';
/** The program of this computer, or null where it isn't installed. */
function anvilPath(): string | null {
  const name = process.platform === 'win32' ? 'anvil.exe' : 'anvil';
  const own = join(homedir(), '.foundry', 'bin', name);
  const path = process.env.ANVIL ?? (existsSync(own) ? own : name);
  return spawnSync(path, ['--version'], { stdio: 'ignore' }).error === undefined ? path : null;
}
const clear = (container: string) => void spawnSync('docker', ['rm', '--force', container], { stdio: 'ignore', timeout: 30_000 });

/** `account`: one of ours by its number, or a whole one. */
export function chainClient(url: string, account: number | HDAccount = ADMIN) {
  return createTestClient({
    mode: 'anvil',
    chain: CHAIN,
    // All that the network holds comes in one answer, and grows with every block. viem alone stops reading at 10 MB.
    transport: http(url, { retryCount: 0, timeout: 30_000, maxResponseBodySize: false }),
    account: typeof account === 'number' ? localAccount(account) : account,
    pollingInterval: 50,
  })
    .extend(publicActions)
    .extend(walletActions);
}
export type LocalClient = ReturnType<typeof chainClient>;

const sender =
  (client: LocalClient) =>
  async (to: Address, functionName: string, args: readonly unknown[], value = 0n): Promise<void> => {
    const abi: Abi = SETUP;
    const hash = await client.sendTransaction({ to, data: encodeFunctionData({ abi, functionName, args }), value });
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`setting up the local chain failed at ${functionName}`);
  };

const REPEAT_SETUP = [
  { type: 'address' },
  { type: 'uint32' },
  { type: 'uint16' },
  {
    type: 'tuple[]',
    components: [
      { name: 'token', type: 'address' },
      { name: 'feed', type: 'address' },
      { name: 'maxAge', type: 'uint32' },
    ],
  },
] as const;

export interface Anvil {
  readonly url: string;
  readonly client: LocalClient;
  /** When the program has ended, by itself too. */
  readonly gone: Promise<void>;
  readonly stop: () => Promise<void>;
}
/**
 * An empty chain with this id. `image`: run it from this Docker image, under a name that holds its port, so that one which a crash has left
 * behind is cleared first. Without it the program of this computer is used, and where there is none, as on GitHub's machines, the pinned image.
 * `more`: further words for it. `finalAfter`: how many blocks lie on top of a final one. `spare`: how many states it has of before that one.
 */
export async function startAnvil(
  chainId: number,
  options: { port?: number; image?: string; finalAfter?: number; spare?: number; more?: readonly string[] } = {},
): Promise<Anvil> {
  // Only here, for the tests: practice runs where that package isn't built, and always says its port.
  const port = options.port ?? (await (await import('@intafaced/feature-test-kit')).freePort());
  const url = `http://127.0.0.1:${port}`;
  const own = options.image ? null : anvilPath();
  const container = `intafaced-onchain-chain-${port}`;
  const docker = ['run', '--rm', '--init', '--name', container, '--network', 'host', '--memory', '1g', '--cpus', '1'];
  const [program, before] = own === null ? ['docker', [...docker, '--entrypoint', 'anvil', options.image || ANVIL_IMAGE]] : [own, []];
  if (own === null) clear(container);
  // The last states stay in memory and none is written to the disk, where one long run would fill gigabytes.
  const words = [
    '--port',
    String(port),
    '--chain-id',
    String(chainId),
    '--hardfork',
    'cancun',
    '--silent',
    '--prune-history',
    String((options.finalAfter ?? 64) + (options.spare ?? 192)),
  ];
  if (options.finalAfter !== undefined) words.push('--slots-in-an-epoch', String(options.finalAfter / 2));
  const child = spawn(program, [...before, ...words, ...(options.more ?? [])], { stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  child.stderr.on('data', (some: Buffer) => (said = (said + some.toString()).slice(-2_000)));
  let ended: string | null = null;
  if (child.pid !== undefined && own !== null) note({ mark: `--port ${port} `, pid: child.pid });
  const gone = new Promise<void>((resolve) => {
    const end = (how: string) => {
      ended = how;
      resolve();
    };
    child.once('exit', (code, signal) => end(`it ended with ${code ?? signal}`));
    child.once('error', (err) => end(err.message));
  });
  const client = chainClient(url);
  // The image may have to be fetched first.
  for (let left = own === null ? 1_200 : 200; ; left--) {
    try {
      await client.getChainId();
      break;
    } catch (err) {
      // One that has ended never answers. What it said last is the reason, and two minutes later nobody can say it any more.
      if (ended !== null) throw new Error(`the local chain could not start on port ${port}: ${ended}\n${said}`, { cause: err });
      if (left === 0) throw err;
      await sleep(LOOK_MS);
    }
  }
  const stop = async () => {
    // Ending Docker's own program would leave the chain running.
    if (own === null) clear(container);
    child.kill('SIGKILL');
    await gone;
  };
  return { url, client, gone, stop };
}

/** What our two contracts are made with, in the order they are made in. */
const OURS = [
  {
    name: 'repeatOrder',
    setup: encodeAbiParameters(REPEAT_SETUP, [
      COW.accounts.address,
      MAX_OPEN_FOR,
      MAX_TOLERANCE_BPS,
      TOKENS.map((t) => ({ token: t.address, feed: t.feed, maxAge: t.maxPriceAge })),
    ]),
  },
  { name: 'stopOrder', setup: encodeAbiParameters([{ type: 'address' }], [NETWORK.ours.repeatOrder]) },
] as const;
/** The contract that makes others at an address that follows from their code. Its address is the same on every network, and Anvil begins with it. */
const MAKER = '0x4e59b44847b379578588920cA78FbF26c0B4956C';

/** Makes one of ours, and refuses when it doesn't stand where the service and the screen expect it. */
async function standsAt(client: LocalClient, name: 'repeatOrder' | 'stopOrder', setup: Hex): Promise<void> {
  const { bytecode } = artifact(name === 'repeatOrder' ? 'RepeatOrder' : 'StopOrder');
  const code = concatHex([bytecode, setup]);
  const address = getCreate2Address({ from: MAKER, salt: zeroHash, bytecode: code });
  if (address !== NETWORK.ours[name])
    throw new Error(`our contract has changed: write ${address} for ${name} into packages/onchain-desk-contract/src/network.ts`);
  const hash = await client.sendTransaction({ to: MAKER, data: concatHex([zeroHash, code]) });
  if ((await client.waitForTransactionReceipt({ hash })).status !== 'success') throw new Error(`${name} could not be made`);
}

/** CoW's real code, both tokens, their price feeds, a market and our own contracts, on an empty chain that makes a block for every transaction. */
export async function furnish(client: LocalClient): Promise<Address> {
  const code = await realCode();
  for (const [name, { address }] of Object.entries(REAL) as [keyof typeof REAL, { address: Address }][])
    await client.setCode({ address: name === 'usdc' ? USDC.address : address, bytecode: code[name] });

  const admin = localAccount(ADMIN).address;
  const send = sender(client);
  // The list of solvers: which code the proxy uses, that it is set up, and who manages it. Then our solver goes on it.
  await client.setStorageAt({ address: REAL.solvers.address, index: PROXY_CODE_SLOT, value: pad(REAL.solversCode.address) });
  await client.setStorageAt({ address: REAL.solvers.address, index: 0, value: pad(`${admin}0001`) });
  await send(REAL.solvers.address, 'addSolver', [localAccount(SOLVER).address]);
  await send(USDC.address, 'initialize', ['USDC', 'USDC', 'USD', 6, admin, admin, admin, admin]);
  await send(USDC.address, 'configureMinter', [admin, ONE]);
  // WETH keeps its decimals in its third slot.
  await client.setStorageAt({ address: WETH.address, index: 2, value: pad('0x12') });
  for (const token of TOKENS) await client.setCode({ address: token.feed, bytecode: artifact('TestFeed').code! });

  const made = await client.sendTransaction({ data: artifact('TestMarket').bytecode });
  const market = (await client.waitForTransactionReceipt({ hash: made })).contractAddress!;
  for (const { name, setup } of OURS) await standsAt(client, name, setup);
  await client.setBalance({ address: admin, value: parseEther('10000000') });
  const chain = new LocalChain('', client, market, async () => undefined);
  await chain.give(market, USDC.address, 100_000_000n * 10n ** 6n);
  await chain.give(market, WETH.address, parseEther('100000'));
  return market;
}

export class LocalChain {
  constructor(
    readonly url: string,
    readonly client: LocalClient,
    readonly market: Address,
    readonly stop: () => Promise<void>,
  ) {}

  readonly repeatOrder = NETWORK.ours.repeatOrder;

  /** `blockSeconds` mines on a clock; without it every transaction gets its own block and tests mine the rest. */
  static async start(options: { blockSeconds?: number; port?: number } = {}): Promise<LocalChain> {
    const { url, client, stop } = await startAnvil(CHAIN.id, options.port === undefined ? {} : { port: options.port });
    const chain = new LocalChain(url, client, await furnish(client), stop);
    await chain.setPrice(2_000);
    await client.mine({ blocks: 3 });
    if (options.blockSeconds !== undefined) await client.setIntervalMining({ interval: options.blockSeconds });
    return chain;
  }

  send(to: Address, functionName: string, args: readonly unknown[], value = 0n): Promise<void> {
    return sender(this.client)(to, functionName, args, value);
  }

  async give(to: Address, token: Address, units: bigint): Promise<void> {
    if (token === USDC.address) return this.send(token, 'mint', [to, units]);
    await this.send(token, 'deposit', [], units);
    await this.send(token, 'transfer', [to, units]);
  }

  /** Dollars for one ETH, at Chainlink and at the market. `market` lets the two differ. */
  async setPrice(dollars: number, market = dollars): Promise<void> {
    await this.pushPrices(dollars);
    await this.setMarket(market);
  }

  async setMarket(dollars: number): Promise<void> {
    const cents = BigInt(Math.round(dollars * 100));
    // One WETH (10^18) is that many dollars (10^6 each).
    await this.send(this.market, 'setPrice', [WETH.address, USDC.address, cents * 10n ** 4n, ONE]);
    await this.send(this.market, 'setPrice', [USDC.address, WETH.address, ONE, cents * 10n ** 4n]);
  }

  async pushPrices(dollars: number): Promise<void> {
    await this.send(USDC.feed, 'push', [100_000_000n]);
    await this.send(WETH.feed, 'push', [BigInt(Math.round(dollars * 100)) * 1_000_000n]);
  }

  async now(): Promise<number> {
    return Number((await this.client.getBlock()).timestamp);
  }

  /** The next block is at this second, and it is mined. */
  async goTo(time: number): Promise<void> {
    if ((await this.now()) >= time) return;
    await this.client.setNextBlockTimestamp({ timestamp: BigInt(time) });
    await this.client.mine({ blocks: 1 });
  }
}
