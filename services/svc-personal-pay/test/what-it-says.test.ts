import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import { hexOf } from '@intafaced/feature-kit';
import { claimCall } from '@intafaced/personal-pay-vault';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { signWith, until, usd, World } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());
afterEach(() => w.chain.automine(true));

const DAY = 86_400n;

// Catches: "not paid, and that is final" about a repeat whose first payment missed its day, while the next ones leave the wallet.
it('says of a repeat what holds for all of its payments, not for the first one', async () => {
  const [ann, ben] = [await w.person('ann', { dollars: 30 }), await w.person('ben')];
  const id = randomUUID();
  const { toSign } = await w.ok(ann, call.REPEATS_CREATE, { body: { id, to: 'ben', amount: '10', note: '', every: 'day', times: 3 } });
  const what = () => w.ok(ann, call.OUTCOME_READ, { at: { id } });
  expect(await what()).toMatchObject({ what: 'repeat', answer: 'not_paid', final: false });
  // Nothing gets into a block before the day of the first one is over.
  await w.chain.automine(false);
  await w.ok(ann, call.REPEAT_SIGN, { at: { id }, body: await w.sign(ann, toSign) });
  expect(await what()).toMatchObject({ answer: 'not_certain_yet', final: false });
  await w.wait(DAY + 5n);
  await w.chain.automine(true);
  await w.chain.finish();
  const now = await until('the first to be missed and the second to be there', () => w.repeat(ann, id), {
    good: ({ payments: [first, second] }) => first?.payment.state === 'missed' && ['arrived', 'paid'].includes(second?.payment.state ?? ''),
  });
  expect(now.payments[2]?.payment.state).toBe('planned');
  expect(await w.balance(ben)).toBe(usd(10));
  expect(await what()).toMatchObject({ what: 'repeat', answer: 'paid', final: false });
});

// Catches: money that came, and a request that waits, gone from the lists of whoever it is for, because others planned a lot for them.
it('what came and what was asked for stay in the lists, whatever somebody else plans or leaves unsigned', async () => {
  const [vic, pal, ned] = [await w.person('vic'), await w.person('pal', { dollars: 30 }), await w.person('ned')];
  const [paid, ask] = [await w.send(pal, { to: 'vic', amount: '3' }), randomUUID()];
  await w.ok(vic, call.ASKS_CREATE, { body: { id: ask, of: 'pal', amount: '7', note: '', payWithinDays: 7 } });
  await until('it to arrive', () => w.payment(pal, paid), { good: (p) => p.state === 'arrived' });
  for (let i = 0; i < 17; i++)
    await w.ok(ned, call.REPEATS_CREATE, {
      body: { id: randomUUID(), to: 'vic', amount: '1', note: '', every: 'day', times: 12, savingsFirst: true },
    });
  const { received, asked } = await w.ok(vic, call.OVERVIEW_READ);
  expect([received.map((p) => p.amount), asked.map((p) => p.id)]).toEqual([['3'], [ask]]);
});

// Catches: a payment that is long there and still says "sending", because every round reads the later times of other people's repeats first.
it('a payment is read however many later ones others have planned', async () => {
  const [rex, sue, tim] = [await w.person('rex', { dollars: 30 }), await w.person('sue', { dollars: 30 }), await w.person('tim')];
  const body = { id: randomUUID(), to: 'sue', amount: '1', note: '', every: 'month', times: 2 };
  const { toSign } = await w.ok(rex, call.REPEATS_CREATE, { body });
  await w.ok(rex, call.REPEAT_SIGN, { at: { id: body.id }, body: await w.sign(rex, toSign) });
  // As if many people had such a repeat.
  await w.app.sql`
    INSERT INTO payments (id, kind, creator, from_user, to_user, from_wallet, to_wallet, from_handle, to_handle, units, note, valid_after, valid_before, nonce,
      request_hash, signature, promised_at, signed_at, created_at)
    SELECT gen_random_uuid(), 'send', creator, from_user, to_user, from_wallet, to_wallet, from_handle, to_handle, units, note, valid_after, valid_before,
      '0x' || encode(sha256(convert_to('later ' || n, 'UTF8')), 'hex'), request_hash, signature, now(), now(), created_at - interval '1 hour'
    FROM payments, generate_series(1, 5000) n WHERE from_user = ${rex.id} AND place = 2`;
  const id = await w.send(sue, { to: 'tim', amount: '2' });
  await until('it to be read', () => w.payment(sue, id), { good: (p) => p.state === 'arrived' });
  expect(await w.balance(tim)).toBe(usd(2));
});

