import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import { hexOf } from '@intafaced/feature-kit';
import { claimCall, PRACTICE_HOUSE } from '@intafaced/personal-pay-vault';
import { OUR_CONTRACTS, STANDS } from '@intafaced/personal-pay-vault/nobodys';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { signWith, until, usd, World, type Human } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

const paid = (who: Human, id: string) => w.until('it to be paid for good', () => w.payment(who, id), 'paid');
async function newLink(from: Human, { amount = '20', openForDays = 7 } = {}) {
  const key = privateKeyToAccount(generatePrivateKey());
  const made = await w.ok(from, call.LINKS_CREATE, {
    body: { id: randomUUID(), claimKey: key.address, amount, note: 'For you', openForDays },
  });
  const { code } = made.link;
  await w.ok(from, call.LINK_SIGN, { at: { code }, body: await w.sign(from, made.toSign) });
  await w.until('the link to be open', () => w.link(from, code), 'open');
  return { code, key };
}
async function collecting(who: Human, { code, key }: Awaited<ReturnType<typeof newLink>>) {
  const { claim } = await w.ok(who, call.LINK_READ, { at: { code } });
  if (claim === null) throw new Error('it can’t be collected');
  return { at: { code }, body: { signature: await signWith(key, claim) } };
}

it('pays by name: a lost answer is asked about under the same id, and the money leaves once', async () => {
  const [ada, ben] = [await w.person('ada', { dollars: 50 }), await w.person('ben')];
  const id = randomUUID();
  const body = { id, to: '@Ben', amount: '12.34', note: 'Pizza' };
  // The same call at the same moment, as from a phone that never got the answer.
  const made = await Promise.all([1, 2, 3].map(() => w.ok(ada, call.SENDS_CREATE, { body })));
  expect(new Set(made.map((m) => JSON.stringify(m.toSign))).size).toBe(1);
  expect(await w.no(ada, call.SENDS_CREATE, { body: { ...body, amount: '99' } })).toBe('409 personal_pay.id_used');
  // To somebody else her id is any other new one: what they hear is about themselves.
  expect(await w.no(ben, call.SENDS_CREATE, { body: { ...body, to: 'ada' } })).toBe('409 personal_pay.not_enough');
  const signed = await w.sign(ada, made[0]?.toSign ?? []);
  await Promise.all([1, 2, 3].map(() => w.ok(ada, call.PAYMENT_SIGN, { at: { id }, body: signed })));
  // Until it is there it is her business alone.
  await until('it to arrive', () => w.balance(ben), { good: (x) => x === usd(12.34) });
  await until('him to see it', async () => (await w.ok(ben, call.OVERVIEW_READ)).received[0], {
    good: (p) => p?.state === 'arrived' && !p.final,
  });
  await w.chain.finish();
  expect(await paid(ada, id)).toMatchObject({ amount: '12.34', to: { handle: 'ben', me: false }, from: { me: true }, can: [] });
  await w.chain.mine(3);
  await w.rounds();
  expect([await w.balance(ada), await w.balance(ben)]).toEqual([usd(37.66), usd(12.34)]);
  // The same call after all of it says what became of it, and offers nothing to sign.
  expect(await w.ok(ada, call.SENDS_CREATE, { body })).toMatchObject({ payment: { state: 'paid' }, toSign: [] });
  expect((await w.ok(ada, call.OVERVIEW_READ)).sent.map((p) => p.id)).toEqual([id]);
  // He has it once, under an id that isn't hers: what she chose is her own.
  expect((await w.ok(ben, call.OVERVIEW_READ)).received.map((p) => [p.amount, p.id === id])).toEqual([['12.34', false]]);
});

it('an answer that got lost: asked about under the same id, sent again, and paid once', async () => {
  const [abe, bea] = [await w.person('abe', { dollars: 50 }), await w.person('bea')];
  const id = randomUUID();
  const what = (who = abe, of = id) => w.ok(who, call.OUTCOME_READ, { at: { id: of } });
  expect(await what()).toMatchObject({ what: null, answer: 'not_paid', final: false });
  const lost = await w.losingAnswers();
  const create = { body: { id, to: 'bea', amount: '5', note: '' } };
  await expect(lost(abe, call.SENDS_CREATE, create)).rejects.toThrow();
  expect(await what()).toMatchObject({ what: 'payment', answer: 'not_paid', final: false });
  const { toSign } = await w.ok(abe, call.SENDS_CREATE, create);
  const sign = { at: { id }, body: await w.sign(abe, toSign) };
  await w.chain.automine(false);
  await expect(lost(abe, call.PAYMENT_SIGN, sign)).rejects.toThrow();
  expect(await what()).toMatchObject({ answer: 'not_certain_yet', final: false });
  // Whoever is impatient sends it again, twice.
  await w.ok(abe, call.PAYMENT_SIGN, sign);
  await expect(lost(abe, call.PAYMENT_SIGN, sign)).rejects.toThrow();
  await w.chain.automine(true);
  await w.chain.mine(1);
  await until('it to have arrived', () => what(), { good: (o) => o.answer === 'paid' });
  await w.chain.finish();
  await until('it to be certain', () => what(), { good: (o) => o.final });
  await w.chain.mine(3);
  await w.rounds();
  expect([await w.balance(abe), await w.balance(bea)]).toEqual([usd(45), usd(5)]);
  expect(await w.chain.transfers(abe.wallet.address, bea.wallet.address)).toEqual([usd(5)]);
  // Somebody else's id looks like one that was never used.
  expect(await what(await w.person('cal'))).toMatchObject({ what: null });
});

