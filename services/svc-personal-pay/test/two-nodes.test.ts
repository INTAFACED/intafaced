import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { freePort } from '@intafaced/feature-test-kit';
import { hexOf } from '@intafaced/feature-kit';
import * as call from '@intafaced/personal-pay-contract';
import { z } from 'zod';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { termsOf, type PaymentRow } from '../src/rows.js';
import { USD } from './support/chain.js';
import { usd, World, type Human } from './support/world.js';

/** Each question to the network can be answered by another node, and one that is behind can still show blocks that are gone. */
let w: World;
let line: Server;
/** What the node that is behind says, by the question. Null: all of them know the same. */
let behind: Map<string, unknown> | null = null;
let writes: Map<string, unknown> | null = null;
const asked = z.object({ id: z.unknown(), method: z.string(), params: z.array(z.unknown()).default([]) }).loose();
const said = z.object({ id: z.unknown(), result: z.unknown().optional() }).loose();
beforeAll(async () => {
  w = await World.create();
  line = createServer((req, res) => {
    void (async () => {
      let text = '';
      for await (const more of req.setEncoding('utf8')) text += more;
      const all = z.array(asked).parse([JSON.parse(text)].flat());
      const answer = await fetch(w.chain.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(all),
      });
      const answers = z.array(said).parse(await answer.json());
      const out = answers.map((one, i) => {
        const question = all[i];
        if (!question) return one;
        const name = JSON.stringify([question.method, question.params]);
        if (writes && one.result !== undefined) writes.set(name, one.result);
        // What is final is what every node agrees on, and this one comes from a node that is up to date.
        return question.params[0] !== 'finalized' && behind?.has(name) ? { jsonrpc: '2.0', id: one.id, result: behind.get(name) } : one;
      });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(text.startsWith('[') ? out : out[0]));
    })().catch(() => res.destroy());
  });
  const port = await freePort();
  await new Promise<void>((ready) => line.listen(port, '127.0.0.1', ready));
  w.env.PERSONAL_PAY_RPC_URL = `http://127.0.0.1:${port}`;
  await w.start();
  // From here on each round is one that a test asks for.
  await w.running?.watch.stop();
});
afterAll(async () => {
  await w?.stop();
  line?.closeAllConnections();
  line?.close();
});

const look = async (rounds = 1) => {
  for (let i = 0; i < rounds; i++) await w.running?.watch.look();
};
/** What a node says that hears of nothing after this round. */
const remember = async () => {
  writes = new Map();
  await look();
  const all = writes;
  writes = null;
  return all;
};
const rowOf = async (id: string): Promise<PaymentRow> => {
  const [row] = await w.app.sql<PaymentRow[]>`SELECT * FROM payments WHERE given = ${id}`;
  if (!row) throw new Error('no such payment');
  return row;
};
const made = async (from: Human, amount: string) => {
  const id = randomUUID();
  const { toSign } = await w.ok(from, call.SENDS_CREATE, { body: { id, to: 'ben', amount, note: '' } });
  const body = await w.sign(from, toSign);
  return { id, body, signature: hexOf(body.signatures[0]?.signature ?? '') };
};
const outcome = (who: Human, id: string) => w.ok(who, call.OUTCOME_READ, { at: { id } });

// Catches: "paid" for good about money that is still in the wallet, because the block with the payment is gone and one node still shows it.
it('a payment is paid for good only when its own block is under the last one that nothing can take back', async () => {
  const [ada, ben] = [await w.person('ada', { dollars: 10 }), await w.person('ben')];
  await w.chain.finish();
  await look();
  const one = await made(ada, '6');
  await w.ok(ada, call.PAYMENT_SIGN, { at: { id: one.id }, body: one.body });
  await look(2);
  expect(await w.payment(ada, one.id)).toMatchObject({ state: 'arrived', final: false });
  const { toSign } = await w.ok(ada, call.PAYMENT_STOP_WORDS, { at: { id: one.id } });
  const stop = hexOf((await w.sign(ada, toSign)).signatures[0]?.signature ?? '');
  const old = await remember();

  // The network takes that block back, and in the one that counts the number was taken away instead.
  await w.chain.replace(3);
  await w.chain.stranger(USD, w.app.network.stopCall(termsOf(await rowOf(one.id)), stop));
  await w.chain.finish();
  expect([await w.balance(ada), await w.balance(ben)]).toEqual([usd(10), 0n]);
  behind = old;
  await look(2);
  expect(await w.payment(ada, one.id)).not.toMatchObject({ final: true });
  expect(await outcome(ada, one.id)).not.toMatchObject({ final: true });
  behind = null;
  await look(3);
  expect(await w.payment(ada, one.id)).toMatchObject({ state: 'stopped', final: true });
  expect(await outcome(ada, one.id)).toMatchObject({ answer: 'not_paid', final: true });
});

// Catches: "it never went out" for good about a payment that did, because the node that was asked hadn't heard of its block.
it('a payment is missed for good only when the last block that nothing can take back doesn’t have it', async () => {
  const [cat, ben] = [await w.person('cat', { dollars: 10 }), await w.person('ben')];
  await look();
  const one = await made(cat, '4');
  const old = await remember();
  // Whoever pays has the words, and can hand the payment in without us.
  await w.chain.stranger(USD, w.app.network.payCall(termsOf(await rowOf(one.id)), one.signature));
  await w.chain.wait(3_700n);
  await w.chain.finish();
  expect(await w.balance(ben)).toBe(usd(4));
  behind = old;
  await look(2);
  expect(await outcome(cat, one.id)).not.toMatchObject({ final: true });
  behind = null;
  await look(3);
  expect(await w.payment(cat, one.id)).toMatchObject({ state: 'paid', final: true });

  // And one that really never went is over once that is certain.
  const never = await made(cat, '1');
  await w.chain.wait(3_700n);
  await w.chain.finish();
  await look(2);
  expect(await w.payment(cat, never.id)).toMatchObject({ state: 'missed', final: true });
});
