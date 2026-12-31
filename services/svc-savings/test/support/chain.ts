import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { hexOf } from '@intafaced/feature-kit';
import { freePort, until } from '@intafaced/feature-test-kit';
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  encodeDeployData,
  encodeFunctionData,
  http,
  parseAbi,
  type Address,
  type Hex,
  type HttpTransport,
  type PublicClient,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { z } from 'zod';

/** The beta's test dollars, by the very code that the local stack puts on its chain, at the address the app's wallet reads. */
export const USD = '0x000000000000000000000000000000000000d011';
const artifact = z
  .object({ bytecode: z.string() })
  .parse(JSON.parse(readFileSync(new URL('../../../svc-protocol/contracts/out/TestToken.json', import.meta.url), 'utf8')));
const MINT = parseAbi([
  'constructor(string name, string symbol, uint8 decimals)',
  'function mint(address to, uint256 amount)',
  'function balanceOf(address) view returns (uint256)',
  'function authorizationState(address, bytes32) view returns (bool)',
]);

/** Anvil on this computer, or where only that is there, the container that our other chain tests use. */
function anvilOn(port: string): { program: string; words: string[]; end: () => void } {
  const words = ['--port', port, '--chain-id', String(baseSepolia.id), '--silent', '--slots-in-an-epoch', String(FINAL_AFTER / 2)];
  const own = join(homedir(), '.foundry', 'bin', 'anvil');
  const program = process.env.ANVIL ?? (existsSync(own) ? own : 'anvil');
  if (spawnSync(program, ['--version']).status === 0) return { program, words, end: () => undefined };
  const name = `savings-test-${port}`;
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
  /** The network's clock goes on by this much. Nothing becomes final by it. */
  wait: (seconds: bigint) => Promise<bigint>;
  /** Until everything that is in a block now is final. */
  finish: () => Promise<void>;
  mint: (to: Address, units: bigint) => Promise<unknown>;
  has: (who: Address) => Promise<bigint>;
  /** Somebody we don't know sends this. It fails when the network refuses it. */
  stranger: (to: Address, data: Hex) => Promise<unknown>;
  /** The network takes back its newest blocks, and everything that was in them is forgotten. */
  replace: (depth: number) => Promise<void>;
  /** What the test itself had sent and the network took back is sent once more. What can't go any more stays out. */
  again: () => Promise<void>;
  /** Whether this number of a payment was used. */
  used: (who: Address, nonce: Hex) => Promise<boolean>;
  /** Whatever was sent and is in no block yet is forgotten, as a node does that has too much to do. */
  forget: () => Promise<void>;
  /** How many transactions the network has and has put in no block. */
  waiting: () => Promise<number>;
  automine: (on: boolean) => Promise<void>;
  /** One of the people here sends something themselves, or our borrower does. It fails when the network refuses it. */
  as: (who: PrivateKeyAccount, to: Address, data: Hex) => Promise<void>;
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
  /** Everything that the test sent and that wasn't final when it was last looked at. */
  let sent: { hash: Hex; to: Address; data: Hex }[] = [];
  const send = async (to: Address, data: Hex) => {
    const receipt = await landed(await rich.sendTransaction({ to, data }));
    sent.push({ hash: receipt.transactionHash, to, data });
    return receipt;
  };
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
    mint: async (to: Address, units: bigint) => send(USD, encodeFunctionData({ abi: MINT, functionName: 'mint', args: [to, units] })),
    has: (who: Address) => read.readContract({ address: USD, abi: MINT, functionName: 'balanceOf', args: [who] }),
    used: (who, nonce) => read.readContract({ address: USD, abi: MINT, functionName: 'authorizationState', args: [who, nonce] }),
    again: async () => {
      const all = sent;
      sent = [];
      // Right after blocks were replaced it can have no answer for a moment.
      const its = () => read.getBlock({ blockTag: 'finalized' }).catch(() => null);
      const final = (await until('the network to say what is final', its, { good: (one) => one !== null }))?.number ?? 0n;
      for (const one of all) {
        const receipt = await read.getTransactionReceipt({ hash: one.hash }).catch(() => null);
        if (receipt === null) await send(one.to, one.data).catch(() => undefined);
        else if (receipt.blockNumber > final) sent.push(one);
      }
    },
    stranger: send,
    replace: async (depth: number) => {
      const answer = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([
          { jsonrpc: '2.0', id: 1, method: 'anvil_reorg', params: [depth, []] },
          { jsonrpc: '2.0', id: 2, method: 'anvil_dropAllTransactions', params: [] },
        ]),
      });
      const text = await answer.text();
      if (text.includes('"error"')) throw new Error(text);
    },
    waiting: async () => (await anvil.getTxpoolStatus()).pending,
    forget: () => anvil.dropAllTransactions(),
    automine: (on: boolean) => anvil.setAutomine(on),
    as: async (who, to, data) => {
      if ((await read.getBalance({ address: who.address })) === 0n) await anvil.setBalance({ address: who.address, value: 10n ** 20n });
      await landed(await createWalletClient({ ...at, account: who }).sendTransaction({ to, data, gas: 3_000_000n }));
    },
    stop: () => {
      process.removeListener('exit', last);
      last();
    },
  };
}