it('a first try that comes in after the second one has paid changes nothing, whatever is late', async () => {
  const [abel, bess] = [await w.person('abel', { dollars: 50 }), await w.person('bess')];
  const id = randomUUID();
  const create = { body: { id, to: 'bess', amount: '5', note: '' } };
  const late = await w.lateLine();
  const firstCreate = late.ask(abel, call.SENDS_CREATE, create);
  await late.waiting(1);
  expect(await w.no(abel, call.PAYMENT_READ, { at: { id } })).toBe('404 personal_pay.not_found');
  const { toSign } = await w.ok(abel, call.SENDS_CREATE, create);
  const sign = { at: { id }, body: await w.sign(abel, toSign) };
  const firstSign = late.ask(abel, call.PAYMENT_SIGN, sign);
  await late.waiting(2);
  expect((await w.payment(abel, id)).state).toBe('to_sign');
  // The second try: the same words for the same id, signed anew.
  const again = await w.ok(abel, call.PAYMENT_WORDS, { at: { id } });
  expect(again.toSign).toEqual(toSign);
  await w.ok(abel, call.PAYMENT_SIGN, { at: { id }, body: await w.sign(abel, again.toSign) });
  await until('it to arrive', () => w.payment(abel, id), { good: (p) => p.state === 'arrived' });
  await w.chain.finish();
  await paid(abel, id);

  late.letGo();
  expect((await firstCreate).json).toMatchObject({ payment: { id, state: 'paid' }, toSign: [] });
  expect(await firstSign).toMatchObject({ status: 200, json: { id, state: 'paid' } });
  await w.chain.mine(3);
  await w.rounds();
  expect(await w.chain.transfers(abel.wallet.address, bess.wallet.address)).toEqual([usd(5)]);
  expect((await w.ok(abel, call.OVERVIEW_READ)).sent).toHaveLength(1);
});

it('takes the signature of a payment for an hour, and never after it', async () => {
  const [cora, dirk] = [await w.person('cora', { dollars: 50 }), await w.person('dirk')];
  const make = async () => {
    const id = randomUUID();
    const { toSign } = await w.ok(cora, call.SENDS_CREATE, { body: { id, to: 'dirk', amount: '5', note: '' } });
    return { at: { id }, body: await w.sign(cora, toSign) };
  };
  const [inTime, tooLate] = [await make(), await make()];
  await w.wait(3_500n);
  await w.rounds();
  await w.ok(cora, call.PAYMENT_SIGN, inTime);
  await until('it to arrive', () => w.balance(dirk), { good: (x) => x === usd(5) });
  await w.wait(200n);
  await w.rounds();
  expect(await w.no(cora, call.PAYMENT_SIGN, tooLate)).toBe('409 personal_pay.over');
  expect(await w.balance(dirk)).toBe(usd(5));
});

