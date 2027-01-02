import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { parseAmount } from '@intafaced/money-math';
import { releaseText } from '@intafaced/real-money-lock';
import { createTestClient, createWalletClient, custom, http, keccak256, parseEther, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { moneyGate } from '../src/real-money.js';
import { signWith } from './practice-town/people.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create({ town: false });
  w.env.GET_PAID_SENDS = 'buyer';
  await w.start();
});
afterAll(() => w.stop());

/** Their own wallet, with the coins for the fee, straight to the network. */
const wallet = async ({ wallet: account }: Stranger) => {
  const transport = http(w.chain.url);
  await createTestClient({ mode: 'anvil', chain: baseSepolia, transport }).setBalance({ address: account.address, value: parseEther('1') });
  return createWalletClient({ account, chain: baseSepolia, transport });
};
const signs = async (who: Stranger, code: string): Promise<string> => w.buy(who, code);
const look = (who: Stranger, id: string) => w.ok(who, call.OPEN_BUY_SEND, { params: { id } });
const sends = async (who: Stranger, id: string) => {
  const { send } = await look(who, id);
  if (send === null) throw new Error('nothing to send');
  return (await wallet(who)).sendTransaction({ to: send.to as `0x${string}`, data: send.data as `0x${string}` });
};
const sale = (seller: Human, amount = '20', more: Record<string, unknown> = {}) =>
  w.offer(seller, { kind: 'sale', title: 'Two coffees', amount, ...more });
const sold = (seller: Human, code: string) => w.ok(seller, call.SALE_READ, { params: { code } });

// Catches: a payment that needs a key of ours, that is made twice by pressing twice, or that is called paid while the network could take it back.
it('their own wallet sends it, once however often they press, and it is paid only when it is there for good', async () => {
  const [seller, buyer] = await Promise.all([w.person('corner'), w.stranger(100)]);
  const { code } = await sale(seller);
  expect((await w.ok(null, call.PAGE_READ, { params: { code } })).sends).toBe('buyer');
  const id = await signs(buyer, code);
  const signed = await w.read(buyer, id);
  expect([signed.state, signed.payments[0]?.state, signed.payments[0]?.why, signed.can.includes('send')]).toEqual([
    'going',
    'held',
    'yours',
    true,
  ]);
  // It lies here signed, and nothing of ours hands it in.
  await w.rounds(3);
  expect(await w.balance(seller)).toBe(0n);

  // While payments are stopped for everybody their wallet isn't asked to send it either.
  w.halted = true;
  expect(await w.no(buyer, call.OPEN_BUY_SEND, { params: { id } })).toBe('503 get_paid.stopped');
  w.halted = false;
  // They closed the page after the signature and come back: it is the same payment.
  const [a, b] = [await look(buyer, id), await look(buyer, id)];
  expect(a.send).toEqual(b.send);
  const own = await wallet(buyer);
  const tx = { to: a.send?.to as `0x${string}`, data: a.send?.data as `0x${string}` };
  const hash = await own.sendTransaction(tx);
  // Pressed again in the wallet itself: the token has taken its number, so the second one moves nothing.
  await own.sendTransaction({ ...tx, gas: 200_000n });
  const received = await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  expect([received.state, received.payments[0]?.final, received.payments[0]?.transaction?.hash]).toEqual(['on', false, hash]);
  expect((await w.chain.read.getTransaction({ hash })).from).toBe(buyer.wallet.address.toLowerCase());
  expect((await look(buyer, id)).send).toBeNull();
  expect((await sold(seller, code)).came).toMatchObject([{ amount: '20', final: false, stray: false }]);
  await w.finish();
  expect((await w.until('it to be final', buyer, id, (p) => p.payments[0]?.state === 'paid')).payments[0]?.final).toBe(true);
  expect(await w.chain.transfers(buyer.wallet.address, seller.wallet.address)).toEqual([usd(20)]);
  expect(await w.balance(buyer)).toBe(usd(80));
});

