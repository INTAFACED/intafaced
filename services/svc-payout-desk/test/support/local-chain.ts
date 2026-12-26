import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { freePort, until } from '@intafaced/feature-test-kit';
import {
  createTestClient,
  encodeFunctionData,
  http,
  parseAbi,
  publicActions,
  walletActions,
  type Address,
  type Hex,
  type HttpTransport,
  type PublicActions,
  type TestClient,
  type WalletActions,
} from 'viem';
import { mnemonicToAccount, type HDAccount } from 'viem/accounts';
import { PAYOUT_DESK } from '../../src/chain/artifact.js';
import { CHAIN, TOKEN } from '../../src/chain/network.js';

/**
 * A local chain with Base Sepolia's chain id and Circle's own USDC code at Circle's own address, so the server under test runs with
 * exactly the settings it has on the real test network.
 */

const usdc = JSON.parse(readFileSync(new URL('../fixtures/circle-usdc.json', import.meta.url), 'utf8')) as {
  implementation: { code: Hex };
  signatureChecker: { address: Address; code: Hex };
};
const SETUP = parseAbi([
  'function initialize(string tokenName, string tokenSymbol, string tokenCurrency, uint8 tokenDecimals, address newMasterMinter, address newPauser, address newBlacklister, address newOwner)',
  'function initializeV2(string newName)',
  'function initializeV2_1(address lostAndFound)',
  'function initializeV2_2(address[] accountsToBlacklist, string newSymbol)',
  'function configureMinter(address minter, uint256 minterAllowedAmount) returns (bool)',
  'function mint(address to, uint256 amount) returns (bool)',
  'function blacklist(address account)',
  'function unBlacklist(address account)',
]);
const safeCode = JSON.parse(readFileSync(new URL('../fixtures/safe-1.4.1.json', import.meta.url), 'utf8')) as Record<
  'singleton' | 'fallbackHandler' | 'proxyFactory',
  { address: Address; code: Hex }
>;
const SAFE_SETUP = parseAbi([
  'function createProxyWithNonce(address singleton, bytes initializer, uint256 saltNonce) returns (address proxy)',
  'function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)',
]);
const NOBODY = '0x0000000000000000000000000000000000000000';
/** How many blocks lie on top of a final one. On Base it is about 15 minutes. */
export const FINAL_AFTER = 20;
/** Foundry's public test phrase. These accounts are known to everybody and exist only on local chains. */
const PHRASE = 'test test test test test test test test test test test junk';
export const localAccount = (index: number) => mnemonicToAccount(PHRASE, { addressIndex: index });
export const localKey = (index: number): Hex => `0x${Buffer.from(localAccount(index).getHdKey().privateKey!).toString('hex')}`;

/** Never skipped in silence: whoever asks for the tests on Anvil has to have it. */
export function needAnvil(): void {
  const found = spawnSync(anvilPath(), ['--version'], { encoding: 'utf8' });
  if (found.status !== 0)
    throw new Error('Anvil is not on this computer, and these tests need it: https://getfoundry.sh, or name it in ANVIL');
}
function anvilPath(): string {
  const name = process.platform === 'win32' ? 'anvil.exe' : 'anvil';
  const own = join(homedir(), '.foundry', 'bin', name);
  return process.env.ANVIL ?? (existsSync(own) ? own : name);
}

/** Written out: what TypeScript works out by itself has names in it that a newer viem does not give away. */
export type LocalClient = TestClient<'anvil', HttpTransport, typeof CHAIN, HDAccount> &
  PublicActions<HttpTransport, typeof CHAIN, HDAccount> &
  WalletActions<typeof CHAIN, HDAccount>;
function chainClient(url: string): LocalClient {
  return createTestClient({ mode: 'anvil', chain: CHAIN, transport: http(url), account: localAccount(9), pollingInterval: 50 })
    .extend(publicActions)
    .extend(walletActions);
}

export interface LocalChain {
  readonly url: string;
  /** How many blocks lie on top of a final one. */
  readonly finalAfter: number;
  readonly client: LocalClient;
  /** The payout contract, put there by an ordinary transaction. */
  readonly contract: Address;
  mint(to: Address, units: bigint): Promise<void>;
  /** What Circle can do to an address: the token refuses every transfer to and from it. */
  block(who: Address): Promise<void>;
  unblock(who: Address): Promise<void>;
  /** A real Safe, made by Safe's own factory. */
  newSafe(owners: readonly Address[], threshold: number): Promise<Address>;
  stop(): Promise<void>;
}