// Catches: a payment to an address that needs the network's own coin, goes twice, is told to whoever has that wallet here, or pays another address.
it('pays an address: confirmed once, without a fee, and only the one who pays has it here', async () => {
  const [vic, wes] = [await w.person('vic', { dollars: 20 }), await w.person('wes')];
  const to = wes.wallet.address;
  expect(await w.chain.read.getBalance({ address: vic.wallet.address })).toBe(0n);
  const id = randomUUID();
  const made = await w.ok(vic, call.SENDS_CREATE, { body: { id, to, amount: '7.5', note: 'For the bike' } });
  expect(made).toMatchObject({
    paidTo: to.toLowerCase(),
    payment: { to: { handle: null, me: false }, toAddress: to.toLowerCase(), changed: null },
  });
  expect(made.toSign[0]?.typedData.message).toMatchObject({ to, value: '7500000' });
  const sign = { at: { id }, body: await w.sign(vic, made.toSign) };
  await Promise.all([1, 2, 3].map(() => w.ok(vic, call.PAYMENT_SIGN, sign)));
  await until('it to arrive', () => w.balance(wes), { good: (x) => x === usd(7.5) });
  await w.chain.finish();
  await paid(vic, id);
  expect(await w.chain.transfers(vic.wallet.address, to)).toEqual([usd(7.5)]);
  expect((await w.ok(vic, call.OVERVIEW_READ)).sent).toMatchObject([{ id, toAddress: to.toLowerCase(), note: 'For the bike' }]);
  // Whose wallet that is nobody says, and what it was for isn't told.
  expect((await w.ok(wes, call.OVERVIEW_READ)).received).toEqual([]);
  expect(await w.no(wes, call.PAYMENT_READ, { at: { id } })).toBe('404 personal_pay.not_found');
  // The same id for another address is another payment, and that is refused.
  expect(await w.no(vic, call.SENDS_CREATE, { body: { id, to: `0x${'a1'.repeat(20)}`, amount: '7.5', note: 'For the bike' } })).toBe(
    '409 personal_pay.id_used',
  );
});

// Catches: dollars out of a wallet that somebody else connected, by another wallet's signature, twice, or out of the wallet we made instead.
it('pays from another wallet of theirs once, and from nobody else’s', async () => {
  const [uma, max] = [await w.person('uma', { dollars: 20 }), await w.person('max', { dollars: 20 })];
  const own = { ...uma, wallet: privateKeyToAccount(generatePrivateKey()) };
  const from = own.wallet.address;
  const to = `0x${'a6'.repeat(20)}` as const;
  await w.chain.mint(from, usd(150));
  const make = (who: Human, more: object = {}) => ({ body: { id: randomUUID(), from, to, amount: '150', note: '', ...more } });
  // Nobody showed yet that it is theirs, then it was so long ago, and then somebody else names it.
  expect(await w.no(uma, call.SENDS_CREATE, make(uma))).toBe('404 personal_pay.not_your_wallet');
  w.brought.set(uma.id, [{ address: from, status: 'expired' }]);
  expect(await w.no(uma, call.SENDS_CREATE, make(uma))).toBe('404 personal_pay.not_your_wallet');
  w.brought.set(uma.id, [{ address: from, status: 'live' }]);
  expect(await w.no(max, call.SENDS_CREATE, make(max))).toBe('404 personal_pay.not_your_wallet');

  const one = make(uma);
  const at = { id: one.body.id };
  const made = await w.ok(uma, call.SENDS_CREATE, one);
  const words = made.toSign[0]?.typedData.message ?? {};
  expect([words['from'], words['to'], words['value']].map((one) => String(one).toLowerCase())).toEqual([
    from.toLowerCase(),
    to,
    '150000000',
  ]);
  // The same id for the same payment out of another wallet is another payment.
  const { from: _, ...plain } = one.body;
  expect(await w.no(uma, call.SENDS_CREATE, { body: plain })).toBe('409 personal_pay.id_used');
  // The wallet we made for them can't say it for the other one.
  expect(await w.no(uma, call.PAYMENT_SIGN, { at, body: await w.sign(uma, made.toSign) })).toMatch(/personal_pay\.signature_wrong$/);
  const sign = { at, body: await w.sign(own, made.toSign) };
  await Promise.all([1, 2, 3].map(() => w.ok(uma, call.PAYMENT_SIGN, sign)));
  await until('it to arrive', () => w.chain.transfers(from, to), { good: (all) => all.length > 0 });
  await w.chain.finish();
  await paid(uma, at.id);
  // Whatever became of the connection since, what was made before is told and never made anew.
  w.brought.delete(uma.id);
  expect((await w.ok(uma, call.SENDS_CREATE, one)).toSign).toEqual([]);
  await w.rounds();
  expect(await w.chain.transfers(from, to)).toEqual([usd(150)]);
  expect([await w.balance(own), await w.balance(uma)]).toEqual([0n, usd(20)]);
});