// Catches: two receipts that say different things, one for money that the network still takes back, and one that somebody else can fetch.
it('both sides get the very same receipt, only once it is final, and nobody else gets one', async () => {
  const [seller, buyer, other] = await Promise.all([w.person('books'), w.stranger(100), w.person('nosy')]);
  const { code } = await sale(seller, '20.05', { title: 'Café (two) 本', shop: 'Librería Ñandú' });
  const id = await signs(buyer, code);
  await sends(buyer, id);
  const arrived = await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  const ask = { params: { id } },
    came = { params: { id: arrived.payments[0]?.id ?? '' } };
  expect(await w.no(buyer, call.OPEN_BUY_RECEIPT, ask)).toBe('409 get_paid.over');
  expect(await w.no(seller, call.CAME_RECEIPT, came)).toBe('409 get_paid.over');
  await w.finish();
  await w.until('it to be final', buyer, id, (p) => p.payments[0]?.state === 'paid');
  const [mine, sellers] = [await w.ok(buyer, call.OPEN_BUY_RECEIPT, ask), await w.ok(seller, call.CAME_RECEIPT, came)];
  expect(mine).toEqual(sellers);
  const text = Buffer.from(mine.pdf, 'base64').toString('latin1');
  for (const words of [
    '20.05 USDC',
    'Librería Ñandú',
    'Café \\(two\\) ?',
    buyer.wallet.address.toLowerCase(),
    arrived.payments[0]?.transaction?.hash.slice(0, 45),
  ])
    expect(text).toContain(words);
  expect(await w.no(other, call.CAME_RECEIPT, came)).toBe('404 get_paid.not_found');
  expect(await w.no(other, call.OPEN_BUY_RECEIPT, ask)).toMatch(/get_paid\.(key_missing|not_found)/);
});

// Catches: a way into the beta's network for anything else than these dollars.
it('a wallet that a page made pays through the practice network, and nothing else goes out there', async () => {
  const [seller, buyer] = await Promise.all([w.person('stand'), w.stranger(100)]);
  await wallet(buyer);
  const { code } = await sale(seller);
  const id = await signs(buyer, code);
  const { send } = await look(buyer, id);
  const request = async ({ method, params = [] }: { method: string; params?: unknown }): Promise<unknown> =>
    JSON.parse((await w.ok(null, call.PRACTICE_NETWORK, { body: { method, params: JSON.stringify(params) } })).result);
  const own = createWalletClient({ account: buyer.wallet, chain: baseSepolia, transport: custom({ request }) });
  await expect(own.sendTransaction({ to: seller.wallet.address, value: 1n })).rejects.toThrow();
  await own.sendTransaction({ to: send?.to as `0x${string}`, data: send?.data as `0x${string}` });
  await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  expect(await w.balance(seller)).toBe(usd(20));
});

// Catches: two people who both pay one sale, or a sale that stays shut because somebody signed and walked away.
it('whoever signed first has the sale, a second wallet reads so before it opens, and it is free again when their time is over', async () => {
  const [seller, first, second] = await Promise.all([w.person('kiosk'), w.stranger(100), w.stranger(100)]);
  const { code } = await sale(seller, '20', {});
  const early = randomUUID();
  // The second one had its words already when the first signed.
  const { toSign } = await w.ok(second, call.OPEN_BUYS_CREATE, {
    params: { code },
    body: { id: early, wallet: second.wallet.address, name: '@two' },
  });
  const id = await signs(first, code);
  const { shut, busyUntil, opensAt } = await w.ok(null, call.PAGE_READ, { params: { code } }),
    { payments } = await w.ok(first, call.OPEN_BUY_READ, { params: { id } });
  expect([shut, busyUntil]).toEqual(['busy', payments[0]?.payBefore]);
  // Nobody else can pay at the end of their time, but once that is there for good: a minute or so here, and not the hours that this network stood still.
  const after = Date.parse(opensAt ?? '') - Date.parse(busyUntil ?? '');
  expect(after).toBeGreaterThan(0);
  expect(after).toBeLessThanOrEqual(120_000);
  expect(await w.no(second, call.OPEN_BUY_SIGN, { params: { id: early }, body: await w.signed(second.wallet, toSign) })).toBe(
    '409 get_paid.over',
  );
  expect(await w.no(second, call.OPEN_BUY_SEND, { params: { id: early } })).toBe('409 get_paid.over');

  await w.wait(601n);
  await until('their time to be over', () => w.read(first, id), { good: (p) => p.state === 'over' });
  // The network could still go back to before its end, so for now the sale is nobody else's.
  const held = await w.ok(null, call.PAGE_READ, { params: { code } });
  expect([held.shut, held.busyUntil]).toEqual(['busy', null]);
  expect(Date.parse(held.opensAt ?? '')).toBeGreaterThan(Date.parse(busyUntil ?? ''));
  await w.finish();
  await until('the sale to be free', () => w.ok(null, call.PAGE_READ, { params: { code } }), {
    good: (p) => p.shut === null && p.busyUntil === null,
  });
  expect(await w.no(first, call.OPEN_BUY_SEND, { params: { id } })).toBe('409 get_paid.over');
  await sends(second, await signs(second, code));
  await until('the second to have paid', () => sold(seller, code), { good: (s) => s.came.length === 1 });
  expect([await w.balance(first), await w.balance(second)]).toEqual([usd(100), usd(80)]);
});

