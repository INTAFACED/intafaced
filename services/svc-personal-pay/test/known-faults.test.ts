import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import { hexOf } from '@intafaced/feature-kit';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { TOKEN_ABI } from '../src/network.js';
import { USD } from './support/chain.js';
import { until, usd, World } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

const weekly = (to: string) => ({ id: randomUUID(), to, amount: '10', note: 'Rent', every: 'week', times: 2 });
const DAY = 86_400n;

it('a stopped repeat stays stopped when the network takes back the block of a payment that had arrived', async () => {
  const [ada, ben] = [await w.person('ada', { dollars: 30 }), await w.person('ben')];
  // What she has is older than anything the network takes back here.
  await w.chain.mine(6);
  const body = weekly('ben');
  const { toSign } = await w.ok(ada, call.REPEATS_CREATE, { body });
  const { signatures } = await w.sign(ada, toSign);
  await w.ok(ada, call.REPEAT_SIGN, { at: { id: body.id }, body: { signatures } });
  const arrived = await until('the first payment to arrive', () => w.repeat(ada, body.id), {
    good: (r) => r.payments[0]?.payment.state === 'arrived',
  });
  expect(arrived.payments[0]?.payment.final).toBe(false);

  // Whoever stops it has to sign for the payment that arrived too, or nothing keeps it from being taken again.
  const words = await w.ok(ada, call.REPEAT_STOP_WORDS, { at: { id: body.id } });
  expect(words.toSign.map((s) => s.id)).toEqual(arrived.payments.map((p) => p.payment.id));
  const all = await w.sign(ada, words.toSign);
  expect(await w.no(ada, call.REPEAT_STOP, { at: { id: body.id }, body: { signatures: all.signatures.slice(1) } })).toBe(
    '400 personal_pay.signatures_missing',
  );
  const stopped = await w.ok(ada, call.REPEAT_STOP, { at: { id: body.id }, body: all });
  expect(stopped).toMatchObject({ state: 'stopping', final: false });

  // The network takes everything back. Nobody sends the first payment again but we stop it, on the new blocks.
  const first = await w.chain.read.getTransactionReceipt({ hash: hexOf(arrived.payments[0]?.payment.transaction?.hash ?? '') });
  await w.chain.replace(Number((await w.chain.read.getBlockNumber()) - first.blockNumber) + 1);
  expect(await w.balance(ada)).toBe(usd(30));
  const m = toSign[0]?.typedData.message ?? {};
  const nonce = hexOf(m.nonce ?? '');
  const used = () =>
    w.chain.read.readContract({ address: USD, abi: TOKEN_ABI, functionName: 'authorizationState', args: [ada.wallet.address, nonce] });
  await until('the first payment to be stopped on the new blocks', used, { good: Boolean });
  // Once more, now with the block that stopped it. We still have what she signed, and send it again.
  const both = () =>
    until('both to be stopped in a block', () => w.repeat(ada, body.id), {
      good: (r) => r.payments.every((p) => p.payment.transaction !== null),
    });
  await both();
  await w.chain.replace(4);
  expect(await used()).toBe(false);
  await until('it to be stopped again', used, { good: Boolean });
  await w.rounds();
  await both();

  // Somebody who kept both signatures gets nothing with them, now or when the time of the second one comes.
  const { network } = w.app;
  const taken = async (i: number) => {
    const t = toSign[i]?.typedData.message ?? {};
    const terms = {
      from: ada.wallet.address,
      to: ben.wallet.address,
      units: usd(10),
      validAfter: BigInt(t.validAfter ?? 0),
      validBefore: BigInt(t.validBefore ?? 0),
      nonce: hexOf(t.nonce ?? ''),
    };
    await w.chain.stranger(USD, network.payCall(terms, hexOf(signatures[i]?.signature ?? '')));
  };
  await expect(taken(0)).rejects.toThrow();
  await w.chain.finish();
  await w.until('the repeat to be stopped for good', () => w.repeat(ada, body.id), 'stopped');
  await w.wait(8n * DAY);
  await expect(taken(1)).rejects.toThrow();
  expect([await w.balance(ada), await w.balance(ben)]).toEqual([usd(30), 0n]);
});