// Catches: "you collected it" to somebody who was too late, and whose wallet got nothing.
it('shows a link as collected only to whoever has its money', async () => {
  const [cat, dan, eve] = [await w.person('cat', { dollars: 10 }), await w.person('dan'), await w.person('eve')];
  const key = privateKeyToAccount(generatePrivateKey());
  const body = { id: randomUUID(), claimKey: key.address, amount: '10', note: '', openForDays: 7 };
  const { link, toSign } = await w.ok(cat, call.LINKS_CREATE, { body });
  const at = { code: link.code };
  await w.ok(cat, call.LINK_SIGN, { at, body: await w.sign(cat, toSign) });
  await w.until('the link to be open', () => w.link(cat, link.code), 'open');
  const words = async (who: typeof dan) => {
    const { claim } = await w.ok(who, call.LINK_READ, { at });
    if (claim === null) throw new Error('it can’t be collected');
    return { id: hexOf(claim.message['link'] ?? ''), signature: await signWith(key, claim) };
  };
  const [his, hers] = [await words(dan), await words(eve)];
  // Hers waits with us, and his goes straight to the network.
  const { client } = w.app.network;
  const real = client.sendRawTransaction;
  Object.assign(client, { sendRawTransaction: () => Promise.reject(new Error('the node takes nothing right now')) });
  await w.ok(eve, call.LINK_COLLECT, { at, body: { signature: hers.signature } });
  await w.chain.stranger(w.app.network.vault, claimCall(his.id, dan.wallet.address, his.signature));
  Object.assign(client, { sendRawTransaction: real });
  await w.chain.finish();
  await w.until('it to be collected', () => w.link(cat, link.code), 'collected');
  expect([await w.balance(dan), await w.balance(eve)]).toEqual([usd(10), 0n]);
  // He reads that it is his. It went past us, so no name belongs to it, and his list doesn't have it.
  expect((await w.ok(dan, call.LINK_READ, { at })).link).toMatchObject({ state: 'collected', collectedBy: { me: true } });
  expect((await w.ok(dan, call.OVERVIEW_READ)).links).toEqual([]);
  expect((await w.link(cat, link.code)).collectedBy).toEqual({ handle: null, handleThen: null, me: false });
  expect((await w.ok(eve, call.OVERVIEW_READ)).links).toEqual([]);
  expect((await w.ok(eve, call.LINK_READ, { at })).link.collectedBy).toBeNull();
});

// Catches: the wallet of somebody else than a payment would go to, one of a person who doesn't want to be found, and an address where there is no wallet.
it('tells the wallet of a person by their name, and of nobody else', async () => {
  const [hal, ida] = [await w.person('hal', { dollars: 5 }), await w.person('ida')];
  await w.person('joe', { wallet: false });
  const walletOf = (handle: string) => w.ok(hal, call.PEOPLE_WALLET, { at: { handle } });
  expect(await walletOf('@Ida')).toEqual({ handle: 'ida', address: ida.wallet.address.toLowerCase(), changed: null });
  for (const [handle, no] of [
    ['hal', '400 personal_pay.yourself'],
    ['joe', '409 personal_pay.they_have_no_wallet'],
    ['nobody_here', '404 personal_pay.nobody'],
    ['no', '404 personal_pay.nobody'],
  ] as const)
    expect(await w.no(hal, call.PEOPLE_WALLET, { at: { handle } })).toBe(no);
  // They paid Ida under this name, and somebody else has it now.
  await w.send(hal, { to: 'ida', amount: '1' });
  w.rename(ida, 'ida_two');
  const other = await w.person('ida');
  expect(await walletOf('ida')).toMatchObject({
    address: other.wallet.address.toLowerCase(),
    changed: { what: 'other_person', typed: 'ida' },
  });
});

