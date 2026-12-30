import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from '@intafaced/feature-test-kit';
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
  readonly ONCHAIN_DESK_REPEAT_ORDER: string;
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

// Catches: a broken file that keeps the room down for good, or a new network that passes for the old one, so that old orders are looked for on it.
it('begins another network when what it kept cannot be read, and sets the broken file aside', async () => {
  const [old] = readdirSync(folder);
  writeFileSync(join(folder, old ?? 'kept'), '{"epoch":"1"');
  const { epoch } = await start();
  expect(epoch).not.toBe('1');
  expect(readdirSync(folder).some((name) => name.startsWith('kept.refused-'))).toBe(true);
  expect(await held(USDC)).toBe(0n);
});