// Catches: money that nobody can ever get back out, sent to a contract or past a mistyped letter.
it('refuses an address where the money would be lost', async () => {
  const yan = await w.person('yan', { dollars: 20 });
  const at = (to: string) => w.no(yan, call.SENDS_CREATE, { body: { id: randomUUID(), to, amount: '1', note: '' } });
  const { token, addresses } = (await w.ok(yan, call.OVERVIEW_READ)).standing;
  expect(addresses).toBe(true);
  // A fixed address, its last letter typed big. One in 4,000 random ones has no other capital than the one that changes, and nothing is wrong with one in small letters.
  const mistyped = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD';
  const ours = [...Object.values(OUR_CONTRACTS).flatMap((of) => of(w.app.network.at)), ...Object.values(STANDS)];
  const { vault, pay, card, moreCards, together } = w.app.network;
  expect(ours.map((one) => one.toLowerCase())).toEqual(
    expect.arrayContaining([vault, pay, card, moreCards, together].map((one) => one.toLowerCase())),
  );
  for (const to of [token, ...ours, PRACTICE_HOUSE, `0x${'0'.repeat(40)}`, mistyped])
    expect(await at(to), to).toBe('400 personal_pay.address_wrong');
  expect(await at(yan.wallet.address)).toBe('400 personal_pay.yourself');
  // Where nobody has switched it on, only people are paid.
  const { settings } = w.app;
  Object.assign(settings, { PERSONAL_PAY_ADDRESSES: undefined });
  expect(await at(`0x${'a4'.repeat(20)}`)).toBe('409 personal_pay.addresses_off');
  expect((await w.ok(yan, call.OVERVIEW_READ)).standing).not.toHaveProperty('addresses');
  Object.assign(settings, { PERSONAL_PAY_ADDRESSES: 'on' });
});

// Catches: a payment that got stuck, and leaves the wallet hours later when nobody thinks of it any more.
it('one to an address that got stuck can’t go any more after ten minutes', async () => {
  const [zoe, to] = [await w.person('zoe', { dollars: 20 }), `0x${'a2'.repeat(20)}` as const];
  await w.chain.automine(false);
  const id = await w.send(zoe, { to, amount: '5' });
  expect((await w.payment(zoe, id)).state).toBe('sending');
  await w.wait(601n);
  await w.chain.automine(true);
  await w.chain.finish();
  expect(await w.until('its time to be over', () => w.payment(zoe, id), 'missed')).toMatchObject({ final: true, can: [] });
  await w.rounds();
  expect(await w.chain.transfers(zoe.wallet.address, to)).toEqual([]);
  expect(await w.balance(zoe)).toBe(usd(20));
});

it('asks for money, reminds a day later and not before, takes a no for an answer', async () => {
  const [cleo, dan] = [await w.person('cleo'), await w.person('dan', { dollars: 40 })];
  const ask = async (amount: string) => {
    const id = randomUUID();
    await w.ok(cleo, call.ASKS_CREATE, { body: { id, of: 'dan', amount, note: 'Tickets', payWithinDays: 7 } });
    return id;
  };
  const id = await ask('12');
  expect((await w.payment(dan, id)).can).toEqual(['pay', 'decline']);
  expect(await w.no(cleo, call.PAYMENT_REMIND, { at: { id } })).toBe('409 personal_pay.cannot_remind');
  const dayLater = () =>
    w.app
      .sql`UPDATE payments SET created_at = created_at - interval '1 day', reminded_at = reminded_at - interval '1 day' WHERE given = ${id}`;
  for (const count of [1, 2, 3]) {
    await dayLater();
    expect((await w.ok(cleo, call.PAYMENT_REMIND, { at: { id } })).reminders?.count).toBe(count);
  }
  await dayLater();
  expect(await w.no(cleo, call.PAYMENT_REMIND, { at: { id } })).toBe('409 personal_pay.cannot_remind');

  const { toSign } = await w.ok(dan, call.PAYMENT_WORDS, { at: { id } });
  await w.ok(dan, call.PAYMENT_SIGN, { at: { id }, body: await w.sign(dan, toSign) });
  expect(await w.no(cleo, call.PAYMENT_WITHDRAW, { at: { id } })).toBe('409 personal_pay.signed_already');
  await until('it to arrive', () => w.payment(cleo, id), { good: (p) => p.state === 'arrived' });
  await w.chain.finish();
  await paid(cleo, id);
  expect(await w.balance(cleo)).toBe(usd(12));

  const taken = await ask('3');
  expect(await w.ok(cleo, call.PAYMENT_WITHDRAW, { at: { id: taken } })).toMatchObject({ state: 'withdrawn', final: true });
  expect(await w.no(dan, call.PAYMENT_WORDS, { at: { id: taken } })).toBe('409 personal_pay.over');
  const no = await ask('30');
  expect(await w.ok(dan, call.PAYMENT_DECLINE, { at: { id: no }, body: { forGood: true } })).toMatchObject({
    state: 'declined',
    final: true,
  });
  expect(await w.no(cleo, call.ASKS_CREATE, { body: { id: randomUUID(), of: 'dan', amount: '1', note: '', payWithinDays: 7 } })).toBe(
    '409 personal_pay.not_wanted',
  );
});

