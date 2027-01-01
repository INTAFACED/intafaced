import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import { hexOf } from '@intafaced/feature-kit';
import { LINK_VAULT_ABI, openCall } from '@intafaced/personal-pay-vault';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { TOKEN_ABI } from '../src/network.js';
import { USD } from './support/chain.js';
import { signWith, until, usd, World } from './support/world.js';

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

// Catches: money that somebody has taken back put into the link once more, after the network replaced the block it had gone in with.
it('a link that was taken back is never filled again, by us or anybody else, whatever the network takes back', async () => {
  const [jan, kai] = [await w.person('jan', { dollars: 60 }), await w.person('kai')];
  await w.chain.mine(6);
  const key = privateKeyToAccount(generatePrivateKey());
  const body = { id: randomUUID(), claimKey: key.address, amount: '20', note: '', openForDays: 7 };
  const { link, toSign } = await w.ok(jan, call.LINKS_CREATE, { body });
  const at = { code: link.code };
  const { signatures } = await w.sign(jan, toSign);
  await w.ok(jan, call.LINK_SIGN, { at, body: { signatures } });
  const open = await w.until('the link to be open', () => w.link(jan, link.code), 'open');
  const { claim } = await w.ok(kai, call.LINK_READ, { at });
  if (claim === null) throw new Error('it can’t be collected');
  const wentIn = await w.chain.read.getTransactionReceipt({ hash: hexOf(open.transaction?.hash ?? '') });

  const words = await w.ok(jan, call.LINK_BACK_WORDS, { at });
  const back = await w.sign(jan, words.toSign);
  await w.chain.automine(false);
  expect(await w.no(jan, call.LINK_TAKE_BACK, { at, body: { signatures: back.signatures.slice(0, 1) } })).toBe(
    '400 personal_pay.signatures_missing',
  );
  await w.ok(jan, call.LINK_TAKE_BACK, { at, body: back });
  // The network takes back everything from the block it went in with, and what was waiting to go into one.
  await w.chain.replace(Number((await w.chain.read.getBlockNumber()) - wentIn.blockNumber) + 1);
  expect(await w.balance(jan)).toBe(usd(60));
  await w.chain.automine(true);
  const { network } = w.app;
  const opened = () =>
    w.chain.read.getContractEvents({
      address: network.vault,
      abi: LINK_VAULT_ABI,
      eventName: 'Opened',
      args: { sender: jan.wallet.address },
      fromBlock: 0n,
    });
  const used = () =>
    w.chain.read.readContract({
      address: USD,
      abi: TOKEN_ABI,
      functionName: 'authorizationState',
      args: [jan.wallet.address, hexOf(claim.message.link ?? '')],
    });
  await until('its number to be taken away on the new blocks', used, { good: Boolean });
  expect(await opened()).toEqual([]);
  // Once more, with the block that took it away.
  await until('the service to have seen it', () => w.link(jan, link.code), { good: (l) => l.arrived && l.goes === 'back' && !l.final });
  await w.chain.replace(2);
  await until('it to be taken away again', used, { good: Boolean });

  // Whoever kept her first signature and has the link gets nothing with them.
  const m = toSign[0]?.typedData.message ?? {};
  const terms = {
    sender: jan.wallet.address,
    claimKey: key.address,
    amount: usd(20),
    expiresAt: BigInt(Date.parse(link.openUntil) / 1000),
  };
  await expect(
    w.chain.stranger(network.vault, openCall(terms, BigInt(m.validBefore ?? 0), hexOf(signatures[0]?.signature ?? ''))),
  ).rejects.toThrow();
  expect(await w.no(kai, call.LINK_COLLECT, { at, body: { signature: await signWith(key, claim) } })).toBe(
    '409 personal_pay.link_not_open',
  );
  await w.chain.finish();
  expect(await w.until('it to be back for good', () => w.link(jan, link.code), 'returned')).toMatchObject({ final: true });
  expect(await w.ok(jan, call.OUTCOME_READ, { at: { id: link.id } })).toMatchObject({ answer: 'not_paid', final: true });
  expect(await opened()).toEqual([]);
  expect([await w.balance(jan), await w.balance(kai)]).toEqual([usd(60), 0n]);
});

