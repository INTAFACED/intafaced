import { randomBytes } from 'node:crypto';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { dayDoor, MoneyUnanswered, toUnits, type Coin, type DayAnswer, type TakeAnswer, type Terms } from '@intafaced/money-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Service, USD } from './support/world.js';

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
/** The network takes it, and no block can be taken back any more. */
const goes = async (wallet: string, terms: Terms) => {
  await s.send(wallet, terms);
  await s.pass(200);
  await s.look();
};
/** As if everything of theirs had been so long ago. */
const age = async (me: string, by: string) => {
  const { sql } = s.running.app;
  // The pretend network can be ahead of our clock, and what went there went at our now at the latest.
  const ago = (at: string) => sql`${sql(at)} = CASE WHEN ${sql(at)} IS NOT NULL
    THEN LEAST(${sql(at)}, extract(epoch FROM now())::bigint) - extract(epoch FROM ${by}::interval)::bigint END`;
  const less = (at: string) => sql`${sql(at)} = ${sql(at)} - extract(epoch FROM ${by}::interval)::bigint`;
  await sql`UPDATE elsewhere SET at = at - ${by}::interval, until = until - ${by}::interval WHERE user_id = ${me}`;
  await sql`UPDATE sends SET at = at - ${by}::interval, ${ago('went_at')} WHERE user_id = ${me}`;
  await sql`UPDATE promises SET taken_at = taken_at - ${by}::interval, ${less('valid_from')}, ${less('dies_at')}, ${ago('seen_at')}, ${ago('other_at')} WHERE user_id = ${me}`;
  await sql`UPDATE signatures SET at = at - ${by}::interval, ${less('valid_from')}, ${less('dies_at')}, ${ago('went_at')} WHERE user_id = ${me}`;
  await sql`UPDATE refunds SET at = at - ${by}::interval, ${less('dies_at')}, ${ago('went_at')} WHERE user_id = ${me}`;
};

it('of two purchases of 600 in the same moment, one by card and one from the wallet, exactly one goes through', async () => {
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      const { me, pay, asks } = rich();
      // A till is told within half a second. On a machine that is busy it can hear that it couldn't be counted in time, and then nothing was: the wallet's goes.
      const inTime = hold(card(me, '600')).catch((err: unknown) => {
        if (err instanceof MoneyUnanswered) return { ok: false };
        throw err;
      });
      const [byCard, fromWallet] = await Promise.all([inTime, pay(payment('600'))]);
      expect([byCard.ok, fromWallet.ok].filter(Boolean)).toHaveLength(1);
      if (!fromWallet.ok) expect(fromWallet.code).toBe('money.over_day');
      expect((await asks.open()).ward).toMatchObject({ day: '1000', most: '1000', used: '600' });
    }),
  );
});

it('a day is any 24 hours, and a no says from when on it fits', async () => {
  const { me, wallet, pay, asks } = rich();
  expect(await hold(card(me, '700'))).toMatchObject({ ok: true, left: '300' });
  await age(me, '23 hours');
  const two = payment('200');
  expect((await pay(two)).ok).toBe(true);
  await goes(wallet, two);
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
  const { me, pay, asks } = rich();
  const tonight = (amount: string): Terms => ({
    ...payment(amount),
    validFrom: new Date((Math.ceil(Date.now() / 1000) + 600) * 1000).toISOString(),
  });
  expect((await pay(tonight('700'))).ok).toBe(true);
  expect(await pay(tonight('301'))).toEqual({ ok: false, code: 'money.over_day' });
  expect(await pay(payment('301'))).toEqual({ ok: false, code: 'money.over_day' });
  const { day } = await s.spending().read({ userId: me, asset: 'USDC' });
  expect(day.left).toBe('300');
  // Catches: a page that says that nothing is used while the card is refused.
  expect((await asks.open()).ward).toMatchObject({ used: '700', left: '300' });
  expect((await hold(card(me, '301'))).ok).toBe(false);
  expect(await hold(card(me, '300'))).toMatchObject({ ok: true, left: '0' });
});

it('names what can still go as it will go: what can go now, and then the nearest month first', async () => {
  const { pay, asks } = rich();
  // The network's clock, which runs ahead of ours here.
  const start = Math.ceil(Number(s.network.newest.ms) / 1000);
  for (const [title, months] of [
    ['March', 3],
    ['January', 1],
    ['before', null],
    ['February', 2],
    ['now', null],
  ] as const) {
    const at = (seconds: number) => new Date((start + seconds) * 1000).toISOString();
    const begins = (months ?? 0) * 30 * 86_400;
    const what = { kind: 'membership', title, payee: 'Gym' } as const;
    const terms = { ...payment('10'), what, validFrom: months === null ? null : at(begins), diesAt: at(begins + 3_600) };
    expect(await pay(terms)).toMatchObject({ ok: true });
  }
  expect((await asks.open()).open.map(({ what }) => what.title)).toEqual(['now', 'before', 'January', 'February', 'March']);
});

