import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hexOf } from '@intafaced/feature-kit';
import * as call from '@intafaced/personal-pay-contract';
import { spendDoor, type SpendDoor } from '@intafaced/personal-pay-contract/spend-door';
import { notPaidTypedData } from '@intafaced/personal-pay-vault';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { z } from 'zod';
import { termsOf, type PaymentRow } from '../src/rows.js';
import type { Money } from './support/money.js';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** Somebody pays straight from a wallet they brought, such as MetaMask, with the real svc-money beside it. */
let w: World;
let money: Money;
let bank: SpendDoor;
const partner = privateKeyToAccount(generatePrivateKey());
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney();
  await w.start();
  await until('our contract to be there', () => w.app.spends, { good: (is) => is });
  bank = spendDoor({ s2s: undefined, url: w.url, service: 'svc-bank', secret: money.secret });
});
afterEach(async () => {
  [w.walletsSilent, w.walletAsked, w.freezeSilent, w.freezeAsked] = [false, null, false, null];
  await w.chain.automine(true);
});
afterAll(async () => w?.stop());

interface Two {
  /** With the wallet the app made for them. */
  readonly own: Human;
  /** The same person, whose signatures come from the wallet they brought. */
  readonly meta: Human;
  readonly from: string;
}
let minute = 0;
/** Connected, and each time anew. */
const connect = ({ own, from }: Pick<Two, 'own' | 'from'>) =>
  w.brought.set(own.id, [{ address: from, status: 'live', connectedAt: new Date(Date.UTC(2027, 0, 1, 1, ++minute)).toISOString() }]);
async function two(name: string, { made = 0, brought = 0 }): Promise<Two> {
  const own = await w.person(name, { dollars: made });
  const meta = { ...own, wallet: privateKeyToAccount(generatePrivateKey()) };
  const its = { own, meta, from: meta.wallet.address };
  if (brought > 0) await w.chain.mint(meta.wallet.address, usd(brought));
  connect(its);
  return its;
}
const words = async ({ own, meta, from }: Two, to: string, amount: string) => {
  const id = randomUUID();
  const { toSign } = await w.ok(own, call.SENDS_CREATE, { body: { id, from, to, amount, note: '' } });
  return { id, at: { id }, body: await w.sign(meta, toSign) };
};
/** Somebody asks them, and this is what they call it. */
const askOf = async (by: Human, of: Two, name: string, amount: string) => {
  await w.ok(by, call.ASKS_CREATE, { body: { id: randomUUID(), of: name, amount, note: '', payWithinDays: 5 } });
  const [one] = (await w.ok(of.own, call.OVERVIEW_READ)).toAnswer;
  if (!one) throw new Error('nobody asked');
  return { id: one.id };
};
const got = (from: Human, to: Human) => w.chain.transfers(from.wallet.address, to.wallet.address);
const arrives = (from: Human, to: Human, count = 1) => until('it to arrive', () => got(from, to), { good: (all) => all.length === count });
const kept = ({ own }: Two, id: string) => until('it to be kept back', () => w.payment(own, id), { good: (p) => p.heldBack === true });
/** What the app reads while this wallet is open. */
const look = (who: Human, address: string) => w.ok(who, call.OVERVIEW_READ, { query: `?from=${address}` });
const GONE = '409 personal_pay.held_back';
/** Signed, and nobody says whether it may go until `then` is done. */
const heldUp = async (sign: () => Promise<unknown>, then: () => unknown) => {
  w.walletsSilent = true;
  await sign();
  await w.rounds(3);
  await then();
  w.walletsSilent = false;
};

