import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { hexOf } from '@intafaced/feature-kit';
import { freePort, takeBack, until } from '@intafaced/feature-test-kit';
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeDeployData,
  http,
  parseAbi,
  parseEther,
  type Address,
  type Hex,
  type HttpTransport,
  type PublicClient,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { z } from 'zod';
import { TOKEN_ABI } from '../../src/network.js';
import { inTurn } from '../../src/turns.js';

/** The beta's test dollars, by the very code that the local stack puts on its chain, at the address the app's wallet reads. */
export const USD = '0x000000000000000000000000000000000000d011';
const artifact = z
  .object({ bytecode: z.string() })
  .parse(JSON.parse(readFileSync(new URL('../../../svc-protocol/contracts/out/TestToken.json', import.meta.url), 'utf8')));
const MINT = parseAbi(['constructor(string name, string symbol, uint8 decimals)', 'function mint(address to, uint256 amount)']);

const SPEND = parseAbi(['function transfer(address to, uint256 amount) returns (bool)']);

/** Anvil on this computer, or where only that is there, the container that our other chain tests use. */
function anvilOn(port: string): { program: string; words: string[]; end: () => void } {
  const words = ['--port', port, '--chain-id', String(baseSepolia.id), '--silent', '--slots-in-an-epoch', String(FINAL_AFTER / 2)];
  // Without this Anvil writes every old state to the disk and leaves it there. It must remember more than can be replaced.
  words.push('--prune-history', String(FINAL_AFTER + 64));
  const own = join(homedir(), '.foundry', 'bin', 'anvil');
  const program = process.env.ANVIL ?? (existsSync(own) ? own : 'anvil');
  if (spawnSync(program, ['--version']).status === 0) return { program, words, end: () => undefined };
  const name = `get-paid-test-${port}`;
  const image = ['--network', 'host', '--entrypoint', 'anvil', 'ghcr.io/foundry-rs/foundry:v1.5.1'];
  return {
    program: 'docker',
    words: ['run', '--rm', '--name', name, ...image, ...words],
    end: () => void spawnSync('docker', ['kill', name], { stdio: 'ignore' }),
  };
}

export interface Chain {
  url: string;
  read: PublicClient<HttpTransport, typeof baseSepolia>;
  mine: (blocks: number) => Promise<void>;
  /** The network's clock goes on by this much. Nothing becomes final by it. Tests ask `World.wait`, so that the service knows it too. */
  wait: (seconds: bigint) => Promise<bigint>;
  /** Until everything that is in a block now is final. */
  finish: () => Promise<void>;
  mint: (to: Address, units: bigint) => Promise<unknown>;
  /** Whoever has this wallet spends all of it somewhere else. */
  empty: (wallet: Address) => Promise<unknown>;
  /** Every payment between these two, as the token has written them down. */
  transfers: (from: Address, to: Address) => Promise<bigint[]>;
  /** How many payments left this wallet after that block, to anybody or to this one. */
  leftSince: (from: Address, block: bigint, to?: Address) => Promise<number>;
  /** Somebody we don't know sends this. It fails when the network refuses it. */
  stranger: (to: Address, data: Hex) => Promise<unknown>;
  /** The network takes back its newest blocks, and everything that was in them is forgotten. */
  replace: (depth: number) => Promise<void>;
  /** The same, and as many others take their place. What was on its way is in the first of them. Only while it makes no block by itself. */
  another: (depth: number) => Promise<void>;
  automine: (on: boolean) => Promise<void>;
  stop: () => void;
}

/** How many blocks lie on top of one that nothing can take back. */
export const FINAL_AFTER = 8;

