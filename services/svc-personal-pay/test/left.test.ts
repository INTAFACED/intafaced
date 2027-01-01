/** A review that was only looked at leaves nothing behind, and what the wallet can pay with is one figure of one moment. */
import { randomUUID } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';
import * as call from '@intafaced/personal-pay-contract';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { signWith, until, usd, World, type Human } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create(2);
  await w.start();
});
afterAll(() => w?.stop());

const overview = (who: Human) => w.ok(who, call.OVERVIEW_READ);
const leave = (who: Human, id: string) => w.ok(who, call.REVIEW_LEAVE, { at: { id } });
const press = (who: Human, id: string) => w.ok(who, call.REVIEW_PRESSED, { at: { id } });
const send = async (who: Human, to: string, amount: string, id: string = randomUUID()) => {
  const { toSign } = await w.ok(who, call.SENDS_CREATE, { body: { id, to, amount, note: '' } });
  return { at: { id }, body: await w.sign(who, toSign) };
};
const NEVER_MADE = { what: null, answer: 'not_paid' };

// Catches: "nothing left so far, it may still go out" for an hour, on every other device, about a payment that somebody only looked at.
it('drops a payment, a repeat and a link that nobody confirmed, and makes each anew under the same id', async () => {
  const [ann, ben] = [await w.person('ann', { dollars: 50 }), await w.person('ben')];
  const [pay, again, link] = [randomUUID(), randomUUID(), randomUUID()];
  const claimKey = privateKeyToAccount(generatePrivateKey()).address;
  await w.rounds();
  const make = async () => {
    await send(ann, 'ben', '5', pay);
    await w.ok(ann, call.REPEATS_CREATE, { body: { id: again, to: 'ben', amount: '5', note: '', every: 'week', times: 3 } });
    await w.ok(ann, call.LINKS_CREATE, { body: { id: link, claimKey, amount: '5', note: '', openForDays: 7 } });
  };
  const counts = ({ sent, repeats, links }: call.Overview) => [sent, repeats, links].map((x) => x.length);
  await make();
  // Until they press, it stands nowhere, whether or not the page got to say that they went back.
  expect(counts(await overview(ann))).toEqual([0, 0, 0]);
  // From the press on a signature can come in, so it does. Whose press it is, only their own id says.
  expect(counts(await press(ann, pay))).toEqual([1, 0, 0]);
  for (const id of [again, link]) {
    await press(ben, id);
    expect(counts(await overview(ann))).toEqual([1, 0, 0]);
  }
  for (const id of [again, link]) await press(ann, id);
  expect(counts(await overview(ann))).toEqual([1, 1, 1]);
  for (const id of [pay, again, link]) expect(await leave(ann, id)).toMatchObject({ id, ...NEVER_MADE });
  expect(await overview(ann)).toMatchObject({ sent: [], repeats: [], links: [], held: '0', free: '50' });
  // Once more is the same, and whoever reviews it again gets the same one.
  expect(await leave(ann, pay)).toMatchObject(NEVER_MADE);
  await make();
  expect(counts(await overview(ann))).toEqual([0, 0, 0]);
  for (const id of [pay, again, link]) await press(ann, id);
  const { sent, repeats, links } = await overview(ann);
  expect([sent[0]?.id, repeats[0]?.id, links[0]?.id]).toEqual([pay, again, link]);
});