// Catches: "it is signed already" about a request that is over and that nobody ever signed.
it('says why a request can’t be declined or taken back any more', async () => {
  const [flo, gus] = [await w.person('flo', { dollars: 5 }), await w.person('gus')];
  const ask = async () => {
    const id = randomUUID();
    await w.ok(gus, call.ASKS_CREATE, { body: { id, of: 'flo', amount: '5', note: '', payWithinDays: 7 } });
    return { id };
  };
  const no = { forGood: false };
  const [declined, back, paid] = [await ask(), await ask(), await ask()];
  await w.ok(flo, call.PAYMENT_DECLINE, { at: declined, body: no });
  expect(await w.no(gus, call.PAYMENT_WITHDRAW, { at: declined })).toBe('409 personal_pay.over');
  await w.ok(gus, call.PAYMENT_WITHDRAW, { at: back });
  expect(await w.no(flo, call.PAYMENT_DECLINE, { at: back, body: no })).toBe('409 personal_pay.over');
  const { toSign } = await w.ok(flo, call.PAYMENT_WORDS, { at: paid });
  await w.ok(flo, call.PAYMENT_SIGN, { at: paid, body: await w.sign(flo, toSign) });
  expect(await w.no(flo, call.PAYMENT_DECLINE, { at: paid, body: no })).toBe('409 personal_pay.signed_already');
  expect(await w.no(gus, call.PAYMENT_WITHDRAW, { at: paid })).toBe('409 personal_pay.signed_already');
});

// Catches: whoever sees an id of somebody else and makes something with it, to learn from the answer that it exists.
it('an id is the business of whoever chose it, and of nobody else', async () => {
  const [hal, ivy, max] = [await w.person('hal', { dollars: 50 }), await w.person('ivy'), await w.person('max', { dollars: 50 })];
  const key = privateKeyToAccount(generatePrivateKey());
  const [send = '', ask = '', bill = '', repeat = '', link = ''] = Array.from({ length: 5 }, () => randomUUID());
  const all = (note: string) =>
    [
      [call.SENDS_CREATE, { id: send, to: 'ivy', amount: '1', note }],
      [call.ASKS_CREATE, { id: ask, of: 'ivy', amount: '1', note, payWithinDays: 7 }],
      [call.BILLS_CREATE, { id: bill, title: note, total: '2', includeMe: true, shares: [{ of: 'ivy' }], payWithinDays: 7 }],
      [call.REPEATS_CREATE, { id: repeat, to: 'ivy', amount: '1', note, every: 'day', times: 2 }],
      [call.LINKS_CREATE, { id: link, claimKey: key.address, amount: '1', note, openForDays: 7 }],
    ] as const;
  for (const [record, body] of all('his')) expect((await w.ask(hal, record, { body })).status).toBe(200);
  // The same ids for something else: his own answer says so, and to somebody else they are new.
  for (const [record, body] of all('other')) {
    expect(await w.no(hal, record, { body })).toBe('409 personal_pay.id_used');
    const its = await w.ask(max, record, { body });
    expect(its.status).toBe(200);
    expect(JSON.stringify(its.json)).not.toContain('his');
  }
  for (const id of [send, repeat, link]) expect((await w.ok(ivy, call.OUTCOME_READ, { at: { id } })).what).toBeNull();
  // Both find their own under it, and each payment has a number of its own.
  expect([(await w.payment(hal, send)).note, (await w.payment(max, send)).note]).toEqual(['his', 'other']);
  const numbers = [];
  for (const who of [hal, max]) {
    const { payment, toSign } = await w.ok(who, call.PAYMENT_WORDS, { at: { id: send } });
    expect([payment.id, toSign[0]?.id]).toEqual([send, send]);
    numbers.push(toSign[0]?.typedData.message['nonce']);
    // It isn't signed yet, so nobody but them knows of it.
    expect(await w.no(ivy, call.PAYMENT_READ, { at: { id: send } })).toBe('404 personal_pay.not_found');
    await w.ok(who, call.PAYMENT_SIGN, { at: { id: send }, body: await w.sign(who, toSign) });
  }
  expect(new Set(numbers).size).toBe(2);
  await until('both to arrive', () => w.balance(ivy), { good: (x) => x === usd(2) });
  const { received, toAnswer } = await until('both to be shown', () => w.ok(ivy, call.OVERVIEW_READ), {
    good: (o) => o.received.length === 2,
  });
  // Whoever gets them can tell them apart, and answers the one they mean.
  expect(new Set([...received, ...toAnswer].map((p) => p.id)).size).toBe(received.length + toAnswer.length);
  const his = toAnswer.find((p) => p.note === 'his' && p.kind === 'ask');
  await w.ok(ivy, call.PAYMENT_DECLINE, { at: { id: his?.id ?? '' }, body: { forGood: false } });
  expect([(await w.payment(hal, ask)).state, (await w.payment(max, ask)).state]).toEqual(['declined', 'asked']);
});