it('a link that is still on its way in can be taken back too', async () => {
  const lia = await w.person('lia', { dollars: 20 });
  const key = privateKeyToAccount(generatePrivateKey());
  const { link, toSign } = await w.ok(lia, call.LINKS_CREATE, {
    body: { id: randomUUID(), claimKey: key.address, amount: '20', note: '', openForDays: 7 },
  });
  const at = { code: link.code };
  expect(await w.no(lia, call.LINK_BACK_WORDS, { at })).toBe('409 personal_pay.link_not_open');
  await w.chain.automine(false);
  expect(await w.ok(lia, call.LINK_SIGN, { at, body: await w.sign(lia, toSign) })).toMatchObject({ state: 'sending', can: ['take_back'] });
  const words = await w.ok(lia, call.LINK_BACK_WORDS, { at });
  expect(await w.ok(lia, call.LINK_TAKE_BACK, { at, body: await w.sign(lia, words.toSign) })).toMatchObject({ goes: 'back', can: [] });
  expect((await w.ok(lia, call.OUTCOME_READ, { at: { id: link.id } })).answer).toBe('not_certain_yet');
  await w.chain.automine(true);
  await w.chain.mine(1);
  // Whichever of the two the network takes first, she has it back in the end.
  await until('it to be back', () => w.link(lia, link.code), { good: (l) => l.arrived && l.goes === 'back' });
  await w.chain.finish();
  await w.until('it to be back for good', () => w.link(lia, link.code), 'returned');
  expect(await w.balance(lia)).toBe(usd(20));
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
  // Also before she has been here under it: her account says it itself, and nobody is paid before the new name was seen.
  expect(await w.no(gil, call.SENDS_CREATE, { body: { id: randomUUID(), to: 'hana', amount: '1', note: '' } })).toBe(
    '409 personal_pay.name_changed',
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

// Catches: a request, with what it says, for whoever has a friend's old name now. What was asked before stays with the person it was for.
it('what was asked for stays with the person, and nobody else gets a new one before the change was seen', async () => {
  const [ada, ben, cem] = [await w.person('ada'), await w.person('ben', { dollars: 50 }), await w.person('cem')];
  const ask = (of: string, note: string) => ({ id: randomUUID(), of, amount: '7', note, payWithinDays: 7 });
  const bill = (...shares: { of: string; sawChange?: string }[]) => ({
    id: randomUUID(),
    title: 'Ours alone',
    total: '30',
    includeMe: true,
    shares,
    payWithinDays: 7,
  });
  const [mine, ours] = [ask('ben', 'From Ada'), bill({ of: 'ben' }, { of: 'cem' })];
  await w.ok(ada, call.ASKS_CREATE, { body: mine });
  await w.ok(ada, call.BILLS_CREATE, { body: ours });
  const share = (await w.ok(ada, call.BILL_READ, { at: { id: ours.id } })).shares[0]?.id ?? '';
  // Ben has only paid Cem so far, and Cem has it. Cem never paid or asked him.
  const paid = await w.send(ben, { to: 'cem', amount: '1' });
  await w.until('Cem to have it', () => w.payment(ben, paid), 'arrived');

  w.rename(ben, 'ben_two');
  const mallory = await w.person('ben', { dollars: 50 });
  await w.ok(mallory, call.OVERVIEW_READ);
  const sees = async () => {
    const { toAnswer, asked, sent, received } = await w.ok(mallory, call.OVERVIEW_READ);
    return [...toAnswer, ...asked, ...sent, ...received].map((p) => p.note);
  };
  expect(await sees()).toEqual([]);
  const row = (await w.app.sql<{ id: string }[]>`SELECT id FROM payments WHERE given = ${mine.id}`)[0]?.id ?? '';
  for (const id of [mine.id, row, share])
    for (const what of [call.PAYMENT_READ, call.PAYMENT_WORDS, call.PAYMENT_REMIND, call.PAYMENT_WITHDRAW])
      expect(await w.no(mallory, what, { at: { id } })).toBe('404 personal_pay.not_found');
  // Whoever asked reads that nobody they know has this name now.
  for (const id of [mine.id, share]) expect((await w.payment(ada, id)).from).toEqual({ handle: null, handleThen: 'ben', me: false });

  // A new one under the same name is for somebody else. Nothing of it is written down until that was seen.
  expect(await w.no(ada, call.ASKS_CREATE, { body: ask('BEN', 'From Ada') })).toBe('409 personal_pay.name_changed');
  expect(await w.no(ada, call.BILLS_CREATE, { body: bill({ of: 'cem' }, { of: 'ben' }) })).toBe('409 personal_pay.name_changed');
  // Also for whoever was only ever paid by the one they knew, and also once the new one has written to them first.
  await w.ok(mallory, call.ASKS_CREATE, { body: ask('cem', 'From the new one') });
  await w.ok(mallory, call.ASKS_CREATE, { body: ask('ada', 'From the new one') });
  for (const one of [ada, cem])
    expect(await w.no(one, call.ASKS_CREATE, { body: ask('ben', 'From somebody') })).toBe('409 personal_pay.name_changed');
  expect(await w.no(ada, call.SENDS_CREATE, { body: { id: randomUUID(), to: 'ben', amount: '1', note: '' } })).toMatch(/^409 /);
  expect(await sees()).toEqual(['From the new one', 'From the new one']);

  // Whoever saw it can, for a bill too, and isn't asked about the same person again.
  const seen = await w.ok(ada, call.PEOPLE_LOOKUP, { at: { handle: 'ben' } });
  expect(seen).toMatchObject({ found: true, changed: { what: 'other_person', typed: 'ben' } });
  const sawChange = seen.found ? (seen.changed?.sawChange ?? '') : '';
  const theirs = bill({ of: 'cem' }, { of: 'ben', sawChange });
  await w.ok(ada, call.BILLS_CREATE, { body: theirs });
  await w.ok(ada, call.BILLS_CREATE, { body: theirs });
  await w.ok(ada, call.ASKS_CREATE, { body: ask('ben', 'From Ada') });
  expect(await sees()).toHaveLength(4);

  // What was asked before is still for the one it was for: reminded, shown and paid.
  await w.app.sql`UPDATE payments SET created_at = now() - interval '25 hours' WHERE id = ${row}`;
  await w.ok(ada, call.PAYMENT_REMIND, { at: { id: mine.id } });
  expect((await w.ok(ben, call.OVERVIEW_READ)).toAnswer.map((p) => p.id).sort()).toEqual([row, share].sort());
  expect((await w.payment(ada, mine.id)).from).toMatchObject({ handle: 'ben_two', handleThen: 'ben' });
  const { toSign } = await w.ok(ben, call.PAYMENT_WORDS, { at: { id: row } });
  await w.ok(ben, call.PAYMENT_SIGN, { at: { id: row }, body: await w.sign(ben, toSign) });
  await until('it to arrive', () => w.balance(ada), { good: (x) => x === usd(7) });
  expect(await w.balance(mallory)).toBe(usd(50));
});

// The other side of it: nothing is in the way of somebody who only has a new name.
it('somebody who only changed their own name is asked as before', async () => {
  const [ida, jan] = [await w.person('ida'), await w.person('jan')];
  const ask = (of: string) => ({ body: { id: randomUUID(), of, amount: '3', note: 'Tea', payWithinDays: 7 } });
  await w.ok(ida, call.ASKS_CREATE, ask('jan'));
  w.rename(jan, 'jan_two');
  await w.ok(jan, call.OVERVIEW_READ);
  expect(await w.ok(ida, call.PEOPLE_LOOKUP, { at: { handle: 'jan_two' } })).toMatchObject({ found: true, changed: null });
  await w.ok(ida, call.ASKS_CREATE, ask('jan_two'));
  expect(await w.no(ida, call.ASKS_CREATE, ask('jan'))).toBe('404 personal_pay.nobody');
  const { toAnswer } = await w.ok(jan, call.OVERVIEW_READ);
  expect(toAnswer).toHaveLength(2);
});
