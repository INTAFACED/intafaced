import { randomUUID } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { termsOf, type PaymentRow } from '../src/rows.js';
import { newKey, signWith } from './practice-town/people.js';
import { USD } from './support/chain.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** What we say to people has to be true at the moment we say it: who has a place, what is still charged, what was sold and what can go back. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterEach(async () => {
  w.frozen.clear();
  [w.silent, w.unowned] = [false, false];
  await w.chain.automine(true);
});
afterAll(() => w.stop());

const DAY = 86_400n;
const WEEK = 7n * DAY;
const morning = (who: Human) => w.ok(who, call.MORNING_READ);
const dayIn = (seconds: bigint) => new Date(Number((w.app.head?.time ?? 0n) + seconds) * 1000).toISOString();
const membersOf = async (leader: Human, id: string) => (await w.ok(leader, call.MEMBERS_READ, { params: { id } })).members;
const looks = async (who: Stranger, code: string, more: Record<string, unknown> = {}) => {
  const id = randomUUID();
  const body = { id, wallet: who.wallet.address, ...more };
  return { id, ...(await w.ok(who, call.OPEN_BUYS_CREATE, { params: { code }, body })) };
};
/** They send what they were shown by themselves, and never say yes to it here. */
const sendsAlone = async (who: Stranger, toSign: readonly call.ToSign[]) => {
  const [one] = toSign;
  if (one === undefined) throw new Error('there is nothing to sign');
  const [row] = await w.app.sql<PaymentRow[]>`SELECT * FROM payments WHERE id = ${one.id}`;
  if (row === undefined) throw new Error('there is no such payment');
  await w.chain.stranger(USD, w.app.network.payCall(termsOf(row), hexOf(await signWith(who.wallet, one.typedData))));
};
const bring = async (leader: Human, offer: call.Offer, name: string, paidUntil: string) => {
  const { members } = await w.ok(leader, call.MEMBERS_BRING, { params: { id: offer.id }, body: { people: [{ name, paidUntil }] } });
  const one = members.find((m) => m.name === name);
  if (one?.invite == null) throw new Error('nobody was brought');
  return { ...one, invite: one.invite };
};

// First in this file: a sale lasts for minutes of our own clock, and the others let weeks of the network's go by.
describe('money that somebody sends without saying yes here', () => {
  it('is no sale: whoever stands at the till can still pay, and the seller sees both and gives both back', async () => {
    const maya = await w.person('maya');
    const sale = await w.offer(maya, { kind: 'sale', title: 'Flat white', amount: '4.50', shop: 'Corner Café' });
    const [sam, tom] = await Promise.all([w.stranger(20), w.stranger(20)]);
    await sendsAlone(sam, (await looks(sam, sale.code)).toSign);
    const read = () => w.ok(maya, call.SALE_READ, { params: { code: sale.code } });
    const seen = await until('the seller to see it', read, { good: (s) => s.came.length === 1 });
    expect([seen.offer.paid, seen.offer.got, seen.came[0]?.stray]).toEqual([false, '0', true]);
    expect((await morning(maya)).needs.map((n) => [n.what, n.payment])).toEqual([['stray', seen.came[0]?.id]]);
    // It is no sale, so what moved doesn’t call it one either.
    expect((await w.ok(maya, call.MOVED_READ)).moved).toEqual([]);
    expect((await w.ok(null, call.PAGE_READ, { params: { code: sale.code } })).shut).toBeNull();

    await w.until('the sale to be paid', tom, await w.buy(tom, sale.code), (p) => p.state === 'on');
    const both = await until('both to be there', read, { good: (s) => s.came.length === 2 });
    expect([both.offer.paid, both.offer.got, both.came.map((c) => c.stray).sort()]).toEqual([true, '4.5', [false, true]]);
    await w.finish();
    for (const { id: payment, left } of both.came) {
      const id = randomUUID();
      const { toSign } = await w.ok(maya, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount: left, left } });
      await w.ok(maya, call.BACK_SIGN, { params: { id }, body: await w.signed(maya.wallet, toSign) });
    }
    await until('all of it to be back', async () => (await w.balance(sam)) + (await w.balance(tom)), { good: (has) => has === usd(40) });
    const now = await until('the service to have seen it', () => morning(maya), { good: (m) => m.arrived === '0' });
    expect(now.needs).toEqual([]);
  });

  it('lets nobody into a group, and makes nobody a member', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const { id, toSign } = await looks(sam, offer.code);
    await sendsAlone(sam, toSign);
    const now = await w.until('it to be there', sam, id, (p) => p.payments[0]?.why === 'stray');
    expect([now.seat?.door ?? null, now.paidUntil]).toEqual([null, null]);
    expect((await morning(maya)).members.now).toBe(0);
  });
});

