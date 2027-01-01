/**
 * What became of a number of a wallet, and whether the next thing may leave it, is answered in one place (`what-became.ts`). This reads the code of the page and of
 * the keeper: whoever looks at a receipt, a count or a depth there to decide it by themselves is named here.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../../../../..');
/** Reading the network about a transaction or a wallet's number, however it is spelled. */
const READS =
  /eth_getTransaction(?:Receipt|Count|ByHash)|\bget(?:Transaction(?:Receipt|Count)|Transaction)\(|\bwaitForTransactionReceipt\b|\bparseReceipt\(|\breadNonce\(/;
/** A block counted down to: only the one place says how deep is deep, because a number alone doesn't say that the blocks hang together. */
const DEPTH = /\bDEEP\b|\bhead\b[^\n;]{0,40}-[^\n;]{0,40}\bblock(?:Number)?\b[^\n;]{0,20}>=/;
/** What was sent held against what is used, which is how each of them once decided it. */
const COUNTS = /\bsent\s*[<>]=?\s*(?:used|nonce)\b|\bused\s*[<>]=?\s*(?:sent|\(?nonce)\b/;
/** The place itself, and whoever reads for another reason. */
const MAY: Readonly<Record<string, string>> = {
  'packages/contracts/src/in-a-block.ts': 'the place: one transaction in its network',
  'apps/customer/src/features/protocol/embedded-wallet/what-became.ts': 'the place: a number, and the next one',
  'apps/customer/src/features/protocol/embedded-wallet/last-sent.ts': 'the place, for what our service handed in',
  'apps/customer/src/features/protocol/embedded-wallet/owner-transaction.ts': 'the sender of the wallet we made: it asks before it signs',
  'apps/customer/src/features/protocol/embedded-wallet/embedded-provider.ts': 'the door for other pages: it passes their questions on',
  'packages/contracts/src/protocol-embedded-wallet.ts': 'the list of questions that our service passes on',
  'services/svc-protocol/src/embedded-wallet/node-send.ts': 'whether the network knows it already, before it is handed in again',
  'services/svc-protocol/src/embedded-wallet/two-nodes.ts': 'what several nodes say together: it decides nothing about a transaction',
  'services/svc-protocol/src/numbers-over.ts':
    'whether the same thing can still go in under another number, for the everyday wallet and the main key alike',
  'services/svc-protocol/src/embedded-wallet/exits.ts': 'which numbers of a wallet an exit may still use',
  'services/svc-protocol/src/keeper/hand-in.ts': 'the number that the main key signs next, and whether the network knows it already',
  'services/svc-protocol/src/keeper/practice.ts': 'practice money, which our service sends itself',
  'services/svc-protocol/src/chain/test-dollars.ts': 'test dollars, which our service hands out itself',
  'services/svc-protocol/src/pq-account/pq-account.ts': 'the account with a key of its own, whose calls our service hands in itself',
};

const sources = (folder: string): string[] =>
  readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap((one) =>
    one.isDirectory()
      ? sources(join(folder, one.name))
      : /\.tsx?$/.test(one.name) && !/\.(?:test|testkit|d)\.tsx?$/.test(one.name)
        ? [join(folder, one.name)]
        : [],
  );
const bare = (code: string): string => code.replace(/\/\*[\s\S]*?\*\/|(?<![:'"`])\/\/.*$/gm, '');
const decides = (code: string): boolean => [READS, DEPTH, COUNTS].some((one) => one.test(bare(code)));

const FOLDERS = ['apps/customer/src/next', 'apps/customer/src/features/protocol', 'packages/contracts/src', 'services/svc-protocol/src'];

// Catches: one more sender, row or sentence that finds out by itself whether money moved, and so finds something else than the others.
it('nobody else decides what became of a transaction', () => {
  const all = FOLDERS.flatMap(sources).map((path) => ({ path: relative('.', path), code: readFileSync(join(ROOT, path), 'utf8') }));
  expect(all.length).toBeGreaterThan(500);
  const those = all.filter(({ code }) => decides(code)).map(({ path }) => path);
  expect(those.filter((path) => !(path in MAY))).toEqual([]);
  // Whoever doesn't read any more leaves the list, so that nothing can come back under its name.
  expect(Object.keys(MAY).filter((path) => !those.includes(path))).toEqual([]);
});

// Catches: a rule that would let the old ways through.
it('knows each way in which it was decided before', () => {
  for (const code of [
    'if (used > nonce) nonce = null;',
    'return sent === null || used === null ? null : used <= nonce && sent > nonce;',
    'const isAhead = sent > used;',
    "const receipt = parseReceipt(await node('x', [hash]));",
    "await read('eth_getTransactionReceipt', [tx])",
    'return typeof top === "string" && BigInt(head) - block >= DEEP;',
    'return (await client.getBlockNumber()) - receipt.blockNumber >= DEEP ? 1 : 2;',
    'const next = await readNonce(node, address);',
  ])
    expect(decides(code), code).toBe(true);
  for (const code of ['// used > nonce', '/** DEEP */ const a = 1;', 'const unused = nonces.length;', "const x = 'http://sent';"])
    expect(decides(code), code).toBe(false);
});
