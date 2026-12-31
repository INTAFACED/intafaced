import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newKey } from './practice-town/people.js';
import { until, usd, World, type Human } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w.stop());

const morning = (who: Human) => w.ok(who, call.MORNING_READ);

describe('at the door', () => {
  it('is charged once they are in, and never before', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya);
    const sam = await w.stranger(100);
    const id = await w.buy(sam, offer.code);
    await w.rounds(4);
    const outside = await w.read(sam, id);
    expect([outside.state, outside.seat?.state, outside.payments[0]?.state, outside.payments[0]?.why]).toEqual([
      'door',
      'link',
      'held',
      'seat',
    ]);
    expect(await w.balance(sam)).toBe(usd(100));
    await w.join(sam, id);
    const inside = await w.until('them to be in and charged', sam, id, (p) => p.state === 'on');
    expect(inside.seat?.state).toBe('in');
    expect(await w.balance(maya)).toBe(usd(50));
    expect(inside.payments.filter((p) => p.state === 'planned')).toHaveLength(call.MOST_MONTHS - 1);
    expect((await morning(maya)).members).toMatchObject({ now: 1, fresh: 1 });
  });

  it('whoever empties the wallet before they are charged is out again, and is never charged for it later', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya);
    const sam = await w.stranger(50);
    const id = await w.buy(sam, offer.code);
    // The money goes somewhere else between the signature and the door.
    const lee = await w.person('lee');
    const other = await w.offer(lee);
    const again = randomUUID();
    const { toSign } = await w
      .ok(sam, call.OPEN_BUYS_CREATE, { params: { code: other.code }, body: { id: again, wallet: sam.wallet.address } })
      .catch(() => ({ toSign: [] }));
    expect(toSign, 'one dollar isn’t promised twice').toEqual([]);
    await w.chain.empty(sam.wallet.address);
    await w.join(sam, id);
    // The time they have to put it right begins with the first try.
    await w.until('them to be let in and short', sam, id, (p) => p.seat?.state === 'in' && p.payments[0]?.why === 'money');
    await w.wait(200n);
    await w.until('them to be out again', sam, id, (p) => p.state === 'over');
    await until('the door to be shut', () => w.read(sam, id), { good: (p) => p.seat?.state === 'out' });
    await w.chain.mint(sam.wallet.address, usd(50));
    await w.rounds(6);
    expect(await w.balance(sam)).toBe(usd(50));
    expect(await w.balance(maya)).toBe(0n);
  });

  it('whoever leaves the group isn’t charged again unless they say so', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = await w.buy(sam, offer.code);
    const door = (await w.read(sam, id)).seat?.door ?? '';
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    await w.chat(sam.browser, door, 'leave');
    expect((await w.until('it to be noticed', sam, id, (p) => p.seat?.state === 'left')).asks).toBe('stop');
    await w.wait(7n * 86_400n + 60n);
    await w.rounds(5);
    expect((await w.read(sam, id)).payments[1]).toMatchObject({ state: 'held', why: 'left' });
    expect(await w.balance(maya)).toBe(usd(50));
    await w.chat(sam.browser, door, 'join');
    await w.until('them to be back and charged', sam, id, (p) => p.state === 'on' && p.payments[1]?.state === 'arrived');
    expect(await w.balance(maya)).toBe(usd(100));
  });

  it('while the doorman is out of the group nobody is charged, nobody can buy, and the leader is told', async () => {
    const maya = await w.person('maya');
    const { offer, leaderIn, group } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    const door = `${w.env.GET_PAID_TELEGRAM_LINK}/x?startgroup=none`;
    await w.chat(leaderIn, door, 'remove_doorman');
    await until('the trouble to be known', () => w.ok(maya, call.GROUP_READ, { params: { id: group.id } }), {
      good: (g) => g.state === 'trouble',
    });
    expect((await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })).shut).toBe('door');
    expect((await morning(maya)).needs.map((n) => n.what)).toEqual(['door']);
    await w.wait(7n * 86_400n + 60n);
    await w.rounds(5);
    expect((await w.read(sam, id)).payments[1]).toMatchObject({ state: 'held', why: 'door' });
    expect(await w.balance(maya)).toBe(usd(50));
    await w.chat(leaderIn, door, 'let_doorman_back');
    await w.until('it to go on', sam, id, (p) => p.payments[1]?.state === 'arrived');
  });

  it('one person has one place, and is never charged for a second one beside it', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const first = await w.buy(sam, offer.code);
    await w.join(sam, first);
    await w.until('the first week', sam, first, (p) => p.state === 'on');
    const other = { ...sam, wallet: (await w.stranger(500)).wallet };
    const second = await w.buy(other, offer.code);
    const door = (await w.read(other, second)).seat?.door ?? '';
    await w.chat(sam.browser, door, 'open');
    await until('the doorman to say so', () => w.chat(sam.browser, door, 'look'), {
      good: (c) => c.said.some((s) => s.words.includes('already')),
    });
    await w.chat(sam.browser, door, 'join');
    await w.rounds(6);
    expect((await w.read(other, second)).state).toBe('door');
    expect(await w.balance(other)).toBe(usd(500));
  });

  it('a made-up leader stands ready, and whoever tries it is in and charged beside others', async () => {
    const zoe = await w.person('zoe');
    const { example, practice } = await until('the leader to be there', () => morning(zoe), { good: (m) => m.example !== null });
    expect(practice).toBe(true);
    const code = example ?? '';
    const page = await w.ok(null, call.PAGE_READ, { params: { code } });
    expect([page.shut, page.every, page.group?.ready]).toEqual([null, 'minute', true]);
    const sam = await w.stranger(500);
    const id = await w.buy(sam, code);
    const door = (await w.read(sam, id)).seat?.door ?? '';
    await w.join(sam, id);
    await w.until('them to be in and charged', sam, id, (p) => p.seat?.state === 'in' && p.payments[0]?.state === 'arrived');
    await until('others to come', () => w.chat(sam.browser, door, 'look'), {
      good: (c) => c.people.filter((p) => p.is === 'member').length > 2,
    });
  });

  it('a channel works as a group does', async () => {
    const maya = await w.person('maya');
    const waits = await w.ok(maya, call.GROUPS_CREATE, { body: { id: randomUUID(), chat: 'telegram' } });
    await w.chat(newKey(), waits.channelDoor ?? '', 'open_channel');
    const group = await until('the doorman to stand there', () => w.ok(maya, call.GROUP_READ, { params: { id: waits.id } }), {
      good: (g) => g.state === 'ready',
    });
    expect(group.title).toBe('My trading channel');
    const offer = await w.offer(maya, { kind: 'member', every: 'month', group: group.id });
    const sam = await w.stranger(50);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('them to be in and charged', sam, id, (p) => p.state === 'on' && p.seat?.state === 'in');
  });

  it('whoever leaves while the doorman is out isn’t charged once it is back', async () => {
    const maya = await w.person('maya');
    const { offer, leaderIn, group } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = await w.buy(sam, offer.code);
    const theirs = (await w.read(sam, id)).seat?.door ?? '';
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    const door = `${w.env.GET_PAID_TELEGRAM_LINK}/x?startgroup=none`;
    const isNow = (state: string) =>
      until(`the doorman to be ${state}`, () => w.ok(maya, call.GROUP_READ, { params: { id: group.id } }), {
        good: (g) => g.state === state,
      });
    await w.chat(leaderIn, door, 'remove_doorman');
    await isNow('trouble');
    // Nobody tells us of this one.
    await w.chat(sam.browser, theirs, 'leave');
    await w.wait(7n * 86_400n + 60n);
    await w.chat(leaderIn, door, 'let_doorman_back');
    await isNow('ready');
    expect((await w.until('it to be noticed', sam, id, (p) => p.seat?.state === 'left')).asks).toBe('stop');
    await w.rounds(5);
    expect((await w.read(sam, id)).payments[1]).toMatchObject({ state: 'held', why: 'left' });
    expect(await w.balance(maya)).toBe(usd(50));
  });
});