describe('a place that a leader keeps for somebody', () => {
  it('shows no door before it is signed for, and belongs to whoever signs for it', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const { invite } = await bring(maya, offer, '@tom', dayIn(3n * DAY));
    const [eve, tom] = await Promise.all([w.stranger(500), w.stranger(500)]);
    const hers = await looks(eve, offer.code, { invite });
    expect([hers.purchase.state, hers.purchase.seat?.door]).toEqual(['to_sign', null]);
    // Its leader still sees the place as waiting, with its link.
    expect((await membersOf(maya, offer.id))[0]).toMatchObject({ state: 'to_sign', seat: 'out', invite });

    const id = await w.buy(tom, offer.code, { invite });
    expect(await w.no(eve, call.OPEN_BUY_SIGN, { params: { id: hers.id }, body: await w.signed(eve.wallet, hers.toSign) })).toBe(
      '404 get_paid.not_found',
    );
    await w.join(tom, id);
    await w.until('them to be in', tom, id, (p) => p.state === 'on' && p.seat?.state === 'in');
    expect((await membersOf(maya, offer.id)).map((m) => [m.state, m.seat, m.invite])).toEqual([['on', 'in', null]]);
    expect(await w.no(eve, call.OPEN_BUY_READ, { params: { id: hers.id } })).toBe('404 get_paid.not_found');
  });

  it('can get another day and another link until somebody has paid, and only whoever came by the first link loses it', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const first = await bring(maya, offer, '@tom', dayIn(2n * DAY));
    const [eve, tom] = await Promise.all([w.stranger(500), w.stranger(500)]);
    await looks(eve, offer.code, { invite: first.invite });
    const other = dayIn(5n * DAY);
    const put = await bring(maya, offer, '@tom', other);
    expect([Date.parse(put.paidUntil ?? '') / 1000, put.state]).toEqual([Math.floor(Date.parse(other) / 1000), 'to_sign']);

    const hers = await w.buy(eve, offer.code, { invite: put.invite });
    await w.join(eve, hers);
    await w.until('them to be in', eve, hers, (p) => p.seat?.state === 'in');
    const eves = (await membersOf(maya, offer.id))[0]?.id ?? '';
    const { members } = await w.ok(maya, call.MEMBER_INVITE, { params: { id: eves }, body: {} });
    const again = members.find((m) => m.invite !== null)?.invite ?? '';
    expect(again).not.toBe(put.invite);
    await w.until('them to be out', eve, hers, (p) => p.state === 'over' && p.seat?.state === 'out');

    const id = await w.buy(tom, offer.code, { invite: again });
    await w.join(tom, id);
    await w.wait(5n * DAY + 60n);
    await w.until('the first week', tom, id, (p) => p.payments[0]?.state === 'arrived');
    await w.rounds(3);
    expect([await w.balance(eve), await w.balance(tom)]).toEqual([usd(500), usd(450)]);
    const toms = (await membersOf(maya, offer.id)).find((m) => m.payments.length > 0)?.id ?? '';
    expect(await w.no(maya, call.MEMBER_INVITE, { params: { id: toms }, body: {} })).toBe('409 get_paid.over');
  });

  it('is open to them when nobody new is taken, and needs no money before their day', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const { invite } = await bring(maya, offer, '@tom', dayIn(3n * DAY));
    await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { state: 'closed' } });
    const tom = await w.stranger();
    const id = await w.buy(tom, offer.code, { invite });
    await w.join(tom, id);
    await w.until('them to be in', tom, id, (p) => p.state === 'on' && p.seat?.state === 'in');
    expect(
      await w.no(tom, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body: { id: randomUUID(), wallet: tom.wallet.address } }),
    ).toBe('409 get_paid.shut');
  });

  it('is opened with another account of the chat, while nobody is in with it', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = await w.buy(sam, offer.code);
    const [one, other] = [newKey(), newKey()];
    const door = (await w.read(sam, id)).seat?.door ?? '';
    await w.chat(one, door, 'open');
    await w.until('the door to know somebody', sam, id, (p) => p.can.includes('door'));
    const now = await w.ok(sam, call.OPEN_BUY_DOOR, { params: { id }, body: {} });
    expect(now.seat?.state).toBe('link');
    expect(now.seat?.door).not.toBe(door);
    await w.join(sam, id, other);
    await w.until('them to be in', sam, id, (p) => p.state === 'on' && p.seat?.state === 'in');
    expect(await w.no(sam, call.OPEN_BUY_DOOR, { params: { id }, body: {} })).toBe('409 get_paid.over');
  });
});