// Catches: the wrong wallet paying, a figure of another wallet than the one that is open, and a payment that only one side sees.
it('a friend is paid from MetaMask: both sides read the same, and each wallet keeps its own figure', async () => {
  const [ada, ben] = [await two('ada', { made: 20, brought: 150 }), await w.person('ben')];
  const over = (from?: string) => (from === undefined ? w.ok(ada.own, call.OVERVIEW_READ) : look(ada.own, from));
  expect(await over(ada.from)).toMatchObject({ free: '150', wallet: { address: ada.from.toLowerCase() } });
  const plain = await over();
  expect([plain.free, 'wallet' in plain]).toEqual(['20', false]);
  const pay = await words(ada, 'ben', '49.5');
  await Promise.all([1, 2, 3].map(() => w.ok(ada.own, call.PAYMENT_SIGN, pay)));
  await arrives(ada.meta, ben);
  expect([await w.balance(ben), await w.balance(ada.meta), await w.balance(ada.own)]).toEqual([usd(49.5), usd(100.5), usd(20)]);
  const came = await until('ben to read it', async () => (await w.ok(ben, call.OVERVIEW_READ)).received, { good: (all) => all.length > 0 });
  expect(came).toMatchObject([{ amount: '49.5', from: { handle: 'ada' } }]);
  expect((await over(ada.from)).sent).toMatchObject([{ id: pay.id, amount: '49.5', to: { handle: 'ben' } }]);
  await until('the figure to follow', () => over(ada.from), { good: (now) => now.free === '100.5' });
  expect((await over()).free).toBe('20');
});

// Catches: dollars out of a wallet that somebody else connected, in any call that names one.
it('nobody pays from a wallet that isn’t theirs, and one that is a contract is refused before they start', async () => {
  const [cat, dan] = [await two('cat', { brought: 50 }), await w.person('dan', { dollars: 50 })];
  const no = '404 personal_pay.not_your_wallet';
  const { from } = cat;
  expect(await w.no(dan, call.SENDS_CREATE, { body: { id: randomUUID(), from, to: 'cat', amount: '1', note: '' } })).toBe(no);
  await w.ok(cat.own, call.ASKS_CREATE, { body: { id: randomUUID(), of: 'dan', amount: '2', note: '', payWithinDays: 2 } });
  const asked = { id: (await w.ok(dan, call.OVERVIEW_READ)).toAnswer[0]?.id ?? '' };
  expect(await w.no(dan, call.PAYMENT_WORDS, { at: asked, body: { from } })).toBe(no);
  const input = { ...shopOffer(dan), id: randomUUID() };
  await bank.offer(input);
  expect(await w.no(dan, call.SPEND_WORDS, { at: { id: input.id }, body: { from } })).toBe(no);
  const look = (who: Human, address: string) => w.ok(who, call.OVERVIEW_READ, { query: `?from=${address}` });
  expect(await look(dan, from)).toMatchObject({ wallet: { cant: 'not_connected' } });

  // A smart account: what it signs can't be told from here, so it never gets that far.
  const contract = w.app.network.at.token;
  // Said before it is connected too: nobody signs for a wallet that can't pay after that.
  expect(await look(dan, contract)).toMatchObject({ free: null, wallet: { cant: 'contract' } });
  w.brought.set(dan.id, [{ address: contract, status: 'live' }]);
  expect(await look(dan, contract)).toMatchObject({ free: null, wallet: { address: contract, cant: 'contract' } });
  expect(await w.no(dan, call.SENDS_CREATE, { body: { id: randomUUID(), from: contract, to: 'cat', amount: '1', note: '' } })).toBe(
    '409 personal_pay.wallet_is_contract',
  );
  expect(await w.no(dan, call.PAYMENT_WORDS, { at: asked, body: { from: contract } })).toBe('409 personal_pay.wallet_is_contract');
});