it('splits a bill among three to the last cent', async () => {
  const [eve, fay, gil] = [await w.person('eve'), await w.person('fay', { dollars: 50 }), await w.person('gil', { dollars: 50 })];
  const id = randomUUID();
  const body = { id, title: 'Dinner', total: '100', includeMe: true, shares: [{ of: 'fay' }, { of: 'gil' }], payWithinDays: 7 };
  const [bill] = await Promise.all([w.ok(eve, call.BILLS_CREATE, { body }), w.ok(eve, call.BILLS_CREATE, { body })]);
  const parts = [bill.own, ...bill.shares.map((s) => s.amount)];
  expect(parts).toEqual(['33.33', '33.34', '33.33']);
  expect(parts.reduce((sum, a) => sum + BigInt(a.replace('.', '').padEnd(8, '0')), 0n)).toBe(100_000_000n);
  for (const [i, who] of [fay, gil].entries()) {
    const share = (await w.ok(who, call.OVERVIEW_READ)).toAnswer[0];
    expect(share).toMatchObject({ bill: { id, title: 'Dinner' }, amount: parts[i + 1] });
    const at = { id: share?.id ?? '' };
    const { toSign } = await w.ok(who, call.PAYMENT_WORDS, { at });
    await w.ok(who, call.PAYMENT_SIGN, { at, body: await w.sign(who, toSign) });
    // Neither of them sees the bill, or what the other one pays.
    expect(await w.no(who, call.BILL_READ, { at: { id } })).toBe('404 personal_pay.not_found');
  }
  const whole = bill.shares.reduce((sum, s) => sum + BigInt(s.amount.replace('.', '').padEnd(8, '0')), 0n);
  await until('both to arrive', () => w.balance(eve), { good: (b) => b === whole });
  await w.chain.finish();
  await until('the bill to be collected', () => w.ok(eve, call.BILL_READ, { at: { id } }), {
    good: (b) => b.collectedFinal === b.collected && b.collected !== '0',
  });
  expect(await w.no(eve, call.BILLS_CREATE, { body: { ...body, id: randomUUID(), shares: [{ of: 'fay' }, { of: '@FAY' }] } })).toBe(
    '400 personal_pay.person_twice',
  );
});

it('repeats: each payment goes out in its time while nobody is there, and one without the money waits, then is missed', async () => {
  const [hal, ida] = [await w.person('hal', { dollars: 25 }), await w.person('ida')];
  const id = randomUUID();
  const { toSign } = await w.ok(hal, call.REPEATS_CREATE, { body: { id, to: 'ida', amount: '10', note: '', every: 'week', times: 3 } });
  expect(toSign).toHaveLength(3);
  await w.ok(hal, call.REPEAT_SIGN, { at: { id }, body: await w.sign(hal, toSign) });
  const arrivals = (n: number) =>
    until(`payment ${n} to arrive`, () => w.repeat(hal, id), {
      good: (r) => ['arrived', 'paid'].includes(r.payments[n - 1]?.payment.state ?? ''),
    });
  expect((await arrivals(1)).payments.map((p) => p.payment.state)).toEqual(['arrived', 'planned', 'planned']);
  // What is still to come is nobody else's business yet.
  expect((await w.ok(ida, call.OVERVIEW_READ)).received).toHaveLength(1);
  await w.wait(7n * 86_400n);
  const both = (await arrivals(2)).payments;
  // Each on its own day, for the one who pays and the one who was paid, and never on the day when all of them were agreed to.
  const got = (await w.ok(ida, call.OVERVIEW_READ)).received;
  const [first, second] = ['1', '2'].map((_, i) => got.find((p) => p.arrivedAt === both[i]?.payment.arrivedAt));
  expect([first?.startsAt, second?.startsAt]).toEqual([both[0]?.startsAt, both[1]?.startsAt]);
  const days = [first, second].map((p) => Date.parse(p?.arrivedAt ?? '') / 86_400_000);
  expect((days[1] ?? 0) - (days[0] ?? 0)).toBeGreaterThanOrEqual(7);
  // That there are more of them is still not hers to know.
  expect(got.map((p) => [p.repeatId, p.createdAt === got[0]?.createdAt])).toEqual([
    [null, true],
    [null, true],
  ]);
  await w.wait(7n * 86_400n);
  expect(
    (await until('it to wait for money', () => w.repeat(hal, id), { good: (r) => r.payments[2]?.payment.waitsFor === 'money' })).payments[2]
      ?.payment.state,
  ).toBe('sending');
  await w.wait(4n * 86_400n);
  await w.chain.finish();
  expect((await w.until('the repeat to be over', () => w.repeat(hal, id), 'ended')).payments.map((p) => p.payment.state)).toEqual([
    'paid',
    'paid',
    'missed',
  ]);
  expect([await w.balance(hal), await w.balance(ida)]).toEqual([usd(5), usd(20)]);
});