// Catches: the note of a link and the way to both wallets, for everybody who ever sees its code.
it('says of a link no more than whoever opens it needs', async () => {
  const [jo, kim, lou] = [await w.person('jo', { dollars: 10 }), await w.person('kim'), await w.person('lou')];
  const key = privateKeyToAccount(generatePrivateKey());
  const body = { id: randomUUID(), claimKey: key.address, amount: '10', note: 'for the boat', openForDays: 7 };
  const { link, toSign } = await w.ok(jo, call.LINKS_CREATE, { body });
  const at = { code: link.code };
  expect(await w.no(kim, call.LINK_READ, { at })).toBe('404 personal_pay.not_found');
  await w.ok(jo, call.LINK_SIGN, { at, body: await w.sign(jo, toSign) });
  await w.until('the link to be open', () => w.link(jo, link.code), 'open');
  const { claim, link: seen } = await w.ok(kim, call.LINK_READ, { at });
  expect(seen).toMatchObject({ amount: '10', note: 'for the boat', transaction: null, collectedBy: null });
  if (claim === null) throw new Error('it can’t be collected');
  await w.ok(kim, call.LINK_COLLECT, { at, body: { signature: await signWith(key, claim) } });
  await until('it to be collected', () => w.balance(kim), { good: (x) => x === usd(10) });
  await w.chain.finish();
  await w.until('it to be collected for good', () => w.link(jo, link.code), 'collected');
  expect(await w.link(lou, link.code)).toMatchObject({ state: 'collected', note: '', transaction: null, collectedBy: null });
  for (const who of [jo, kim]) {
    const its = await w.link(who, link.code);
    expect([its.note, its.transaction === null]).toEqual(['for the boat', false]);
  }
});

// Catches: "it is on its way to your wallet" about a link that went back, with its note and the way to its sender's wallet, for whoever was too late.
it('a link that went back is its sender’s alone again, also for whoever had signed for it in time', async () => {
  const [ned, oda] = [await w.person('ned', { dollars: 20 }), await w.person('oda', { dollars: 1 })];
  const opened = async (note: string) => {
    const key = privateKeyToAccount(generatePrivateKey());
    const { link, toSign } = await w.ok(ned, call.LINKS_CREATE, {
      body: { id: randomUUID(), claimKey: key.address, amount: '10', note, openForDays: 1 },
    });
    const at = { code: link.code };
    await w.ok(ned, call.LINK_SIGN, { at, body: await w.sign(ned, toSign) });
    expect(await w.until('the link to be open', () => w.link(ned, link.code), 'open')).toMatchObject({
      claimKey: key.address.toLowerCase(),
    });
    const { claim, link: seen } = await w.ok(oda, call.LINK_READ, { at });
    expect(seen).toMatchObject({ claimKey: null, note });
    if (claim === null) throw new Error('it can’t be collected');
    return { at, body: { signature: await signWith(key, claim) } };
  };
  const [late, inTime] = [await opened('for the boat'), await opened('for the car')];
  await w.ok(oda, call.LINK_COLLECT, inTime);
  await until('the other one to be hers', () => w.balance(oda), { good: (x) => x === usd(11) });
  // She presses in the last minute, and nothing gets into a block any more before its time is over.
  const { client } = w.app.network;
  const real = client.sendRawTransaction;
  Object.assign(client, { sendRawTransaction: () => Promise.reject(new Error('the node takes nothing right now')) });
  expect(await w.ok(oda, call.LINK_COLLECT, late)).toMatchObject({ state: 'leaving', goes: 'to_collector', collectedBy: { me: true } });
  await w.wait(DAY);
  const gone = async (state: string) => {
    const [hers, his] = [await w.link(oda, late.at.code), await w.link(ned, late.at.code)];
    expect(hers).toMatchObject({ state, note: '', transaction: null, collectedBy: null, claimKey: null, can: [] });
    expect(his).toMatchObject({ state, note: 'for the boat', collectedBy: null });
    expect((await w.ok(oda, call.OVERVIEW_READ)).links).toMatchObject([{ code: inTime.at.code, collectedBy: { me: true } }]);
    expect(await w.no(oda, call.LINK_COLLECT, late)).toBe('409 personal_pay.link_not_open');
  };
  // From the end on, and not only once it is back.
  await gone('leaving');
  Object.assign(client, { sendRawTransaction: real });
  await until('it to be back', () => w.balance(ned), { good: (x) => x === usd(10) });
  await w.chain.finish();
  await w.until('it to be back for good', () => w.link(ned, late.at.code), 'returned');
  await gone('returned');
  expect((await w.link(ned, late.at.code)).transaction).not.toBeNull();
  expect([await w.balance(ned), await w.balance(oda)]).toEqual([usd(10), usd(11)]);
  expect(await w.link(oda, inTime.at.code)).toMatchObject({ state: 'collected', note: 'for the car', collectedBy: { me: true } });
});