it('what is left before anybody asks goes through to the last cent, and not one more', async () => {
  const { me, wallet, pay, asks } = rich();
  const read = () => s.spending().read({ userId: me, asset: 'USDC' });
  expect(await read()).toEqual({
    // They have set no limit of their own, and the page says whose it is.
    day: { limited: true, left: '1000', limit: '1000', everybodys: true, frees: [] },
    bill: { limited: true, left: '5000', limit: '5000', frees: [] },
  });
  expect((await hold(card(me, '333.333333'))).ok).toBe(true);
  await age(me, '2 hours');
  const hundred = payment('100');
  expect((await pay(hundred)).ok).toBe(true);
  await goes(wallet, hundred);
  await age(me, '1 hour');
  expect((await hold(card(me, '4000'), 'bill')).ok).toBe(true);
  const { day, bill } = await read();
  expect([day.left, day.limit, day.frees.map(({ amount }) => amount)]).toEqual(['566.666667', '1000', ['333.333333', '100']]);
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
  // Catches: "It lets $1,000 from tomorrow" with a limit of 600. The room and the review of a payment to an address read this one.
  expect((await asks.open()).ward).toMatchObject({ day: '600', left: '0', frees: lowered.frees });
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

it('looking for a completed attempt leaves unused names free and gives back only what was counted', async () => {
  const { me, asks } = rich();
  const original = card(me, '500');
  const retry = { ...original, key: original.key + '~1' };
  const lookup = (what: typeof original) => s.spending().take({ ...what, counts: 'day', happened: true, lookup: true });
  await expect(lookup(original)).rejects.toThrow('money.not_found');
  expect((await asks.open()).ward.used).toBe('0');
  await hold(original);
  await s.spending().back(original);
  await hold(retry);
  await expect(lookup(original)).rejects.toThrow('money.over');
  expect((await lookup(retry)).ok).toBe(true);
  await expect(lookup({ ...retry, userId: s.someone() })).rejects.toThrow('money.key_used');
  await expect(s.spending().back({ ...retry, amount: '501' })).rejects.toThrow('money.key_used');
  for (const amount of ['150', '120', '150']) await s.spending().back({ ...retry, amount });
  expect((await asks.open()).ward.used).toBe('350');
  await s.spending().back(retry);
  await expect(lookup(retry)).rejects.toThrow('money.over');
  await expect(lookup({ ...original, key: original.key + '~2' })).rejects.toThrow('money.not_found');
  expect((await asks.open()).ward.used).toBe('0');
});

it('nobody reads or moves what is somebody else’s', async () => {
  const [mine, theirs] = [rich(), rich()];
  const paid = payment('3');
  expect((await mine.pay(paid)).ok).toBe(true);
  expect(await theirs.asks.receipts()).toEqual([]);
  expect((await theirs.asks.open()).open).toEqual([]);
  await theirs.asks.off();
  expect((await mine.asks.open()).ward.off).toBe(false);
  for (const path of ['/v1/open', '/v1/receipts', `/v1/for?transaction=0x${'ab'.repeat(32)}`])
    expect((await fetch(`${s.url}${path}`)).status).toBe(401);
  expect((await fetch(`${s.url}/v1/off`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(
    401,
  );
  // A key of somebody else's Spending, and a stranger's signature.
  const what = card(mine.me, '5');
  expect((await hold(what)).ok).toBe(true);
  await expect(s.spending().back({ ...what, userId: theirs.me })).rejects.toThrow('money.key_used');
  const stranger = dayDoor({ s2s: undefined, url: s.url, secret: randomBytes(32).toString('hex') });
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

const SHOP = `0x${'5e'.repeat(20)}`;
const DOLLARS = { chainId: 84_532, token: USD };
const sends = (userId: string, wallet: string, nonce: number, amount: string | null, coin: Coin = DOLLARS) =>
  s.leaves().ask({ userId, send: { from: 'wallet', coin: amount === null ? null : coin, wallet, nonce, to: SHOP, amount } });
/** An order to the exchange, which takes it from a day before its number until two days after. */
const paysOut = (userId: string, wallet: string, nonce: number, amount: string | null, more: { to?: string; diesAt?: string } = {}) => {
  const day = (days: number) => new Date(Math.floor(nonce / 1_000) * 1_000 + days * 86_400_000).toISOString();
  return s
    .leaves()
    .ask({ userId, send: { from: 'trading', wallet, nonce, to: SHOP, amount, validFrom: day(-1), diesAt: day(2), ...more } });
};
const used = async (asks: ReturnType<typeof rich>['asks']) => (await asks.open()).ward.used;

// Catches: a limit for a day that whoever holds the phone gets around by sending to an address.
it('counts what a wallet sends to an address by itself, together with everything else', async () => {
  const { me, wallet, pay, asks } = rich();
  expect(await sends(me, wallet, 0, '600')).toMatchObject({ no: null, left: '400' });
  expect((await hold(card(me, '401'))).ok).toBe(false);
  expect(await pay(payment('401'))).toEqual({ ok: false, code: 'money.over_day' });
  // As long as it can still go at any moment, nobody can say from when on there is room again.
  expect(await sends(me, wallet, 1, '401')).toMatchObject({ no: 'over_day', left: '400', again: null });
  expect(await used(asks)).toBe('600');
  s.transfer(wallet, SHOP, '600');
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('600');
  const no = await sends(me, wallet, 1, '401');
  expect(no).toMatchObject({ no: 'over_day', left: '400' });
  expect(Date.parse(no.again ?? '')).toBeGreaterThan(Date.now() + 23 * 3_600_000);
  await age(me, '25 hours');
  expect(await sends(me, wallet, 1, '1000')).toMatchObject({ no: null, left: '0' });
});

// Catches: twice the limit on one day, because something that can go on any day was counted only for today.
it('counts what can go on any day beside what is agreed to for a later one', async () => {
  const { me, wallet, pay, asks } = rich();
  const inAMonth = (amount: string): Terms => {
    const day = (days: number) => new Date(Math.floor(Date.now() / 1_000) * 1_000 + days * 86_400_000).toISOString();
    return { ...payment(amount), validFrom: day(30), diesAt: day(31) };
  };
  expect((await sends(me, wallet, 0, '600')).no).toBeNull();
  expect(await pay(inAMonth('401'))).toEqual({ ok: false, code: 'money.over_day' });
  expect((await pay(inAMonth('400'))).ok).toBe(true);
  // Once it is gone it counts for its own day, and that month is free again.
  s.transfer(wallet, SHOP, '600');
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('600');
  expect((await pay(inAMonth('600'))).ok).toBe(true);
});

it('counts the same transaction once, however often it is asked for, and at the highest that was asked for under its number', async () => {
  const { me, wallet, asks } = rich();
  for (const amount of ['300', '300', '500', '200']) expect((await sends(me, wallet, 0, amount)).no).toBeNull();
  expect(await used(asks)).toBe('500');
  await Promise.all(Array.from({ length: 10 }, () => sends(me, wallet, 0, '500')));
  expect(await used(asks)).toBe('500');
  expect((await sends(me, wallet, 0, '1000.01')).no).toBe('over_day');
  expect(await used(asks)).toBe('500');
});

it('of two sends of 600 at the same moment exactly one goes', async () => {
  const { me, wallet } = rich();
  const both = await Promise.all([sends(me, wallet, 0, '600'), sends(me, wallet, 1, '600')]);
  expect(both.map((one) => one.no).sort()).toEqual([null, 'over_day'].sort());
});

// Catches: a day's limit that whoever holds the phone gets around by paying out of trading.
it('counts what trading pays somebody with everything else, and the same number once', async () => {
  const { me, wallet, asks } = rich();
  const pays = (nonce: number, amount: string | null, to = SHOP) => paysOut(me, wallet, nonce, amount, { to });
  const first = Date.now();
  const both = await Promise.all([pays(first, '600'), pays(first + 1, '600')]);
  expect(both.map(({ no }) => no).sort()).toEqual([null, 'over_day'].sort());
  const went = both[0]?.no === null ? first : first + 1;
  for (let i = 0; i < 3; i++) expect(await pays(went, '600')).toMatchObject({ no: null, left: '400' });
  expect(await used(asks)).toBe('600');
  // The exchange takes a number once. Another payment under it is another payment.
  await expect(pays(went, '601')).rejects.toThrow();
  await expect(pays(went, '600', `0x${'ee'.repeat(20)}`)).rejects.toThrow();
  expect((await sends(me, wallet, 0, '400.01')).no).toBe('over_day');
  expect((await sends(me, wallet, 0, '400')).no).toBeNull();
  // Another coin isn't counted, and "off" stops that too.
  expect((await pays(5, null)).no).toBeNull();
  await asks.off();
  for (const amount of ['1', null]) expect((await pays(6, amount)).no).toBe('off');
});

// Catches: $1,000 every six minutes, because the practice exchange counts its numbers in millionths of a second and they were read as days far ahead.
it('counts an order by the time in which its own exchange takes it, whatever its number looks like', async () => {
  const { me, wallet, asks } = rich();
  const now = Date.now();
  const inTwoDays = new Date(Math.floor(now / 1_000) * 1_000 + 2 * 86_400_000).toISOString();
  const practice = (nonce: number, amount: string, diesAt = inTwoDays) =>
    s.leaves().ask({ userId: me, send: { from: 'trading', wallet, nonce, to: SHOP, amount, validFrom: null, diesAt } });
  expect(await practice(now * 1_000, '999.99')).toMatchObject({ no: null, left: '0.01' });
  expect(await used(asks)).toBe('999.99');
  expect((await hold(card(me, '0.02'))).ok).toBe(false);
  for (const later of [1, 346_000_000, 86_400_000_000]) expect((await practice(now * 1_000 + later, '1000')).no).toBe('over_day');
  // One that could be handed in for years isn't the app's, and would keep their day used up as long.
  await expect(practice(now * 1_000 + 2, '0.01', '3026-01-01T00:00:00Z')).rejects.toThrow('money.input_invalid');
  expect(await used(asks)).toBe('999.99');
});

// Catches: dollars of another network, or another dollar coin, that no limit counts, or that are free again because our own network shows nothing of them.
it('counts dollars that nobody here can look up, once for each number of each coin, and frees them only by time', async () => {
  const { me, wallet, asks } = rich();
  const arbitrum = { chainId: 421_614, token: `0x${'1b'.repeat(20)}` };
  const another = { chainId: 84_532, token: `0x${'0d'.repeat(20)}` };
  expect(await sends(me, wallet, 0, '100', arbitrum)).toMatchObject({ no: null, left: '900' });
  // The same number: only one of the two can go. Of another coin, or on our own network, it is another payment.
  expect(await sends(me, wallet, 0, '150', arbitrum)).toMatchObject({ no: null, left: '850' });
  expect(await sends(me, wallet, 0, '20', arbitrum)).toMatchObject({ no: null, left: '850' });
  expect(await sends(me, wallet, 0, '50', another)).toMatchObject({ no: null, left: '800' });
  expect(await sends(me, wallet, 0, '100')).toMatchObject({ no: null, left: '700' });
  const long = { ...payment('200'), diesAt: inDays(3) };
  expect(await signs(me, wallet, long, { coin: arbitrum })).toMatchObject({ no: null, left: '500' });
  expect((await sends(me, wallet, 1, '500.01', arbitrum)).no).toBe('over_day');
  // Our network says of these numbers what it likes: that one is used up, that nobody handed one in.
  s.transfer(wallet, SHOP, '1');
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('401');
  await age(me, '25 hours');
  // What went is over. What was signed for three days can still go.
  expect(await used(asks)).toBe('200');
  await asks.off();
  expect((await sends(me, wallet, 2, '1', arbitrum)).no).toBe('off');
});

// Catches: money that never left and eats up their day, and money that counts no more while it can still go.
it('frees what never left, once the network shows that its number went on something else, and not before', async () => {
  const { me, wallet, asks } = rich();
  expect((await sends(me, wallet, 0, '900')).no).toBeNull();
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('900');
  s.transfer(wallet, SHOP, '20');
  await s.network.blocks(1);
  await s.look();
  // It is in a block that can still be taken back.
  expect(await used(asks)).toBe('900');
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('20');
  // And its number says nothing any more: whatever is asked for under it goes nowhere.
  expect((await sends(me, wallet, 0, '900')).no).toBeNull();
  expect(await used(asks)).toBe('20');
});

it('says exactly what left under each number, also where several went in one block and others paid from the wallet beside it', async () => {
  const { me, wallet, pay, asks } = rich();
  for (const [nonce, amount] of [
    ['0', '10'],
    ['1', '20'],
    ['2', '30'],
  ] as const)
    await sends(me, wallet, Number(nonce), amount);
  const byName = payment('5');
  expect((await pay(byName)).ok).toBe(true);
  s.transfer(wallet, SHOP, '10');
  s.transfer(wallet, SHOP, '7');
  await s.send(wallet, byName);
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('52');
  const rows = await s.running.app.sql<{ went: string | null }[]>`SELECT went FROM sends WHERE user_id = ${me} ORDER BY number`;
  expect(rows.map((row) => row.went)).toEqual(['10000000', '7000000', null]);
});

it('lets nothing go once its person stopped payments, in dollars or not, and goes on when they turn them on again', async () => {
  const { me, wallet, asks } = rich();
  await asks.off();
  for (const amount of ['1', null]) expect((await sends(me, wallet, 0, amount)).no).toBe('off');
  // A form that pays says it before anybody fills it in.
  expect((await s.door('people-pay').purse({ userId: me, wallet })).day.off).toBe(true);
  expect((await s.leaves().ask({ userId: me, send: null })).no).toBe('off');
  await asks.on();
  expect((await s.door('people-pay').purse({ userId: me, wallet })).day.off).toBeUndefined();
  for (const amount of [null, '1']) expect((await sends(me, wallet, 0, amount)).no).toBeNull();
  expect((await s.leaves().ask({ userId: me, send: null })).no).toBeNull();
  expect(await used(asks)).toBe('1');
});

it('only whoever keeps the wallets may ask, and a wallet stays with the person who asked for its number', async () => {
  const [mine, other] = [rich(), rich()];
  expect((await sends(mine.me, mine.wallet, 0, '1')).no).toBeNull();
  await expect(sends(other.me, mine.wallet, 0, '1')).rejects.toThrow('money.input_invalid');
  const body = JSON.stringify({ userId: mine.me, send: null });
  const said = await fetch(`${s.url}/s2s/v1/leaves`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-bank', s.secret, body) },
    body,
  });
  expect(said.status).toBe(401);
});

const signs = (
  userId: string,
  wallet: string,
  terms: Terms,
  more: { amount?: string; to?: string; diesAt?: string; coin?: Coin; staysTheirs?: true } = {},
) => {
  const { nonce, to, amount, validFrom, diesAt } = terms;
  return s.leaves().ask({ userId, send: { from: 'signature', coin: DOLLARS, wallet, nonce, to, amount, validFrom, diesAt, ...more } });
};
// Catches: a limit for a day that whoever holds the phone gets around by signing payments and handing them in alone, and one payment that counts twice.
it('counts a signed payment from the moment it may be signed, and once, whoever hands it in', async () => {
  const { me, wallet, pay, asks } = rich();
  const one = payment('600');
  for (let i = 0; i < 3; i++) expect(await signs(me, wallet, one)).toMatchObject({ no: null, left: '400' });
  expect(await used(asks)).toBe('600');
  expect(await signs(me, wallet, payment('400.01'))).toMatchObject({ no: 'over_day', left: '400' });
  expect((await hold(card(me, '401'))).ok).toBe(false);
  // The part of the app that it was signed for says the same number, and has room for exactly this one.
  expect((await pay(one)).ok).toBe(true);
  expect(await used(asks)).toBe('600');
  expect((await pay(payment('401'))).ok).toBe(false);
  expect(await signs(me, wallet, one)).toMatchObject({ no: null, left: '400' });
  await s.send(wallet, one);
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('600');
  // One that never came to us and went all the same.
  const alone = payment('300');
  expect(await signs(me, wallet, alone)).toMatchObject({ no: null, left: '100' });
  await s.send(wallet, alone);
  await s.pass(200);
  await s.pass(4_000);
  await s.look();
  expect(await used(asks)).toBe('900');
});

// Catches: a deposit into their own protected account that uses up the day, at the signature or once a part of the app promises it.
it('counts nothing of a signed payment that stays theirs, from its signature until long after it went', async () => {
  const { me, wallet, pay, asks } = rich();
  const own = payment('5000');
  for (let i = 0; i < 2; i++) expect(await signs(me, wallet, own, { staysTheirs: true })).toMatchObject({ no: null });
  expect(await used(asks)).toBe('0');
  expect((await pay(own)).ok).toBe(true);
  expect(await used(asks)).toBe('0');
  // It is still promised, so nobody else can have those dollars.
  expect((await s.door('people-pay').purse({ userId: me, wallet })).promised).toBe('5000');
  await s.send(wallet, own);
  await s.look();
  expect(await used(asks)).toBe('0');
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('0');
  // The whole day is there for somebody else, and no more than that.
  expect((await signs(me, wallet, payment('1000'))).no).toBeNull();
  expect((await signs(me, wallet, payment('0.01'))).no).toBe('over_day');
  // A stop holds it all the same.
  await asks.off();
  expect((await signs(me, wallet, payment('1'), { staysTheirs: true })).no).toBe('off');
});

// Catches: a way round the limit: a number that was said to stay theirs, and then pays somebody else, more, or for longer.
it('leaves out exactly the payment that stays theirs, and counts everything else under its number', async () => {
  const shop = `0x${'5f'.repeat(20)}`;
  for (const more of [
    { to: shop, amount: '1' },
    { amount: '1000' },
    { diesAt: new Date(Date.parse(payment('1').diesAt) + 7_200_000).toISOString() },
  ]) {
    const { me, wallet, pay, asks } = rich();
    const own = payment('900');
    expect((await signs(me, wallet, own, { staysTheirs: true })).no).toBeNull();
    expect((await signs(me, wallet, own, more)).no).toBeNull();
    expect(await used(asks)).toBe(more.amount ?? '900');
    const other = rich();
    expect((await signs(other.me, other.wallet, own, { staysTheirs: true })).no).toBeNull();
    expect((await other.pay({ ...own, ...more })).ok).toBe(true);
    expect(await used(other.asks)).toBe(more.amount ?? '900');
    expect((await pay(payment('1000'))).ok).toBe(false);
  }
  // More than the limit to somebody else, by the signature as by the promise.
  const { me, wallet, pay, asks } = rich();
  const own = payment('5000');
  expect((await signs(me, wallet, own, { staysTheirs: true })).no).toBeNull();
  expect((await signs(me, wallet, own, { to: shop })).no).toBe('over_day');
  expect(await pay({ ...own, to: shop })).toMatchObject({ ok: false, code: 'money.over_day' });
  // Nobody says any more that it stays theirs: it counts as a payment again.
  const again = payment('700');
  expect((await signs(me, wallet, again, { staysTheirs: true })).no).toBeNull();
  expect((await signs(me, wallet, again)).no).toBeNull();
  expect(await used(asks)).toBe('700');
  // What the network took under that number went to somebody else, so it counts.
  const other = rich();
  const swapped = payment('600');
  expect((await signs(other.me, other.wallet, swapped, { staysTheirs: true })).no).toBeNull();
  await goes(other.wallet, { ...swapped, to: shop });
  expect(await used(other.asks)).toBe('600');
});

// Catches: a page that says nothing can go any more while something that was signed can, and one payment that stands there twice.
it('names what was signed and can still go, until it can’t, and once beside a promise that says the same', async () => {
  const { me, wallet, pay, asks } = rich();
  const alone = async () => (await asks.open()).signed.map(({ amount, to }) => ({ amount, to }));
  const [one, promised, dearer, next] = [
    payment('100'),
    payment('50'),
    payment('20'),
    { ...payment('10'), validFrom: new Date(Math.floor(Date.now() / 1000 + 1_800) * 1000).toISOString() },
  ];
  for (const each of [one, promised, dearer, next]) expect(await signs(me, wallet, each)).toMatchObject({ no: null });
  expect(await alone()).toHaveLength(4);
  expect((await pay(promised)).ok).toBe(true);
  expect((await alone()).map(({ amount }) => amount)).not.toContain('50');
  // Promised for less than was signed: the dearer one can still go, so it stays.
  expect((await pay({ ...dearer, amount: '15' })).ok).toBe(true);
  expect((await alone()).map(({ amount }) => amount)).toEqual(expect.arrayContaining(['100', '20', '10']));
  // What begins later stands last, and a stop names all of them.
  expect((await alone()).at(-1)).toEqual({ amount: '10', to: next.to });
  expect((await asks.off()).signed.map(({ amount }) => amount)).toEqual((await alone()).map(({ amount }) => amount));
  expect((await rich().asks.open()).signed).toEqual([]);
  await s.send(wallet, one);
  await s.pass(200);
  await s.look();
  expect((await alone()).map(({ amount }) => amount)).not.toContain('100');
});

it('of ten signed payments of 300 at the same moment exactly three may be signed', async () => {
  const { me, wallet, asks } = rich();
  const all = await Promise.all(Array.from({ length: 10 }, () => signs(me, wallet, payment('300'))));
  expect(all.filter(({ no }) => no === null)).toHaveLength(3);
  expect(await used(asks)).toBe('900');
});

it('counts the highest that was signed under one number, also beside a promise for less', async () => {
  const { me, wallet, pay, asks } = rich();
  const one = payment('100');
  expect((await signs(me, wallet, one)).no).toBeNull();
  expect((await pay(one)).ok).toBe(true);
  // Only one of the two can go, and it can be the dearer one.
  expect((await signs(me, wallet, one, { amount: '700' })).no).toBeNull();
  expect(await used(asks)).toBe('700');
  expect((await signs(me, wallet, one, { amount: '50' })).no).toBeNull();
  expect(await used(asks)).toBe('700');
  await s.send(wallet, { ...one, amount: '700' });
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('700');
  // What goes into their own savings has numbers of another contract. The same one at the token is another payment.
  const [saver, saving] = [rich(), payment('500')];
  const run = { ...saving, to: s.savings.address, what: { ...saving.what, kind: 'saving' as const } };
  expect((await s.door('save').take({ userId: saver.me, wallet: saver.wallet, takes: [run] })).ok).toBe(true);
  expect((await signs(saver.me, saver.wallet, saving)).no).toBeNull();
  expect(await used(saver.asks)).toBe('500');
});

// Catches: a day that is used up by something that nobody handed in, and one that is free again while it can still go.
it('frees what was signed and not handed in, once it is too late for it for good', async () => {
  const { me, wallet, asks } = rich();
  const one = payment('900');
  expect((await signs(me, wallet, one)).no).toBeNull();
  await s.pass(1_000);
  await s.look();
  expect(await used(asks)).toBe('900');
  await s.pass(3_000);
  await s.look();
  expect(await used(asks)).toBe('0');
  expect((await signs(me, wallet, payment('1000'))).no).toBeNull();
});

it('a signed payment for a later day counts on that day', async () => {
  const { me, wallet, asks } = rich();
  const in_ = (days: number) => new Date(Math.floor(Date.now() / 1000 + days * 86_400) * 1000).toISOString();
  const later = (days: number, amount: string) => ({ ...payment(amount), validFrom: in_(days), diesAt: in_(days + 1) });
  for (const days of [30, 60, 90]) expect((await signs(me, wallet, later(days, '900'))).no).toBeNull();
  expect((await signs(me, wallet, later(30, '200'))).no).toBe('over_day');
  expect(await used(asks)).toBe('0');
  expect((await signs(me, wallet, payment('1000'))).no).toBeNull();
});

/** Somebody without an account here who paid this wallet in the shop, for good. */
const paidBy = async (shop: ReturnType<typeof rich>, amount = '1000') => {
  const buyer = rich();
  const paid = { ...payment(amount), to: shop.wallet, toUser: shop.me };
  await goes(buyer.wallet, paid);
  return { ...buyer, paid };
};
type Buyer = Awaited<ReturnType<typeof paidBy>>;
/** What the shop says before its wallet signs. */
const givesBack = (shop: ReturnType<typeof rich>, buyer: Buyer, { nonce, to, amount, diesAt }: Terms) =>
  s.door('get-paid').givesBack({
    userId: shop.me,
    wallet: shop.wallet,
    nonce,
    to,
    amount,
    diesAt,
    came: { from: buyer.wallet, nonce: buyer.paid.nonce },
  });
const backTo = (buyer: Buyer, amount: string): Terms => ({
  ...payment(amount),
  to: buyer.wallet,
  what: { kind: 'refund', title: 'Back', payee: null },
});
// Catches: somebody who can’t give money back because of the limit on what they pay, and somebody who calls any payment a refund.
it('lets go what gives back no more than was paid, above any limit, and once', async () => {
  const shop = rich();
  const buyer = await paidBy(shop, '1500');
  await hold(card(shop.me, '1000'));
  const [most, rest, over] = [backTo(buyer, '1400'), backTo(buyer, '100'), backTo(buyer, '0.01')];
  // Nobody announced it, so it is a payment like any other.
  expect((await signs(shop.me, shop.wallet, most)).no).toBe('over_day');
  expect(await givesBack(shop, buyer, most)).toEqual({ ok: true });
  expect(await givesBack(shop, buyer, most)).toEqual({ ok: true });
  expect((await signs(shop.me, shop.wallet, most)).no).toBeNull();
  expect((await s.door('get-paid').take({ userId: shop.me, wallet: shop.wallet, takes: [most] })).ok).toBe(true);
  expect(await givesBack(shop, buyer, { ...rest, amount: '100.01' })).toEqual({ ok: false, code: 'money.refund_too_much' });
  expect(await givesBack(shop, buyer, rest)).toEqual({ ok: true });
  // Nobody asked for the last one yet, so the newest stands in its place and the other is a payment, until it is said again. What was asked for stays.
  expect(await givesBack(shop, buyer, over)).toEqual({ ok: true });
  expect((await signs(shop.me, shop.wallet, rest)).no).toBe('over_day');
  expect(await givesBack(shop, buyer, rest)).toEqual({ ok: true });
  expect((await signs(shop.me, shop.wallet, over)).no).toBe('over_day');
  expect((await signs(shop.me, shop.wallet, rest)).no).toBeNull();
  expect(await givesBack(shop, buyer, over)).toEqual({ ok: false, code: 'money.refund_too_much' });
  expect(await used(shop.asks)).toBe('1000');
  await goes(shop.wallet, most);
  expect(await used(shop.asks)).toBe('1000');
  expect(await givesBack(shop, buyer, over)).toEqual({ ok: false, code: 'money.refund_too_much' });
});

it('signs nothing for a payment once its person stopped them, nor for somebody else’s wallet', async () => {
  const [mine, other] = [rich(), rich()];
  const one = payment('5');
  expect((await signs(mine.me, mine.wallet, one)).no).toBeNull();
  await expect(signs(other.me, mine.wallet, one)).rejects.toThrow('money.input_invalid');
  await mine.asks.off();
  expect((await signs(mine.me, mine.wallet, payment('5'))).no).toBe('off');
});

// Catches: somebody who signs a payment a day, keeps them all back, and hands them in within one minute.
it('whatever waits goes on counting, however long ago it was agreed to, until nobody can hand it in any more', async () => {
  const [byName, sender, trader, signer] = [rich(), rich(), rich(), rich()];
  const long = { ...payment('1000'), diesAt: inDays(10) };
  const nonce = Date.now();
  const outOfTrading = (number: number) => paysOut(trader.me, trader.wallet, number, '1000');
  expect((await byName.pay(long)).ok).toBe(true);
  expect((await sends(sender.me, sender.wallet, 0, '1000')).no).toBeNull();
  expect((await outOfTrading(nonce)).no).toBeNull();
  expect((await signs(signer.me, signer.wallet, { ...payment('1000'), diesAt: inDays(10) })).no).toBeNull();
  const all = [byName, sender, trader, signer];
  await Promise.all(all.map(({ me }) => age(me, '60 hours')));
  for (const { me, asks } of all) {
    expect(await used(asks)).toBe('1000');
    expect((await hold(card(me, '1'))).ok).toBe(false);
  }
  // The exchange takes a number for two days.
  await age(trader.me, '13 hours');
  expect((await outOfTrading(nonce + 1)).no).toBeNull();
  // What went counts from when it went, and not from when it was agreed to.
  await goes(byName.wallet, long);
  s.transfer(sender.wallet, SHOP, '1000');
  await s.pass(200);
  await s.look();
  for (const { me, asks } of [byName, sender]) {
    expect(await used(asks)).toBe('1000');
    await age(me, '23 hours');
    expect((await hold(card(me, '1'))).ok).toBe(false);
    await age(me, '61 minutes');
    expect((await hold(card(me, '1000'))).ok).toBe(true);
  }
});

// Catches: five hundred that are agreed to for each of the next days and wait for each other.
it('what is agreed to for later days counts for as long as it waits, and in no window more than the limit fits', async () => {
  const { pay } = rich();
  const waits = (from: number, amount: string) => ({ ...payment(amount), validFrom: inDays(from), diesAt: inDays(from + 3) });
  expect((await pay(waits(7, '1000'))).ok).toBe(true);
  for (const day of [5, 8, 10]) expect(await pay(waits(day, '1000')), String(day)).toEqual({ ok: false, code: 'money.over_day' });
  expect((await pay(waits(14, '1000'))).ok).toBe(true);
});

it('a number that went to somebody else than was promised counts for what really went', async () => {
  const { me, wallet, pay, asks } = rich();
  const one = payment('1000');
  expect((await pay(one)).ok).toBe(true);
  expect((await signs(me, wallet, one, { to: `0x${'77'.repeat(20)}`, amount: '900' })).no).toBeNull();
  await goes(wallet, { ...one, to: `0x${'77'.repeat(20)}`, amount: '900' });
  expect(await used(asks)).toBe('900');
  expect((await signs(me, wallet, payment('101'))).no).toBe('over_day');
  // Cancelled for good, nothing of it counts.
  const other = payment('100');
  expect((await signs(me, wallet, other)).no).toBeNull();
  await s.cancel(wallet, other.nonce);
  await s.pass(200);
  await s.look();
  expect(await used(asks)).toBe('900');
});

const inDays = (days: number): string => new Date(Math.floor(Date.now() / 1000 + days * 86_400) * 1000).toISOString();

// Catches: more than the limit that can go because one number was signed twice, or because a promise beside it is for less, for later or for somebody else.
it('one number counts for the dearest that anybody could hand in with it, whatever else was signed or promised under it', async () => {
  const [shop, later] = [rich(), rich()];
  const buyer = await paidBy(shop);
  const back = backTo(buyer, '1000');
  expect(await givesBack(shop, buyer, back)).toEqual({ ok: true });
  // What goes back counts nothing, and the same number to a stranger, or for a cent more, is a payment.
  expect((await signs(shop.me, shop.wallet, back)).no).toBeNull();
  expect(await used(shop.asks)).toBe('0');
  expect((await signs(shop.me, shop.wallet, back, { amount: '1000.01' })).no).toBe('over_day');
  expect((await signs(shop.me, shop.wallet, back, { to: SHOP })).no).toBeNull();
  expect(await used(shop.asks)).toBe('1000');
  expect((await signs(shop.me, shop.wallet, back)).no).toBeNull();
  expect(await used(shop.asks)).toBe('1000');
  expect((await signs(shop.me, shop.wallet, payment('1'))).no).toBe('over_day');
  // Promised for another month, and signed so that it can go now.
  const month = { ...payment('1000'), validFrom: inDays(31), diesAt: inDays(32) };
  expect((await later.pay(month)).ok).toBe(true);
  expect((await signs(later.me, later.wallet, { ...month, validFrom: null })).no).toBeNull();
  expect((await signs(later.me, later.wallet, payment('1'))).no).toBe('over_day');
});

it('a promise that gives money back speaks for nothing else, and holds up nothing itself', async () => {
  const shop = rich();
  const buyer = await paidBy(shop);
  const takes = (terms: Terms) => s.door('get-paid').take({ userId: shop.me, wallet: shop.wallet, takes: [terms] });
  const back = backTo(buyer, '1000');
  expect((await takes(back)).ok).toBe(true);
  // Without a word of the shop it was a payment. Whatever it is called, and whoever gets it.
  expect(await used(shop.asks)).toBe('1000');
  const [other, guest] = [rich(), rich()];
  const real = { ...payment('1000'), to: other.wallet, toUser: other.me };
  expect((await s.door('get-paid').take({ userId: guest.me, wallet: guest.wallet, takes: [real] })).ok).toBe(true);
  await goes(guest.wallet, real);
  const it_ = { ...backTo({ ...guest, paid: real }, '1000'), toUser: guest.me, refunds: real.key };
  expect((await signs(other.me, other.wallet, payment('1000'))).no).toBeNull();
  expect(await givesBack(other, { ...guest, paid: real }, it_)).toEqual({ ok: true });
  expect((await s.door('get-paid').take({ userId: other.me, wallet: other.wallet, takes: [it_] })).ok).toBe(true);
  expect((await signs(other.me, other.wallet, it_)).no).toBeNull();
  expect(await used(other.asks)).toBe('1000');
  // A second time it is a payment.
  expect((await signs(other.me, other.wallet, { ...payment('1'), to: guest.wallet })).no).toBe('over_day');
});

// Catches: whatever nobody thought of here. The judge knows no rule of ours, only what somebody with all these signatures could take at once.
it.each(Array.from({ length: 24 }, (_, i) => i + 1))(
  'seed %i: nobody can ever hand in more than the limit and what goes back',
  async (seed) => {
    let state = seed * 2_654_435_761;
    const roll = (many: number): number => {
      state = Math.imul(state ^ (state >>> 15), 2_246_822_519) + 0x9e3779b9;
      return ((state ^ (state >>> 13)) >>> 0) % many;
    };
    const pick = <T>(all: readonly T[]): T => all[roll(all.length)] ?? all[0]!;
    const shop = rich();
    const buyers = [await paidBy(shop), await paidBy(shop)];
    const said: string[] = [];
    const signed = new Map<string, { to: string; amount: number; isLater: boolean }[]>();
    const numbers = Array.from({ length: 5 }, () => payment('1').nonce);
    let nonce = pick(numbers);
    for (let i = 0; i < 24; i++) {
      // Mostly one more thing with the number that was just used.
      if (roll(5) < 2) nonce = pick(numbers);
      const buyer = pick([null, ...buyers]);
      const isLater = roll(6) === 0;
      const isBack = buyer !== null && !isLater && roll(3) > 0;
      const terms: Terms = {
        ...payment(pick(['0.01', '600', '1000', '1000', '1000'])),
        nonce,
        ...(buyer && { to: buyer.wallet, toUser: buyer.me }),
        ...(isLater && { validFrom: inDays(31), diesAt: inDays(31.5) }),
      };
      const isPromise = roll(5) < 2;
      // Mostly the shop says it first, and what it says holds for this number and nothing beside it.
      const heard = buyer !== null && isBack && roll(4) > 0 ? await givesBack(shop, buyer, terms) : null;
      const no = isPromise ? await shop.pay(terms).then((it) => (it.ok ? null : it.code)) : (await signs(shop.me, shop.wallet, terms)).no;
      // Whoever takes a promise has a signature for it as well.
      if (no === null) signed.set(nonce, [...(signed.get(nonce) ?? []), { to: terms.to, amount: Number(terms.amount), isLater }]);
      const to = buyer ? `buyer ${buyers.indexOf(buyer) + 1}` : 'a stranger';
      said.push(
        `${isPromise ? 'promised' : 'signed'} number ${numbers.indexOf(nonce)}, ${terms.amount} to ${to}${heard === null ? '' : heard.ok ? ', said to go back' : `, not going back: ${heard.code}`}${isLater ? ', next month' : ''}: ${no ?? 'yes'}`,
      );
    }
    const paid = (to: string): number => (buyers.some((one) => one.wallet === to) ? 1_000 : 0);
    for (const [most, times] of [
      [1_000, [false]],
      [1_000, [true]],
    ] as const) {
      // Each number goes once. What a buyer gets beyond what they paid is as gone as what a stranger gets.
      let ways: Record<string, number>[] = [{}];
      for (const all of signed.values()) {
        const some = all.filter((one) => times.some((it) => it === one.isLater));
        ways = [...ways, ...some.flatMap(({ to, amount }) => ways.map((way) => ({ ...way, [to]: (way[to] ?? 0) + amount })))];
      }
      const lost = ways.map((way) => Object.entries(way).reduce((sum, [to, got]) => sum + Math.max(0, got - paid(to)), 0));
      expect(Math.max(...lost), said.join('\n')).toBeLessThanOrEqual(most);
    }
  },
);