// Catches: a payment that is signed and gone from every list, and somebody else’s review dropped by whoever knows its id.
it('leaves alone what is signed, what is somebody else’s, and what somebody was asked for', async () => {
  const [cat, dan] = [await w.person('cat', { dollars: 50 }), await w.person('dan', { dollars: 50 })];
  const signed = await send(cat, 'dan', '10');
  await w.ok(cat, call.PAYMENT_SIGN, signed);
  expect(await leave(cat, signed.at.id)).toMatchObject({ what: 'payment' });
  await until('it to arrive', () => w.balance(dan), { good: (x) => x === usd(60) });

  const id = randomUUID();
  const { toSign } = await w.ok(cat, call.REPEATS_CREATE, { body: { id, to: 'dan', amount: '5', note: '', every: 'week', times: 3 } });
  await w.ok(cat, call.REPEAT_SIGN, { at: { id }, body: await w.sign(cat, toSign) });
  expect(await leave(cat, id)).toMatchObject({ what: 'repeat' });
  expect((await w.repeat(cat, id)).payments).toHaveLength(3);

  const open = await send(cat, 'dan', '7');
  expect(await leave(dan, open.at.id)).toMatchObject(NEVER_MADE);
  expect((await w.payment(cat, open.at.id)).state).toBe('to_sign');

  const ask = randomUUID();
  await w.ok(dan, call.ASKS_CREATE, { body: { id: ask, of: 'cat', amount: '3', note: '', payWithinDays: 7 } });
  const [its] = (await overview(cat)).toAnswer;
  for (const [who, one] of [
    [dan, ask],
    [cat, its?.id ?? ''],
  ] as const)
    expect(await leave(who, one)).toMatchObject({ what: 'payment' });
  expect((await overview(cat)).toAnswer).toHaveLength(1);
  expect(await w.no(cat, call.REVIEW_LEAVE, { at: { id: 'no-id' } })).toBe('400 personal_pay.input_invalid');
});

// Catches: signed in one tab and dropped by another at the same moment, so that it leaves the wallet and no list knows of it.
it('confirmed and left at the same moment, it either goes and is told, or never was and nothing leaves', async () => {
  const eve = await w.person('eve', { dollars: 100 }),
    fay = await w.person('fay');
  const all = await Promise.all(Array.from({ length: 12 }, () => send(eve, 'fay', '2')));
  const said = await Promise.all(
    all.map(async (one, i) => {
      const [signs] = await Promise.all(
        i % 2
          ? [w.ask(eve, call.PAYMENT_SIGN, one), leave(eve, one.at.id)]
          : [leave(eve, one.at.id), w.ask(eve, call.PAYMENT_SIGN, one)].reverse(),
      );
      return (signs as { status: number }).status;
    }),
  );
  const went = said.filter((status) => status === 200).length;
  expect(said.filter((status) => status !== 200).every((status) => status === 404 || status === 409)).toBe(true);
  await until('all that was taken to arrive', () => w.balance(fay), { good: (x) => x === usd(2 * went) });
  await w.rounds(3);
  expect(await w.balance(fay)).toBe(usd(2 * went));
  const { sent } = await overview(eve);
  expect(sent).toHaveLength(went);
  expect(sent.every((p) => p.state === 'arrived' || p.state === 'paid')).toBe(true);
});

// Catches: a payment that is taken off twice, because it is gone from the wallet already and still counted as signed away (#20440).
it('what can be paid with is right while the payment is in the network and not yet in our rounds', async () => {
  const [gus, hal] = [await w.person('gus', { dollars: 300 }), await w.person('hal')];
  const { network } = w.app;
  const free = async () => (await overview(gus)).free;
  await w.rounds();
  expect(await free()).toBe('300');
  const one = await send(gus, 'hal', '3');
  // It is made and not signed: all of it is still there.
  expect(await free()).toBe('300');
  const real = network.head.bind(network);
  let letGo: () => void = () => undefined;
  const later = new Promise<void>((resolve) => (letGo = resolve));
  // From the moment it goes out no newer block is read. Any earlier, and the round that has to send it would wait for that too.
  const out = network.client.sendRawTransaction;
  Object.assign(network.client, {
    sendRawTransaction: (...given: Parameters<typeof out>) => {
      Object.assign(network, { head: () => later.then(real) });
      return out(...given);
    },
  });
  try {
    await w.ok(gus, call.PAYMENT_SIGN, one);
    // From the moment it is signed it is off, before anything has left.
    expect(await free()).toBe('297');
    await until('it to have left', async () => String(await w.balance(gus)), { good: (x) => x === String(usd(297)) });
    for (let i = 0; i < 5; i++) expect(await free()).toBe('297');
  } finally {
    Object.assign(network.client, { sendRawTransaction: out });
    Object.assign(network, { head: real });
    letGo();
  }
  await w.rounds(3);
  expect(await overview(gus)).toMatchObject({ free: '297', held: '0' });
  expect(await w.balance(hal)).toBe(usd(3));
  // Nobody can say, and it isn't told as nothing.
  const read = network.balance;
  Object.assign(network, { balance: () => Promise.reject(new Error('the node is away')) });
  // Beside svc-money it is that one's to say, and it has a line to the network of its own.
  expect(await free()).toBe(w.money === null ? null : '297');
  Object.assign(network, { balance: read });
});

