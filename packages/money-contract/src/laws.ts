import assert from 'node:assert/strict';
import { MoneyUnanswered, type DayDoor, type MoneyDoor } from './door.js';
import type { OpenPayments, Receipt, Room, Take, Terms, Ward, WhatFor } from './schemas.js';
import { toAmount, toInstant, toSeconds, toUnits } from './units.js';

/** A network and the promises kept beside it. `memory.ts` is one, and the service with a network of its own is another. */
export interface MoneyWorld {
  /** The network's clock. */
  readonly now: string;
  door(room: Room): MoneyDoor;
  /** A new wallet of somebody, that can sign. */
  wallet(): string;
  give(wallet: string, amount: string): unknown;
  /** The network takes a payment that was signed. */
  pay(wallet: string, terms: Terms): unknown;
  cancel(wallet: string, nonce: string): unknown;
  /** So many seconds of the network, and whoever keeps the promises has seen them. */
  pass(seconds: number): unknown;
  takeBack(blocks: number): unknown;
  see(sees: boolean): unknown;
  /** Somebody freezes everything of theirs, or thaws it. */
  freeze(userId: string, frozen: boolean): unknown;
  /** Whether anybody can say who has frozen everything. */
  identity(says: boolean): unknown;
  /** Somebody new, who can sign in. */
  someone(): string;
  /** What they ask about their own wallet. */
  payer(userId: string): Payer;
  /** Whoever keeps Spending. */
  spending(): DayDoor;
}
export interface Payer {
  /** The newest first. */
  receipts(): Promise<readonly Receipt[]>;
  /** What one transaction was for. */
  whatFor(transaction: string): Promise<WhatFor>;
  open(): Promise<OpenPayments>;
  off(): Promise<OpenPayments>;
  on(): Promise<Ward>;
  day(day: string | null): Promise<Ward>;
}

const hex = (n: number, bytes: number): string => `0x${n.toString(16).padStart(bytes * 2, '0')}`;
const NINA = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const SAM = '9b2d4c7a-1e3f-4a5b-8c6d-7e8f9a0b1c2d';
/** Whoever is asked, each law has people, wallets and numbers of its own, so that all of them can run in one world. */
let made = 0;
const DAY = 86_400;

/** Long enough for any block of before to be final. */
const LONG = 400;

function terms(world: MoneyWorld, amount: string, more: Partial<Terms> = {}): Terms {
  const n = ++made;
  return {
    key: `payment:${n}`,
    amount,
    to: hex(0xb0_0000 + n, 20),
    toUser: null,
    nonce: hex(n, 32),
    validFrom: null,
    diesAt: later(world, 3_600),
    what: { kind: 'person', title: 'Pizza', payee: 'sam' },
    refunds: null,
    ...more,
  };
}
const later = (world: MoneyWorld, seconds: number): string => toInstant(toSeconds(world.now) + BigInt(seconds));
const from = (whose: string, ...takes: Terms[]): Take => ({ userId: NINA, wallet: whose, takes });

async function yes(door: MoneyDoor, take: Take) {
  const said = await door.take(take);
  assert.ok(said.ok, `it said ${said.ok ? '' : said.code}`);
  return said.promises;
}
async function no(door: MoneyDoor, take: Take, code: string) {
  assert.deepEqual(await door.take(take), { ok: false, code });
}
const sumOf = (all: readonly { readonly amount: string }[]): string => toAmount(all.reduce((sum, { amount }) => sum + toUnits(amount), 0n));
const read = (door: MoneyDoor, whose: string, { key }: Terms) => door.read({ userId: NINA, wallet: whose, key });
const freeOf = async (door: MoneyDoor, whose: string) => (await door.purse({ userId: NINA, wallet: whose })).free;