// Catches: an ordinary MetaMask that never pays here again after one yes to its "smart account activation", and any other code that passes as one.
it('an activated MetaMask pays as before, and a wallet lent to any other code is refused', async () => {
  const [gil, hal] = [await two('gil', { brought: 20 }), await w.person('hal')];
  const activated = '0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b' as const;
  // The very contract that an activated wallet points to, because the dollars ask it whether the wallet signed.
  const metamask = z
    .object({ address: z.string(), bytecode: z.string() })
    .parse(JSON.parse(readFileSync(new URL('./support/metamask-activated.json', import.meta.url), 'utf8')));
  await w.chain.puts(hexOf(metamask.address), hexOf(metamask.bytecode));
  await w.chain.puts(gil.meta.wallet.address, activated);
  expect(await look(gil.own, gil.from)).toMatchObject({ free: '20', wallet: { address: gil.from.toLowerCase() } });
  const id = randomUUID();
  const { toSign } = await w.ok(gil.own, call.SENDS_CREATE, { body: { id, from: gil.from, to: 'hal', amount: '10', note: '' } });
  // Only its own key counts, and not the one of the wallet that the app made for the same person.
  const wrong = { at: { id }, body: await w.sign(gil.own, toSign) };
  expect(await w.no(gil.own, call.PAYMENT_SIGN, wrong)).toContain('personal_pay.signature_wrong');
  await w.ok(gil.own, call.PAYMENT_SIGN, { at: { id }, body: await w.sign(gil.meta, toSign) });
  await arrives(gil.meta, hal);
  expect([await w.balance(hal), await w.balance(gil.meta)]).toEqual([usd(10), usd(10)]);
  await w.chain.puts(gil.meta.wallet.address, `0xef0100${'ab'.repeat(20)}`);
  expect(await look(gil.own, gil.from)).toMatchObject({ free: null, wallet: { cant: 'contract' } });
  expect(await w.no(gil.own, call.SENDS_CREATE, { body: { id: randomUUID(), from: gil.from, to: 'hal', amount: '1', note: '' } })).toBe(
    '409 personal_pay.wallet_is_contract',
  );
});

// Catches: paying twice, because what was signed goes by itself once the wallet is connected again, or because an old page sends its signature again.
it.each(['disconnected', 'connected anew'])('%s between the signature and sending: it never goes, whatever comes later', async (how) => {
  const name = how === 'disconnected' ? 'eve' : 'eva';
  const [eve, fay] = [await two(name, { made: 30, brought: 30 }), await w.person(`fay_${name}`)];
  const pay = await words(eve, `fay_${name}`, '10');
  await heldUp(
    () => w.ok(eve.own, call.PAYMENT_SIGN, pay),
    () => (how === 'disconnected' ? w.brought.delete(eve.own.id) : connect(eve)),
  );
  expect(await kept(eve, pay.id)).toMatchObject({ state: 'to_sign', heldBack: true, heldFor: 'wallet', can: ['stop'] });
  expect(await w.ok(eve.own, call.OUTCOME_READ, { at: pay.at })).toMatchObject({ answer: 'not_paid' });
  // Paid in another way, and then connected again.
  await w.send(eve.own, { to: `fay_${name}`, amount: '10' });
  await arrives(eve.own, fay);
  connect(eve);
  await w.rounds(4);
  expect(await w.no(eve.own, call.PAYMENT_SIGN, pay)).toBe(GONE);
  expect(await w.no(eve.own, call.PAYMENT_SIGN, { ...pay, body: { ...pay.body, payNow: true } })).toBe(GONE);
  expect(await w.no(eve.own, call.PAYMENT_WORDS, { at: pay.at, body: { from: eve.from } })).toBe(GONE);
  await w.rounds(4);
  expect([await got(eve.meta, fay), await got(eve.own, fay)]).toEqual([[], [usd(10)]]);
});

// Catches: a signature that counts although the wallet was connected anew since the person read what they pay.
it('words read under one connection can’t be signed under the next', async () => {
  const [gus, hal] = [await two('gus', { brought: 30 }), await w.person('hal')];
  const pay = await words(gus, 'hal', '5');
  connect(gus);
  expect(await w.no(gus.own, call.PAYMENT_SIGN, pay)).toBe('409 personal_pay.over');
  w.brought.delete(gus.own.id);
  expect(await w.no(gus.own, call.PAYMENT_SIGN, pay)).toBe('404 personal_pay.not_your_wallet');
  // Read again, it goes, and once.
  connect(gus);
  const { toSign } = await w.ok(gus.own, call.PAYMENT_WORDS, { at: pay.at, body: { from: gus.from } });
  await w.ok(gus.own, call.PAYMENT_SIGN, { at: pay.at, body: await w.sign(gus.meta, toSign) });
  await arrives(gus.meta, hal);
  await w.rounds(3);
  expect(await got(gus.meta, hal)).toEqual([usd(5)]);
});