// Catches: "not yet" to whoever may ask again, because the clock of this machine and the one of the database are some seconds apart.
it('knows by one clock when somebody can be asked again', async () => {
  const [pam, ray] = [await w.person('pam'), await w.person('ray')];
  const id = randomUUID();
  await w.ok(pam, call.ASKS_CREATE, { body: { id, of: 'ray', amount: '5', note: '', payWithinDays: 7 } });
  const at = { id };
  expect(await w.no(pam, call.PAYMENT_REMIND, { at })).toBe('409 personal_pay.cannot_remind');
  await w.app.sql`UPDATE payments SET created_at = now() - interval '24 hours 10 seconds' WHERE given = ${id}`;
  const now = Date.now;
  const slow = vi.spyOn(Date, 'now').mockImplementation(() => now() - 15_000);
  try {
    expect((await w.ok(pam, call.PAYMENT_REMIND, { at })).reminders?.count).toBe(1);
  } finally {
    slow.mockRestore();
  }
  expect(await w.no(pam, call.PAYMENT_REMIND, { at })).toBe('409 personal_pay.cannot_remind');
  expect((await w.ok(ray, call.OVERVIEW_READ)).toAnswer).toHaveLength(1);
});

// Catches: what an owner paid privately among their shop's suppliers, and a supplier who reads how the shop files them.
it('tells a payment to a supplier from a private one, to whoever paid and nobody else', async () => {
  const [shop, beans] = [await w.person('shop', { dollars: 50 }), await w.person('beans')];
  const send = async (amount: string, more: { supplier?: true }) => {
    const id = randomUUID();
    const body = { id, to: 'beans', amount, note: 'INV-204', ...more };
    const { payment, toSign } = await w.ok(shop, call.SENDS_CREATE, { body });
    expect(payment.supplier).toBe(more.supplier);
    const signed = { at: { id }, body: await w.sign(shop, toSign) };
    await w.ok(shop, call.PAYMENT_SIGN, signed);
    await w.ok(shop, call.PAYMENT_SIGN, signed);
    // The same words again are the same payment. Under another mark they are something else, and nothing is made.
    await w.ok(shop, call.SENDS_CREATE, { body });
    expect(await w.no(shop, call.SENDS_CREATE, { body: { ...body, supplier: more.supplier ? undefined : true } })).toContain('id_used');
    await until('it to arrive', () => w.ok(shop, call.PAYMENT_READ, { at: { id } }), {
      good: (p) => ['arrived', 'paid'].includes(p.state),
    });
  };
  await send('12.34', { supplier: true });
  await send('5', {});
  const { sent } = await w.ok(shop, call.OVERVIEW_READ);
  expect(sent.map((p) => [p.amount, p.supplier])).toEqual([
    ['5', undefined],
    ['12.34', true],
  ]);
  const { received } = await w.ok(beans, call.OVERVIEW_READ);
  expect(received.map((p) => p.supplier)).toEqual([undefined, undefined]);
  expect(await w.balance(beans)).toBe(usd(17.34));
  expect(await w.balance(shop)).toBe(usd(32.66));
});