/** WHAT HOLDS WHOEVER KEEPS THE PROMISES. Each is a story with one end, and both keepers are tried on all of them. */
export const MONEY_LAWS: readonly (readonly [name: string, law: (world: MoneyWorld) => Promise<void>])[] = [
  [
    'two parts of the app never promise the same dollar',
    async (world) => {
      const [people, shop, mine] = [world.door('people-pay'), world.door('get-paid'), world.wallet()];
      await world.give(mine, '10');
      await yes(people, from(mine, terms(world, '7')));
      await no(shop, from(mine, terms(world, '3.000001')), 'money.not_enough');
      await yes(shop, from(mine, terms(world, '3')));
      assert.equal(await freeOf(people, mine), '0');
    },
  ],
  [
    'ten that come at once share what is there',
    async (world) => {
      const mine = world.wallet();
      await world.give(mine, '10');
      const all = await Promise.all(
        Array.from({ length: 10 }, (_, i) => world.door(i % 2 ? 'people-pay' : 'get-paid').take(from(mine, terms(world, '4')))),
      );
      assert.equal(all.filter((one) => one.ok).length, 2);
    },
  ],
  [
    'the same call again is the same promise, and the same key for something else is refused',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      const one = terms(world, '6');
      const first = await yes(door, from(mine, one));
      assert.deepEqual(await yes(door, from(mine, one)), first);
      // Written another way it is the same amount, and somebody may have another name by now.
      await yes(door, from(mine, { ...one, amount: '6.00', what: { ...one.what, payee: 'samuel' } }));
      assert.equal(await freeOf(door, mine), '4');
      await no(door, from(mine, { ...one, amount: '7' }), 'money.key_used');
      await no(door, from(mine, { ...one, to: world.wallet() }), 'money.key_used');
      await no(door, { ...from(mine, one), userId: SAM }, 'money.other_owner');
      await no(door, from(mine, { ...one, key: `payment:again-${made}` }), 'money.number_used');
      await no(world.door('get-paid'), from(mine, one), 'money.number_used');
    },
  ],
  [
    'a lower price under the same number is the same promise for less, and nothing is free that the first signature could still take',
    async (world) => {
      const [door, mine] = [world.door('get-paid'), world.wallet()];
      await world.give(mine, '10');
      const [one, two] = [terms(world, '8'), terms(world, '6')];
      await yes(door, from(mine, one));
      const [less] = await yes(door, from(mine, { ...one, amount: '5' }));
      assert.deepEqual([less?.amount, less?.state], ['5', 'taken']);
      assert.equal(await freeOf(door, mine), '2');
      // The first call, come late: it says nothing new. More than was ever signed is something else.
      assert.equal((await yes(door, from(mine, one)))[0]?.amount, '5');
      await no(door, from(mine, { ...one, amount: '7' }), 'money.key_used');
      await no(door, from(mine, { ...one, amount: '9' }), 'money.key_used');
      await no(door, from(mine, two), 'money.not_enough');
      await world.pay(mine, { ...one, amount: '5' });
      await world.pass(4);
      const now = await read(door, mine, one);
      assert.deepEqual([now?.state, now?.fact?.amount], ['arrived', '5']);
      assert.equal(await freeOf(door, mine), '5');
      await no(door, from(mine, { ...one, amount: '4' }), 'money.over');
    },
  ],
  [
    'whichever of the two amounts moved is what was paid',
    async (world) => {
      const [door, mine] = [world.door('get-paid'), world.wallet()];
      await world.give(mine, '10');
      const one = terms(world, '8');
      await yes(door, from(mine, one));
      await yes(door, from(mine, { ...one, amount: '5' }));
      await world.pay(mine, one);
      await world.pass(LONG);
      const now = await read(door, mine, one);
      assert.deepEqual([now?.state, now?.amount, now?.fact?.amount], ['final', '5', '8']);
      assert.equal(await freeOf(door, mine), '2');
    },
  ],
  [
    'a number that the token took for something else is never promised',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      const one = terms(world, '3');
      await world.pay(mine, one);
      await world.pass(4);
      await no(door, from(mine, { ...one, amount: '2' }), 'money.number_used');
    },
  ],
  [
    'nobody sees a promise of another part of the app, or of somebody else',
    async (world) => {
      const [people, shop, mine] = [world.door('people-pay'), world.door('get-paid'), world.wallet()];
      await world.give(mine, '5');
      const one = terms(world, '5');
      await yes(people, from(mine, one));
      assert.equal(await read(shop, mine, one), null);
      assert.equal((await read(people, mine, one))?.state, 'taken');
      // The same part of the app gets no answer about it for somebody else, or for another wallet.
      assert.equal(await people.read({ userId: SAM, wallet: mine, key: one.key }), null);
      assert.equal(await people.read({ userId: NINA, wallet: world.wallet(), key: one.key }), null);
      assert.equal((await read(people, mine, one))?.state, 'taken');
    },
  ],
  [
    'what moved counts once: in the wallet, and not in the promises as well',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      const one = terms(world, '6');
      await yes(door, from(mine, one));
      await world.pay(mine, one);
      await world.pass(4);
      const now = await read(door, mine, one);
      assert.equal(now?.state, 'arrived');
      assert.ok(now.fact);
      assert.equal(await freeOf(door, mine), '4');
      await world.pass(LONG);
      assert.equal((await read(door, mine, one))?.state, 'final');
      await no(door, from(mine, terms(world, '4.000001')), 'money.not_enough');
      await yes(door, from(mine, terms(world, '4')));
    },
  ],
  [
    'a block that is taken back makes it a promise again',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      await world.pass(LONG);
      const one = terms(world, '6');
      await yes(door, from(mine, one));
      await world.pay(mine, one);
      await world.pass(4);
      await world.takeBack(20);
      await world.pass(4);
      const now = await read(door, mine, one);
      assert.equal(now?.state, 'taken');
      assert.equal(now.fact, null);
      assert.equal(await freeOf(door, mine), '4');
    },
  ],
  [
    'it is let go only when the network says for good that nobody can take it',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      const [stopped, late] = [terms(world, '6'), terms(world, '4', { diesAt: later(world, 100) })];
      await yes(door, from(mine, stopped, late));
      await world.cancel(mine, stopped.nonce);
      await world.pass(2);
      assert.equal((await read(door, mine, stopped))?.state, 'taken');
      await world.pass(1_000);
      const [a, b] = [await read(door, mine, stopped), await read(door, mine, late)];
      assert.deepEqual([a?.state, a?.why, b?.state, b?.why], ['released', 'stopped', 'released', 'ran_out']);
      assert.equal(await freeOf(door, mine), '10');
      await no(door, from(mine, stopped), 'money.over');
      await no(door, from(mine, terms(world, '1', { diesAt: later(world, -10) })), 'money.over');
    },
  ],
  [
    'whoever pays people or shops can’t let go of what was signed',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      const one = terms(world, '6');
      await yes(door, from(mine, one));
      await assert.rejects(door.letGo({ userId: NINA, wallet: mine, key: one.key }));
      assert.equal((await read(door, mine, one))?.state, 'taken');
      assert.equal(await freeOf(door, mine), '4');
    },
  ],
  [
    'asked again after the answer got lost, each one says what became of it, and what still stands gets no no',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      const [short, long] = [terms(world, '3', { diesAt: later(world, 100) }), terms(world, '4')];
      await yes(door, from(mine, short, long));
      await world.pass(1_000);
      const both = await yes(door, from(mine, short, long));
      assert.deepEqual(
        both.map(({ key, state, why }) => [key, state, why]),
        [
          [short.key, 'released', 'ran_out'],
          [long.key, 'taken', null],
        ],
      );
      assert.equal(await freeOf(door, mine), '6');
      // Nothing of it stands any more: that is a no.
      await no(door, from(mine, short), 'money.over');
    },
  ],
  [
    'a payment for a later month leaves the wallet free until its day',
    async (world) => {
      const [door, mine] = [world.door('get-paid'), world.wallet()];
      await world.give(mine, '60');
      const month = (n: number) =>
        terms(world, '50', { validFrom: n === 0 ? null : later(world, n * 2 * DAY), diesAt: later(world, (n + 1) * 2 * DAY) });
      const [now, next, last] = [month(0), month(1), month(2)];
      assert.deepEqual(
        (await yes(door, from(mine, now, next, last))).map((one) => one.state),
        ['taken', 'later', 'later'],
      );
      const purse = await door.purse({ userId: NINA, wallet: mine });
      assert.deepEqual([purse.promised, purse.free, purse.later.map((one) => one.amount)], ['50', '10', ['50', '50']]);
      await world.pay(mine, now);
      await world.pass(2 * DAY);
      assert.equal((await read(door, mine, next))?.state, 'taken');
      assert.equal(await freeOf(door, mine), '0');
      await no(door, from(mine, terms(world, '1')), 'money.not_enough');
    },
  ],
  [
    'all of a call or none of it',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      const [a, b] = [terms(world, '6'), terms(world, '5')];
      await no(door, from(mine, a, b), 'money.not_enough');
      assert.deepEqual([await read(door, mine, a), await read(door, mine, b)], [null, null]);
      assert.equal(await freeOf(door, mine), '10');
    },
  ],
  [
    'what is given back is never more than what was paid, and only by whoever got it',
    async (world) => {
      const [door, mine, theirs] = [world.door('get-paid'), world.wallet(), world.wallet()];
      await world.give(mine, '20');
      await world.give(theirs, '100');
      const paid = terms(world, '20', { to: theirs });
      const back = (amount: string) =>
        from(theirs, terms(world, amount, { to: mine, refunds: paid.key, what: { kind: 'refund', title: 'Back', payee: 'nina' } }));
      await yes(door, from(mine, paid));
      await no(door, back('5'), 'money.refund_unknown');
      await world.pay(mine, paid);
      await world.pass(4);
      // The network could still take it back, and then something would have been given back that was never paid.
      await no(door, back('5'), 'money.refund_early');
      await world.takeBack(20);
      await world.pass(4);
      await no(door, back('5'), 'money.refund_unknown');
      await world.pay(mine, paid);
      await world.pass(LONG);
      await no(door, { ...back('5'), wallet: world.wallet() }, 'money.refund_unknown');
      // It goes back to whoever paid, and nobody else can use up what they are owed.
      const [thief] = back('20').takes;
      assert.ok(thief);
      await no(door, from(theirs, { ...thief, to: world.wallet() }), 'money.refund_unknown');
      await no(door, from(theirs, { ...thief, key: `${thief.key}:2`, toUser: SAM }), 'money.refund_unknown');
      await yes(door, back('15'));
      await no(door, back('5.000001'), 'money.refund_too_much');
      await yes(door, back('5'));
      await no(door, back('0.000001'), 'money.refund_too_much');
    },
  ],
  [
    'what goes back counts for no limit once the shop has said it, and whatever nobody said is a payment like any other',
    async (world) => {
      const [door, shop, buyer, me] = [world.door('get-paid'), world.wallet(), world.wallet(), world.someone()];
      await world.give(shop, '100');
      await world.give(buyer, '50');
      await world.payer(me).day('10');
      const paid = terms(world, '50', { to: shop });
      const back = (amount: string, more: Partial<Terms> = {}) =>
        terms(world, amount, { to: buyer, what: { kind: 'refund', title: 'Back', payee: null }, ...more });
      const take = (...takes: Terms[]) => door.take({ userId: me, wallet: shop, takes });
      const says = ({ nonce, to, amount, diesAt }: Terms) =>
        door.givesBack({ userId: me, wallet: shop, nonce, to, amount, diesAt, came: { from: buyer, nonce: paid.nonce } });
      const unknown = { ok: false, code: 'money.refund_unknown' };
      assert.deepEqual(await says(back('5')), unknown);
      await world.pay(buyer, paid);
      await world.pass(4);
      const early = back('5');
      assert.deepEqual(await says(early), { ok: true });
      assert.deepEqual(await take(early), { ok: false, code: 'money.refund_early' });
      await world.pass(LONG);
      const [one, two] = [back('40'), back('5')];
      assert.deepEqual(await take(back('40')), { ok: false, code: 'money.over_day' });
      assert.deepEqual([await says(one), await says(one), await says(two)], [{ ok: true }, { ok: true }, { ok: true }]);
      // Nobody has asked for any of them yet, so the newest stands and the others are payments, until they are said again.
      assert.deepEqual(await says(back('11')), { ok: true });
      assert.deepEqual(await take({ ...one, key: `${one.key}:away` }), { ok: false, code: 'money.over_day' });
      assert.deepEqual(await says(one), { ok: true });
      assert.deepEqual(await says({ ...one, amount: '39' }), unknown);
      assert.deepEqual(await says({ ...back('1'), to: hex(0xdead, 20) }), unknown);
      assert.equal((await take(one)).ok, true);
      assert.deepEqual(await says(back('10.01')), { ok: false, code: 'money.refund_too_much' });
      assert.equal((await world.payer(me).open()).ward.used, '0');
      await world.pay(shop, one);
      await world.pass(LONG);
      assert.equal((await world.payer(me).open()).ward.used, '0');
      assert.deepEqual(await take(terms(world, '10.01')), { ok: false, code: 'money.over_day' });
    },
  ],
  [
    'what was signed before payments went again is never promised',
    async (world) => {
      const [door, wallet, me] = [world.door('people-pay'), world.wallet(), world.someone()];
      await world.give(wallet, '10');
      const take = (signedAt: string | undefined) =>
        door.take({ userId: me, wallet, takes: [{ ...terms(world, '1'), ...(signedAt !== undefined && { signedAt }) }] });
      const old = '2020-01-01T00:00:00.000Z';
      assert.equal((await take(old)).ok, true);
      await world.payer(me).off();
      await world.payer(me).on();
      assert.deepEqual(await take(old), { ok: false, code: 'money.off' });
      assert.equal((await take('2099-01-01T00:00:00.000Z')).ok, true);
      assert.equal((await take(undefined)).ok, true);
    },
  ],
  [
    'whoever can’t see the network says so, takes nothing, and calls nothing zero',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      await world.see(false);
      const one = terms(world, '6');
      await assert.rejects(door.take(from(mine, one)), MoneyUnanswered);
      const purse = await door.purse({ userId: NINA, wallet: mine });
      assert.deepEqual([purse.asOf, purse.has, purse.promised, purse.free], [null, null, null, null]);
      await world.see(true);
      assert.equal(await read(door, mine, one), null);
      await yes(door, from(mine, one));
    },
  ],
  [
    'what was signed before is counted even where the wallet has too little, and carrying it again changes nothing',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      const [open, gone] = [terms(world, '12'), terms(world, '1')];
      await world.pay(mine, gone);
      const rows = [open, gone].map((one) => ({ userId: NINA, wallet: mine, ...one, signedAt: world.now }));
      await door.carry({ rows, last: false });
      await door.carry({ rows, last: true });
      await world.pass(4);
      assert.equal((await read(door, mine, gone))?.state, 'arrived');
      const purse = await door.purse({ userId: NINA, wallet: mine });
      assert.deepEqual([purse.has, purse.promised, purse.free], ['9', '12', '0']);
      await no(door, from(mine, terms(world, '0.000001')), 'money.not_enough');
    },
  ],
  [
    'a wallet is one person’s: nobody else pays from it, uses up its money, or hears about it',
    async (world) => {
      const [people, shop, mine] = [world.door('people-pay'), world.door('get-paid'), world.wallet()];
      await world.give(mine, '10');
      const month = terms(world, '2', { validFrom: later(world, 5 * DAY), diesAt: later(world, 6 * DAY) });
      await yes(people, from(mine, terms(world, '2'), month));
      for (const door of [people, shop]) {
        await no(door, { ...from(mine, terms(world, '8')), userId: SAM }, 'money.other_owner');
        await assert.rejects(door.purse({ userId: SAM, wallet: mine }), /other_owner/);
      }
      assert.equal(await freeOf(shop, mine), '8');
      await yes(shop, from(mine, terms(world, '8')));
    },
  ],
  [
    'a no is for good: the same question finds it again whatever came later, and another try asks under another key',
    async (world) => {
      const [door, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '5');
      const [one, fits] = [terms(world, '6'), terms(world, '5')];
      await no(door, from(mine, one), 'money.not_enough');
      await no(door, from(mine, fits, one), 'money.not_enough');
      await world.give(mine, '50');
      await no(door, from(mine, one), 'money.not_enough');
      await no(door, from(mine, fits), 'money.not_enough');
      assert.equal(await freeOf(door, mine), '55');
      const [again] = await yes(door, from(mine, { ...one, key: `${one.key}:2` }));
      assert.equal(again?.state, 'taken');
      // A no to something else under a key that has its yes changes nothing about that yes.
      await no(door, from(mine, { ...one, key: `${one.key}:2`, amount: '7' }), 'money.key_used');
      await yes(door, from(mine, { ...one, key: `${one.key}:2` }));
    },
  ],
  [
    'what can leave on a later day is the most that was signed for it',
    async (world) => {
      const [door, mine] = [world.door('get-paid'), world.wallet()];
      await world.give(mine, '10');
      const one = terms(world, '10', { validFrom: later(world, DAY), diesAt: later(world, 2 * DAY) });
      await yes(door, from(mine, one));
      await yes(door, from(mine, { ...one, amount: '6' }));
      const purse = await door.purse({ userId: NINA, wallet: mine });
      assert.deepEqual([purse.free, purse.later.map((it) => it.amount)], ['10', ['10']]);
      await world.pass(DAY + 10);
      const then = await door.purse({ userId: NINA, wallet: mine });
      assert.deepEqual([then.promised, then.free], ['10', '0']);
    },
  ],
  [
    'a payment is settled by its number and never by its amount: once it is promised, has gone or can’t go any more',
    async (world) => {
      const [people, shop, mine] = [world.door('people-pay'), world.door('get-paid'), world.wallet()];
      await world.give(mine, '20');
      const [paid, same, short, month] = [
        terms(world, '6'),
        terms(world, '6'),
        terms(world, '3', { diesAt: later(world, 100) }),
        terms(world, '2', { validFrom: later(world, 2 * DAY), diesAt: later(world, 3 * DAY) }),
      ];
      const all = [paid, same, short, month];
      const settled = async (of: readonly Terms[]) => {
        const said = await people.purse({ userId: NINA, wallet: mine, numbers: all.map((one) => one.nonce) });
        assert.deepEqual(
          said.settled,
          of.map((one) => one.nonce),
        );
        return said.promised;
      };
      await settled([]);
      await yes(people, from(mine, paid));
      // Whichever part of the app promised it. What only goes on a later day isn't in what is promised, so it isn't settled either.
      await yes(shop, from(mine, short, month));
      assert.equal(await settled([paid, short]), '9');
      await world.pay(mine, paid);
      await world.pass(4);
      assert.equal(await settled([paid, short]), '3');
      await world.pass(1_000);
      assert.equal(await settled([paid, short]), '0');
      // Taken back at the token before anybody promised it here: it can't go any more.
      await world.cancel(mine, same.nonce);
      await world.pass(4);
      await settled([paid, same, short]);
      assert.equal((await people.purse({ userId: NINA, wallet: mine })).settled, undefined);
    },
  ],
  [
    'what was carried and contradicts what stands here holds up its own wallet, until neither of the two can go, and nobody else’s',
    async (world) => {
      const [people, shop, mine, theirs] = [world.door('people-pay'), world.door('get-paid'), world.wallet(), world.wallet()];
      await world.give(mine, '10');
      await world.give(theirs, '10');
      const stands = terms(world, '5', { diesAt: later(world, 600) });
      await yes(shop, from(mine, stands));
      const other = { ...stands, key: `${stands.key}:other`, amount: '4' };
      const fine = terms(world, '3');
      const signedAt = world.now;
      const rows = [
        { userId: NINA, wallet: mine, ...other, signedAt },
        { userId: SAM, wallet: theirs, ...fine, signedAt },
      ];
      const held = [{ key: other.key, why: 'number_used' }];
      assert.deepEqual(await people.carry({ rows, last: false }), held);
      assert.deepEqual(await people.carry({ rows, last: true }), held);
      await no(people, from(mine, terms(world, '1')), 'money.wallet_held');
      assert.equal(await freeOf(people, mine), null);
      assert.ok((await shop.take({ userId: SAM, wallet: theirs, takes: [terms(world, '7')] })).ok);
      // What stood there goes on as it was, and one of the two going is the end of both.
      assert.equal((await read(shop, mine, stands))?.state, 'taken');
      await world.pay(mine, stands);
      await world.pass(LONG);
      assert.equal(await freeOf(people, mine), '5');
      await yes(people, from(mine, terms(world, '5')));
    },
  ],
  [
    'somebody else’s payment that was carried for a wallet stops that wallet, and tells neither of them about the other',
    async (world) => {
      const [people, mine] = [world.door('people-pay'), world.wallet()];
      await world.give(mine, '10');
      await yes(people, from(mine, terms(world, '1')));
      const strange = terms(world, '2', { diesAt: later(world, 300) });
      const held = await people.carry({ rows: [{ userId: SAM, wallet: mine, ...strange, signedAt: world.now }], last: false });
      assert.deepEqual(held, [{ key: strange.key, why: 'other_owner' }]);
      assert.equal(await people.read({ userId: SAM, wallet: mine, key: strange.key }), null);
      await no(people, from(mine, terms(world, '1')), 'money.wallet_held');
      await world.pass(1_000);
      await yes(people, from(mine, terms(world, '1')));
    },
  ],
  [
    'off means that nothing new is agreed to anywhere, and names what can still go',
    async (world) => {
      const [mine, me] = [world.wallet(), world.someone()];
      await world.give(mine, '20');
      const ask = (door: MoneyDoor, ...takes: Terms[]) => door.take({ userId: me, wallet: mine, takes });
      const [people, shop, payer] = [world.door('people-pay'), world.door('get-paid'), world.payer(me)];
      const [going, month] = [terms(world, '4'), terms(world, '5', { validFrom: later(world, 2 * DAY), diesAt: later(world, 5 * DAY) })];
      assert.ok((await ask(people, going)).ok);
      assert.ok((await ask(shop, month)).ok);
      const { ward, open } = await payer.off();
      assert.equal(ward.off, true);
      assert.deepEqual(open.map(({ id, state }) => [id, state]).sort(), [
        [`get-paid/${month.key}`, 'later'],
        [`people-pay/${going.key}`, 'taken'],
      ]);
      for (const door of [people, shop]) assert.deepEqual(await ask(door, terms(world, '1')), { ok: false, code: 'money.off' });
      // An answer that got lost is still the answer: this one was agreed to before.
      assert.ok((await ask(people, going)).ok);
      // Nobody else is stopped by it.
      const [theirs, them] = [world.wallet(), world.someone()];
      await world.give(theirs, '1');
      assert.ok((await people.take({ userId: them, wallet: theirs, takes: [terms(world, '1')] })).ok);
      assert.equal((await payer.on()).off, false);
      assert.ok((await ask(shop, terms(world, '1'))).ok);
    },
  ],
  [
    'whoever has frozen everything pays nobody, and nothing of it goes by itself after the thaw',
    async (world) => {
      const [mine, me, payer] = ((id: string) => [world.wallet(), id, world.payer(id)] as const)(world.someone());
      await world.give(mine, '20');
      const [people, shop] = [world.door('people-pay'), world.door('get-paid')];
      const ask = (door: MoneyDoor, one: Terms) => door.take({ userId: me, wallet: mine, takes: [one] });
      const [agreed, asked, unheard] = [terms(world, '2'), terms(world, '3'), terms(world, '4')];
      assert.ok((await ask(people, agreed)).ok);
      await world.freeze(me, true);
      for (const door of [people, shop]) assert.deepEqual(await ask(door, terms(world, '1')), { ok: false, code: 'money.frozen' });
      assert.deepEqual(await ask(people, asked), { ok: false, code: 'money.frozen' });
      // What had its yes before doesn't get another one while it is frozen, and it isn't free either.
      await assert.rejects(ask(people, agreed), MoneyUnanswered);
      assert.equal((await people.purse({ userId: me, wallet: mine })).promised, '2');
      // It is beside their own "off", and neither of the two ends the other.
      await payer.off();
      await payer.on();
      assert.deepEqual(await ask(shop, terms(world, '1')), { ok: false, code: 'money.frozen' });
      const [theirs, them] = [world.wallet(), world.someone()];
      await world.give(theirs, '1');
      assert.ok((await people.take({ userId: them, wallet: theirs, takes: [terms(world, '1')] })).ok);
      await world.identity(false);
      await assert.rejects(ask(people, unheard), MoneyUnanswered);
      await world.freeze(me, false);
      await assert.rejects(ask(people, agreed), MoneyUnanswered);
      await world.identity(true);
      // Nothing was agreed to in the meantime, and only what nobody said no to can still go.
      assert.equal((await people.purse({ userId: me, wallet: mine })).promised, '2');
      assert.deepEqual(await ask(people, asked), { ok: false, code: 'money.frozen' });
      assert.ok((await ask(people, agreed)).ok);
      assert.ok((await ask(people, unheard)).ok);
      // One whose time went by while everything was frozen is over.
      const late = terms(world, '1', { diesAt: later(world, 60) });
      assert.ok((await ask(people, late)).ok);
      await world.freeze(me, true);
      await world.pass(LONG);
      await world.freeze(me, false);
      assert.deepEqual(await ask(people, late), { ok: false, code: 'money.over' });
    },
  ],
  [
    'no more leaves in a day than somebody allows, in all parts of the app together, and only money that comes back is beside it',
    async (world) => {
      const [mine, me, payer] = ((id: string) => [world.wallet(), id, world.payer(id)] as const)(world.someone());
      await world.give(mine, '100');
      const [people, shop] = [world.door('people-pay'), world.door('get-paid')];
      const ask = (door: MoneyDoor, ...takes: Terms[]) => door.take({ userId: me, wallet: mine, takes });
      const tooMuch = { ok: false, code: 'money.over_day' };
      const purse = () => people.purse({ userId: me, wallet: mine });
      assert.deepEqual((await purse()).day, { limited: false, left: null, frees: [] });
      assert.ok((await ask(people, terms(world, '30'))).ok);
      assert.deepEqual(await payer.day('50'), {
        off: false,
        offSince: null,
        day: '50',
        left: '20',
        start: null,
        most: null,
        used: '30',
        next: null,
        frees: (await payer.open()).ward.frees,
      });
      assert.deepEqual(
        (await payer.open()).ward.frees.map(({ amount }) => amount),
        ['30'],
      );
      // The purse says it before anybody is refused, and to whoever asks in words of the same day.
      const { free, day } = await purse();
      assert.deepEqual([free, day.limited, day.left, day.frees.map(({ amount }) => amount)], ['70', true, '20', ['30']]);
      assert.deepEqual(day, (await world.spending().read({ userId: me, asset: 'USDC' })).day);
      assert.deepEqual(await ask(shop, terms(world, '20.000001')), tooMuch);
      const last = terms(world, '20');
      assert.ok((await ask(shop, last)).ok);
      assert.deepEqual(await ask(people, terms(world, '0.000001')), tooMuch);
      // What was cancelled for good never leaves, so it uses nothing of the day.
      await world.cancel(mine, last.nonce);
      await world.pass(LONG);
      assert.equal((await payer.open()).ward.used, '30');
      // For another day it counts on that day: one that is too much alone is refused today, and so are two that are too much together.
      const month = (amount: string, days = 9) =>
        terms(world, amount, { validFrom: later(world, days * DAY), diesAt: later(world, (days + 1) * DAY) });
      assert.ok((await ask(shop, month('50'), month('50', 12))).ok);
      // The first can go late on its day and this one early on the next.
      assert.deepEqual(await ask(shop, month('0.000001', 10)), tooMuch);
      assert.deepEqual(await ask(shop, month('50.000001')), tooMuch);
      assert.deepEqual(await ask(shop, month('0.000001')), tooMuch);
      // Less holds at once, more a day later, and asking again doesn't begin the day anew.
      assert.equal((await payer.day('40')).day, '40');
      const more = await payer.day('90');
      assert.deepEqual([more.day, more.next?.day], ['40', '90']);
      assert.deepEqual((await payer.day('90')).next, more.next);
      assert.deepEqual([(await payer.day(null)).day, (await payer.day('40')).next], ['40', null]);
    },
  ],
  [
    'a day is any 24 hours, also of payments that all begin later, so nobody gets around their limit with them',
    async (world) => {
      const [shop, people, me, mine] = [world.door('get-paid'), world.door('people-pay'), world.someone(), world.wallet()];
      const payer = world.payer(me);
      await world.give(mine, '1000');
      await payer.day('50');
      const ask = async (door: MoneyDoor, ...takes: Terms[]) => (await door.take({ userId: me, wallet: mine, takes })).ok;
      const HOUR = 3_600;
      const at = (seconds: number, amount = '50') =>
        terms(world, amount, { validFrom: later(world, seconds), diesAt: later(world, seconds + HOUR) });
      // In a minute, tonight, tomorrow: whichever begins first, no two of them fit into one day.
      assert.ok(await ask(shop, at(65)));
      for (const seconds of [65, 66, HOUR, DAY - 60, 0]) assert.ok(!(await ask(people, at(seconds))), String(seconds));
      assert.ok(!(await ask(people, at(0, '1'))));
      // The next may begin once the last can be a day old, and what lies between two of them never fits.
      const next = DAY + HOUR;
      assert.ok(!(await ask(shop, at(65 + next - 10, '1'))));
      assert.ok(await ask(shop, at(65 + next), at(65 + 2 * next), at(65 + 4 * next)));
      assert.ok(!(await ask(shop, at(65 + 3 * next - 10, '1'))));
      assert.ok(!(await ask(shop, at(65 + 3 * next + 10, '1'))));
      assert.ok(await ask(shop, at(65 + 3 * next)));
    },
  ],
  [
    'payments that wait for days can all go in one minute, so no more of them are agreed to than may leave in a day',
    async (world) => {
      const [people, me, mine] = [world.door('people-pay'), world.someone(), world.wallet()];
      const payer = world.payer(me);
      await world.give(mine, '1000');
      await payer.day('100');
      const waits = (from: number, amount = '100') =>
        terms(world, amount, { validFrom: later(world, from * DAY), diesAt: later(world, from * DAY + 3 * DAY) });
      const ask = async (...takes: Terms[]) => (await people.take({ userId: me, wallet: mine, takes })).ok;
      // Several that begin on different days, together and one after another.
      assert.equal(await ask(waits(1), waits(3)), false);
      const first = waits(1);
      assert.ok(await ask(first));
      for (const day of [0, 2, 3, 4]) assert.equal(await ask(waits(day, '1')), false, String(day));
      assert.ok(await ask(waits(5)));
      // The first goes at the end of its days. From then on it is known when it went, and that is what counts.
      await world.pass(4 * DAY - 7_200);
      await world.pay(mine, first);
      await world.pass(LONG);
      assert.deepEqual(
        (await payer.open()).open.map(({ validFrom }) => validFrom === first.validFrom),
        [false],
      );
      assert.equal(await ask(terms(world, '1')), false);
    },
  ],
  [
    'what begins within half a day is kept free for it, so the same dollars aren’t agreed to twice for tonight',
    async (world) => {
      const [shop, mine] = [world.door('get-paid'), world.wallet()];
      await world.give(mine, '10');
      const tonight = () => terms(world, '10', { validFrom: later(world, 65), diesAt: later(world, DAY) });
      await yes(shop, from(mine, tonight()));
      await no(shop, from(mine, tonight()), 'money.not_enough');
      await no(world.door('people-pay'), from(mine, terms(world, '1')), 'money.not_enough');
      assert.equal(await freeOf(shop, mine), '0');
    },
  ],
  [
    'one a day needs the money for one day, and may each be half of what leaves in a day: one can go late, and the next early',
    async (world) => {
      const [people, me, mine] = [world.door('people-pay'), world.someone(), world.wallet()];
      await world.give(mine, '10');
      await world.payer(me).day('20');
      const daily = (amount: string) => (day: number) =>
        terms(world, amount, { validFrom: later(world, day * DAY - 1), diesAt: later(world, (day + 1) * DAY) });
      const [all, dearer] = [[0, 1, 2].map(daily('10')), [0, 1, 2].map(daily('10.01'))];
      assert.deepEqual(await people.take({ userId: me, wallet: mine, takes: dearer }), { ok: false, code: 'money.over_day' });
      // They look at it before they sign.
      await world.pass(5);
      const said = await people.take({ userId: me, wallet: mine, takes: all });
      assert.deepEqual(said.ok && said.promises.map(({ state }) => state), ['taken', 'later', 'later']);
      assert.equal((await people.purse({ userId: me, wallet: mine })).promised, '10');
      const one = terms(world, '0.01', { validFrom: later(world, 2 * DAY - 60), diesAt: later(world, 3 * DAY) });
      assert.deepEqual(await people.take({ userId: me, wallet: mine, takes: [one] }), { ok: false, code: 'money.over_day' });
    },
  ],
  [
    'the card and the wallet use up the same day, however often it is said, and what comes back to Spending gives its part back',
    async (world) => {
      const [mine, me] = [world.wallet(), world.someone()];
      const [people, spending, payer] = [world.door('people-pay'), world.spending(), world.payer(me)];
      await world.give(mine, '100');
      const left = (amount: string, key = `card:${++made}`) => ({ userId: me, key, asset: 'USDC' as const, amount });
      const take = async (what: ReturnType<typeof left>, happened = false) => {
        const { again, ...said } = await spending.take({ ...what, counts: 'day', happened });
        assert.equal(again === null, said.ok);
        return said;
      };
      const wallet = async (amount: string) => (await people.take({ userId: me, wallet: mine, takes: [terms(world, amount)] })).ok;
      const hold = left('30');
      assert.deepEqual(await take(hold), { ok: true, limited: false, left: null });
      assert.deepEqual([(await payer.day('50')).used, (await payer.open()).ward.used], ['30', '30']);
      assert.deepEqual(await take(hold), { ok: true, limited: true, left: '20' });
      assert.equal(await wallet('20.000001'), false);
      assert.ok(await wallet('15'));
      assert.deepEqual(await take(left('5.000001')), { ok: false, limited: true, left: '5' });
      assert.deepEqual(await take(left('5')), { ok: true, limited: true, left: '0' });
      await assert.rejects(take({ ...hold, amount: '31' }));
      await assert.rejects(take({ ...hold, userId: world.someone() }));
      await assert.rejects(spending.back({ ...hold, amount: '30.000001' }));
      for (const amount of ['10', '4', '10']) await spending.back({ ...hold, amount });
      assert.equal((await payer.open()).ward.used, '40');
      const read = await spending.read({ userId: me, asset: 'USDC' });
      assert.deepEqual([read.day.left, sumOf(read.day.frees), read.bill.limited], ['10', '40', false]);
      // It has left already, so a no would only hide it.
      assert.deepEqual(await take(left('25'), true), { ok: true, limited: true, left: '0' });
      assert.equal((await payer.open()).ward.used, '65');
      // 15 above the limit: the first 15 that are a day old bring nothing yet.
      const over = (await spending.read({ userId: me, asset: 'USDC' })).day;
      assert.deepEqual([over.left, sumOf(over.frees)], ['0', '50']);
      assert.equal(await wallet('0.000001'), false);
      // More than a whole day never fits, and money that is set aside for a bill counts for itself.
      assert.equal((await spending.take({ ...left('50.000001'), counts: 'day', happened: false })).again, null);
      assert.ok((await spending.take({ ...left('400'), counts: 'bill', happened: false })).ok);
      assert.equal((await payer.open()).ward.used, '65');
    },
  ],
  [
    'a move that never happened gives its part of the day back once, also when that is said before the question arrives',
    async (world) => {
      const me = world.someone();
      const [spending, payer] = [world.spending(), world.payer(me)];
      const left = (key: string) => ({ userId: me, key, asset: 'USDC' as const, amount: '40' });
      const take = (key: string) => spending.take({ ...left(key), counts: 'day', happened: false });
      const [first, late, other] = [`card:${++made}`, `card:${++made}`, `card:${++made}`];
      await payer.day('50');
      assert.ok((await take(first)).ok);
      assert.equal((await take(other)).ok, false);
      for (let i = 0; i < 2; i++) await spending.back(left(first));
      assert.equal((await payer.open()).ward.used, '0');
      await spending.back(left(late));
      // Both are over for good, so an answer that was still on its way counts nothing.
      await assert.rejects(take(first));
      await assert.rejects(take(late));
      assert.equal((await payer.open()).ward.used, '0');
      assert.ok((await take(`${first}#2`)).ok);
      assert.equal((await payer.open()).ward.used, '40');
    },
  ],
  [
    'a receipt names what it was for, the transfer that paid it, and what came back of it',
    async (world) => {
      const [mine, theirs] = [world.wallet(), world.wallet()];
      const [me, them, door] = [world.someone(), world.someone(), world.door('get-paid')];
      await world.give(mine, '20');
      const paid = terms(world, '20', { to: theirs, toUser: them, what: { kind: 'purchase', title: 'A course', payee: 'sam' } });
      assert.ok((await door.take({ userId: me, wallet: mine, takes: [paid] })).ok);
      await world.pay(mine, paid);
      await world.pass(LONG);
      const back = terms(world, '5', { to: mine, refunds: paid.key, what: { kind: 'refund', title: 'A course', payee: null } });
      assert.ok((await door.take({ userId: them, wallet: theirs, takes: [back] })).ok);
      assert.deepEqual(
        (await world.payer(me).receipts()).map(({ refunded }) => refunded),
        ['0'],
      );
      await world.pay(theirs, back);
      await world.pass(4);
      const [one, ...rest] = await world.payer(me).receipts();
      assert.equal(rest.length, 0);
      assert.ok(one?.fact);
      assert.deepEqual([one.what.title, one.fact.amount, one.refunded, one.isRefund], ['A course', '20', '5', false]);
      assert.equal(one.refundedBy.length, 1);
      assert.notEqual(one.refundedBy[0]?.id, one.fact.id);
      // Whoever gives it back has that as a payment of their own, and sees nothing of what the other one paid.
      const [given, ...others] = await world.payer(them).receipts();
      assert.equal(others.length, 0);
      assert.deepEqual([given?.isRefund, given?.fact?.id], [true, one.refundedBy[0]?.id]);
      // A line of another list finds the same receipt, and only its owner does.
      const [came] = one.refundedBy;
      assert.ok(came);
      const [went = '', gave = ''] = [one.fact.id, came.id].map((id) => id.split(':')[1]);
      assert.deepEqual(await world.payer(me).whatFor(went), { paid: [one], refundOf: [] });
      assert.deepEqual(await world.payer(me).whatFor(gave), { paid: [], refundOf: [one] });
      assert.deepEqual(await world.payer(them).whatFor(gave), { paid: [given], refundOf: [] });
      assert.deepEqual(await world.payer(them).whatFor(went), { paid: [], refundOf: [] });
      assert.deepEqual(await world.payer(me).whatFor(`0x${'5a'.repeat(32)}`), { paid: [], refundOf: [] });
    },
  ],
];