/** Of this wallet no payment can be read, and everything else can. */
function unread(who: Human) {
  const { network } = w.app;
  const real = network.paymentAt;
  const wallet = who.wallet.address.toLowerCase();
  Object.assign(network, {
    paymentAt: (...asked: Parameters<typeof real>) =>
      asked[0].from.toLowerCase() === wallet ? Promise.reject(new Error('this one can’t be read')) : real.apply(network, asked),
  });
  return () => Object.assign(network, { paymentAt: real });
}

// Catches: a payment that is taken off twice for as long as it can't be read, and a payment refused that the wallet has the money for.
it('a payment that has left and can’t be read is taken off once, and the rest can be paid', async () => {
  const [kim, lou] = [await w.person('kim', { dollars: 300 }), await w.person('lou')];
  const read = unread(kim);
  try {
    await w.ok(kim, call.PAYMENT_SIGN, await send(kim, 'lou', '3'));
    await until('it to have left', async () => String(await w.balance(kim)), { good: (x) => x === String(usd(297)) });
    await w.rounds(3);
    expect((await overview(kim)).free).toBe('297');
    const rest = await send(kim, 'lou', '297');
    expect((await w.ask(kim, call.PAYMENT_SIGN, rest)).status).toBe(200);
    await until('the rest to be there', () => w.balance(lou), { good: (x) => x === usd(300) });
  } finally {
    read();
  }
  await w.rounds(3);
  expect(await overview(kim)).toMatchObject({ free: '0', held: '0' });
});

// Catches: money that is promised already, offered once more, because the network took back the block that the payment was seen in.
it('a payment whose block is gone is promised again, also while it can’t be read', async () => {
  const [mia, ned] = [await w.person('mia', { dollars: 300 }), await w.person('ned')];
  await w.chain.finish();
  const { at, body } = await send(mia, 'ned', '200');
  await w.ok(mia, call.PAYMENT_SIGN, { at, body });
  const { transaction } = await w.until('it to be seen', () => w.payment(mia, at.id), 'arrived');
  const { blockNumber } = await w.chain.read.getTransactionReceipt({ hash: hexOf(transaction?.hash ?? '') });
  const read = unread(mia);
  try {
    await w.chain.automine(false);
    await w.chain.replace(Number((await w.chain.read.getBlockNumber()) - blockNumber) + 1);
    expect(await w.balance(mia)).toBe(usd(300));
    await w.chain.mine(1);
    await w.rounds(3);
    // It has her signature and can go in again at any moment.
    expect((await overview(mia)).free).toBe('100');
    expect(await w.no(mia, call.PAYMENT_SIGN, await send(mia, 'ned', '250'))).toBe('409 personal_pay.not_enough');
  } finally {
    read();
    await w.chain.automine(true);
  }
  await until('it to be there again', () => w.balance(ned), { good: (x) => x === usd(200) });
  await w.rounds(3);
  expect(await overview(mia)).toMatchObject({ free: '100', held: '0' });
});