export async function startChain(): Promise<Chain> {
  const url = `http://127.0.0.1:${await freePort()}`;
  const { program, words, end } = anvilOn(new URL(url).port);
  const child = spawn(program, words, { stdio: 'ignore' });
  let failed: string | number | null = null;
  child.once('error', (err) => (failed = err.message));
  const last = () => {
    end();
    child.kill('SIGKILL');
  };
  process.once('exit', last);
  const at = { chain: baseSepolia, transport: http(url), cacheTime: 0 } as const;
  const read = createPublicClient(at);
  const anvil = createTestClient({ ...at, mode: 'anvil' });
  const richKey = generatePrivateKey();
  const rich = createWalletClient({ ...at, account: privateKeyToAccount(richKey) });
  await until('Anvil to answer (https://getfoundry.sh, or name it in ANVIL)', () => read.getChainId().catch(() => failed), {
    good: (answer) => answer === baseSepolia.id,
    // The container may have to be fetched first.
    seconds: 180,
  });
  const landed = async (hash: Hex) => {
    const receipt = await read.waitForTransactionReceipt({ hash, pollingInterval: 30 });
    if (receipt.status !== 'success') throw new Error(`the transaction ${hash} failed`);
    return receipt;
  };
  await anvil.setBalance({ address: rich.account.address, value: 10n ** 24n });
  const creation = encodeDeployData({ abi: MINT, bytecode: hexOf(artifact.bytecode), args: ['TEST USD', 'USD', 6] });
  const { contractAddress } = await landed(await rich.sendTransaction({ data: creation }));
  const code = contractAddress ? await read.getCode({ address: contractAddress }) : undefined;
  if (code === undefined) throw new Error('the test dollars could not be put on the chain');
  await anvil.setCode({ address: USD, bytecode: code });
  const turn = inTurn();
  const mine = (blocks: number) => anvil.mine({ blocks, interval: 1 });
  await mine(FINAL_AFTER + 2);
  return {
    url,
    read,
    mine,
    wait: async (seconds: bigint) => {
      await anvil.increaseTime({ seconds: Number(seconds) });
      await anvil.mine({ blocks: 1 });
      return (await read.getBlock()).timestamp;
    },
    finish: () => mine(FINAL_AFTER + 1),
    // One after the other: two at once would take the same number of this account.
    mint: (to: Address, units: bigint) =>
      turn('rich', async () => landed(await rich.writeContract({ address: USD, abi: MINT, functionName: 'mint', args: [to, units] }))),
    empty: async (wallet: Address) => {
      await anvil.impersonateAccount({ address: wallet });
      await anvil.setBalance({ address: wallet, value: parseEther('1') });
      const spends = createWalletClient({ ...at, account: wallet });
      // A payment of theirs can come between reading the balance and spending it, and the token refuses more than is left. So it is read again.
      for (let tries = 1; ; tries += 1) {
        const has = await read.readContract({ address: USD, abi: TOKEN_ABI, functionName: 'balanceOf', args: [wallet] });
        const args = [rich.account.address, has] as const;
        // With its gas said, the network isn't asked beforehand, and one that is refused stands in a block like any other.
        const hash = await spends.writeContract({ address: USD, abi: SPEND, functionName: 'transfer', args, gas: 100_000n });
        const receipt = await read.waitForTransactionReceipt({ hash, pollingInterval: 30 });
        if (receipt.status === 'success') return receipt;
        const left = await read.readContract({ address: USD, abi: TOKEN_ABI, functionName: 'balanceOf', args: [wallet] });
        if (left >= has || tries === 5) throw new Error(`the transaction ${hash} failed`);
      }
    },
    transfers: async (from: Address, to: Address) => {
      const logs = await read.getContractEvents({
        address: USD,
        abi: TOKEN_ABI,
        eventName: 'Transfer',
        args: { from, to },
        fromBlock: 0n,
        strict: true,
      });
      return logs.map((l) => l.args.value);
    },
    leftSince: async (from: Address, block: bigint, to?: Address) => {
      const args = to === undefined ? { from } : { from, to };
      // Asked from the start: a newer anvil than ours refuses a first block that isn't there yet, and blocks are taken back here.
      const all = await read.getContractEvents({ address: USD, abi: TOKEN_ABI, eventName: 'Transfer', args, fromBlock: 0n });
      return all.filter((l) => l.blockNumber > block).length;
    },
    stranger: async (to: Address, data: Hex) => landed(await rich.sendTransaction({ to, data })),
    replace: (depth: number) => takeBack(url, depth),
    another: async (depth: number) => {
      await anvil.request({ method: 'anvil_rollback', params: [depth] } as never);
      await mine(depth);
    },
    automine: (on: boolean) => anvil.setAutomine(on),
    stop: () => {
      process.removeListener('exit', last);
      last();
    },
  };
}
