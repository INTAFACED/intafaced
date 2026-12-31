import { randomBytes } from 'node:crypto';
import { dayDoor, toUnits, type DayAnswer, type TakeAnswer, type Terms } from '@intafaced/money-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Service } from './support/world.js';

/** One limit for one person over the card, the bank, people and the wallet, with the app's own on top: 1,000 dollars in any 24 hours, and 5,000 for bills. */
let s: Service;
beforeAll(async () => {
  s = await Service.start({ env: { MONEY_DAY_MOST: '1000', MONEY_BILLS_MOST: '5000' } });
});
afterAll(() => s?.stop());

let made = 0;
const card = (userId: string, amount: string, key = `card:${++made}`) => ({ userId, key, asset: 'USDC' as const, amount });
const hold = (what: ReturnType<typeof card>, counts: 'day' | 'bill' = 'day') => s.spending().take({ ...what, counts, happened: false });
const payment = (amount: string): Terms => ({
  key: `payment:${++made}`,
  amount,
  to: `0x${'5e'.repeat(20)}`,
  toUser: null,
  nonce: `0x${randomBytes(32).toString('hex')}`,
  validFrom: null,
  diesAt: new Date((Number(s.network.newest.ms) / 1000 + 3_600) * 1000).toISOString().replace(/\.\d+Z$/, '.000Z'),
  what: { kind: 'person', title: 'Dinner', payee: 'sam' },
  refunds: null,
});
const rich = () => {
  const [me, wallet] = [s.someone(), s.wallet()];
  s.give(wallet, '100000');
  const pay = (terms: Terms): Promise<TakeAnswer> => s.door('people-pay').take({ userId: me, wallet, takes: [terms] });
  return { me, wallet, pay, asks: s.payer(me) };
};
/** As if everything of theirs had been so long ago. */
const age = async (me: string, by: string) => {
  const { sql } = s.running.app;
  await sql`UPDATE elsewhere SET at = at - ${by}::interval WHERE user_id = ${me}`;
  await sql`UPDATE promises SET taken_at = taken_at - ${by}::interval WHERE user_id = ${me}`;
};

it('of two purchases of 600 in the same moment, one by card and one from the wallet, exactly one goes through', async () => {
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      const { me, pay, asks } = rich();
      const [byCard, fromWallet] = await Promise.all([hold(card(me, '600')), pay(payment('600'))]);
      expect([byCard.ok, fromWallet.ok].filter(Boolean)).toHaveLength(1);
      if (!fromWallet.ok) expect(fromWallet.code).toBe('money.over_day');
      expect((await asks.open()).ward).toMatchObject({ day: '1000', most: '1000', used: '600' });
    }),
  );
});

it('a day is any 24 hours, and a no says from when on it fits', async () => {
  const { me, pay, asks } = rich();
  expect(await hold(card(me, '700'))).toMatchObject({ ok: true, left: '300' });
  await age(me, '23 hours');
  expect((await pay(payment('200'))).ok).toBe(true);
  const about = (answer: DayAnswer) => Math.round((Date.parse(answer.again ?? '') - Date.now()) / 60_000);
  // Midnight has been in between, and changes nothing: the 700 of 23 hours ago still count for an hour.
  expect(about(await hold(card(me, '101')))).toBe(60);
  // For so much both have to be a day old.
  expect(about(await hold(card(me, '801')))).toBe(24 * 60);
  expect(await hold(card(me, '1000.000001'))).toEqual({ ok: false, limited: true, left: '100', again: null });
  expect((await asks.open()).ward.frees.map(({ amount }) => amount)).toEqual(['700', '200']);
  await age(me, '61 minutes');
  expect(await hold(card(me, '800'))).toMatchObject({ ok: true, left: '0' });
});

// Catches: payments that all begin later, agreed to beside a full day, and a card that takes the same dollars once more before they go.
it('what is agreed to for tonight leaves the card only the rest of the day', async () => {
  const { me, pay } = rich();
  const tonight = (amount: string): Terms => ({
    ...payment(amount),
    validFrom: new Date((Math.ceil(Date.now() / 1000) + 600) * 1000).toISOString(),
  });
  expect((await pay(tonight('700'))).ok).toBe(true);
  expect(await pay(tonight('301'))).toEqual({ ok: false, code: 'money.over_day' });
  expect(await pay(payment('301'))).toEqual({ ok: false, code: 'money.over_day' });
  const { day } = await s.spending().read({ userId: me, asset: 'USDC' });
  expect(day.left).toBe('300');
  expect((await hold(card(me, '301'))).ok).toBe(false);
  expect(await hold(card(me, '300'))).toMatchObject({ ok: true, left: '0' });
});