it('a link pays once: of two who open it at the same moment one gets it, and the sender can’t have it back then', async () => {
  const [jo, kim, leo] = [await w.person('jo', { dollars: 60 }), await w.person('kim', { opened: false }), await w.person('leo')];
  const link = await newLink(jo);
  expect(await w.balance(jo)).toBe(usd(40));
  const [a, b] = await Promise.all([collecting(kim, link), collecting(leo, link)]);
  const answers = await Promise.all([w.ask(kim, call.LINK_COLLECT, a), w.ask(leo, call.LINK_COLLECT, b)]);
  expect(answers.map((x) => x.status).sort()).toEqual([200, 409]);
  const [won, lost] = answers[0]?.status === 200 ? [kim, leo] : [leo, kim];
  expect(await w.no(jo, call.LINK_BACK_WORDS, { at: { code: link.code } })).toBe('409 personal_pay.link_not_open');
  await until('the money to arrive', () => w.balance(won), { good: (x) => x === usd(20) });
  await w.chain.finish();
  expect(await w.until('it to be over', () => w.link(jo, link.code), 'collected')).toMatchObject({
    collectedBy: { handle: won === kim ? 'kim' : 'leo' },
  });
  // Whoever was too late learns that it is gone and not who has it.
  expect(await w.link(lost, link.code)).toMatchObject({ state: 'collected', collectedBy: null });
  expect([await w.balance(jo), await w.balance(lost)]).toEqual([usd(40), 0n]);
});

it('a link that nobody collected goes back when the sender wants it, and by itself after its time', async () => {
  const mia = await w.person('mia', { dollars: 50 });
  const link = await newLink(mia);
  const stranger = await w.person('nic');
  expect(await w.no(stranger, call.LINK_BACK_WORDS, { at: { code: link.code } })).toBe('404 personal_pay.not_found');
  const late = await collecting(stranger, link);
  const { toSign } = await w.ok(mia, call.LINK_BACK_WORDS, { at: { code: link.code } });
  const back = await w.sign(mia, toSign);
  expect(await w.ok(mia, call.LINK_TAKE_BACK, { at: { code: link.code }, body: back })).toMatchObject({
    state: 'leaving',
    goes: 'back',
    final: false,
  });
  expect(await w.no(stranger, call.LINK_COLLECT, late)).toBe('409 personal_pay.link_not_open');
  await until('the money to be back', () => w.balance(mia), { good: (x) => x === usd(50) });
  // It says that it is there before nothing can undo it any more, and says both.
  await until('the link to say so', () => w.link(mia, link.code), { good: (l) => l.arrived });
  expect(await w.link(mia, link.code)).toMatchObject({ state: 'leaving', goes: 'back', arrived: true, final: false });

  const other = await newLink(mia, { amount: '7.77', openForDays: 1 });
  await w.wait(86_401n);
  await until('it to come back by itself', () => w.balance(mia), { good: (x) => x === usd(50) });
  await w.chain.finish();
  for (const { code } of [link, other]) await w.until('it to be returned for good', () => w.link(mia, code), 'returned');
  expect(await w.balance(stranger)).toBe(0n);
});

it('nobody sees another person’s payments, and nothing counts but what the front door says and the wallet signs', async () => {
  const [oda, pia, max] = [await w.person('oda', { dollars: 20 }), await w.person('pia'), await w.person('max', { dollars: 20 })];
  const id = randomUUID();
  const { toSign } = await w.ok(oda, call.SENDS_CREATE, { body: { id, to: 'pia', amount: '5', note: 'secret' } });
  const at = { id };
  for (const record of [call.PAYMENT_READ, call.PAYMENT_WORDS, call.PAYMENT_WITHDRAW, call.PAYMENT_STOP_WORDS])
    expect(await w.no(max, record, { at })).toBe('404 personal_pay.not_found');
  const body = await w.sign(max, toSign);
  expect(await w.no(max, call.PAYMENT_SIGN, { at, body })).toBe('404 personal_pay.not_found');
  expect(await w.no(oda, call.PAYMENT_SIGN, { at, body })).toBe('400 personal_pay.signature_wrong');
  expect(await w.no(null, call.OVERVIEW_READ)).toBe('401 personal_pay.sign_in');
  const forged = await fetch(`${w.url}/v1/overview`, {
    signal: AbortSignal.timeout(20_000),
    headers: { ...w.door.says(oda.key), 'x-intafaced-principal-sig': 'AAAA' },
  });
  expect(forged.status).toBe(401);
  expect(JSON.stringify(await w.ok(max, call.OVERVIEW_READ))).not.toContain('secret');
  // A name says whether it can be paid, and never the wallet behind it.
  expect(JSON.stringify(await w.ok(max, call.PEOPLE_LOOKUP, { at: { handle: 'pia' } })).toLowerCase()).not.toContain(
    pia.wallet.address.toLowerCase(),
  );
  const hidden = await w.person('quinn');
  for (const card of w.names.values()) if (card.human === hidden) card.hidden = true;
  expect(await w.ok(max, call.PEOPLE_LOOKUP, { at: { handle: 'quinn' } })).toEqual(
    await w.ok(max, call.PEOPLE_LOOKUP, { at: { handle: 'nobody_at_all' } }),
  );
  expect(await w.balance(oda)).toBe(usd(20));
});