// Catches: payments that are thrown away, or go unasked, because svc-protocol was away for a moment, and payments of everybody else that wait for it.
it('while nobody can say whether the wallet stands, it waits, and the wallet we made pays on', async () => {
  const [ivy, jon] = [await two('ivy', { made: 30, brought: 30 }), await w.person('jon')];
  const pay = await words(ivy, 'jon', '4');
  await heldUp(
    () => w.ok(ivy.own, call.PAYMENT_SIGN, pay),
    async () => {
      expect(await w.payment(ivy.own, pay.id)).toMatchObject({ state: 'sending', waitsFor: 'service' });
      await w.send(ivy.own, { to: 'jon', amount: '3' });
      await arrives(ivy.own, jon);
      expect(await got(ivy.meta, jon)).toEqual([]);
    },
  );
  await arrives(ivy.meta, jon);
  expect(await w.payment(ivy.own, pay.id)).not.toHaveProperty('heldBack');
});

// Catches: the same request paid by both wallets. The token takes a number once from each of them.
it('one request, two pages with a wallet each: whichever comes first pays, and the other never does', async () => {
  const [kim, lou] = [await two('kim', { made: 30, brought: 30 }), await w.person('lou')];
  const at = await askOf(lou, kim, 'kim', '12');
  const meta = await w.ok(kim.own, call.PAYMENT_WORDS, { at, body: { from: kim.from } });
  const own = await w.ok(kim.own, call.PAYMENT_WORDS, { at, body: {} });
  const [first, second] = [
    { at, body: await w.sign(kim.meta, meta.toSign) },
    { at, body: await w.sign(kim.own, own.toSign) },
  ];
  // The other page read it last, so it is made out to that wallet.
  const all = await Promise.all([w.ask(kim.own, call.PAYMENT_SIGN, first), w.ask(kim.own, call.PAYMENT_SIGN, second)]);
  expect(all.map((one) => one.status).sort()).toEqual([200, 400]);
  await arrives(kim.own, lou);
  expect((await w.ask(kim.own, call.PAYMENT_WORDS, { at, body: { from: kim.from } })).json).toMatchObject({ toSign: [] });
  await w.ask(kim.own, call.PAYMENT_SIGN, first);
  await w.rounds(4);
  expect([await got(kim.own, lou), await got(kim.meta, lou)]).toEqual([[usd(12)], []]);
});

// Catches: a request that was signed in one wallet, turned down, and then paid by another while the first signature is still somewhere.
it('once a request was signed it stays with that wallet, also after a no', async () => {
  const [mia, ned] = [await two('mia', { made: 30, brought: 30 }), await w.person('ned')];
  const at = await askOf(ned, mia, 'mia', '8');
  const { toSign } = await w.ok(mia.own, call.PAYMENT_WORDS, { at, body: { from: mia.from } });
  await w.app.sql`UPDATE payments SET signed_once = true, said_no = 'money.over_day' WHERE id = ${at.id}`;
  expect(await w.no(mia.own, call.PAYMENT_WORDS, { at, body: {} })).toBe('409 personal_pay.other_wallet');
  await w.ok(mia.own, call.PAYMENT_SIGN, { at, body: await w.sign(mia.meta, toSign) });
  await arrives(mia.meta, ned);
  expect(await got(mia.own, ned)).toEqual([]);
});

