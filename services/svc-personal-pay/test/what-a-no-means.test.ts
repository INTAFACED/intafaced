import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { signWith, until, usd, World, type Human } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());
afterEach(() => w.chain.automine(true));

type More = Parameters<World['ask']>[2];
/** The same call eight times at the same moment: the refusals among the answers. Whether it says "on its way" or "arrived" by then is the network's. */
const eight = async (who: Human, record: ProcedureRecord, more: More) =>
  (await Promise.all(Array.from({ length: 8 }, () => w.ask(who, record, more)))).filter((a) => a.status !== 200).map((a) => a.json);
async function made(from: Human, to: string, amount: string) {
  const id = randomUUID();
  const { toSign } = await w.ok(from, call.SENDS_CREATE, { body: { id, to, amount, note: '' } });
  return { id, at: { id }, body: await w.sign(from, toSign) };
}
async function newLink(from: Human, amount: string) {
  const key = privateKeyToAccount(generatePrivateKey());
  const body = { id: randomUUID(), claimKey: key.address, amount, note: '', openForDays: 7 };
  const { link, toSign } = await w.ok(from, call.LINKS_CREATE, { body });
  return { id: link.id, code: link.code, at: { code: link.code }, key, body: await w.sign(from, toSign) };
}

// Catches: a phone that asks twice is told "there isn't enough" or "somebody was first" about what it did itself, and its owner pays again.
it('whoever asks twice at once hears twice what came of it, and never a no about what they did themselves', async () => {
  const [ada, ben] = [await w.person('ada', { dollars: 30 }), await w.person('ben')];
  // Every dollar goes into it, so the second one could find nothing left.
  expect(await eight(ada, call.PAYMENT_SIGN, await made(ada, 'ben', '30'))).toEqual([]);
  await until('it to arrive', () => w.balance(ben), { good: (x) => x === usd(30) });

  const link = await newLink(ben, '30');
  expect(await eight(ben, call.LINK_SIGN, link)).toEqual([]);
  await w.until('the link to be open', () => w.link(ben, link.code), 'open');
  const { claim } = await w.ok(ada, call.LINK_READ, { at: link.at });
  if (claim === null) throw new Error('it can’t be collected');
  expect(await eight(ada, call.LINK_COLLECT, { at: link.at, body: { signature: await signWith(link.key, claim) } })).toEqual([]);
  await until('it to be collected', () => w.balance(ada), { good: (x) => x === usd(30) });

  const other = await newLink(ada, '30');
  await w.ok(ada, call.LINK_SIGN, other);
  await w.until('the link to be open', () => w.link(ada, other.code), 'open');
  const { toSign } = await w.ok(ada, call.LINK_BACK_WORDS, { at: other.at });
  expect(await eight(ada, call.LINK_TAKE_BACK, { at: other.at, body: await w.sign(ada, toSign) })).toEqual([]);
  await until('it to be back', () => w.balance(ada), { good: (x) => x === usd(30) });

  const ask = randomUUID();
  await w.ok(ben, call.ASKS_CREATE, { body: { id: ask, of: 'ada', amount: '3', note: '', payWithinDays: 7 } });
  expect(await eight(ada, call.PAYMENT_DECLINE, { at: { id: ask }, body: { forGood: false } })).toEqual([]);
  expect([await w.balance(ada), await w.balance(ben)]).toEqual([usd(30), 0n]);
});

// Catches: "nothing was sent" for something that was taken, and a stop that has to wait until the network is there again.
it('while the network can’t be seen nothing new is taken, and what is on its way can be stopped', async () => {
  const [cleo, dan] = [await w.person('cleo', { dollars: 20 }), await w.person('dan')];
  const [going, waiting] = [await made(cleo, 'dan', '5'), await made(cleo, 'dan', '6')];
  await w.chain.automine(false);
  await w.ok(cleo, call.PAYMENT_SIGN, going);
  const { app } = w;
  const { sawAt } = app;
  Object.defineProperty(app, 'sawAt', { configurable: true, get: () => 0, set() {} });
  expect(await w.no(cleo, call.PAYMENT_SIGN, waiting)).toBe('503 personal_pay.network_unseen');
  // The one that was taken already is never said to be unsent.
  expect(await eight(cleo, call.PAYMENT_SIGN, going)).toEqual([]);
  const { toSign } = await w.ok(cleo, call.PAYMENT_STOP_WORDS, { at: going.at });
  // It says that it can't know yet, and has it all the same.
  expect(await w.ok(cleo, call.PAYMENT_STOP, { at: going.at, body: await w.sign(cleo, toSign) })).toMatchObject({ final: false });
  Object.defineProperty(app, 'sawAt', { configurable: true, writable: true, value: sawAt });
  await w.until('the stop to stand', () => w.payment(cleo, going.id), 'stopping');
  expect((await w.payment(cleo, waiting.id)).state).toBe('to_sign');
  await w.chain.automine(true);
  await w.chain.finish();
  const certain = async () => {
    await w.chain.mine(1);
    return w.payment(cleo, going.id);
  };
  await until('it to be certain', certain, { good: (p) => p.final });
  const after = await w.payment(cleo, going.id);
  // Which of the two the network took first is the network's to say, and the money agrees with what is said.
  expect(await w.balance(dan)).toBe(after.state === 'paid' ? usd(5) : 0n);
  expect(['paid', 'stopped']).toContain(after.state);
});

// Catches: an answer of our own database that got lost turned into a refusal, after which the person pays a second time.
it('what broke right after it was taken is never answered as if nothing had happened', async () => {
  const [eve, fay] = [await w.person('eve', { dollars: 50 }), await w.person('fay')];
  const [payment, link] = [await made(eve, 'fay', '7'), await newLink(eve, '8')];
  const line = await w.losingTheDatabase();
  for (const [record, more, after] of [
    [call.PAYMENT_SIGN, payment, /UPDATE payments SET signature/],
    [call.LINK_SIGN, link, /UPDATE links SET signature/],
  ] as const) {
    line.breakAfter(after);
    const { status, json } = await w.ask(eve, record, more);
    expect(line.broke()).toBe(true);
    // The front door turns exactly this one into "it may have gone through" (refusesItself in services/svc-edge/src/rooms-door.ts).
    expect([status, json]).toEqual([500, expect.objectContaining({ code: 'personal_pay.internal' })]);
    expect(JSON.stringify(json)).not.toMatch(/nothing/i);
  }
  expect((await w.ok(eve, call.OUTCOME_READ, { at: { id: payment.id } })).answer).not.toBe('not_paid');
  expect((await w.link(eve, link.code)).state).not.toBe('to_sign');
  expect(await eight(eve, call.PAYMENT_SIGN, payment)).toEqual([]);
  await until('it to arrive', () => w.balance(fay), { good: (x) => x === usd(7) });
  await w.until('the link to be open', () => w.link(eve, link.code), 'open');
  await w.chain.finish();
  await w.rounds(3);
  expect([await w.balance(eve), await w.balance(fay)]).toEqual([usd(35), usd(7)]);
});
