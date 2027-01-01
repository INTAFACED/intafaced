import { readFileSync } from 'node:fs';
import { FeeLine } from '@intafaced/feature-test-kit';
import * as call from '@intafaced/get-paid-contract';
import { createTestClient, http, parseGwei, parseTransaction, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { z } from 'zod';
import type { PaymentRow } from '../src/rows.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** A charge that lies there because the network's fee rose after it went out. It goes again in its own place, and whoever pays is charged once. */
let w: World;
let line: FeeLine;
let us: Hex;
const HIGH = parseGwei('50');
beforeAll(async () => {
  w = await World.create({ town: false });
  line = await FeeLine.to(w.chain.url);
  w.env.GET_PAID_RPC_URL = line.url;
  const key = z.object({ relayer: z.custom<Hex>() }).parse(JSON.parse(readFileSync(w.env.GET_PAID_KEY_FILE ?? '', 'utf8')));
  us = privateKeyToAccount(key.relayer).address;
  await w.start();
});
afterAll(async () => {
  await w?.stop();
  line?.close();
});
/** The next block costs so much, and only what offers enough gets in. */
const block = async (fee = HIGH) => {
  const anvil = createTestClient({ chain: baseSepolia, mode: 'anvil', transport: http(w.chain.url) });
  await anvil.setNextBlockBaseFeePerGas({ baseFeePerGas: fee });
  await w.chain.mine(1);
};
beforeEach(async () => {
  [line.fee, line.loses, line.makesBlocks] = [null, null, true];
  w.frozen.clear();
  // What the test before made dear is cheap again.
  await block(parseGwei('1'));
  await w.chain.automine(true);
  await w.rounds();
});
const count = (blockTag: 'latest' | 'pending') => w.chain.read.getTransactionCount({ address: us, blockTag });
const at = (hash: Hex | null) => w.chain.read.getTransaction({ hash: hash ?? '0x' }).catch(() => null);
const own = <T>(work: (sql: postgres.Sql) => Promise<T>): Promise<T> => {
  const sql = postgres(w.database, { max: 1, connection: { search_path: 'get_paid' } });
  return work(sql).finally(() => sql.end());
};
const rowOf = async (id: string): Promise<PaymentRow & { readonly sent_tx: Hex | null }> => {
  const [row] = await w.app.sql<(PaymentRow & { sent_tx: Hex | null })[]>`
    SELECT p.* FROM payments p JOIN members m ON m.id = p.member_id WHERE m.given = ${id} AND p.kind = 'pay'`;
  if (!row) throw new Error('no such payment');
  return row;
};
/** They have bought it, and the charge lies with the network from now on until a test wants a block. */
const charged = async (who: Human | Stranger, code: string): Promise<{ id: string; tx: Hex }> => {
  await w.chain.automine(false);
  line.makesBlocks = false;
  const id = await w.buy(who, code);
  const { sent_tx: tx } = await until('it to be handed in', () => rowOf(id), { good: (row) => row.sent_tx !== null });
  await until('it to lie there', () => at(tx), { good: (one) => one !== null });
  return { id, tx: tx ?? '0x' };
};
/** Its next tries are due at once, and the service has made them. */
const triesAgain = async (id: string) => {
  for (let i = 0; i < 3; i++) {
    await w.app.sql`UPDATE payments SET sent_at = sent_at - interval '1 minute' WHERE id = ${(await rowOf(id)).id}`;
    await w.rounds(2);
  }
};
const since = (from: number) => line.handedIn.slice(from).map(({ raw }) => parseTransaction(raw));
const words = ({ to, data, value, nonce }: ReturnType<typeof parseTransaction>) => ({ to, data, value: value ?? 0n, nonce });
const arrives = (who: Human | Stranger, id: string) => w.until('it to arrive', who, id, (p) => p.state === 'on');

// Catches: each try behind the last one, so that every seller's payments stand still until the fee falls, and a fee more for each of them.
it('goes again in its own place with a higher fee, and only one of the two can ever arrive', async () => {
  const [maya, sam] = [await w.person('maya'), await w.stranger(80)];
  const offer = await w.offer(maya);
  const [from, number] = [line.handedIn.length, await count('latest')];
  const { id, tx } = await charged(sam, offer.code);
  line.fee = HIGH;
  await triesAgain(id);
  const [first, second, ...more] = since(from);
  if (!first || !second) throw new Error('two were handed in');
  expect(more).toEqual([]);
  // The same place, the same person, the same amount: only what it offers is different.
  expect(words(second)).toEqual(words(first));
  expect([first.nonce, (second.maxFeePerGas ?? 0n) > HIGH, await at(tx)]).toEqual([number, true, null]);
  const old = line.handedIn[from]?.raw ?? '0x';
  await expect(w.chain.read.sendRawTransaction({ serializedTransaction: old })).rejects.toThrow();
  await block();
  await arrives(sam, id);
  // Nor afterwards: its number is used up.
  await expect(w.chain.read.sendRawTransaction({ serializedTransaction: old })).rejects.toThrow(/nonce/i);
  await block();
  expect([await w.balance(sam), await w.balance(maya)]).toEqual([usd(30), usd(50)]);
  expect([await count('latest'), await count('pending')]).toEqual([number + 1, number + 1]);
});

it('stays where it is while the fee is enough', async () => {
  const [maya, sam] = [await w.person('maya'), await w.stranger(80)];
  const offer = await w.offer(maya);
  const from = line.handedIn.length;
  const { id, tx } = await charged(sam, offer.code);
  await triesAgain(id);
  expect([since(from).length, (await rowOf(id)).sent_tx]).toEqual([1, tx]);
  await block(parseGwei('1'));
  await arrives(sam, id);
  expect([await w.balance(sam), await w.balance(maya)]).toEqual([usd(30), usd(50)]);
});

// Catches: a second one behind the first, because it wasn't known whether the one with the higher fee had got there.
it.each(['answer', 'question'] as const)('settles it in the same place when the %s is lost', async (what) => {
  const [maya, sam] = [await w.person('maya'), await w.stranger(80)];
  const offer = await w.offer(maya);
  const [from, number] = [line.handedIn.length, await count('latest')];
  const { id, tx } = await charged(sam, offer.code);
  [line.loses, line.fee] = [what, HIGH];
  await until('it to be lost', () => rowOf(id), { good: (row) => row.problem === 'network' && row.sent_tx !== tx });
  expect((await at(tx)) !== null).toBe(what === 'question');
  line.loses = null;
  await triesAgain(id);
  expect(since(from).map((one) => one.nonce)).toEqual(since(from).map(() => number));
  expect([await count('latest'), await count('pending')]).toEqual([number, number + 1]);
  await block();
  await arrives(sam, id);
  await block();
  expect([await w.balance(sam), await w.balance(maya), await count('pending')]).toEqual([usd(30), usd(50), number + 1]);
});

// Catches: a second charge, because the service died between writing the higher fee down and sending it, or right after.
it.each(['written', 'sent'] as const)('goes on in the same place when the service is killed right after it was %s', async (point) => {
  const [maya, sam] = [await w.person('maya'), await w.stranger(80)];
  const offer = await w.offer(maya);
  const [from, number] = [line.handedIn.length, await count('latest')];
  const { id, tx } = await charged(sam, offer.code);
  await w.running?.close();
  w.running = null;
  line.fee = HIGH;
  await w.startApart(point);
  await until('the service to be gone', () => w.lives, { good: (is) => !is });
  const notes = await own((sql) => sql<{ tx: Hex }[]>`SELECT tx FROM handed WHERE nonce = ${number}`);
  expect(notes).toHaveLength(2);
  // One of the two is there, and never both.
  expect([(await at(tx)) !== null, (await at(notes.find((one) => one.tx !== tx)?.tx ?? null)) !== null]).toEqual([
    point === 'written',
    point === 'sent',
  ]);
  // The first of the two is old by now, and the next try isn't due yet. That is no reason to give its place to nothing.
  await own(async (sql) => {
    await sql`UPDATE handed SET asked_at = now() - interval '1 minute' WHERE tx = ${tx}`;
    await sql`UPDATE payments SET sent_at = now() + interval '2 seconds' WHERE sent_tx IN ${sql(notes.map((one) => one.tx))}`;
  });
  await w.start();
  await w.rounds(3);
  await triesAgain(id);
  expect(since(from).map((one) => one.nonce)).toEqual(since(from).map(() => number));
  expect(since(from).map((one) => one.to)).toEqual(since(from).map(() => w.env.GET_PAID_TOKEN));
  expect([await count('latest'), await count('pending')]).toEqual([number, number + 1]);
  await block();
  await arrives(sam, id);
  await block();
  expect([await w.balance(sam), await w.balance(maya)]).toEqual([usd(30), usd(50)]);
});

// Catches: a stop that waits behind the very payment it is to stop, and so always comes too late.
it('stopped while it lies there: the stop takes its place, and nobody is charged', async () => {
  const [maya, sam] = [await w.person('maya'), await w.stranger(80)];
  const offer = await w.offer(maya);
  const [from, number] = [line.handedIn.length, await count('latest')];
  const { id, tx } = await charged(sam, offer.code);
  const { toSign } = await w.ok(sam, call.OPEN_BUY_STOP, { params: { id }, body: {} });
  line.fee = HIGH;
  await w.ok(sam, call.OPEN_BUY_STOP_SIGN, { params: { id }, body: await w.signed(sam.wallet, toSign) });
  await until('the payment to be gone', () => at(tx), { good: (one) => one === null });
  const [pays, stops] = since(from);
  expect([pays?.nonce, stops?.nonce, stops?.data === pays?.data]).toEqual([number, number, false]);
  await expect(w.chain.read.sendRawTransaction({ serializedTransaction: line.handedIn[from]?.raw ?? '0x' })).rejects.toThrow();
  await block();
  await until('it to be seen as stopped', () => rowOf(id), { good: (row) => row.seen === 'stopped' });
  expect([await w.balance(sam), await w.balance(maya)]).toEqual([usd(80), 0n]);
});

// Catches: every seller's payments held up by one that nobody sends any more, because its buyer froze their account.
it('skipped while it lies there: its place goes to nothing, and the one behind it arrives', async () => {
  const [maya, ada, sam] = [await w.person('maya'), await w.person('ada', 80), await w.stranger(80)];
  const offer = await w.offer(maya);
  const from = line.handedIn.length;
  const { id, tx } = await charged(ada, offer.code);
  w.frozen.add(ada.id);
  line.fee = HIGH;
  await until('it to be skipped', () => rowOf(id), { good: (row) => row.skipped_at !== null });
  const his = await charged(sam, offer.code);
  await until('its place to be given away', () => at(tx), { good: (one) => one === null });
  const [hers, next, nothing] = since(from);
  expect([next?.nonce, nothing?.nonce, nothing?.to, nothing?.data]).toEqual([
    (hers?.nonce ?? 0) + 1,
    hers?.nonce,
    us.toLowerCase(),
    undefined,
  ]);
  await block();
  await arrives(sam, his.id);
  expect([await w.balance(ada), await w.balance(sam), await w.balance(maya)]).toEqual([usd(80), usd(30), usd(50)]);
});