// Catches: a payment whose answer got lost going out a second time from the other wallet.
it('the answer got lost, and the same form is pressed again with the other wallet open: it is paid once', async () => {
  const [ola, pam] = [await two('ola', { made: 30, brought: 30 }), await w.person('pam')];
  const lost = await w.losingAnswers();
  const pay = await words(ola, 'pam', '6');
  await lost(ola.own, call.PAYMENT_SIGN, pay).catch(() => undefined);
  const again = { body: { id: pay.id, to: 'pam', amount: '6', note: '' } };
  expect(await w.no(ola.own, call.SENDS_CREATE, again)).toBe('409 personal_pay.id_used');
  await arrives(ola.meta, pam);
  await until('it to be told', () => w.ok(ola.own, call.OUTCOME_READ, { at: pay.at }), { good: (now) => now.answer === 'paid' });
  await w.rounds(3);
  expect([await got(ola.meta, pam), await got(ola.own, pam)]).toEqual([[usd(6)], []]);
});

// Catches: a figure that changes with what somebody else did, and a wallet that is asked to connect again and again although it can never pay there.
it('whoever names a wallet that isn’t theirs reads only the network, and one that pays for another account says so', async () => {
  const [wes, xia] = [await two('wes', { brought: 50 }), await w.person('xia', { dollars: 5 })];
  const before = await until('the figure', () => look(xia, wes.from), { good: (now) => now.free === '50' });
  expect(before).toMatchObject({ free: '50', wallet: { cant: 'not_connected' } });
  const yan = await w.person('yan');
  await w.ok(wes.own, call.PAYMENT_SIGN, await words(wes, 'yan', '10'));
  await arrives(wes.meta, yan);
  await until('the figure to follow', () => look(xia, wes.from), { good: (now) => now.free === '40' });
  const after = await look(xia, wes.from);
  expect([after.wallet, after.held, after.day]).toEqual([before.wallet, before.held, before.day]);

  // The same MetaMask, now shown to be theirs by a second account.
  connect({ own: xia, from: wes.from });
  expect(await look(xia, wes.from)).toMatchObject({ free: null, wallet: { cant: 'other_account' } });
  const body = { id: randomUUID(), from: wes.from, to: 'yan', amount: '1', note: '' };
  expect(await w.no(xia, call.SENDS_CREATE, { body })).toBe('409 personal_pay.other_account');
  expect((await w.ok(xia, call.OVERVIEW_READ)).free).toBe('5');
});

// Catches: a limit for the day that each wallet gets for itself, and a freeze that holds only the wallet we made.
it('the day is counted once over both wallets, and a freeze holds both', async () => {
  const [quin, ray] = [await two('quin', { made: 900, brought: 900 }), await w.person('ray')];
  const day = await fetch(`${money.url}/v1/day`, {
    method: 'POST',
    headers: { ...w.door.says(quin.own.key), 'content-type': 'application/json' },
    body: JSON.stringify({ day: '1000' }),
  });
  expect(day.status).toBe(200);
  await w.ok(quin.own, call.PAYMENT_SIGN, await words(quin, 'ray', '600'));
  await arrives(quin.meta, ray);
  const id = randomUUID();
  const { toSign } = await w.ok(quin.own, call.SENDS_CREATE, { body: { id, to: 'ray', amount: '600', note: '' } });
  expect(await w.no(quin.own, call.PAYMENT_SIGN, { at: { id }, body: await w.sign(quin.own, toSign) })).toBe('409 personal_pay.over_day');
  const small = await words(quin, 'ray', '1');
  w.frozen.add(quin.own.id);
  expect(await w.no(quin.own, call.PAYMENT_SIGN, small)).toBe('409 personal_pay.frozen');
  w.frozen.clear();
  await w.rounds(3);
  expect([await got(quin.meta, ray), await got(quin.own, ray)]).toEqual([[usd(600)], []]);
});