it('says "not certain yet" for as long as the network can still change its mind, and never calls a payment stopped that is taken after all', async () => {
  const [cleo, dan] = [await w.person('cleo', { dollars: 30 }), await w.person('dan')];
  const body = weekly('dan');
  const { toSign } = await w.ok(cleo, call.REPEATS_CREATE, { body });
  await w.ok(cleo, call.REPEAT_SIGN, { at: { id: body.id }, body: await w.sign(cleo, toSign) });
  await until('the first payment to arrive', () => w.repeat(cleo, body.id), { good: (r) => r.payments[0]?.payment.state === 'arrived' });
  const words = await w.ok(cleo, call.REPEAT_STOP_WORDS, { at: { id: body.id } });
  await w.ok(cleo, call.REPEAT_STOP, { at: { id: body.id }, body: await w.sign(cleo, words.toSign) });
  await until('the second one to be stopped in a block', () => w.repeat(cleo, body.id), {
    good: (r) => r.payments[1]?.payment.transaction !== null,
  });
  await w.rounds(3);
  expect(await w.repeat(cleo, body.id)).toMatchObject({
    state: 'stopping',
    final: false,
    payments: [{ payment: { state: 'arrived', final: false } }, { payment: { state: 'stopping', final: false } }],
  });
  await w.chain.finish();
  expect(await w.until('the repeat to be over', () => w.repeat(cleo, body.id), 'stopped')).toMatchObject({
    final: true,
    payments: [{ payment: { state: 'paid', final: true } }, { payment: { state: 'stopped', final: true } }],
  });
  expect([await w.balance(cleo), await w.balance(dan)]).toEqual([usd(20), usd(10)]);
});

it('a name that belongs to somebody else now is shown before it is paid, and what was promised stays with the person', async () => {
  const [eve, fay] = [await w.person('eve', { dollars: 100 }), await w.person('fay', { dollars: 100 })];
  await w.send(eve, { to: '@Fay', amount: '1' });
  const body = { ...weekly('fay'), every: 'day' };
  const { toSign } = await w.ok(eve, call.REPEATS_CREATE, { body });
  await w.ok(eve, call.REPEAT_SIGN, { at: { id: body.id }, body: await w.sign(eve, toSign) });
  const ask = randomUUID();
  await w.ok(eve, call.ASKS_CREATE, { body: { id: ask, of: 'fay', amount: '7', note: '', payWithinDays: 7 } });

  w.rename(fay, 'fay_two');
  const mallory = await w.person('fay');
  const look = () => w.ok(eve, call.PEOPLE_LOOKUP, { at: { handle: 'fay' } });
  const seen = await look();
  expect(seen).toMatchObject({ found: true, changed: { what: 'other_person', typed: 'fay' }, paidBefore: false });
  const send = { id: randomUUID(), to: 'fay', amount: '5', note: '' };
  expect(await w.no(eve, call.SENDS_CREATE, { body: send })).toBe('409 personal_pay.name_changed');
  expect(await w.no(eve, call.REPEATS_CREATE, { body: weekly('FAY') })).toBe('409 personal_pay.name_changed');

  // The rest of the repeat and the open request are still between Eve and the one she knows.
  await until('the first payment to arrive', () => w.repeat(eve, body.id), { good: (r) => r.payments[0]?.payment.state === 'arrived' });
  await w.wait(DAY + 5n);
  await until('the second payment to arrive', () => w.repeat(eve, body.id), { good: (r) => r.payments[1]?.payment.state === 'arrived' });
  await w.ok(fay, call.OVERVIEW_READ);
  expect((await w.payment(eve, ask)).from).toMatchObject({ handle: 'fay_two', handleThen: 'fay' });
  expect(await w.no(mallory, call.PAYMENT_READ, { at: { id: ask } })).toBe('404 personal_pay.not_found');
  expect([await w.balance(mallory), await w.balance(fay)]).toEqual([0n, usd(121)]);

  // Whoever looked at it and goes on can.
  await w.send(eve, { to: 'fay', amount: '5', sawChange: seen.found ? (seen.changed?.sawChange ?? '') : '' });
  expect(await look()).toMatchObject({ found: true, changed: null, paidBefore: true });
});