describe('a member', () => {
  it('who stops while a payment is on its way is told so, until the network has the last word', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya, { kind: 'member', every: 'week' });
    const sam = await w.stranger(500);
    await w.chain.automine(false);
    const id = await w.buy(sam, offer.code);
    await until(
      'it to be handed in',
      () => w.app.sql`SELECT 1 FROM payments p JOIN members m ON m.id = p.member_id WHERE m.given = ${id} AND p.was_sent`,
      { good: (rows) => rows.length > 0 },
    );
    await w.ok(sam, call.OPEN_BUY_STOP, { params: { id }, body: {} });
    expect((await w.read(sam, id)).payments[0]).toMatchObject({ state: 'stopping', why: 'sent' });
    await w.chain.automine(true);
    await w.chain.mine(1);
    // It was faster than they were. They have the week they paid for, and nothing after it.
    const now = await w.until('it to arrive', sam, id, (p) => p.payments[0]?.state === 'arrived');
    expect([now.state, now.next]).toEqual(['ends', null]);
    expect(now.payments.slice(1).filter((p) => p.why === 'sent')).toEqual([]);
  });

  it('stays in while the chat is silent, and isn’t charged for a week in which we couldn’t ask it', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    await w.stopTown();
    await w.app.sql`UPDATE members SET chat_asked_at = now() - interval '1 hour'`;
    await w.wait(WEEK + 60n);
    const held = await w.until('the second week to wait', sam, id, (p) => p.payments[1]?.state === 'held');
    expect([held.state, held.payments[1]?.why]).toEqual(['paused', 'door']);
    await w.wait(DAY);
    const free = await w.until('it to be over', sam, id, (p) => p.payments[1]?.why === 'ours');
    expect([free.state, free.paidUntil]).toEqual(['on', free.payments[1]?.covers?.until]);
    expect(free.payments[1]).toMatchObject(free.payments[1]?.final ? { state: 'missed' } : { state: 'stopping' });
    await w.startTown();
    await w.wait(6n * DAY);
    await w.until('the third week', sam, id, (p) => p.payments[2]?.state === 'arrived');
    await w.chain.finish();
    const sure = await w.until('the second one to be certain', sam, id, (p) => p.payments[1]?.final === true);
    expect(sure.payments[1]).toMatchObject({ state: 'missed', why: 'ours' });
    expect(await w.chain.transfers(sam.wallet.address, maya.wallet.address)).toEqual([usd(50), usd(50)]);
    expect((await w.read(sam, id)).seat?.state).toBe('in');
  });

  it('keeps the price they signed when it goes up for everybody else', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya, { kind: 'member', every: 'week' });
    const sam = await w.stranger(500);
    const id = randomUUID();
    const body = { id, wallet: sam.wallet.address };
    const { toSign } = await w.ok(sam, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body });
    await w.sign(sam, id, toSign.slice(0, 1));
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '80' } });
    const words = await w.ok(sam, call.OPEN_BUY_WORDS, { params: { id }, body: {} });
    expect(words.purchase.amount).toBe('50');
    await w.sign(sam, id, words.toSign.slice(0, 1));
    await w.wait(WEEK + 60n);
    await w.until('the second week', sam, id, (p) => p.payments[1]?.state === 'arrived');
    expect(await w.chain.transfers(sam.wallet.address, maya.wallet.address)).toEqual([usd(50), usd(50)]);
  });
});