function shopOffer(who: Human) {
  return {
    userId: who.id,
    way: 'shop' as const,
    payee: 'Warung Ibu Sari',
    title: 'Rp 45.000',
    partner: partner.address,
    amount: '2.47',
    ours: '0.04',
    agreed: '{"rupiah":"45000"}',
  };
}
// Catches: dollars of a shop that couldn't make it coming back to another wallet than the one that paid.
it('a shop is paid from MetaMask, and when it isn’t made the dollars come back there', async () => {
  const sam = await two('sam', { made: 30, brought: 30 });
  const id = randomUUID();
  await bank.offer({ id, ...shopOffer(sam.own) });
  const at = { id };
  // Looked at with the other wallet first. Savings pay nothing beside a wallet they brought.
  await w.ok(sam.own, call.SPEND_WORDS, { at });
  expect(await w.no(sam.own, call.SPEND_WORDS, { at, body: { from: sam.from, fromSavings: '1' } })).toBe('503 personal_pay.spends_unset');
  const { toSign } = await w.ok(sam.own, call.SPEND_WORDS, { at, body: { from: sam.from } });
  const signature = (await w.sign(sam.meta, toSign)).signatures[0]?.signature ?? '';
  await w.ok(sam.own, call.SPEND_SIGN, { at, body: { signature } });
  const state = (good: call.Spend['state']) =>
    until(`it to be ${good}`, () => bank.seen({ id }), { good: (now) => now.spend.state === good });
  const held = await state('held');
  expect([await w.balance(sam.meta), await w.balance(sam.own)]).toEqual([usd(27.53), usd(30)]);
  const place = { chainId: w.app.network.at.chainId, pay: w.app.network.pay };
  await bank.said({ id, said: 'not_made', signature: await signWith(partner, notPaidTypedData(place, hexOf(held.payment ?? ''))) });
  await state('returned');
  expect([await w.balance(sam.meta), await w.balance(sam.own)]).toEqual([usd(30), usd(30)]);
});

// Catches: the same for a shop, where the next look could make a second payment of the same bill.
it('a shop signed before the wallet was disconnected is never paid, and says why', async () => {
  const tom = await two('tom', { made: 30, brought: 30 });
  const id = randomUUID();
  await bank.offer({ id, ...shopOffer(tom.own) });
  const { toSign } = await w.ok(tom.own, call.SPEND_WORDS, { at: { id }, body: { from: tom.from } });
  const press = { at: { id }, body: { signature: (await w.sign(tom.meta, toSign)).signatures[0]?.signature ?? '' } };
  await heldUp(
    () => w.ok(tom.own, call.SPEND_SIGN, press),
    () => w.brought.delete(tom.own.id),
  );
  const over = await until('it to be over', () => w.ok(tom.own, call.SPEND_READ, { at: { id } }), { good: (s) => s.state === 'missed' });
  expect(over.no?.words).toContain('disconnected');
  connect(tom);
  expect(await w.no(tom.own, call.SPEND_SIGN, press)).toBe('409 personal_pay.over');
  await w.rounds(4);
  expect([await w.balance(tom.meta), await w.balance(tom.own)]).toEqual([usd(30), usd(30)]);
});

// Catches: the service dying after it wrote a payment down as handed in and before it was: it would go by itself under the next connection, days later.
it('written down and never sent, then connected anew: it isn’t sent any more', async () => {
  const [una, val] = [await two('una', { made: 30, brought: 30 }), await w.person('val')];
  const pay = await words(una, 'val', '9');
  await heldUp(
    () => w.ok(una.own, call.PAYMENT_SIGN, pay),
    async () => {
      await w.app.sql`UPDATE payments SET sent_tx = ${`0x${'ab'.repeat(32)}`} WHERE given = ${pay.id}`;
      connect(una);
    },
  );
  await w.rounds(4);
  // Whether it left nobody can tell for certain, so it isn't called unpaid before its time is over.
  expect(await w.payment(una.own, pay.id)).toMatchObject({ state: 'sending', waitsFor: 'service', can: ['stop'] });
  expect(await got(una.meta, val)).toEqual([]);
});