it('says when a link was collected to the two it is about, and how far behind what is final lies', async () => {
  const [ida, jon, kim] = [await w.person('ida', { dollars: 10 }), await w.person('jon'), await w.person('kim')];
  const key = privateKeyToAccount(generatePrivateKey());
  const { link, toSign } = await w.ok(ida, call.LINKS_CREATE, {
    body: { id: randomUUID(), claimKey: key.address, amount: '10', note: '', openForDays: 7 },
  });
  const at = { code: link.code };
  await w.ok(ida, call.LINK_SIGN, { at, body: await w.sign(ida, toSign) });
  expect((await w.until('the link to be open', () => w.link(ida, link.code), 'open')).collectedAt).toBeNull();
  const { claim } = await w.ok(jon, call.LINK_READ, { at });
  if (claim === null) throw new Error('it can’t be collected');
  const began = Date.now();
  await w.ok(jon, call.LINK_COLLECT, { at, body: { signature: await signWith(key, claim) } });
  const got = await until('it to be collected', () => w.link(jon, link.code), { good: (l) => l.arrived });
  const when = Date.parse(got.collectedAt ?? '');
  expect(when).toBeGreaterThan(began - 2_000);
  expect(when).toBeLessThan(Date.now() + 2_000);
  await w.chain.finish();
  // Final, and still the same moment.
  expect((await w.until('it to be final', () => w.link(ida, link.code), 'collected')).collectedAt).toBe(got.collectedAt);
  expect((await w.link(kim, link.code)).collectedAt).toBeNull();
  const { head } = w.app;
  expect((await overview(ida)).standing.settlesIn).toBe(Number((head?.time ?? 0n) - (head?.finalTime ?? 0n)));
});

/** What asks the network next waits until it is let go. */
function heldUp() {
  const { network } = w.app;
  const asks = network.purse;
  let letGo: () => void = () => undefined;
  let isHeld = false;
  const gate = new Promise<void>((done) => (letGo = done));
  network.purse = async (wallet) => {
    network.purse = asks;
    isHeld = true;
    await gate;
    return asks.call(network, wallet);
  };
  return { letGo, waits: () => until('it to be held up', () => isHeld, { good: Boolean }) };
}

// Catches: a signature that is written into something else, which was made under the same id while it was looked at.
it('a signature counts for exactly what was signed, whatever stands under that id by now', async () => {
  const [gia, second] = [await w.person('gia', { dollars: 50 }), await w.another()];
  await w.person('hans');
  await w.person('ivo');
  try {
    const link = (id: string, amount: string) =>
      w.ok(gia, call.LINKS_CREATE, {
        body: { id, claimKey: privateKeyToAccount(generatePrivateKey()).address, amount, note: '', openForDays: 7 },
      });
    const a = randomUUID();
    const old = await link(a, '10');
    const signs = await w.sign(gia, old.toSign);
    const first = heldUp();
    const said = w.ask(gia, call.LINK_SIGN, { at: { code: old.link.code }, body: signs });
    await first.waits();
    await leave(gia, a);
    const now = await link(a, '5');
    first.letGo();
    const heard = JSON.stringify(await said);
    expect(now.toSign).toHaveLength(1);
    expect((await press(gia, a)).links.map(({ id, state, amount }) => [id, state, amount])).toEqual([[a, 'to_sign', '5']]);
    expect(heard).toContain('personal_pay.over');

    const b = randomUUID();
    const pays = await send(gia, 'hans', '10', b);
    const next = heldUp();
    const answer = w.ask(gia, call.PAYMENT_SIGN, pays);
    await next.waits();
    await w.ok(gia, call.REVIEW_LEAVE, { at: { id: b }, by: second.url });
    const other = await w.ok(gia, call.SENDS_CREATE, { body: { id: b, to: 'ivo', amount: '5', note: '' }, by: second.url });
    next.letGo();
    const told = JSON.stringify(await answer);
    expect(await w.payment(gia, b)).toMatchObject({ state: 'to_sign', amount: '5' });
    expect(told).toContain('personal_pay.over');
    // And what stands there now takes its own.
    await w.ok(gia, call.PAYMENT_SIGN, { at: { id: b }, body: await w.sign(gia, other.toSign) });
  } finally {
    await second.running.close();
  }
});