describe('whoever has frozen everything and pays without having signed in', () => {
  /** The wallet of somebody with an account here, in a browser that isn't signed in. */
  const guest = async (dollars: number) => {
    const human = await w.person('sam', dollars);
    return { human, open: { browser: newKey(), wallet: human.wallet } satisfies Stranger };
  };
  /** Somebody signed without an account, and only then it turns out whose the wallet is. */
  const turnsOut = async ({ wallet }: Stranger): Promise<Human> => {
    const human = { ...(await w.person('sam')), wallet };
    w.people.set(human.id, human);
    return human;
  };

  it('signs nothing away, and neither does anybody whose account we can’t ask for', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const { human, open } = await guest(100);
    const { id, toSign } = await looks(open, offer.code);
    const says = { params: { id }, body: await w.signed(open.wallet, toSign) };
    w.frozen.add(human.id);
    expect(await w.no(open, call.OPEN_BUY_SIGN, says)).toBe('409 get_paid.frozen');
    // Somebody without the wallet doesn't learn it.
    const wrong = { signatures: toSign.map((s) => ({ id: s.id, signature: `0x${'11'.repeat(65)}` })) };
    expect(await w.no(open, call.OPEN_BUY_SIGN, { ...says, body: wrong })).toBe('400 get_paid.signature_wrong');
    w.frozen.clear();
    w.unowned = true;
    expect(await w.no(open, call.OPEN_BUY_SIGN, says)).toBe('503 get_paid.account_unseen');
    w.unowned = false;
    // It is their account's wallet, so they pay from there, where they see it and can stop it.
    expect(await w.no(open, call.OPEN_BUY_SIGN, says)).toBe('409 get_paid.account_wallet');
    expect((await w.read(open, id)).state).toBe('to_sign');
  });

  it('is asked to wait, called neither short of money nor out, and charged once they have thawed it', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const open = await w.stranger(100);
    const id = await w.buy(open, offer.code);
    const human = await turnsOut(open);
    w.frozen.add(human.id);
    // They come in on the promise of the first payment. A freeze isn't an empty wallet, so the short trust for one doesn't run.
    await w.join(open, id);
    await w.until('it to be paused', open, id, (p) => p.state === 'paused' && p.seat?.state === 'in');
    await w.wait(600n);
    await w.rounds(3);
    const now = await w.read(open, id);
    expect([now.state, now.seat?.state, now.payments[0]?.why]).toEqual(['paused', 'in', 'paused']);
    const { short, members } = await morning(maya);
    expect([short, members.now, await w.balance(maya)]).toEqual([[], 1, 0n]);
    w.frozen.clear();
    await w.until('the first week', open, id, (p) => p.state === 'on');
    w.frozen.add(human.id);
    await w.wait(WEEK + 60n);
    await w.until('the second to wait', open, id, (p) => p.state === 'paused' && p.payments[1]?.why === 'paused');
    expect((await morning(maya)).short).toEqual([]);
  });
});

describe('giving back', () => {
  it('asks again when some of it has gone back from their other device meanwhile', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const sam = await w.stranger(50);
    const payment = (await w.until('it to arrive', sam, await w.buy(sam, offer.code), (p) => p.state === 'on')).payments[0]?.id ?? '';
    const opens = async () => {
      const id = randomUUID();
      return { id, ...(await w.ok(maya, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount: '20', left: '50' } })) };
    };
    const [laptop, phone] = [await opens(), await opens()];
    const signs = async (one: { id: string; toSign: call.ToSign[] }) => ({
      params: { id: one.id },
      body: await w.signed(maya.wallet, one.toSign),
    });
    await w.ok(maya, call.BACK_SIGN, await signs(laptop));
    expect(await w.no(maya, call.BACK_SIGN, await signs(phone))).toBe('409 get_paid.over');
    const stale = { params: { id: payment }, body: { id: randomUUID(), amount: '20', left: '50' } };
    expect(await w.no(maya, call.BACKS_CREATE, stale)).toBe('409 get_paid.over');
    await w.finish();
    await until('it to go back', () => w.balance(sam), { good: (has) => has === usd(20) });
    await w.rounds(4);
    expect(await w.chain.transfers(maya.wallet.address, sam.wallet.address)).toEqual([usd(20)]);
  });
});

it('whatever somebody only looked at, what they pay for stands in their list', async () => {
  const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam', 100)]);
  const offer = await w.offer(maya);
  const id = await w.buy(sam, offer.code);
  await w.until('it to arrive', sam, id, (p) => p.state === 'on');
  await w.app.sql`
    INSERT INTO members (id, given, offer_id, buyer, user_id, wallet, name, door, request_hash)
    SELECT gen_random_uuid(), gen_random_uuid(), offer_id, buyer, user_id, wallet, name, 'looked-' || n, ''
    FROM members, generate_series(1, 300) AS n WHERE given = ${id}`;
  expect((await morning(sam)).buys.map((b) => b.id)).toEqual([id]);
});