// Catches: money that came past our page and that nobody sees, or that goes back to somebody else than whoever paid.
it('whoever pays the same sale past the page is seen by both sides, and the seller gives it back to that very wallet', async () => {
  const [seller, past, buyer] = await Promise.all([w.person('bakery'), w.stranger(100), w.stranger(100)]);
  const { code } = await sale(seller);
  const other = randomUUID();
  const { toSign } = await w.ok(past, call.OPEN_BUYS_CREATE, {
    params: { code },
    body: { id: other, wallet: past.wallet.address, name: '@past' },
  });
  await sends(buyer, await signs(buyer, code));
  const [words] = toSign;
  if (!words) throw new Error('no words');
  const signature = await signWith(past.wallet, words.typedData);
  const { from, to, value, validAfter, validBefore, nonce } = words.typedData.message as Record<string, string>;
  const data = w.app.network.payCall(
    {
      from: from as `0x${string}`,
      to: to as `0x${string}`,
      units: BigInt(value ?? 0),
      validAfter: BigInt(validAfter ?? 0),
      validBefore: BigInt(validBefore ?? 0),
      nonce: nonce as `0x${string}`,
    },
    signature as `0x${string}`,
  );
  await (await wallet(past)).sendTransaction({ to: w.app.network.at.token, data });
  await w.finish();
  const both = await until('both to be seen', () => sold(seller, code), {
    good: (s) => s.came.length === 2 && s.came.every((c) => c.final),
  });
  expect(both.came.map((c) => [c.stray, c.wallet]).sort()).toEqual(
    [
      [false, buyer.wallet.address.toLowerCase()],
      [true, past.wallet.address.toLowerCase()],
    ].sort(),
  );
  expect((await w.read(past, other)).payments[0]).toMatchObject({ state: 'paid', why: 'stray' });
  const twice = both.came.find((c) => c.stray);
  const back = randomUUID();
  const refund = await w.ok(seller, call.BACKS_CREATE, { params: { id: twice?.id ?? '' }, body: { id: back, amount: '20', left: '20' } });
  expect(refund.toSign[0]?.typedData.message.to?.toLowerCase()).toBe(past.wallet.address.toLowerCase());
});

// Catches: a fee that is paid for nothing.
it('the last look says no to an empty wallet before it costs a fee', async () => {
  const [seller, buyer] = await Promise.all([w.person('flowers'), w.stranger(20)]);
  const { code } = await sale(seller);
  const id = await signs(buyer, code);
  await w.chain.empty(buyer.wallet.address);
  expect(await w.no(buyer, call.OPEN_BUY_SEND, { params: { id } })).toBe('409 get_paid.not_enough');
});

// Catches: a page that shows another price or another address than the seller's wallet signed.
it('the seller’s wallet signs what it asks for, and nobody else’s signature is taken', async () => {
  const [seller, other] = await Promise.all([w.person('signer'), w.person('other')]);
  const offer = await sale(seller);
  const page = await w.ok(null, call.PAGE_READ, { params: { code: offer.code } });
  const asked = (amount: string) =>
    call.offerData({ wallet: page.leader.wallet, code: offer.code, title: offer.title, amount, network: page.network });
  const sign = async (by: Human, amount: string) => ({
    params: { id: offer.id },
    body: { signature: await signWith(by.wallet, asked(amount)) },
  });
  expect(await w.no(seller, call.OFFER_SIGN, await sign(other, '20'))).toBe('400 get_paid.signature_wrong');
  expect(await w.no(seller, call.OFFER_SIGN, await sign(seller, '200'))).toBe('400 get_paid.signature_wrong');
  expect(await w.no(other, call.OFFER_SIGN, await sign(seller, '20'))).toBe('404 get_paid.not_found');
  const good = await sign(seller, '20');
  expect((await w.ok(seller, call.OFFER_SIGN, good)).signed).toBe(true);
  expect((await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })).signed).toBe(good.body.signature);
});

