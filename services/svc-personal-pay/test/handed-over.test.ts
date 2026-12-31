import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Line } from './support/line.js';
import type { Money } from './support/money.js';
import { until, World, type Human } from './support/world.js';

/** One copy of people-pay that pays alone, and beside it, on the same database, the first one that asks svc-money. */
let w: World;
let money: Money;
let line: Line;
beforeAll(async () => {
  w = await World.create();
  await w.start();
  money = await w.withMoney();
  line = await Line.to(money.url);
  w.env.PERSONAL_PAY_MONEY_URL = line.url;
});
afterAll(async () => {
  await w?.stop();
  line?.close();
});
const purse = (human: Human) => money.shop.purse({ userId: human.id, wallet: human.wallet.address.toLowerCase() });
const made = async (from: Human, amount: string) => {
  const id = randomUUID();
  const { toSign } = await w.ok(from, call.SENDS_CREATE, { body: { id, to: 'ben', amount, note: '' } });
  return { at: { id }, body: await w.sign(from, toSign) };
};

// Catches: a payment that an old copy lets somebody sign while the new one tells svc-money what was signed: its dollars are promised a second time.
it.skipIf(process.env.BESIDE_MONEY === '1')(
  'nothing that is signed while it is handed over is missed, whichever copy signs it',
  async () => {
    const [ada, cat] = [await w.person('ada', { dollars: 10 }), await w.person('cat', { dollars: 10 }), await w.person('ben')];
    const dee = await w.person('dee', { dollars: 10 });
    // Nothing leaves in the meantime.
    await w.chain.automine(false);
    const [first, later, writing] = [await made(ada, '1'), await made(ada, '8'), await made(cat, '7')];
    await w.ok(ada, call.PAYMENT_SIGN, first);
    // Another part of the app says that it had the very number of one of these first.
    const taken = await made(dee, '4');
    await w.ok(dee, call.PAYMENT_SIGN, taken);
    const [its] = await w.app.sql<
      { nonce: string; dies: bigint }[]
    >`SELECT nonce, valid_before AS dies FROM payments WHERE given = ${taken.at.id}`;
    const order = {
      userId: dee.id,
      wallet: dee.wallet.address.toLowerCase(),
      signedAt: new Date().toISOString(),
      key: 'order:1',
      amount: '5',
      to: `0x${'5e'.repeat(20)}`,
      toUser: null,
      nonce: its?.nonce ?? '',
      validFrom: null,
      diesAt: new Date(Number(its?.dies ?? 0n) * 1000).toISOString(),
      what: { kind: 'purchase' as const, title: 'A book', payee: 'shop' },
      refunds: null,
    };
    await money.shop.carry({ rows: [order], last: true });

    // An old copy is just writing a signature down when it begins.
    let letGo: () => void = () => undefined;
    const gate = new Promise<void>((done) => (letGo = done));
    let isWritten = false;
    const old = w.app.sql.begin(async (tx) => {
      await tx`UPDATE payments SET signature = ${writing.body.signatures[0]?.signature ?? ''}, signed_at = now() WHERE given = ${writing.at.id}`;
      isWritten = true;
      await gate;
    });
    await until('it to be written', () => isWritten, { good: Boolean });
    let isTold: () => void = () => undefined;
    const told = new Promise<void>((done) => (isTold = done));
    line.holds = { call: /carr/, until: told };
    const starts = w.another();
    // It waits for that one before it reads the list.
    const waits = () => w.app.sql`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`;
    await until('it to wait, or to be on its way', async () => line.holds === null || (await waits()).length > 0, { good: Boolean });
    letGo();
    await old;
    await until('the list to be on its way', () => line.holds, { good: (holds) => holds === null });

    // The list is read. The old copy knows nothing of it, and yet it can't write another one down.
    expect(await w.no(ada, call.PAYMENT_SIGN, later)).toBe('503 personal_pay.network_unseen');
    expect(await w.payment(ada, later.at.id)).toMatchObject({ state: 'to_sign' });
    isTold();
    const { running, url } = await starts;
    try {
      expect([(await purse(ada)).promised, (await purse(cat)).promised]).toEqual(['1', '7']);
      // The new copy signs it, with a yes.
      await w.ok(ada, call.PAYMENT_SIGN, { ...later, by: url });
      await until('the yes', async () => (await purse(ada)).promised, { good: (promised) => promised === '9' });
      // Only the wallet that the two parts of the app disagree about waits: nobody can say what will leave it.
      expect((await purse(dee)).free).toBeNull();
      const more = { id: randomUUID(), to: 'ben', amount: '1', note: '' };
      expect(await w.ask(dee, call.SENDS_CREATE, { body: more, by: url })).toMatchObject({ status: 503 });
      // And nobody is sent to the old one any more.
      expect((await fetch(`${w.url}/ready`)).status).toBe(503);
    } finally {
      await w.chain.automine(true);
      await running.close();
    }
  },
);