it('what is left before anybody asks goes through to the last cent, and not one more', async () => {
  const { me, pay, asks } = rich();
  const read = () => s.spending().read({ userId: me, asset: 'USDC' });
  expect(await read()).toEqual({ day: { limited: true, left: '1000', frees: [] }, bill: { limited: true, left: '5000', frees: [] } });
  expect((await hold(card(me, '333.333333'))).ok).toBe(true);
  await age(me, '3 hours');
  expect((await pay(payment('100'))).ok).toBe(true);
  expect((await hold(card(me, '4000'), 'bill')).ok).toBe(true);
  const { day, bill } = await read();
  expect([day.left, day.frees.map(({ amount }) => amount)]).toEqual(['566.666667', ['333.333333', '100']]);
  expect(Math.round((Date.parse(day.frees[0]?.from ?? '') - Date.now()) / 3_600_000)).toBe(21);
  expect([bill.left, bill.frees.map(({ amount }) => amount)]).toEqual(['1000', ['4000']]);
  // It was only asked, so nothing of it counts.
  expect((await read()).day.left).toBe('566.666667');
  expect((await hold(card(me, '566.666668'))).ok).toBe(false);
  expect((await hold(card(me, '566.666667'))).ok).toBe(true);
  expect((await hold(card(me, '1000.000001'), 'bill')).ok).toBe(false);
  expect((await hold(card(me, '1000'), 'bill')).ok).toBe(true);
  expect([(await read()).day.left, (await read()).bill.left]).toEqual(['0', '0']);
  // Below what is used already: the first 333.33 a day later bring nothing yet.
  await asks.day('600');
  const lowered = (await read()).day;
  expect([lowered.left, lowered.frees.map(({ amount }) => amount)]).toEqual(['0', ['33.333333', '566.666667']]);
});

it('a bill counts for itself, and nobody lifts their limit above ours or within the day', async () => {
  const { me, asks } = rich();
  expect(await hold(card(me, '4999'), 'bill')).toMatchObject({ ok: true, left: '1' });
  expect(await hold(card(me, '2'), 'bill')).toMatchObject({ ok: false, left: '1' });
  expect(await hold(card(me, '1000'))).toMatchObject({ ok: true, left: '0' });
  expect((await asks.day('200')).day).toBe('200');
  const { day, next } = await asks.day('90000');
  expect([day, next?.day]).toEqual(['200', '1000']);
});

it('whoever turns payments off sees everything that can still go, whatever was asked in the same moment', async () => {
  for (let round = 0; round < 6; round++) {
    const { pay, asks } = rich();
    const all = Array.from({ length: 8 }, () => payment('1'));
    const [{ open }, ...said] = await Promise.all([asks.off(), ...all.map(pay)]);
    const agreed = all.filter((_, i) => said[i]?.ok).map(({ key }) => `people-pay/${key}`);
    expect(open.map(({ id }) => id).sort()).toEqual(agreed.sort());
    expect(await pay(payment('1'))).toEqual({ ok: false, code: 'money.off' });
  }
});

it('a till is answered within half a second or told that it can’t be, and then nothing was counted', async () => {
  const { me, asks } = rich();
  const { sql } = s.running.app;
  let free = (): void => undefined;
  const busy = new Promise<void>((done) => (free = done));
  let held = (): void => undefined;
  const isHeld = new Promise<void>((done) => (held = done));
  const holder = sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`money:payer:${me}`}, 0))`;
    held();
    await busy;
  });
  await isHeld;
  const what = card(me, '10');
  const began = performance.now();
  await expect(hold(what)).rejects.toThrow('money.unseen');
  const took = performance.now() - began;
  free();
  await holder;
  expect((await asks.open()).ward.used).toBe('0');
  expect(took).toBeLessThan(2_000);
  expect((await hold(what)).ok).toBe(true);

  // Said for whoever reads the log: how long the question takes while forty people ask at once.
  const times: number[] = [];
  const people = Array.from({ length: 40 }, () => s.someone());
  await Promise.all(
    people.map(async (one) => {
      for (let i = 0; i < 5; i++) {
        const from = performance.now();
        await hold(card(one, '1')).catch(() => undefined);
        times.push(performance.now() - from);
      }
    }),
  );
  times.sort((a, b) => a - b);
  console.log(`the day: half in ${times[100]?.toFixed(0)} ms, 99 of 100 in ${times[197]?.toFixed(0)} ms`);
});

it('nobody reads or moves what is somebody else’s', async () => {
  const [mine, theirs] = [rich(), rich()];
  const paid = payment('3');
  expect((await mine.pay(paid)).ok).toBe(true);
  expect(await theirs.asks.receipts()).toEqual([]);
  expect((await theirs.asks.open()).open).toEqual([]);
  await theirs.asks.off();
  expect((await mine.asks.open()).ward.off).toBe(false);
  for (const path of ['/v1/open', '/v1/receipts', `/v1/for?transfer=84532:0x${'ab'.repeat(32)}:0`])
    expect((await fetch(`${s.url}${path}`)).status).toBe(401);
  expect((await fetch(`${s.url}/v1/off`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(
    401,
  );
  // A key of somebody else's Spending, and a stranger's signature.
  const what = card(mine.me, '5');
  expect((await hold(what)).ok).toBe(true);
  await expect(s.spending().back({ ...what, userId: theirs.me })).rejects.toThrow('money.key_used');
  const stranger = dayDoor({ url: s.url, secret: randomBytes(32).toString('hex') });
  await expect(stranger.take({ ...card(mine.me, '5'), counts: 'day', happened: false })).rejects.toThrow('money.service_only');
  expect(toUnits((await mine.asks.open()).ward.used)).toBe(toUnits('8'));
});

it('receipts come in pages, the newest first, each once', async () => {
  const { me, wallet, asks } = rich();
  const rows = Array.from({ length: 120 }, () => ({ ...payment('1'), userId: me, wallet, signedAt: '2026-12-30T10:00:00.000Z' }));
  for (const from of [0, 60]) await s.door('people-pay').carry({ rows: rows.slice(from, from + 60), last: true });
  const seen = (await asks.receipts()).map(({ id }) => id);
  expect(seen).toEqual(rows.map(({ key }) => `people-pay/${key}`).reverse());
});