// Catches: anything to sign on a network whose dollars are real, before both founders have opened it. Their addresses are blank today.
it('on every real network the lock refuses before there is anything to sign, and before anything is sent', async () => {
  const [seller, buyer] = await Promise.all([w.seller('real'), w.stranger(100)]);
  const open = w.app.gate;
  const { code } = await sale(seller);
  const before = await signs(buyer, code);
  try {
    for (const chainId of [1, 10, 137, 8_453, 42_161]) {
      Object.assign(w.app, {
        gate: moneyGate({ ...w.app, time: () => w.app.head?.time ?? null }, chainId, {
          env: { APP_ENV: 'prod' },
          builtFrom: () => 'a'.repeat(40),
        }),
      });
      const next = await sale(seller);
      const late = await w.stranger(100);
      const asked = { params: { code: next.code }, body: { id: randomUUID(), wallet: late.wallet.address, name: '@real' } };
      const { status, json } = await w.ask(late, call.OPEN_BUYS_CREATE, asked);
      expect([chainId, status]).toEqual([chainId, 403]);
      expect(JSON.stringify(json)).toContain('get_paid.real_money_shut');
      expect(JSON.stringify(json)).not.toContain('typedData');
      expect(await w.no(buyer, call.OPEN_BUY_SEND, { params: { id: before } })).toBe('403 get_paid.real_money_shut');
    }
  } finally {
    Object.assign(w.app, { gate: open });
  }
  expect((await look(buyer, before)).send).not.toBeNull();
});

// Catches: a payment tried again a day later going out on top of a full day, or the same payment counted twice.
it('under a release the total of any 24 hours holds, also for a payment that was counted before', async () => {
  const founders = ['one', 'other'].map((name) => privateKeyToAccount(keccak256(toHex(`intafaced TEST founder ${name}`))));
  const seller = founders[0]!.address;
  const text = releaseText({
    commit: 'a'.repeat(40),
    network: 'mainnet',
    allows: ['send'],
    accounts: [seller.toLowerCase()],
    largest: parseAmount('120'),
    largestPerDay: parseAmount('120'),
    endsAt: new Date('2027-01-14T00:00:00Z'),
  });
  const release = JSON.stringify({ text, signatures: await Promise.all(founders.map((one) => one.signMessage({ message: text }))) });
  let now = new Date('2027-01-11T12:00:00Z');
  const network = () => BigInt(now.getTime() / 1000);
  const gate = moneyGate({ ...w.app, time: network }, 8_453, {
    env: { APP_ENV: 'prod', REAL_MONEY_RELEASE_FILE: '/release.json', REAL_MONEY_FOUNDERS: founders.map((one) => one.address).join() },
    builtFrom: () => 'a'.repeat(40),
    readRelease: () => release,
    clock: () => now,
  });
  const take = (id: string, dollars: bigint) =>
    gate.take([{ id, seller, units: dollars * 1_000_000n, before: network(), chainId: 8_453 }]).then(
      () => 'goes',
      () => 'refused',
    );

  expect([await take('first', 120n), await take('first', 120n), await take('second', 1n)]).toEqual(['goes', 'goes', 'refused']);
  now = new Date('2027-01-12T12:00:01Z');
  expect([await take('second', 120n), await take('first', 120n)]).toEqual(['goes', 'refused']);
  now = new Date('2027-01-13T12:00:02Z');
  expect([await take('first', 120n), await take('third', 1n)]).toEqual(['goes', 'refused']);
});

