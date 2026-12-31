import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { toHex, type Address, type Hex } from 'viem';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { MARKS, trimmed, type Account, type Dump } from './dump.js';
import { Past } from './past.js';

const folder = mkdtempSync(join(tmpdir(), 'practice-past-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
let [file, files] = ['', 0];
beforeEach(() => void (file = join(folder, String(++files))));

const [ANN, BEN]: [Address, Address] = [`0x${'a'.repeat(40)}`, `0x${'b'.repeat(40)}`];
const has = (balance: Hex, more: Partial<Account> = {}): Account => ({ nonce: 0, balance, code: '0x', storage: {}, ...more });
const block = (n: number): Hex => toHex(n, { size: 32 });
/** The balance that each of its blocks gives somebody, as Anvil would read it. */
async function told(past: Past, who: Address): Promise<[Hex, Hex | undefined][]> {
  const all = JSON.parse(gunzipSync(Buffer.from(await past.packed({ accounts: {} }), 'hex')).toString('utf8')) as {
    historical_states: [Hex, { accounts: Record<Address, { balance: Hex } | undefined> }][];
  };
  return all.historical_states.map(([hash, { accounts }]) => [hash, accounts[who]?.balance]);
}

// Catches: a stop cut short that takes all of it along, a block nobody kept that comes back, and an account that lives on after it went.
it('knows after a cut what stood at every block up to the last one that was kept', async () => {
  const one = new Past(file, 10);
  one.add(block(1), { [ANN]: has('0x1'), [BEN]: has('0x9') });
  one.add(block(2), null);
  one.add(block(3), { [ANN]: has('0x2') });
  one.add(block(4), { [ANN]: has('0x3') });
  appendFileSync(file, '{"block":"0x');

  const two = new Past(file, 10);
  expect(two.takeBack(block(3))).toBe(true);
  two.add(block(5), null);
  for (const past of [two, new Past(file, 10)]) {
    past.takeBack(block(5));
    expect(await told(past, ANN)).toEqual([
      [block(1), '0x1'],
      [block(2), '0x1'],
      [block(3), '0x2'],
      [block(5), '0x2'],
    ]);
    expect((await told(past, BEN)).map(([, balance]) => balance)).toEqual(['0x9', '0x9', undefined, undefined]);
  }
  expect(new Past(file, 10).takeBack(block(4))).toBe(false);
});

// Catches: a file that grows with every block for as long as it runs.
it('holds no more than the last ones, on the disk too', async () => {
  const past = new Past(file, 4);
  for (let n = 1; n <= 100; n++) {
    past.add(block(n), { [ANN]: has(toHex(n)) });
    expect(readFileSync(file, 'utf8').split('\n').length).toBeLessThanOrEqual(13);
  }
  past.takeBack(block(100));
  expect(await told(past, ANN)).toEqual([97, 98, 99, 100].map((n) => [block(n), toHex(n)]));
});

// Catches: a network that grows until it can't be put back, and one that forgets what somebody did on it.
it('forgets old blocks in which nothing happened, and none in which something did', () => {
  const [last, busy] = [5_000, 7];
  const all: Dump = {
    accounts: { [ANN]: has('0x1'), [MARKS]: has('0x0', { storage: { [block(1)]: block(1) } }) },
    blocks: Array.from({ length: last + 1 }, (_, n) => ({ header: { number: toHex(n) }, transactions: n === busy ? ['it'] : [] })),
    transactions: [{ info: { traces: ['each step of it'] } }],
  };
  const less = trimmed(all);
  expect(less.accounts).toEqual({ [ANN]: has('0x1') });
  expect(less.blocks.map(({ header }) => Number(header.number))).toEqual([busy, ...Array.from({ length: 2_000 }, (_, i) => 3_001 + i)]);
  expect(less.transactions).toEqual([{ info: { traces: [] } }]);
});
