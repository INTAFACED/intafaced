import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from '@intafaced/feature-test-kit';
import { size, toHex } from 'viem';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chainClient, localAccount, USDC, WETH } from '../support/local-chain.js';
import { FEED_ABI, TOKEN_ABI } from '../../src/cow/abi.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const wallet = localAccount(5).address;
let folder = '';
let ports: [number, number] = [0, 0];
let running: ChildProcess | null = null;

interface Ready {
  readonly epoch: string;
}
/** Runs it as the machine does, until it says READY. */
function start(): Promise<Ready> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'test/practice-chain/server.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PRACTICE_PORT: String(ports[0]),
      PRACTICE_BOOK_PORT: String(ports[1]),
      PRACTICE_KEEP: join(folder, 'kept'),
      PRACTICE_PRICE: '2000',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  running = child;
  return new Promise((resolve, reject) => {
    let said = '';
    child.once('exit', (code) => reject(new Error(`it ended with ${code}`)));
    child.stdout.on('data', (chunk: Buffer) => {
      said += chunk.toString('utf8');
      const [, words] = /^READY (.+)\n/m.exec(said) ?? [];
      if (words !== undefined) resolve(JSON.parse(words) as Ready);
    });
  });
}
async function end(): Promise<void> {
  const child = running;
  running = null;
  if (child === null || child.exitCode !== null) return;
  const gone = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await gone;
}
const ask = async (): Promise<unknown> => {
  const answer = await fetch(`http://127.0.0.1:${ports[1]}/practice/money`, {
    method: 'POST',
    body: JSON.stringify({ wallet }),
    signal: AbortSignal.timeout(60_000),
  });
  return answer.json();
};
const held = async (token: { address: `0x${string}` }) =>
  chainClient(`http://127.0.0.1:${ports[0]}`).readContract({
    address: token.address,
    abi: TOKEN_ABI,
    functionName: 'balanceOf',
    args: [wallet],
  });

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'onchain-practice-'));
  ports = [await freePort(), await freePort()];
});
afterAll(async () => {
  await end();
  rmSync(folder, { recursive: true, force: true });
});

// Catches: a restart of the beta that takes people's test coins away, gives them twice, or stands on another contract than their orders.
it('gives test coins once a day, and goes on with all of it after it was stopped', async () => {
  const first = await start();
  // Two clicks at once.
  expect((await Promise.all([ask(), ask()])).map((a) => JSON.stringify(a)).sort()).toEqual(['{"given":false}', '{"given":true}']);
  expect([await held(USDC), await held(WETH)]).toEqual([10_000_000_000n, 5n * 10n ** BigInt(WETH.decimals)]);
  const price = { address: WETH.feed, abi: FEED_ABI, functionName: 'latestRoundData' } as const;
  expect((await chainClient(`http://127.0.0.1:${ports[0]}`).readContract(price))[1]).toBe(200_000_000_000n);
  await end();

  expect(await start()).toEqual(first);
  expect(await held(USDC)).toBe(10_000_000_000n);
  expect(await ask()).toEqual({ given: false });
  await end();
});

// Catches: a stop from before a restart that isn't final for as long after it as if it had just been made, so that on a day with many of them it
// never is: the service asks what stood at the final block, and a network that began again knew nothing of it.
it('still knows after a restart what stood at the final block, and what was done before it becomes final when it would have', async () => {
  await start();
  const client = chainClient(`http://127.0.0.1:${ports[0]}`);
  const someone = localAccount(6).address;
  const atFinal = async () => {
    const { number } = await client.getBlock({ blockTag: 'finalized' });
    return { number, balance: await client.getBalance({ address: someone, blockNumber: number }) };
  };
  const [before, after] = [await client.getBalance({ address: someone }), 7n];
  await client.mine({ blocks: 400, interval: 2 });
  await client.setBalance({ address: someone, value: after });
  await client.mine({ blocks: 100, interval: 2 });
  const was = await atFinal();
  expect(was.balance).toBe(before);
  await end();

  await start();
  const is = await atFinal();
  expect(is.number).toBeGreaterThanOrEqual(was.number);
  expect(is.balance).toBe(before);
  await client.mine({ blocks: 261, interval: 2 });
  expect((await atFinal()).balance).toBe(after);
  await end();
});

// Catches: a broken file that keeps the room down for good, or a new network that passes for the old one, so that old orders are looked for on it.
it('begins another network when what it kept cannot be read, and sets the broken file aside', async () => {
  const [old] = readdirSync(folder);
  writeFileSync(join(folder, old ?? 'kept'), '{"epoch":"1"');
  const { epoch } = await start();
  expect(epoch).not.toBe('1');
  expect(readdirSync(folder).some((name) => name.startsWith('kept.refused-'))).toBe(true);
  expect(await held(USDC)).toBe(0n);
});

// Catches: a network that ends itself for good once all it holds is more than 10 MB, because nobody reads such an answer to its end.
it('goes on making blocks, and comes back after a stop, with more than 10 MB to keep', async () => {
  await end();
  // A network of its own: what stood at each block of it is written down too, and that would be far too much for the ones above.
  rmSync(folder, { recursive: true, force: true });
  folder = mkdtempSync(join(tmpdir(), 'onchain-practice-'));
  await start();
  const client = chainClient(`http://127.0.0.1:${ports[0]}`);
  // Noise, because what it holds is packed. Each contract stays under what one request may carry.
  const [each, many] = [500_000, 13];
  for (let i = 1; i <= many; i++) await client.setCode({ address: localAccount(20 + i).address, bytecode: toHex(randomBytes(each)) });
  await client.sendTransaction({ to: wallet, value: 1n });
  const before = await client.getBlockNumber();
  await expect.poll(() => client.getBlockNumber(), { timeout: 60_000 }).toBeGreaterThan(before);
  await expect.poll(() => statSync(join(folder, 'kept')).size, { timeout: 60_000 }).toBeGreaterThan(10_485_760);
  const stood = await client.getBlockNumber();
  await end();

  await start();
  expect(await client.getBlockNumber()).toBeGreaterThanOrEqual(stood);
  expect(size((await client.getCode({ address: localAccount(21).address })) ?? '0x')).toBe(each);
  await end();
});