// Catches: two people who both pay one sale, because the network took back the blocks in which the first one was too late.
// From here on the clock of this network is far ahead, so no sale at the till is made after it.
it('a sale that somebody was too late for is paid by one person, also when the network goes back to before the end of their time', async () => {
  const [seller, first, second] = await Promise.all([w.person('depot'), w.stranger(100), w.stranger(100)]);
  const { code } = await sale(seller);
  const id = await signs(first, code);
  const { send } = await look(first, id);
  const [own, before] = [await wallet(first), await w.chain.read.getBlock()];
  await w.wait(601n);
  await until('their time to be over', () => w.read(first, id), { good: (p) => p.state === 'over' });
  const next = { params: { code }, body: { id: randomUUID(), wallet: second.wallet.address, name: '@two' } };
  const answer = await w.ask(second, call.OPEN_BUYS_CREATE, next);
  const theirs = answer.status === 200 ? await signs(second, code) : null;
  if (theirs !== null) await sends(second, theirs);

  // Other blocks take the place of these, and in them the first payment was in time.
  const now = await w.chain.read.getBlockNumber({ cacheTime: 0 });
  const anvil = createTestClient({ mode: 'anvil', chain: baseSepolia, transport: http(w.chain.url) });
  await anvil.request({ method: 'anvil_rollback', params: [Number(now - before.number)] } as never);
  await anvil.setNextBlockTimestamp({ timestamp: before.timestamp + 30n });
  await own.sendTransaction({ to: send?.to as `0x${string}`, data: send?.data as `0x${string}` });
  if (theirs !== null) await sends(second, theirs);
  await w.wait(700n);
  await w.finish();
  await w.until('the first to have paid', first, id, (p) => p.payments[0]?.state === 'paid');
  expect(await w.balance(seller)).toBe(usd(20));
  expect(answer.status).toBe(409);
  expect((await w.ok(null, call.PAGE_READ, { params: { code } })).shut).toBe('paid');
});

// Catches: one wallet that keeps an invoice from everybody else for as long as it likes, by approving it and saying stop.
it.each([false, true])(
  'a wallet that approved an invoice three times and never paid it gets no fourth turn. It says stop: %s',
  async (stops) => {
    const [seller, buyer, other] = await Promise.all([w.person(stops ? 'press' : 'print'), w.stranger(100), w.stranger(100)]);
    const { code } = await w.offer(seller, {
      kind: 'invoice',
      amount: '20',
      to: 'Northwind',
      lines: [{ words: 'One hour', count: 1, each: '20' }],
      dueAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
    const shut = async () => (await w.ok(null, call.PAGE_READ, { params: { code } })).shut;
    for (let n = 0; n < 3; n++) {
      const id = await signs(buyer, code);
      if (stops) await w.ok(buyer, call.OPEN_BUY_STOP, { params: { id } });
      expect(await shut()).toBe('busy');
      await w.wait(601n);
      await w.finish();
      await until('it to be free', shut, { good: (is) => is === null });
    }
    const again = { params: { code }, body: { id: randomUUID(), wallet: buyer.wallet.address, name: '@again' } };
    const { toSign } = await w.ok(buyer, call.OPEN_BUYS_CREATE, again);
    expect(await w.no(buyer, call.OPEN_BUY_SIGN, { params: { id: again.body.id }, body: await w.signed(buyer.wallet, toSign) })).toBe(
      '409 get_paid.over',
    );
    // It keeps nobody else from it.
    await sends(other, await signs(other, code));
    await until('the other one to have paid', shut, { good: (is) => is === 'paid' });
  },
);

// Catches: the same by somebody who pays from their account, where we send it and its time is an hour.
it('whoever approves an invoice from their account and says stop three times gets no fourth turn either', async () => {
  const [seller, buyer, other] = await Promise.all([w.person('paper'), w.person('patron', 100), w.stranger(100)]);
  const { code } = await w.offer(seller, {
    kind: 'invoice',
    amount: '20',
    to: 'Northwind',
    lines: [{ words: 'One hour', count: 1, each: '20' }],
    dueAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  });
  const shut = async () => (await w.ok(null, call.PAGE_READ, { params: { code } })).shut;
  for (let n = 0; n < 3; n++) {
    const id = await w.buy(buyer, code);
    await w.ok(buyer, call.BUY_STOP, { params: { id } });
    expect(await shut()).toBe('busy');
    await w.wait(3_601n);
    await w.finish();
    await until('it to be free', shut, { good: (is) => is === null });
  }
  const again = { params: { code }, body: { id: randomUUID() } };
  const { toSign } = await w.ok(buyer, call.BUYS_CREATE, again);
  expect(await w.no(buyer, call.BUY_SIGN, { params: { id: again.body.id }, body: await w.signed(buyer.wallet, toSign) })).toBe(
    '409 get_paid.over',
  );
  await sends(other, await signs(other, code));
  await until('the other one to have paid', shut, { good: (is) => is === 'paid' });
});