// Catches: somebody the app offers by name, whom nobody can be paid by because strangers don't find them, and a stranger who finds them that way.
it('whoever somebody has to do with already can be paid by name, also while strangers don’t find them', async () => {
  const [ona, per, guy] = [
    await w.person('ona', { dollars: 20 }),
    await w.person('per', { dollars: 20 }),
    await w.person('guy', { dollars: 20 }),
  ];
  const hide = (who: typeof ona) => [...w.names.values()].forEach((card) => card.human === who && (card.hidden = true));
  const look = (who: typeof ona, handle: string) => w.ok(who, call.PEOPLE_LOOKUP, { at: { handle } });
  const sends = (to: string) => ({ body: { id: randomUUID(), to, amount: '1', note: '' } });
  await w.send(ona, { to: 'per', amount: '5' });
  await until('it to arrive', () => w.balance(per), { good: (x) => x === usd(25) });
  hide(per);
  hide(ona);
  expect(await look(ona, 'per')).toMatchObject({ found: true, canBePaid: true, paidBefore: true, changed: null });
  await w.send(ona, { to: 'per', amount: '1' });
  // The one who was paid sees who it came from, and pays them back.
  await until('it to stand in the list', () => w.ok(per, call.OVERVIEW_READ), { good: (o) => o.received.length === 2 });
  await w.send(per, { to: 'ona', amount: '2' });
  expect(await look(guy, 'per')).toEqual({ found: false });
  expect(await w.no(guy, call.SENDS_CREATE, sends('per'))).toBe('404 personal_pay.nobody');
  // A new name of theirs is said before anything goes, and their old one leads to them.
  w.rename(per, 'per_two');
  const now = await look(ona, 'per');
  expect(now).toMatchObject({ found: true, person: { handle: 'per_two' }, changed: { what: 'renamed', typed: 'per' } });
  expect(await w.no(ona, call.SENDS_CREATE, sends('per'))).toBe('409 personal_pay.name_changed');
  await w.send(ona, { to: 'per_two', amount: '1' });
  // An account that was closed is nobody's any more.
  w.names.delete('per_two');
  expect(await look(ona, 'per_two')).toEqual({ found: false });
  expect(await w.no(ona, call.SENDS_CREATE, sends('per_two'))).toBe('404 personal_pay.nobody');
  await until('all of it to arrive', () => w.balance(per), { good: (x) => x === usd(25) });
  expect([await w.balance(ona), await w.balance(guy)]).toEqual([usd(15), usd(20)]);
});

// Catches: a name beside a link that was collected without us.
it('says who collected a link only where they did it here, signed in', async () => {
  const [ira, kay, lou] = [await w.person('ira', { dollars: 20 }), await w.person('kay'), await w.person('lou')];
  for (const card of w.names.values()) if (card.human === kay || card.human === lou) card.hidden = true;
  const look = (handle: string) => w.ok(ira, call.PEOPLE_LOOKUP, { at: { handle } });
  // This one goes past us.
  const link = await newLink(ira, { amount: '1' });
  const { claim } = await w.ok(kay, call.LINK_READ, { at: { code: link.code } });
  if (claim === null) throw new Error('it can’t be collected');
  await w.chain.stranger(
    w.app.network.vault,
    claimCall(hexOf(claim.message['link'] ?? ''), kay.wallet.address, await signWith(link.key, claim)),
  );
  await w.chain.finish();
  expect(await w.until('it to be collected', () => w.link(ira, link.code), 'collected')).toMatchObject({
    collectedBy: { handle: null, handleThen: null, me: false },
  });
  expect(await w.balance(kay)).toBe(usd(1));
  expect(await look('kay')).toEqual({ found: false });
  expect((await w.ok(kay, call.OVERVIEW_READ)).links).toEqual([]);
  w.rename(kay, 'kay_two');
  for (const handle of ['kay', 'kay_two']) expect(await look(handle)).toEqual({ found: false });
  // Whoever collects one here is known to its sender, and the other way round.
  const second = await newLink(ira, { amount: '2' });
  await w.ok(lou, call.LINK_COLLECT, await collecting(lou, second));
  await until('the money to be there', () => w.balance(lou), { good: (x) => x === usd(2) });
  await w.chain.finish();
  expect(await w.until('it to be collected', () => w.link(ira, second.code), 'collected')).toMatchObject({
    collectedBy: { handle: 'lou' },
  });
  expect(await look('lou')).toMatchObject({ found: true, canBePaid: true });
  expect((await w.ok(lou, call.OVERVIEW_READ)).links).toMatchObject([{ state: 'collected', collectedBy: { me: true } }]);
});

