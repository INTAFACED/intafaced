import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from '@intafaced/feature-test-kit';
import { size, toHex } from 'viem';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { chainClient, localAccount, USDC, WETH } from '../support/local-chain.js';
import { FEED_ABI, TOKEN_ABI } from '../../src/cow/abi.js';
import { practiceAt } from '../../src/practice.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const wallet = localAccount(5).address;
let folder = '';
let ports: [number, number] = [0, 0];
let running: ChildProcess | null = null;

interface Ready {
  readonly epoch: string;
}
/** Runs it as the machine does, until it says READY. `everyMs`: a block so often, for whoever can't wait twelve minutes until one is final. */
function start({ everyMs }: { everyMs?: number } = {}): Promise<Ready> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'test/practice-chain/server.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PRACTICE_PORT: String(ports[0]),
      PRACTICE_BOOK_PORT: String(ports[1]),
      PRACTICE_KEEP: join(folder, 'kept'),
      PRACTICE_PRICE: '2000',
      ...(everyMs !== undefined && { PRACTICE_EVERY_MS: String(everyMs) }),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
    // A group of its own, so that a cut ends Anvil in the same moment.
    detached: true,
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
async function end({ cut = false } = {}): Promise<void> {
  const child = running;
  running = null;
  if (child?.pid === undefined || child.exitCode !== null) return;
  const gone = new Promise((resolve) => child.once('exit', resolve));
  if (cut) process.kill(-child.pid, 'SIGKILL');
  else child.kill('SIGTERM');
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
afterEach(() => end({ cut: true }));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

// Catches: a restart of the beta that takes people's test coins away, gives them twice, or stands on another contract than their orders.
// And one that forgets when they came: then Money told them as a correction of the time before (#21959).
it('gives test coins once a day, and goes on with all of it after it was stopped', async () => {
  const first = await start();
  const since = Math.floor(Date.now() / 1000);
  const told = async (of = wallet) => (await practiceAt(`http://127.0.0.1:${ports[1]}`)).past(of);
  expect(await told()).toEqual([]);
  // Two clicks at once.
  expect((await Promise.all([ask(), ask()])).map((a) => JSON.stringify(a)).sort()).toEqual(['{"given":false}', '{"given":true}']);
  expect([await held(USDC), await held(WETH)]).toEqual([10_000_000_000n, 5n * 10n ** BigInt(WETH.decimals)]);
  const price = { address: WETH.feed, abi: FEED_ABI, functionName: 'latestRoundData' } as const;
  expect((await chainClient(`http://127.0.0.1:${ports[0]}`).readContract(price))[1]).toBe(200_000_000_000n);
  const past = await told();
  expect(past?.map(({ symbol, amount }) => `${amount} ${symbol}`)).toEqual(['10000 USDC', '5 WETH', '1 ETH']);
  expect(past!.every(({ at }) => at >= since && at <= Date.now() / 1000)).toBe(true);
  expect(await told(localAccount(6).address)).toEqual([]);
  await end();

  expect(await start()).toEqual(first);
  expect(await told()).toEqual(past);
  expect(await held(USDC)).toBe(10_000_000_000n);
  expect(await ask()).toEqual({ given: false });
  await end();

  // Catches: what somebody got before their coins were written down called a correction for good, though the network's own blocks know when it came (#22593).
  const file = join(folder, 'kept');
  const { gifts, ...older } = JSON.parse(readFileSync(file, 'utf8')) as { gifts: unknown[] };
  expect(gifts).toHaveLength(1);
  for (const before of [older, { ...older, gifts: [] }]) {
    writeFileSync(file, JSON.stringify(before));
    await start();
    const found = await told();
    expect(found?.map(({ symbol, amount }) => `${amount} ${symbol}`)).toEqual(['10000 USDC', '5 WETH', '1 ETH']);
    expect(found!.every(({ at }) => at >= past![0]!.at && at <= past![0]!.at + 30)).toBe(true);
    await end();
  }
  // once it is written down it stays one, however often the network begins again
  await start();
  expect(await told()).toHaveLength(3);
  await end();
});

// Catches: a stop from before a restart that isn't final for as long after it as if it had just been made, so that on a day with many of them it
// never is: the service asks what stood at the final block, and a network that began again knew nothing of it.
// That holds too when nobody gave it the time to stop.
it('still knows after a cut what stood at the final block, and what was done before it becomes final when it would have', async () => {
  await start({ everyMs: 5 });
  const client = chainClient(`http://127.0.0.1:${ports[0]}`);
  const someone = localAccount(6).address;
  const atFinal = async () => {
    const { number } = await client.getBlock({ blockTag: 'finalized' });
    return { number, balance: await client.getBalance({ address: someone, blockNumber: number }) };
  };
  const goesOnTo = (block: bigint) =>
    expect
      .poll(async () => (await client.getBlock({ blockTag: 'finalized' })).number, { timeout: 120_000, interval: 250 })
      .toBeGreaterThanOrEqual(block);
  const before = await client.getBalance({ address: someone });
  await goesOnTo((await client.getBlockNumber()) + 1n);
  const hash = await client.sendTransaction({ to: someone, value: 7n });
  const { blockNumber: done } = await client.waitForTransactionReceipt({ hash });
  const was = await atFinal();
  expect(was.balance).toBe(before);
  // A cut may lose empty blocks, and never one in which somebody did something. With this one written down, so is every block that `was` stands on.
  const later = await client.sendTransaction({ to: localAccount(7).address, value: 1n });
  const { blockNumber: written } = await client.waitForTransactionReceipt({ hash: later });
  // What somebody did is written down with its block. Thousands of times faster than in life, a cut in that moment would take minutes along.
  await expect
    .poll(() => (JSON.parse(readFileSync(join(folder, 'kept'), 'utf8')) as { block: number }).block, { timeout: 60_000 })
    .toBeGreaterThanOrEqual(Number(written));
  // The last thing it wrote down may be cut off in the middle.
  await end({ cut: true });
  appendFileSync(join(folder, 'kept.past'), '{"block":"0x');

  await start({ everyMs: 5 });
  const is = await atFinal();
  expect(is.number).toBeGreaterThanOrEqual(was.number);
  expect(is.balance).toBe(before);
  await goesOnTo(done);
  expect((await atFinal()).balance).toBe(before + 7n);
  await end();
}, 400_000);

// Catches: a broken file that keeps the room down for good, or a new network that passes for the old one, so that old orders are looked for on it.
it('begins another network when what it kept cannot be read, and sets the broken file aside', async () => {
  writeFileSync(join(folder, 'kept'), '{"epoch":"1"');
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
