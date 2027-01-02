import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import type { Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** Somebody froze their account: nothing of theirs goes out, whichever service of ours would send it, and what fell due meanwhile only with a new yes. */
let w: World;
let other: Awaited<ReturnType<World['another']>>;
beforeAll(async () => {
  w = await World.create(2);
  w.env.DATABASE_POOL_MAX = '2';
  await w.start();
  other = await w.another();
});
afterAll(async () => {
  await other?.running.close();
  await w?.stop();
});
afterEach(async () => {
  w.frozen.clear();
  w.thawed.clear();
  [w.freezeSilent, w.freezeAsked] = [false, null];
  await w.chain.automine(true);
});

const DAY = 86_400n;
/** From the answer number `nth` on that this service gets about somebody. */
const after = (nth: number, who: Human, then: () => unknown) => {
  let asked = 0;
  w.freezeAsked = (id) => void (id === who.id && ++asked === nth && then());
};
/**
 * They sign, and nobody answers us until that is done. So from there on only whoever sends it asks: once before it is made ready, and a second time as the
 * last thing before it goes. `act` runs after that answer was given and before it is heard.
 */
const askedToSend = async (who: Human, sign: () => Promise<unknown>, { nth, act }: { nth: 1 | 2; act: () => unknown }) => {
  w.freezeAsked = (id) => void (id === who.id && (w.freezeSilent = true));
  await sign();
  let asked = 0;
  const heard = new Promise<void>((done) => {
    w.freezeAsked = async (id) => {
      if (id !== who.id || ++asked !== nth) return;
      w.freezeAsked = null;
      await act();
      done();
    };
  });
  w.freezeSilent = false;
  await heard;
};
const words = async (from: Human, to: string, amount: string) => {
  const id = randomUUID();
  const { toSign } = await w.ok(from, call.SENDS_CREATE, { body: { id, to, amount, note: '' } });
  return { id, at: { id }, body: await w.sign(from, toSign) };
};
const newLink = async (from: Human, amount: string) => {
  const key = privateKeyToAccount(generatePrivateKey());
  const made = await w.ok(from, call.LINKS_CREATE, { body: { id: randomUUID(), claimKey: key.address, amount, note: '', openForDays: 7 } });
  return { key, code: made.link.code, at: { code: made.link.code }, body: await w.sign(from, made.toSign) };
};
const daily = async (from: Human, to: string, amount: string, times: number) => {
  const id = randomUUID();
  const { toSign } = await w.ok(from, call.REPEATS_CREATE, { body: { id, to, amount, note: '', every: 'day', times } });
  await w.ok(from, call.REPEAT_SIGN, { at: { id }, body: await w.sign(from, toSign) });
  return id;
};
const claimOf = async (who: Human, { code, key }: Awaited<ReturnType<typeof newLink>>) => {
  const { claim } = await w.ok(who, call.LINK_READ, { at: { code } });
  if (claim === null) throw new Error('it can’t be collected');
  return { at: { code }, body: { signature: await signWith(key, claim) } };
};
const got = (from: Human, to: Human) => w.chain.transfers(from.wallet.address, to.wallet.address);
/** Both have looked again more than once, and either could have sent it. */
const both = async () => {
  await w.rounds(4);
  const { app } = other.running;
  for (let i = 0; i < 4; i++) {
    const before = app.sawAt;
    await until('a round of the other one', () => app.sawAt, { good: (at) => at > before, everyMs: 5 });
  }
};
const kept = (id: string, who: Human) => until('it to be kept back', () => w.payment(who, id), { good: (p) => p.heldBack === true });
/** They open what was kept back, read it, and confirm it. */
const yesNow = async (who: Human, id: string) => {
  const { toSign } = await w.ok(who, call.PAYMENT_WORDS, { at: { id }, body: {} });
  return { at: { id }, body: { ...(await w.sign(who, toSign)), payNow: true } };
};
const HELD = '409 personal_pay.held_back';

// Catches: a payment that somebody can still sign after they froze their account, and money that no longer reaches them.
it('nothing new is taken from somebody who froze their account, and they are still paid', async () => {
  const [ada, ben] = [await w.person('ada', { dollars: 50 }), await w.person('ben', { dollars: 50 })];
  const [pay, link] = [await words(ada, 'ben', '5'), await newLink(ada, '5')];
  w.frozen.add(ada.id);
  const no = '409 personal_pay.frozen';
  expect(await w.no(ada, call.PAYMENT_SIGN, pay)).toBe(no);
  expect(await w.no(ada, call.LINK_SIGN, link)).toBe(no);
  expect(await w.no(ada, call.PAYMENT_WORDS, { at: pay.at, body: {} })).toBe(no);
  const more = { id: randomUUID(), to: 'ben', amount: '1', note: '' };
  expect(await w.no(ada, call.SENDS_CREATE, { body: more })).toBe(no);
  expect(await w.no(ada, call.REPEATS_CREATE, { body: { ...more, every: 'week', times: 2 } })).toBe(no);
  const { amount, note } = more;
  const claimKey = privateKeyToAccount(generatePrivateKey()).address;
  expect(await w.no(ada, call.LINKS_CREATE, { body: { id: more.id, amount, note, claimKey, openForDays: 1 } })).toBe(no);
  const { json } = await w.ask(ada, call.PAYMENT_SIGN, pay);
  expect(JSON.stringify(json)).toContain('Paused: you froze your account. Nothing was sent.');
  expect(await w.payment(ada, pay.id)).toMatchObject({ state: 'to_sign' });

  await w.send(ben, { to: 'ada', amount: '7' });
  const ask = { id: randomUUID(), of: 'ben', amount: '3', note: '', payWithinDays: 2 };
  await w.ok(ada, call.ASKS_CREATE, { body: ask });
  const { toSign } = await w.ok(ben, call.PAYMENT_WORDS, {
    at: { id: (await w.ok(ben, call.OVERVIEW_READ)).toAnswer[0]?.id ?? '' },
    body: {},
  });
  await w.ok(ben, call.PAYMENT_SIGN, { at: { id: toSign[0]?.id ?? '' }, body: await w.sign(ben, toSign) });
  await until('both to arrive', () => w.balance(ada), { good: (b) => b === usd(60) });
  await both();
  expect(await got(ada, ben)).toEqual([]);

  // The very same signature is good again once they are back.
  w.frozen.clear();
  await w.ok(ada, call.PAYMENT_SIGN, pay);
  await until('it to arrive', () => got(ada, ben), { good: (all) => all.length === 1 });
});

// Catches: what somebody else may have signed going out by itself the moment the account is open again, a second "Pay now" that pays twice, and a repeat
// that never goes on.
it('what fell due meanwhile is kept, goes once with a new yes, and the later days go on', async () => {
  const [cleo, dan] = [await w.person('cleo', { dollars: 90 }), await w.person('dan')];
  const id = await daily(cleo, 'dan', '10', 4);
  const at = async (n: number) => (await w.repeat(cleo, id)).payments[n - 1]?.payment;
  await until('the first to arrive', () => got(cleo, dan), { good: (all) => all.length === 1 });
  w.frozen.add(cleo.id);
  // Before its time it says so already, everywhere they look, and each of these can be stopped before the account is opened again.
  expect(await at(2)).toMatchObject({ state: 'planned', waitsFor: 'frozen' });
  const waits = (await w.ok(cleo, call.OVERVIEW_READ)).repeats[0];
  expect(waits?.payments.slice(1).map(({ payment }) => payment.state)).toEqual(['planned', 'planned', 'planned']);
  expect([waits?.payments[1]?.payment.waitsFor, waits?.can]).toEqual(['frozen', ['stop']]);

  await w.wait(DAY + 60n);
  const second = await until('the second to be kept back', () => at(2), { good: (p) => p?.heldBack === true });
  expect(second).toMatchObject({ state: 'to_sign', can: ['sign', 'stop'], waitsFor: null, final: false });
  const own = second?.id ?? '';
  expect(await w.no(cleo, call.PAYMENT_WORDS, { at: { id: own }, body: {} })).toBe('409 personal_pay.frozen');
  expect(await w.ok(cleo, call.OUTCOME_READ, { at: { id: own } })).toMatchObject({ answer: 'not_paid', final: false });
  // Back on the same day: nothing goes.
  w.frozen.clear();
  await both();
  await w.wait(60n);
  await both();
  expect(await got(cleo, dan)).toHaveLength(1);

  // "Pay now", twice at once and by two of our services, and once more after that.
  const yes = await yesNow(cleo, own);
  await Promise.all([w.ok(cleo, call.PAYMENT_SIGN, yes), w.ok(cleo, call.PAYMENT_SIGN, { ...yes, by: other.url })]);
  await until('it to arrive', () => got(cleo, dan), { good: (all) => all.length === 2 });
  expect(await w.ok(cleo, call.PAYMENT_SIGN, yes)).not.toHaveProperty('heldBack');
  await both();
  expect(await got(cleo, dan)).toHaveLength(2);
  expect(await at(2)).toMatchObject({ state: 'arrived', paidLate: true });
  expect(await at(3)).not.toHaveProperty('paidLate');

  // The next day goes as planned.
  await w.wait(DAY);
  await until('the third to arrive', () => got(cleo, dan), { good: (all) => all.length === 3 });
  await both();
  expect(await got(cleo, dan)).toEqual([usd(10), usd(10), usd(10)]);
  expect(await at(4)).toMatchObject({ state: 'planned', waitsFor: null });
});

// Catches: "Stop" on the one day that a freeze kept back, which is refused, so that its dollars stay set aside until its time is over.
it('one day that a freeze kept back can be stopped by itself, and the later days go on', async () => {
  const [gil, hal] = [await w.person('gil', { dollars: 90 }), await w.person('hal')];
  const id = await daily(gil, 'hal', '10', 3);
  const at = async (n: number) => (await w.repeat(gil, id)).payments[n - 1]?.payment;
  await until('the first to arrive', () => got(gil, hal), { good: (all) => all.length === 1 });
  // One that waits for its day isn't stopped alone.
  const third = { id: (await at(3))?.id ?? '' };
  expect(await w.no(gil, call.PAYMENT_STOP_WORDS, { at: third })).toBe('409 personal_pay.nothing_to_stop');
  w.frozen.add(gil.id);
  await w.wait(DAY + 60n);
  const kept = await until('the second to be kept back', () => at(2), { good: (p) => p?.heldBack === true });
  const own = { id: kept?.id ?? '' };
  // Whoever would have been paid hears nothing of it.
  expect(await w.no(hal, call.PAYMENT_STOP_WORDS, { at: own })).toBe('404 personal_pay.not_found');
  const { toSign } = await w.ok(gil, call.PAYMENT_STOP_WORDS, { at: own });
  await w.ok(gil, call.PAYMENT_STOP, { at: own, body: await w.sign(gil, toSign) });
  w.frozen.clear();
  await until('the stop to be in a block', () => at(2), { good: (p) => p?.transaction !== null });
  await w.chain.finish();
  await until('it to be stopped for good', () => at(2), { good: (p) => p?.state === 'stopped' && p.final });
  await w.wait(DAY);
  await until('the third to arrive', () => got(gil, hal), { good: (all) => all.length === 2 });
  expect(await w.balance(gil)).toBe(usd(70));
});

// Catches: a payment that goes by itself because we weren't running, or nobody answered us, while the account was frozen.
it('a freeze that nobody here saw keeps back what was due before its end, and nothing after it', async () => {
  const [mia, ned] = [await w.person('mia', { dollars: 40 }), await w.person('ned')];
  const [before, after] = [await words(mia, 'ned', '5'), await words(mia, 'ned', '6')];
  w.freezeAsked = (id) => void (id === mia.id && (w.freezeSilent = true));
  await w.ok(mia, call.PAYMENT_SIGN, before);
  await until('it to wait for us', () => w.payment(mia, before.id), { good: (p) => p.waitsFor === 'service' });
  w.freezeAsked = null;
  // They froze it and came back while nobody could say so.
  w.thawed.set(mia.id, new Date());
  w.freezeSilent = false;
  await kept(before.id, mia);
  await w.ok(mia, call.PAYMENT_SIGN, after);
  await until('the one after it to arrive', () => got(mia, ned), { good: (all) => all.length === 1 });
  await both();
  expect(await got(mia, ned)).toEqual([usd(6)]);
  // Left alone it is over by itself, and still says why.
  await w.wait(3_700n);
  await w.chain.finish();
  expect(await w.until('its time to be over', () => w.payment(mia, before.id), 'missed')).toMatchObject({
    heldBack: true,
    final: true,
    can: [],
  });
  expect(await got(mia, ned)).toHaveLength(1);
});

// Catches: the first signature, sent again by a page that lost its answer, taken for the new yes. And "leave it" that takes it off the list.
it('the first signature comes late, or its page is left: it stays kept back', async () => {
  const [oda, pim] = [await w.person('oda', { dollars: 40 }), await w.person('pim', { dollars: 5 })];
  const pay = await words(oda, 'pim', '5');
  let asked = 0;
  w.freezeAsked = (id) => void (id === oda.id && ++asked === 2 && w.frozen.add(id));
  await w.ok(oda, call.PAYMENT_SIGN, pay);
  await kept(pay.id, oda);
  w.freezeAsked = null;
  w.frozen.clear();
  expect(await w.no(oda, call.PAYMENT_SIGN, pay)).toBe(HELD);
  await w.ok(oda, call.REVIEW_LEAVE, { at: { id: pay.id } });
  await both();
  expect(await w.payment(oda, pay.id)).toMatchObject({ heldBack: true, can: ['sign', 'stop'] });
  expect(await got(oda, pim)).toEqual([]);

  // What somebody asked for is an ask again, and only the one who pays reads why.
  const ask = { id: randomUUID(), of: 'oda', amount: '3', note: '', payWithinDays: 2 };
  await w.ok(pim, call.ASKS_CREATE, { body: ask });
  const its = (await w.ok(oda, call.OVERVIEW_READ)).toAnswer[0]?.id ?? '';
  const { toSign } = await w.ok(oda, call.PAYMENT_WORDS, { at: { id: its }, body: {} });
  asked = 0;
  w.freezeAsked = (id) => void (id === oda.id && ++asked === 2 && w.frozen.add(id));
  await w.ok(oda, call.PAYMENT_SIGN, { at: { id: its }, body: await w.sign(oda, toSign) });
  expect(await kept(its, oda)).toMatchObject({ state: 'asked', can: ['pay', 'stop'] });
  const theirs = await w.payment(pim, ask.id);
  expect([theirs.state, 'heldBack' in theirs, theirs.waitsFor]).toEqual(['asked', false, null]);
});

// Catches: a yes from the moment of signing, or from a moment before it goes, that still counts when it goes out.
it.each([1, 2])('frozen while it is being signed or made ready (after answer %i): it is kept, and it isn’t sent', async (nth) => {
  const [eve, fay] = [await w.person(`eve_${nth}`, { dollars: 20 }), await w.person(`fay_${nth}`)];
  const pay = await words(eve, `fay_${nth}`, '5');
  after(nth, eve, () => w.frozen.add(eve.id));
  if (nth === 1 && w.money !== null) {
    // svc-money is asked in between, and its no is for good: the signature is gone, and they sign again once they are back.
    expect(await w.no(eve, call.PAYMENT_SIGN, pay)).toBe('409 personal_pay.frozen');
    expect(await w.payment(eve, pay.id)).toMatchObject({ state: 'to_sign' });
    w.freezeAsked = null;
    w.frozen.clear();
    await both();
    expect(await got(eve, fay)).toEqual([]);
    await w.ok(eve, call.PAYMENT_SIGN, pay);
    await until('it to arrive', () => got(eve, fay), { good: (all) => all.length === 1 });
    return;
  }
  await w.ok(eve, call.PAYMENT_SIGN, pay);
  expect(await kept(pay.id, eve)).toMatchObject({ state: 'to_sign', final: false });
  expect(await w.ok(eve, call.OUTCOME_READ, { at: pay.at })).toMatchObject({ answer: 'not_paid', final: false });
  await both();
  expect(await got(eve, fay)).toEqual([]);
  // Whoever is to get it isn't told anything of it.
  expect((await w.ok(fay, call.OVERVIEW_READ)).received).toEqual([]);
  w.freezeAsked = null;
  w.frozen.clear();
  await both();
  expect(await got(eve, fay)).toEqual([]);
  await w.ok(eve, call.PAYMENT_SIGN, await yesNow(eve, pay.id));
  await until('it to arrive', () => got(eve, fay), { good: (all) => all.length === 1 });
  await both();
  expect(await got(eve, fay)).toHaveLength(1);
});

// Catches: "nothing was sent" about a payment that the network has already, and that arrives a moment later.
it('what went out a moment before says that it can’t be called back', async () => {
  const [gil, hal] = [await w.person('gil', { dollars: 20 }), await w.person('hal')];
  const pay = await words(gil, 'hal', '5');
  await w.chain.automine(false);
  await askedToSend(gil, () => w.ok(gil, call.PAYMENT_SIGN, pay), { nth: 2, act: () => w.frozen.add(gil.id) });
  const said = await w.payment(gil, pay.id);
  expect(said).toMatchObject({ state: 'sending', waitsFor: 'left_before_freeze', can: ['stop'] });
  await both();
  expect((await w.payment(gil, pay.id)).waitsFor).toBe('left_before_freeze');
  await w.chain.automine(true);
  await w.chain.mine(1);
  await until('it to arrive', () => got(gil, hal), { good: (all) => all.length === 1 });
  await both();
  expect(await got(gil, hal)).toHaveLength(1);
});

// Catches: "on its way, usually under a minute" about a payment that stays because its account is frozen, or "nothing of it has gone out" about one that did.
it.each(['stays', 'has gone'])('the moment somebody freezes it, what was on its way says that it %s', async (how) => {
  const one = how === 'stays' ? 'a' : 'b';
  const [lea, tom] = [await w.person(`lea_${one}`, { dollars: 60 }), await w.person(`tom_${one}`)];
  const first = await newLink(lea, '1');
  await w.ok(lea, call.LINK_SIGN, first);
  await w.until('the first link to be open', () => w.link(lea, first.code), 'open');
  const [pay, link] = [await words(lea, `tom_${one}`, '5'), await newLink(lea, '7')];
  const claim = await claimOf(tom, first);
  await w.chain.automine(false);
  await w.ok(lea, call.PAYMENT_SIGN, pay);
  await w.ok(lea, call.LINK_SIGN, link);
  await w.ok(tom, call.LINK_COLLECT, claim);
  const { sql } = w.app;
  const codes = [link.code, first.code];
  const out = () =>
    sql<{ tx: Hex | null; problem: string | null }[]>`
      SELECT sent_tx AS tx, problem FROM payments WHERE given = ${pay.id} UNION ALL SELECT sent_tx, problem FROM links WHERE code IN ${sql(codes)}`;
  await until('all three to be out', out, { good: (all) => all.every(({ tx, problem }) => tx !== null && problem === null) });
  // No round of ours touches them now, and nothing troubles them.
  const left = how === 'has gone';
  const at = new Date(Date.now() + 3_600_000);
  const rest = async () => {
    await sql`UPDATE payments SET sent_at = ${at}, problem = NULL, sent_tx = CASE WHEN ${left} THEN sent_tx END WHERE given = ${pay.id}`;
    await sql`UPDATE links SET sent_at = ${at}, problem = NULL, sent_tx = CASE WHEN ${left} THEN sent_tx END WHERE code IN ${sql(codes)}`;
  };
  // Once more after whatever was still at it.
  await rest();
  await both();
  await rest();
  const reads = async () => {
    const all = await w.ok(lea, call.OVERVIEW_READ);
    const ofLinks = codes.map((code) => all.links.find((l) => l.code === code));
    const alone = [await w.payment(lea, pay.id), await w.link(lea, link.code), await w.link(lea, first.code)];
    return [all.sent.find((p) => p.id === pay.id), ...ofLinks, ...alone].map((it) => `${it?.state} ${it?.waitsFor}`);
  };
  const say = (why: string | null) => ['sending', 'sending', 'leaving', 'sending', 'sending', 'leaving'].map((state) => `${state} ${why}`);
  expect(await reads()).toEqual(say(null));
  w.frozen.add(lea.id);
  expect(await reads()).toEqual(say(left ? 'left_before_freeze' : 'frozen'));
  // Whoever collects it hears nothing of somebody else's freeze.
  expect((await w.link(tom, first.code)).waitsFor).toBe(null);
});

// Catches: "nothing of it has gone out", read in the very moment before it goes: whoever believes that pays once more.
it.each([
  [1, 'frozen'],
  [2, 'left_before_freeze'],
] as const)('frozen right after question %i of whoever sends it, it says "%s", and that is what happens', async (nth, says) => {
  const [ola, rex] = [await w.person(`ola_${nth}`, { dollars: 20 }), await w.person(`rex_${nth}`)];
  const pay = await words(ola, `rex_${nth}`, '5');
  let said: unknown;
  const act = async () => {
    w.frozen.add(ola.id);
    // Read before our service hears that answer, and acts on it.
    said = (await w.payment(ola, pay.id)).waitsFor;
  };
  await askedToSend(ola, () => w.ok(ola, call.PAYMENT_SIGN, pay), { nth, act });
  expect(said).toBe(says);
  await both();
  // What stayed can be paid with a new yes, because it is certain that it never went out.
  if (says === 'frozen') expect(await w.payment(ola, pay.id)).toMatchObject({ state: 'to_sign', heldBack: true, waitsFor: null });
  w.frozen.clear();
  await both();
  expect(await got(ola, rex)).toEqual(says === 'frozen' ? [] : [usd(5)]);
});

// Catches: a payment that goes after its stop was taken, because the last question about a freeze was still out.
it('stopped while it is asked for the last time, it isn’t sent', async () => {
  const [zoe, kai] = [await w.person('zoe', { dollars: 20 }), await w.person('kai')];
  const [pay, link] = [await words(zoe, 'kai', '5'), await newLink(zoe, '7')];
  const stop = async () => {
    const { toSign } = await w.ok(zoe, call.PAYMENT_STOP_WORDS, { at: pay.at });
    await w.ok(zoe, call.PAYMENT_STOP, { at: pay.at, body: await w.sign(zoe, toSign) });
  };
  const takeBack = async () => {
    const { toSign } = await w.ok(zoe, call.LINK_BACK_WORDS, { at: link.at });
    await w.ok(zoe, call.LINK_TAKE_BACK, { at: link.at, body: await w.sign(zoe, toSign) });
  };
  await askedToSend(zoe, () => w.ok(zoe, call.PAYMENT_SIGN, pay), { nth: 2, act: stop });
  await until('it to be stopped', () => w.payment(zoe, pay.id), { good: (p) => p.transaction !== null });
  expect(await got(zoe, kai)).toEqual([]);
  await askedToSend(zoe, () => w.ok(zoe, call.LINK_SIGN, link), { nth: 2, act: takeBack });
  await both();
  expect(await w.chain.transfers(zoe.wallet.address, w.app.network.vault)).toEqual([]);
  await w.chain.finish();
  await w.until('it to be stopped for good', () => w.payment(zoe, pay.id), 'stopped');
  expect([await got(zoe, kai), await w.balance(zoe)]).toEqual([[], usd(20)]);
});

// Catches: "nothing was sent" because one node no longer knows a payment that another one still has, and a payment that we send again by ourselves.
it.each(['arrives', 'is left alone'])('what was handed in and forgotten by a node says that it can still arrive, and %s', async (then) => {
  const one = then === 'arrives' ? 'a' : 'b';
  const [ria, sol] = [await w.person(`ria_${one}`, { dollars: 61 }), await w.person(`sol_${one}`)];
  // So that the contract for links is there.
  const first = await newLink(ria, '1');
  await w.ok(ria, call.LINK_SIGN, first);
  await w.until('the first link to be open', () => w.link(ria, first.code), 'open');
  const [pay, link] = [await words(ria, `sol_${one}`, '5'), await newLink(ria, '7')];
  const outOf = async () => {
    const rows = await w.app.sql<{ sent_tx: Hex | null; sent_at: Date | null }[]>`
      SELECT sent_tx, sent_at FROM payments WHERE given = ${pay.id} UNION ALL SELECT sent_tx, sent_at FROM links WHERE code = ${link.code}`;
    return rows.map(({ sent_tx, sent_at }) => ({ tx: sent_tx, at: sent_at?.getTime() ?? 0 }));
  };
  /** Each has had its turn again since then. */
  const turn = async () => {
    const before = Date.now();
    await until('both to have their turn', outOf, { good: (all) => all.every(({ at, tx }) => tx === null || at > before) });
  };
  const says = async () => {
    expect(await w.payment(ria, pay.id)).toMatchObject({ state: 'sending', waitsFor: 'left_before_freeze', can: ['stop'] });
    expect(await w.payment(ria, pay.id)).not.toHaveProperty('heldBack');
    expect(await w.link(ria, link.code)).toMatchObject({ state: 'sending', waitsFor: 'left_before_freeze' });
    expect(await w.link(ria, link.code)).not.toHaveProperty('heldBack');
    for (const id of [pay.id, link.body.signatures[0]?.id ?? ''])
      expect(await w.ok(ria, call.OUTCOME_READ, { at: { id } })).toMatchObject({ answer: 'not_certain_yet' });
  };
  await w.chain.automine(false);
  await w.ok(ria, call.PAYMENT_SIGN, pay);
  await w.ok(ria, call.LINK_SIGN, link);
  const handedIn = await until('both to be handed in', outOf, { good: (all) => all.every(({ tx }) => tx !== null) });
  // It is written down a moment before the network gets it.
  const onNetwork = () => Promise.all(handedIn.map(({ tx }) => w.chain.read.getTransaction({ hash: tx ?? '0x' }).catch(() => null)));
  const calls = (await until('the network to have both', onNetwork, { good: (all) => all.every((one) => one !== null) })).flatMap(
    (one) => one ?? [],
  );
  w.frozen.add(ria.id);
  // Whatever was on its way out when they froze it is out by the second turn.
  await turn();
  await turn();
  await w.chain.forget();
  await turn();
  await says();
  // They are back, and we don't hand it in again.
  w.thawed.set(ria.id, new Date());
  w.frozen.clear();
  await turn();
  await says();
  await w.chain.automine(true);
  await w.chain.mine(1);
  await both();
  expect(await w.balance(ria)).toBe(usd(60));
  if (then === 'arrives') {
    // Another node had it all along.
    for (const { to, input } of calls) await w.chain.stranger(to ?? '0x', input);
    await until('it to arrive', () => w.payment(ria, pay.id), { good: (p) => p.state === 'arrived' });
    await w.until('the link to be open', () => w.link(ria, link.code), 'open');
    await both();
    expect([await got(ria, sol), await w.balance(ria)]).toEqual([[usd(5)], usd(48)]);
    return;
  }
  await w.wait(3_700n);
  await w.chain.finish();
  await w.until('its time to be over', () => w.payment(ria, pay.id), 'missed');
  await w.until('the time of the link to be over', () => w.link(ria, link.code), 'missed');
  expect(await w.balance(ria)).toBe(usd(60));
});

// Catches: a freeze that never was, told to somebody whose payment the network lost, and a payment that nobody sends again then.
it('what the network lost of somebody who froze nothing since goes in again, and says nothing of a freeze', async () => {
  const [vera, will] = [await w.person('vera', { dollars: 20 }), await w.person('will')];
  // Long over before they paid.
  w.thawed.set(vera.id, new Date(Date.now() - 60_000));
  const pay = await words(vera, 'will', '5');
  await w.chain.automine(false);
  await w.ok(vera, call.PAYMENT_SIGN, pay);
  const out = () => w.app.sql<{ sent_tx: Hex | null }[]>`SELECT sent_tx FROM payments WHERE given = ${pay.id}`;
  await until('it to be handed in', out, { good: ([p]) => !!p?.sent_tx });
  await w.chain.forget();
  const said = await w.payment(vera, pay.id);
  expect(said).toMatchObject({ state: 'sending', can: ['stop'] });
  expect([said.waitsFor, 'heldBack' in said]).toEqual([null, false]);
  await w.chain.automine(true);
  await until('it to arrive', () => got(vera, will), { good: (all) => all.length === 1 });
  await both();
  expect(await got(vera, will)).toEqual([usd(5)]);
});

// Catches: a link that neither of the two can do anything with, because its money was on its way when its sender froze the account.
it('what somebody was collecting goes on once its sender is back', async () => {
  const [tia, uwe] = [await w.person('tia', { dollars: 20 }), await w.person('uwe')];
  const link = await newLink(tia, '8');
  await w.ok(tia, call.LINK_SIGN, link);
  await w.until('it to be open', () => w.link(tia, link.code), 'open');
  const claim = await claimOf(uwe, link);
  await w.chain.automine(false);
  await w.ok(uwe, call.LINK_COLLECT, claim);
  const out = () =>
    w.app.sql<{ sent_tx: Hex | null; problem: string | null }[]>`SELECT sent_tx, problem FROM links WHERE code = ${link.code}`;
  await until('it to be handed in', out, { good: ([l]) => !!l?.sent_tx });
  // That is written down before the freeze is asked about for the last time. Only once the network has it can nothing keep it back.
  const isThere = async () => {
    const [l] = await out();
    return l?.sent_tx ? w.chain.read.getTransaction({ hash: l.sent_tx }).catch(() => null) : null;
  };
  await until('the network to have it', isThere, { good: (tx) => tx !== null });
  w.frozen.add(tia.id);
  await until('it to wait', out, { good: ([l]) => l?.problem === 'frozen' });
  await w.chain.forget();
  await w.chain.automine(true);
  await both();
  expect(await w.link(uwe, link.code)).toMatchObject({ state: 'leaving', goes: 'to_collector' });
  expect(await w.balance(uwe)).toBe(0n);
  w.thawed.set(tia.id, new Date());
  w.frozen.clear();
  await until('it to be collected', () => w.balance(uwe), { good: (b) => b === usd(8) });
  await both();
  expect([await w.balance(tia), await w.balance(uwe)]).toEqual([usd(12), usd(8)]);
});

// Catches: silence taken for "not frozen", and a stop that waits for an answer it doesn't need.
it('while nobody can say whether it is frozen nothing goes out, and stopping works', async () => {
  const [ina, jon] = [await w.person('ina', { dollars: 40 }), await w.person('jon')];
  const [first, second, third] = [await words(ina, 'jon', '5'), await words(ina, 'jon', '6'), await words(ina, 'jon', '7')];
  after(2, ina, () => (w.freezeSilent = true));
  await w.ok(ina, call.PAYMENT_SIGN, first);
  await until('nobody to say it any more', () => w.freezeSilent, { good: (is) => is, everyMs: 5 });
  expect(await w.no(ina, call.PAYMENT_SIGN, third)).toBe('503 personal_pay.freeze_unknown');
  await until('it to wait for us', () => w.payment(ina, first.id), { good: (p) => p.waitsFor === 'service' });
  w.freezeAsked = null;
  // Stopping it, with nobody there to ask.
  const { toSign } = await w.ok(ina, call.PAYMENT_STOP_WORDS, { at: first.at });
  expect(await w.ok(ina, call.PAYMENT_STOP, { at: first.at, body: await w.sign(ina, toSign) })).toMatchObject({ state: 'stopping' });
  await until('the stop to be in a block', () => w.payment(ina, first.id), { good: (p) => p.transaction !== null });
  await w.chain.finish();
  await w.until('it to be stopped', () => w.payment(ina, first.id), 'stopped');
  expect(await got(ina, jon)).toEqual([]);
  w.freezeSilent = false;
  await w.ok(ina, call.PAYMENT_SIGN, second);
  await until('the other one to arrive', () => got(ina, jon), { good: (all) => all.length === 1 });
  expect(await got(ina, jon)).toEqual([usd(6)]);
});

// Catches: a link that fills itself, or hands on its money, while its sender's account is frozen, and one that they can't get back then.
it('a link stays where it is, tells nobody why, and its sender can take the money back', async () => {
  const [kim, leo] = [await w.person('kim', { dollars: 60 }), await w.person('leo')];
  const [open, held, late] = [await newLink(kim, '10'), await newLink(kim, '20'), await newLink(kim, '5')];
  for (const link of [open, held]) {
    await w.ok(kim, call.LINK_SIGN, link);
    await w.until('it to be open', () => w.link(kim, link.code), 'open');
  }
  // One is being collected when they freeze it.
  const claim = await claimOf(leo, held);
  after(1, kim, () => w.frozen.add(kim.id));
  await w.ok(leo, call.LINK_COLLECT, claim);
  // It is as if nobody had signed for it yet, so nothing goes by itself once they are back.
  const stays = await until('it to be kept back', () => w.link(kim, held.code), {
    good: (l) => l.state === 'open' && l.collectedBy === null,
  });
  // Its sender reads that nobody can collect it now, alone as among all of theirs.
  expect(stays).toMatchObject({ waitsFor: 'frozen', can: ['take_back'] });
  for (const link of [open, held]) expect(await w.link(kim, link.code)).toMatchObject({ state: 'open', waitsFor: 'frozen' });
  const { links } = await w.ok(kim, call.OVERVIEW_READ);
  expect(links.filter((l) => l.state === 'open').map((l) => l.waitsFor)).toEqual(['frozen', 'frozen']);
  expect(await w.link(leo, held.code)).toMatchObject({ state: 'open', waitsFor: null, can: ['collect'] });
  w.freezeAsked = null;
  const { status, json } = await w.ask(leo, call.LINK_COLLECT, await claimOf(leo, open));
  expect([status, JSON.stringify(json)]).toEqual([409, expect.stringContaining('personal_pay.link_paused')]);
  expect(JSON.stringify(json)).not.toMatch(/froze|account/);
  await both();
  expect(await w.balance(leo)).toBe(0n);

  for (const { at } of [open, held]) {
    const { toSign } = await w.ok(kim, call.LINK_BACK_WORDS, { at });
    expect(await w.ok(kim, call.LINK_TAKE_BACK, { at, body: await w.sign(kim, toSign) })).toMatchObject({ goes: 'back', waitsFor: null });
  }
  await until('all of it to be back', () => w.balance(kim), { good: (b) => b === usd(60) });
  expect(await w.no(leo, call.LINK_COLLECT, claim)).toBe('409 personal_pay.link_not_open');

  // One that was signed and hadn't gone in yet.
  w.frozen.clear();
  after(2, kim, () => w.frozen.add(kim.id));
  await w.ok(kim, call.LINK_SIGN, late);
  await until('it to be kept back', () => w.link(kim, late.code), { good: (l) => l.heldBack === true });
  w.freezeAsked = null;
  w.frozen.clear();
  await both();
  expect(await w.link(kim, late.code)).toMatchObject({ state: 'missed', can: [] });
  expect(await w.no(kim, call.LINK_SIGN, late)).toBe(HELD);
  expect(await w.balance(kim)).toBe(usd(60));
  // One that is open can be collected again, with a signature of its own.
  const more = await newLink(kim, '5');
  await w.ok(kim, call.LINK_SIGN, more);
  await w.until('the next one to be open', () => w.link(kim, more.code), 'open');
  expect(await w.link(kim, more.code)).toMatchObject({ waitsFor: null });
  await w.ok(leo, call.LINK_COLLECT, await claimOf(leo, more));
  await until('it to be collected', () => w.balance(leo), { good: (b) => b === usd(5) });
});

// Catches: a payment that nobody had said yes to, and that goes by itself weeks later because its owner thawed their account.
it.runIf(process.env.BESIDE_MONEY === '1')('one that got no answer before the freeze doesn’t go by itself after the thaw', async () => {
  const [mia, ned] = [await w.person('mia', { dollars: 20 }), await w.person('ned')];
  const pay = await words(mia, 'ned', '5');
  after(1, mia, () => (w.freezeSilent = true));
  await w.ok(mia, call.PAYMENT_SIGN, pay);
  expect(await w.payment(mia, pay.id)).toMatchObject({ state: 'sending', waitsFor: 'service' });
  w.freezeAsked = null;
  w.frozen.add(mia.id);
  w.freezeSilent = false;
  await w.until('it to be theirs to sign again', () => w.payment(mia, pay.id), 'to_sign');
  w.frozen.clear();
  await both();
  expect(await got(mia, ned)).toEqual([]);
  await w.ok(mia, call.PAYMENT_SIGN, pay);
  await until('it to arrive', () => got(mia, ned), { good: (all) => all.length === 1 });
});