const ownDay = async (who: Human, most: string) => {
  const headers = { ...w.door.says(who.key), 'content-type': 'application/json' };
  const said = await fetch(`${money.url}/v1/day`, { method: 'POST', headers, body: JSON.stringify({ day: most }) });
  expect(said.status).toBe(200);
};
/** Signed in the wallet they brought, and kept back. `handIn`: somebody still has that signature and hands it in without us. */
const dropped = async (its: Two, to: string, amount: string) => {
  const pay = await words(its, to, amount);
  await heldUp(
    () => w.ok(its.own, call.PAYMENT_SIGN, pay),
    () => connect(its),
  );
  await kept(its, pay.id);
  const [row] = await w.app.sql<PaymentRow[]>`SELECT * FROM payments WHERE given = ${pay.id}`;
  const signature = pay.body.signatures[0]?.signature;
  if (!row || !signature) throw new Error('nothing was signed');
  return { id: pay.id, handIn: () => w.chain.stranger(w.app.network.at.token, w.app.network.payCall(termsOf(row), hexOf(signature))) };
};
/** The same amount out of the wallet we made, ready to press. */
const pressOwn = async ({ own }: Two, to: string, amount: string) => {
  const id = randomUUID();
  const { toSign } = await w.ok(own, call.SENDS_CREATE, { body: { id, to, amount, note: '' } });
  const press = { at: { id }, body: await w.sign(own, toSign) };
  return async () => {
    const { status, json } = await w.ask(own, call.PAYMENT_SIGN, press);
    return status === 200 ? 'goes' : (JSON.stringify(json).match(/"code":"([^"]+)"/)?.[1] ?? String(status));
  };
};
const OVER = 'personal_pay.over_day';

// Catches: more than the day's limit, by signing, having it dropped, paying again and handing in the first signature after all.
it('what was kept back counts as long as a copy of its signature can go, and the copy takes no more than the day', async () => {
  const [wim, xan] = [await two('wim', { made: 900, brought: 900 }), await w.person('xan')];
  await ownDay(wim.own, '1000');
  const first = await dropped(wim, 'xan', '600');
  expect(await (await pressOwn(wim, 'xan', '600'))()).toBe(OVER);
  // Also after a power cut.
  await money.kill();
  await money.start();
  await until('svc-money to be heard again', () => w.app.promises?.told, { good: (is) => is === true });
  expect(await (await pressOwn(wim, 'xan', '600'))()).toBe(OVER);
  const rest = await Promise.all(['400', '400'].map((amount) => pressOwn(wim, 'xan', amount)));
  expect((await Promise.all(rest.map((press) => press()))).sort()).toEqual(['goes', OVER]);
  await arrives(wim.own, xan);
  await first.handIn();
  await w.chain.finish();
  await w.rounds(3);
  expect(await (await pressOwn(wim, 'xan', '1'))()).toBe(OVER);
  expect([await got(wim.meta, xan), await got(wim.own, xan)]).toEqual([[usd(600)], [usd(400)]]);
});

// Catches: room that never comes back after a payment that was never sent, that comes back while it can still go, or that comes back twice.
it('once its time is over in a final block its amount is free again, and only once', async () => {
  const [yul, zoe] = [await two('yul', { made: 900, brought: 900 }), await w.person('zoe')];
  await ownDay(yul.own, '1000');
  const first = await dropped(yul, 'zoe', '600');
  await w.wait(3_700n);
  await w.rounds(3);
  // Over in the newest block, which can still be taken back.
  expect(await (await pressOwn(yul, 'zoe', '600'))()).toBe(OVER);
  await money.kill();
  await w.chain.finish();
  await money.start();
  await until('svc-money to be heard again', () => w.app.promises?.told, { good: (is) => is === true });
  await until('it to be over', () => w.payment(yul.own, first.id), { good: (p) => p.final });
  const used = () => money.people.purse({ userId: yul.own.id, wallet: yul.own.wallet.address.toLowerCase() });
  await until('its amount to be free', used, { good: ({ day }) => day.left === '1000' });
  const both = await Promise.all([1, 2].map(() => pressOwn(yul, 'zoe', '600')));
  // Each of them alone fits. Together they don't, however the first one ended.
  expect((await Promise.all(both.map((press) => press()))).sort()).toEqual(['goes', expect.stringMatching(/over_day|not_enough/)]);
  await arrives(yul.own, zoe);
  await expect(first.handIn()).rejects.toThrow();
  expect([await got(yul.meta, zoe), await got(yul.own, zoe)]).toEqual([[], [usd(600)]]);
});