/** `blockSeconds` mines on a clock; without it every transaction gets its own block and tests mine the rest. */
export async function startLocalChain(options: { blockSeconds?: number; port?: number; finalAfter?: number } = {}): Promise<LocalChain> {
  const finalAfter = options.finalAfter ?? FINAL_AFTER;
  const port = options.port ?? (await freePort());
  const url = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn(
    anvilPath(),
    [
      '--port',
      String(port),
      '--chain-id',
      String(CHAIN.id),
      '--silent',
      '--slots-in-an-epoch',
      String(finalAfter / 2),
      // Without this Anvil writes every old state to the disk, up to 7 GB for one long run. It must remember more than can be replaced.
      '--prune-history',
      String(finalAfter + 64),
    ],
    { stdio: 'ignore' },
  );
  let stopping = false;
  // Also when the tests end by an error or are told to stop.
  const last = () => child.kill('SIGKILL');
  process.once('exit', last);
  const gone = new Promise<void>((resolve) =>
    child.once('exit', (code, signal) => {
      // Everything after this fails in odd ways, so say what it was.
      if (!stopping)
        process.stderr.write(`THE LOCAL CHAIN DIED: code ${code}, signal ${signal}
`);
      resolve();
    }),
  );
  const client = chainClient(url);
  const answers = () =>
    client.getChainId().then(
      () => true,
      () => false,
    );
  await until('the local chain to answer', answers, (is) => is);
  await client.setCode({ address: TOKEN, bytecode: usdc.implementation.code });
  await client.setCode({ address: usdc.signatureChecker.address, bytecode: usdc.signatureChecker.code });
  const admin = localAccount(9).address;
  const token = { address: TOKEN, abi: SETUP } as const;
  // One after the other: all of these come from one account, and two at once would take the same number.
  let queue: Promise<unknown> = Promise.resolve();
  const sent = (send: () => Promise<Hex>): Promise<void> => {
    const done = queue.then(async () => {
      const receipt = await client.waitForTransactionReceipt({ hash: await send() });
      if (receipt.status !== 'success') throw new Error('setting up the local token failed');
    });
    queue = done.catch(() => undefined);
    return done;
  };
  await sent(() =>
    client.writeContract({ ...token, functionName: 'initialize', args: ['USDC', 'USDC', 'USD', 6, admin, admin, admin, admin] }),
  );
  await sent(() => client.writeContract({ ...token, functionName: 'initializeV2', args: ['USDC'] }));
  await sent(() => client.writeContract({ ...token, functionName: 'initializeV2_1', args: [localAccount(8).address] }));
  await sent(() => client.writeContract({ ...token, functionName: 'initializeV2_2', args: [[], 'USDC'] }));
  await sent(() => client.writeContract({ ...token, functionName: 'configureMinter', args: [admin, 1_000_000_000_000_000_000n] }));
  for (const part of [safeCode.singleton, safeCode.fallbackHandler, safeCode.proxyFactory])
    await client.setCode({ address: part.address, bytecode: part.code });
  const deployed = await client.waitForTransactionReceipt({
    hash: await client.sendTransaction({ data: PAYOUT_DESK.creationCode, to: null } as never),
  });
  // Some seconds between them: on the real network the final block is always older than what we wait for before we say "paid".
  await client.mine({ blocks: 3, interval: 5 });
  if (options.blockSeconds !== undefined) await client.setIntervalMining({ interval: options.blockSeconds });
  return {
    url,
    finalAfter,
    client,
    contract: deployed.contractAddress!,
    block: (who) => sent(() => client.writeContract({ ...token, functionName: 'blacklist', args: [who] })),
    unblock: (who) => sent(() => client.writeContract({ ...token, functionName: 'unBlacklist', args: [who] })),
    newSafe: async (owners, threshold) => {
      const initializer = encodeFunctionData({
        abi: SAFE_SETUP,
        functionName: 'setup',
        args: [owners, BigInt(threshold), NOBODY, '0x', safeCode.fallbackHandler.address, NOBODY, 0n, NOBODY],
      });
      const call = {
        address: safeCode.proxyFactory.address,
        abi: SAFE_SETUP,
        functionName: 'createProxyWithNonce',
        args: [safeCode.singleton.address, initializer, BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000))],
      } as const;
      const { result } = await client.simulateContract(call);
      await sent(() => client.writeContract(call));
      return result;
    },
    mint: (to, units) => sent(() => client.writeContract({ ...token, functionName: 'mint', args: [to, units] })),
    stop: async () => {
      stopping = true;
      process.removeListener('exit', last);
      child.kill('SIGKILL');
      await gone;
    },
  };
}