it('refuses what can’t work before anything is signed', async () => {
  const [rex, sue] = [await w.person('rex', { dollars: 10 }), await w.person('sue')];
  await w.person('tom', { opened: false });
  const send = (more: object) => ({ body: { id: randomUUID(), to: 'sue', amount: '1', note: '', ...more } });
  expect(await w.no(rex, call.SENDS_CREATE, send({ amount: '10.01' }))).toBe('409 personal_pay.not_enough');
  expect(await w.no(rex, call.SENDS_CREATE, send({ amount: '0' }))).toBe('400 personal_pay.amount_zero');
  expect(await w.no(rex, call.SENDS_CREATE, send({ amount: 1 }))).toBe('400 personal_pay.input_invalid');
  expect(await w.no(rex, call.SENDS_CREATE, send({ to: 'rex' }))).toBe('400 personal_pay.yourself');
  expect(await w.no(rex, call.SENDS_CREATE, send({ to: 'nobody_here' }))).toBe('404 personal_pay.nobody');
  expect(await w.no(rex, call.SENDS_CREATE, send({ to: 'tom' }))).toBe('409 personal_pay.they_have_no_wallet');
  // What is signed away can't be promised a second time.
  await w.chain.automine(false);
  const id = await w.send(rex, { to: 'sue', amount: '8' });
  expect((await w.ok(rex, call.OVERVIEW_READ)).held).toBe('8');
  expect(await w.no(rex, call.SENDS_CREATE, send({ amount: '3' }))).toBe('409 personal_pay.not_enough');
  expect((await w.payment(rex, id)).state).toBe('sending');
  await w.chain.automine(true);
  await w.chain.mine(1);
  await until('it to arrive', () => w.balance(sue), { good: (x) => x === usd(8) });
});

// Catches: money that isn't there, promised to somebody because savings were meant to bring it.
it('gives the words before savings have brought what the wallet lacks, and takes the signature only after', async () => {
  const [kai, lea] = [await w.person('kai', { dollars: 10 }), await w.person('lea')];
  const body = { id: randomUUID(), to: 'lea', amount: '12', note: '', savingsFirst: true };
  const { toSign } = await w.ok(kai, call.SENDS_CREATE, { body });
  const signed = { at: { id: body.id }, body: await w.sign(kai, toSign) };
  expect(await w.no(kai, call.PAYMENT_SIGN, signed)).toBe('409 personal_pay.not_enough');
  expect(await w.balance(lea)).toBe(0n);
  await w.chain.mint(kai.wallet.address, usd(2));
  await until('the money to be seen', () => w.ok(kai, call.OVERVIEW_READ).then((seen) => seen.free), { good: (free) => free === '12' });
  await w.ok(kai, call.PAYMENT_SIGN, signed);
  await until('it to arrive', () => w.balance(lea), { good: (x) => x === usd(12) });
});

it('a wallet that signs the same number for something else has paid nothing', async () => {
  const [una, val, wes] = [await w.person('una', { dollars: 20 }), await w.person('val'), await w.person('wes')];
  const id = randomUUID();
  const { toSign } = await w.ok(una, call.SENDS_CREATE, { body: { id, to: 'val', amount: '5', note: '' } });
  const [words] = toSign;
  if (!words) throw new Error('nothing to sign');
  const { message } = words.typedData;
  const other = { ...words.typedData, message: { ...message, to: wes.wallet.address, value: '1' } };
  const terms = {
    from: una.wallet.address,
    to: wes.wallet.address,
    units: 1n,
    validAfter: 0n,
    validBefore: BigInt(message.validBefore ?? 0),
    nonce: hexOf(message.nonce ?? ''),
  };
  await w.chain.stranger(w.app.network.at.token, w.app.network.payCall(terms, await signWith(una.wallet, other)));
  await w.chain.finish();
  expect(await w.until('it to be over', () => w.payment(una, id), 'stopped')).toMatchObject({ final: true });
  expect(await w.balance(val)).toBe(0n);
});