// Catches: money to whoever has a friend's old name now, because they asked for it instead of being paid by name.
it('a request from somebody who has a name of another person now needs the same look, and nobody is learned before it', async () => {
  const [lea, tom] = [await w.person('lea', { dollars: 100 }), await w.person('tom')];
  await w.send(lea, { to: 'tom', amount: '1' });
  const early = await w.person('early');
  const asks = async (who: typeof early) => {
    const id = randomUUID();
    await w.ok(who, call.ASKS_CREATE, { body: { id, of: 'lea', amount: '15', note: 'Dinner', payWithinDays: 7 } });
    return id;
  };
  const before = await asks(early);
  // Asked for before anything changed, and its words are out already.
  const words = await w.ok(lea, call.PAYMENT_WORDS, { at: { id: before } });
  w.rename(tom, 'tom_two');
  await w.ok(tom, call.OVERVIEW_READ);
  w.rename(early, 'tom');
  await w.ok(lea, call.PEOPLE_LOOKUP, { at: { handle: 'tom' } });
  const bill = randomUUID();
  await w.ok(early, call.BILLS_CREATE, {
    body: { id: bill, title: 'Dinner', total: '20', includeMe: true, shares: [{ of: 'lea' }], payWithinDays: 7 },
  });
  const share = (await w.ok(lea, call.OVERVIEW_READ)).toAnswer.find((p) => p.bill?.id === bill)?.id ?? '';
  const known = () => w.app.sql<{ person: string }[]>`SELECT person FROM known_names WHERE payer = ${lea.id} AND name = 'tom'`;
  for (const id of [before, await asks(early), share])
    expect(await w.no(lea, call.PAYMENT_WORDS, { at: { id } })).toBe('409 personal_pay.name_changed');
  expect(await w.no(lea, call.PAYMENT_SIGN, { at: { id: before }, body: await w.sign(lea, words.toSign) })).toBe(
    '409 personal_pay.name_changed',
  );
  expect((await known()).map((k) => k.person)).toEqual([tom.id]);
  expect(await w.balance(early)).toBe(0n);

  // Whoever saw it and goes on can, and only for this one: the next is asked about until that one was signed.
  const { changed } = await w.payment(lea, share);
  expect(changed).toMatchObject({ what: 'other_person', typed: 'tom' });
  expect((await w.payment(early, share)).changed).toBeNull();
  const sawChange = changed?.sawChange ?? '';
  const { toSign } = await w.ok(lea, call.PAYMENT_WORDS, { at: { id: share }, body: { sawChange } });
  expect(await w.no(lea, call.SENDS_CREATE, { body: { id: randomUUID(), to: 'tom', amount: '1', note: '' } })).toBe(
    '409 personal_pay.name_changed',
  );
  await w.ok(lea, call.PAYMENT_SIGN, { at: { id: share }, body: await w.sign(lea, toSign) });
  await until('the share to arrive', () => w.balance(early), { good: (x) => x === usd(10) });
  expect((await known()).map((k) => k.person)).toEqual([early.id]);
  expect(await w.balance(tom)).toBe(usd(1));
});

it('somebody who only has a new name is still found under the old one, and it is said', async () => {
  const [gil, hana] = [await w.person('gil', { dollars: 20 }), await w.person('hana')];
  await w.send(gil, { to: 'hana', amount: '1' });
  w.rename(hana, 'hana_new');
  // Until she has been here under it we don't know it, and then nobody is paid rather than somebody else.
  expect(await w.no(gil, call.SENDS_CREATE, { body: { id: randomUUID(), to: 'hana', amount: '1', note: '' } })).toBe(
    '404 personal_pay.nobody',
  );
  await w.app.sql`UPDATE people SET handle = 'hana_new' WHERE user_id = ${hana.id}`;
  const seen = await w.ok(gil, call.PEOPLE_LOOKUP, { at: { handle: 'hana' } });
  expect(seen).toMatchObject({ found: true, person: { handle: 'hana_new' }, changed: { what: 'renamed' } });
  expect(await w.no(gil, call.SENDS_CREATE, { body: { id: randomUUID(), to: 'hana', amount: '1', note: '' } })).toBe(
    '409 personal_pay.name_changed',
  );
  // Whoever never paid her learns nothing by the old name.
  const ivo = await w.person('ivo');
  expect(await w.ok(ivo, call.PEOPLE_LOOKUP, { at: { handle: 'hana' } })).toEqual({ found: false });
});
