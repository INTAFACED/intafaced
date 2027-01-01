import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as call from '@intafaced/personal-pay-contract';
import { FeeLine } from '@intafaced/feature-test-kit';
import postgres from 'postgres';
import { createTestClient, http, keccak256, parseGwei, parseTransaction, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { PaymentRow } from '../src/rows.js';
import { until, usd, World, type Human } from './support/world.js';

/** A payment that lies there because the network's fee rose after it went out, and the press that sends the very same one with a higher fee. */
let w: World;
let line: FeeLine;
let us: `0x${string}`;
let [ada, ben, kim]: Human[] = [];
const people = () => {
  if (!ada || !ben || !kim) throw new Error('nobody there');
  return { ada, ben, kim };
};
const HIGH = parseGwei('50');
beforeAll(async () => {
  w = await World.create();
  line = await FeeLine.to(w.chain.url);
  w.env.PERSONAL_PAY_RPC_URL = line.url;
  await w.start();
  const { relayer } = z
    .object({ relayer: z.custom<Hex>() })
    .parse(JSON.parse(readFileSync(w.env.PERSONAL_PAY_RELAYER_KEY_FILE ?? '', 'utf8')));
  us = privateKeyToAccount(relayer).address;
  [ada, ben, kim] = [
    await w.person('ada', { dollars: 200 }),
    await w.person('ben', { dollars: 50 }),
    await w.person('kim', { dollars: 50 }),
  ];
  // The contract for links is there before anything here counts what we sent.
  await until('the contract for links', () => w.app.links, { good: (is) => is });
});
afterAll(async () => {
  await w?.stop();
  line?.close();
});
beforeEach(async () => {
  line.fee = null;
  await w.chain.automine(true);
  // What the test before made dear is cheap again.
  await block(parseGwei('1'));
  await w.rounds();
  await w.chain.automine(false);
  line.handedIn.length = 0;
});

const count = (blockTag: 'latest' | 'pending') => w.chain.read.getTransactionCount({ address: us, blockTag });
const rowOf = async (id: string): Promise<PaymentRow> => {
  const [row] = await w.app.sql<PaymentRow[]>`SELECT * FROM payments WHERE given = ${id}`;
  if (!row) throw new Error('no such payment');
  return row;
};
const at = (hash: Hex) => w.chain.read.getTransaction({ hash }).catch(() => null);
/** It is handed in, and lies there. */
const lies = async (id: string): Promise<{ id: string; tx: Hex }> => {
  const { sent_tx: tx } = await until('it to be handed in', () => rowOf(id), {
    good: (row) => row.sent_tx !== null && row.problem === null,
  });
  if (tx === null) throw new Error('it isn’t written down');
  await until('it to lie there', () => at(tx), { good: (one) => one !== null });
  return { id, tx };
};
const waiting = async (from: Human, amount = '10') => lies(await w.send(from, { to: 'ben', amount }));
const offered = (who: Human, id: string) =>
  until('the press to be offered', () => w.payment(who, id), { good: (p) => p.hurry === 'offered' });
/** Its next tries are due at once, and the service has made them. */
const triesAgain = async (id: string, times = 2) => {
  for (let i = 0; i < times; i++) {
    await w.app.sql`UPDATE payments SET sent_at = sent_at - interval '1 minute' WHERE given = ${id}`;
    await w.rounds(2);
  }
};
const hurry = (who: Human, id: string) => w.ok(who, call.PAYMENT_HURRY, { at: { id } });
/** The next block costs what the service was told, so only what offers enough gets in. */
const block = async (fee = HIGH) => {
  await createTestClient({ chain: baseSepolia, mode: 'anvil', transport: http(w.chain.url) }).setNextBlockBaseFeePerGas({
    baseFeePerGas: fee,
  });
  await w.chain.mine(1);
};
const arrives = (who: Human, id: string) => w.until('it to arrive', () => w.payment(who, id), 'arrived');
const words = ({ to, data, value, nonce }: ReturnType<typeof parseTransaction>) => ({ to, data, value: value ?? 0n, nonce });

// Catches: a payment that waits behind a fee that rose, each try behind the last one, with nothing that says why and nothing to do about it.
it('goes again in its own place with a higher fee, and only one of the two can ever arrive', async () => {
  const { ada, ben } = people();
  const [had, has, number] = [await w.balance(ada), await w.balance(ben), await count('latest')];
  const { id, tx } = await waiting(ada);
  // So far its fee is enough.
  expect((await w.payment(ada, id)).hurry).toBeUndefined();
  line.fee = HIGH;
  expect(await offered(ada, id)).toMatchObject({ state: 'sending', waitsFor: null, can: ['stop'] });
  // It wasn't handed in again behind itself meanwhile.
  await triesAgain(id);
  expect([line.handedIn.length, (await count('pending')) - number, (await rowOf(id)).sent_tx]).toEqual([1, 1, tx]);

  // Pressed twice in the same moment.
  const both = await Promise.all([hurry(ada, id), hurry(ada, id)]);
  expect(both.map((p) => p.state)).toEqual(['sending', 'sending']);
  const now = await until('it to be raised', () => rowOf(id), { good: (row) => row.sent_tx !== tx && row.hurried_at === null });
  expect(now.before_tx).toBe(tx);
  await triesAgain(id);
  expect(line.handedIn.map((one) => one.took)).toEqual([true, true]);
  const [first, second] = line.handedIn.map((one) => parseTransaction(one.raw));
  if (!first || !second) throw new Error('two were handed in');
  // The same place, the same person, the same amount: only what it offers is different.
  expect(words(second)).toEqual(words(first));
  expect(first.nonce).toBe(number);
  expect([(second.maxFeePerGas ?? 0n) > HIGH, (second.maxPriorityFeePerGas ?? 0n) > (first.maxPriorityFeePerGas ?? 0n)]).toEqual([
    true,
    true,
  ]);
  // The first one is out of the network's hands, and it doesn't take it back.
  expect(await at(tx)).toBeNull();
  const old = line.handedIn[0]?.raw ?? '0x';
  await expect(w.chain.read.sendRawTransaction({ serializedTransaction: old })).rejects.toThrow(/underpriced|too low|less than/i);

  await block();
  expect((await arrives(ada, id)).transaction?.hash).toBe(now.sent_tx);
  // Nor afterwards: its number is used up.
  await expect(w.chain.read.sendRawTransaction({ serializedTransaction: old })).rejects.toThrow(/nonce/i);
  await block();
  expect([await w.balance(ada), await w.balance(ben)]).toEqual([had - usd(10), has + usd(10)]);
  expect([await count('latest'), await count('pending')]).toEqual([number + 1, number + 1]);
});

it('changes nothing where the fee is enough', async () => {
  const { ada } = people();
  const { id, tx } = await waiting(ada, '1');
  expect((await hurry(ada, id)).hurry).toBeUndefined();
  await triesAgain(id);
  expect((await w.payment(ada, id)).hurry).toBeUndefined();
  expect(await rowOf(id)).toMatchObject({ sent_tx: tx, before_tx: null, hurried_at: null, problem: null });
  expect(line.handedIn).toHaveLength(1);
  await w.chain.mine(1);
  expect((await arrives(ada, id)).transaction?.hash).toBe(tx);
  // Nor once it is there.
  expect(await hurry(ada, id)).toMatchObject({ state: 'arrived' });
  await w.rounds(3);
  expect(line.handedIn).toHaveLength(1);
});

// Whoever asked for it sees the payment from the start, and may still not read that it is stuck, nor press.
it('is only for whoever pays it', async () => {
  const { ada, ben, kim } = people();
  const asked = randomUUID();
  await w.ok(ben, call.ASKS_CREATE, { body: { id: asked, of: 'ada', amount: '1', note: '', payWithinDays: 1 } });
  const { id: hers } = await rowOf(asked);
  const { toSign } = await w.ok(ada, call.PAYMENT_WORDS, { at: { id: hers }, body: {} });
  await w.ok(ada, call.PAYMENT_SIGN, { at: { id: hers }, body: await w.sign(ada, toSign) });
  await lies(asked);
  line.fee = HIGH;
  await offered(ada, hers);
  expect(await w.no(kim, call.PAYMENT_HURRY, { at: { id: hers } })).toBe('404 personal_pay.not_found');
  expect(await hurry(ben, asked)).toMatchObject({ state: 'sending' });
  expect((await w.payment(ben, asked)).hurry).toBeUndefined();
  await triesAgain(asked);
  expect(await rowOf(asked)).toMatchObject({ hurried_at: null, before_tx: null, problem: 'fee' });
  await hurry(ada, hers);
  await until('it to be raised', () => rowOf(asked), { good: (row) => row.before_tx !== null && row.hurried_at === null });
  await block();
  await arrives(ada, hers);
});

// Catches: a press that helps nothing, because somebody else's payment with too low a fee stands in front of theirs.
it('takes along what stands in front of it', async () => {
  const { ada, ben, kim } = people();
  const [hers, his] = [await w.balance(ada), await w.balance(ben)];
  const one = await waiting(kim, '3');
  line.fee = HIGH;
  // Hers offers enough, and stands behind one that doesn't.
  const two = await waiting(ada, '4');
  await offered(ada, two.id);
  await hurry(ada, two.id);
  await until('the one in front to be raised', () => rowOf(one.id), { good: (row) => row.before_tx === one.tx && row.problem === null });
  expect((await rowOf(two.id)).sent_tx).toBe(two.tx);
  await block();
  await Promise.all([arrives(kim, one.id), arrives(ada, two.id)]);
  expect([await w.balance(ada), await w.balance(ben)]).toEqual([hers - usd(4), his + usd(7)]);
  expect(line.handedIn).toHaveLength(3);
});

it('isn’t raised once it was stopped, or while the account is frozen', async () => {
  const { ada, kim } = people();
  const one = await waiting(ada, '1');
  line.fee = HIGH;
  await offered(ada, one.id);
  w.frozen.add(ada.id);
  const now = await hurry(ada, one.id);
  expect([now.hurry, now.waitsFor]).toEqual([undefined, 'left_before_freeze']);
  await triesAgain(one.id);
  expect((await rowOf(one.id)).sent_tx).toBe(one.tx);
  w.frozen.delete(ada.id);

  // Kim's lies there as well, and she takes it back instead.
  line.fee = null;
  const two = await waiting(kim, '1');
  line.fee = HIGH;
  await triesAgain(two.id);
  await offered(kim, two.id);
  const { toSign } = await w.ok(kim, call.PAYMENT_STOP_WORDS, { at: { id: two.id } });
  await w.ok(kim, call.PAYMENT_STOP, { at: { id: two.id }, body: await w.sign(kim, toSign) });
  expect((await hurry(kim, two.id)).hurry).toBeUndefined();
  expect(await rowOf(two.id)).toMatchObject({ hurried_at: null, before_tx: null });
  await w.app.sql`UPDATE payments SET problem = NULL, hurried_at = NULL WHERE given = ${one.id}`;
  line.fee = null;
  await w.chain.mine(1);
  await arrives(ada, one.id);
});

// Catches: a second one behind the first, because it wasn't known whether the one with the higher fee had got there.
it.each(['answer', 'question'] as const)('settles it in the same place when the %s is lost', async (what) => {
  const { ada, ben } = people();
  const [has, number] = [await w.balance(ben), await count('latest')];
  const { id, tx } = await waiting(ada, '2');
  line.fee = HIGH;
  await offered(ada, id);
  line.loses = what;
  await hurry(ada, id);
  // Nobody knows yet which of the two is there, and both are written down.
  expect(await until('it to be lost', () => rowOf(id), { good: (row) => row.problem === 'network' })).toMatchObject({ before_tx: tx });
  expect((await at(tx)) !== null).toBe(what === 'question');
  line.loses = null;
  await until('it to be settled', () => rowOf(id), {
    good: (row) => row.hurried_at === null && row.sent_tx !== tx && row.problem === null,
  });
  await triesAgain(id);
  expect([await count('latest'), await count('pending')]).toEqual([number, number + 1]);
  expect(line.handedIn.map((one) => parseTransaction(one.raw).nonce)).toEqual(line.handedIn.map(() => number));
  await block();
  await arrives(ada, id);
  await block();
  expect(await w.balance(ben)).toBe(has + usd(2));
  expect(await count('pending')).toBe(number + 1);
});

// Catches: money that goes twice, or a payment that is lost, because the service died between writing the higher fee down and sending it, or right after.
it.each(['written', 'sent'])('goes on in the same place when the service is killed right after it was %s', async (point) => {
  const { ada, ben } = people();
  const [has, number] = [await w.balance(ben), await count('latest')];
  const { id, tx } = await waiting(ada, '5');
  line.fee = HIGH;
  await offered(ada, id);
  // It is asked for, and the service that does it is the one that dies.
  await w.running?.watch.stop();
  await hurry(ada, id);
  await w.running?.close();
  const child = spawn(process.execPath, ['--import', 'tsx', 'test/support/killed-at.ts', point], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, ...w.env },
    stdio: 'ignore',
  });
  expect(await new Promise((resolve) => child.once('exit', (_, signal) => resolve(signal)))).toBe('SIGKILL');
  const sql = postgres(w.env.DATABASE_URL ?? '', { connection: { search_path: 'personal_pay' } });
  const [left] = await sql<PaymentRow[]>`SELECT * FROM payments WHERE given = ${id}`;
  await sql.end();
  expect(left).toMatchObject({ before_tx: tx });
  expect(left?.sent_tx).not.toBe(tx);
  // One of the two is there, and never both.
  expect([(await at(tx)) !== null, (await at(left?.sent_tx ?? '0x')) !== null]).toEqual([point === 'written', point === 'sent']);

  await w.start();
  await until('it to be settled', () => rowOf(id), { good: (row) => row.hurried_at === null && row.problem === null });
  await triesAgain(id);
  expect([await count('latest'), await count('pending')]).toEqual([number, number + 1]);
  const raws = line.handedIn.filter((one) => one.took).map((one) => one.raw);
  expect(new Set(raws.map((raw) => parseTransaction(raw).nonce))).toEqual(new Set([number]));
  await block();
  expect(raws.map((raw) => keccak256(raw))).toContain((await arrives(ada, id)).transaction?.hash);
  await block();
  expect(await w.balance(ben)).toBe(has + usd(5));
});
