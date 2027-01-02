import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newKey } from './practice-town/people.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** A place in a Discord server is a role: the doorman gives it to whoever has paid and takes it when their time is over. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w.stop());

const WEEK = 7n * 86_400n;
interface Server {
  readonly server: string;
  readonly role: string;
}
async function serverOf(group: call.Group): Promise<Server> {
  const [row] = await w.app.sql<Server[]>`SELECT chat_id AS server, role_id AS role FROM groups WHERE given = ${group.id}`;
  if (!row) throw new Error('no such group');
  return row;
}
const accountOf = async (id: string): Promise<string> =>
  (await w.app.sql<{ account: string }[]>`SELECT account FROM members WHERE given = ${id}`)[0]?.account ?? '';
/** What Discord itself says, as another bot of the leader would read it. */
async function inDiscord(path: string, method = 'GET'): Promise<{ status: number; json: { roles?: string[] } }> {
  const answer = await fetch(`${w.env.GET_PAID_DISCORD_API}${path}`, { method, headers: { authorization: 'Bot another' } });
  return { status: answer.status, json: (await answer.json()) as { roles?: string[] } };
}
async function has({ server, role }: Server, account: string): Promise<'the role' | 'no role' | 'not there'> {
  const { status, json } = await inDiscord(`/guilds/${server}/members/${account}`);
  return status !== 200 ? 'not there' : json.roles?.includes(role) ? 'the role' : 'no role';
}
/** A member who has paid for a week and sits in the server. */
async function member(maya: Human) {
  const { offer, group, leaderIn } = await w.club(maya, { every: 'week' }, 'discord');
  const sam = await w.stranger(500);
  const id = await w.buy(sam, offer.code);
  const door = (await w.read(sam, id)).seat?.door ?? '';
  const came = await w.sayYes(sam.browser, door);
  expect(came).toMatchObject({ code: offer.code, group: null, says: 'You’re in My trading server. The rooms for members open now.' });
  await w.until('the first week', sam, id, (p) => p.state === 'on' && p.seat?.state === 'in');
  return { sam, id, door, offer, group, leaderIn, at: await serverOf(group), account: await accountOf(id) };
}

describe('a group in Discord', () => {
  it('opens to whoever has paid, with one yes, and shuts when their time is over without putting them out of the server', async () => {
    const maya = await w.person('maya');
    const { sam, id, at, account, offer } = await member(maya);
    expect(await has(at, account)).toBe('the role');
    expect(await w.balance(maya)).toBe(usd(50));
    // Somebody who only signs and never comes through the door is charged nothing.
    const eve = await w.stranger(100);
    await w.buy(eve, offer.code);
    await w.rounds(4);
    expect(await w.balance(eve)).toBe(usd(100));

    const { toSign } = await w.ok(sam, call.OPEN_BUY_STOP, { params: { id } });
    await w.ok(sam, call.OPEN_BUY_STOP_SIGN, { params: { id }, body: await w.signed(sam.wallet, toSign) });
    await w.wait(WEEK + 60n);
    await until('the rooms to shut', () => has(at, account), { good: (is) => is === 'no role' });
    expect(await w.balance(maya)).toBe(usd(50));
  });

  it('is only ever given by whoever asked for it, and a yes works once', async () => {
    const [maya, eve] = await Promise.all([w.person('maya'), w.person('eve')]);
    const waits = await w.ok(maya, call.GROUPS_CREATE, { body: { id: randomUUID(), chat: 'discord' } });
    const { back } = await w.chat(newKey(), waits.door ?? '', 'open');
    if (back === null) throw new Error('nobody came back');
    // Whoever hands their own link to somebody with a server gets nothing for it, signed in or not.
    expect(await w.no(eve, call.GROUP_ARRIVE, { body: back })).toBe('404 get_paid.not_found');
    expect(await w.no(null, call.OPEN_ARRIVE, { body: back })).toBe('404 get_paid.not_found');
    expect(await w.no(null, call.GROUP_ARRIVE, { body: back })).toBe('401 get_paid.sign_in');
    expect((await w.ok(maya, call.GROUP_ARRIVE, { body: back })).group).toBe(waits.id);
    expect((await w.ok(maya, call.GROUP_READ, { params: { id: waits.id } })).state).toBe('ready');
    expect(await w.no(maya, call.GROUP_ARRIVE, { body: back })).toBe('409 get_paid.over');
    expect((await w.ok(maya, call.MORNING_READ)).chats.toSorted()).toEqual(['discord', 'telegram']);
  });

  it('lets nobody in who hasn’t signed, and gives one place to one person', async () => {
    const maya = await w.person('maya');
    const { sam, door, offer, at } = await member(maya);
    // The door of somebody who has it, opened by another account.
    const other = newKey();
    expect((await w.sayYes(other, door)).says).toContain('Somebody has opened this door already');
    // Bought and not signed: there is no door yet.
    const eve = await w.stranger(100);
    const id = randomUUID();
    const { purchase } = await w.ok(eve, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body: { id, wallet: eve.wallet.address } });
    expect(purchase.seat?.door ?? null).toBeNull();
    // The same person with a second wallet isn't charged beside the first.
    const again: Stranger = { browser: sam.browser, wallet: (await w.stranger(500)).wallet };
    const second = await w.buy(again, offer.code);
    expect((await w.sayYes(sam.browser, (await w.read(again, second)).seat?.door ?? '')).says).toContain('You have a place here already');
    await w.rounds(4);
    expect(await w.balance(again)).toBe(usd(500));
    expect(at.role).toMatch(/^\d+$/);
  });

  it('isn’t charged for after they left, until they come back by their door', async () => {
    const maya = await w.person('maya');
    const { sam, id, door, at, account } = await member(maya);
    await w.chat(sam.browser, door, 'leave');
    await w.until('it to be noticed', sam, id, (p) => p.seat?.state === 'left');
    await w.wait(WEEK + 60n);
    await w.rounds(5);
    expect((await w.read(sam, id)).payments[1]).toMatchObject({ state: 'held', why: 'left' });
    expect(await w.balance(maya)).toBe(usd(50));
    // The door that stands on their page now, and no other.
    await w.sayYes(sam.browser, (await w.read(sam, id)).seat?.door ?? '');
    await w.until('them to be back and charged', sam, id, (p) => p.payments[1]?.state === 'arrived');
    expect(await has(at, account)).toBe('the role');
  });

  it('stays shut for somebody whose role the leader took, and opens again for everybody when the role itself was deleted', async () => {
    const maya = await w.person('maya');
    const { sam, id, door, group, at, account } = await member(maya);
    await inDiscord(`/guilds/${at.server}/roles/${at.role}`, 'DELETE');
    // Whoever is looked at before the group is.
    await w.app.sql`UPDATE groups SET checked_at = now() + interval '1 hour' WHERE given = ${group.id}`;
    await w.app.sql`UPDATE members SET chat_asked_at = NULL WHERE given = ${id}`;
    const now = await until('a new role', () => serverOf(group), { good: (g) => g.role !== at.role });
    await until('them to have it', () => has(now, account), { good: (is) => is === 'the role' });
    await w.until('them to count as in', sam, id, (p) => p.seat?.state === 'in');

    await inDiscord(`/guilds/${at.server}/members/${account}/roles/${now.role}`, 'DELETE');
    await w.until('it to be noticed', sam, id, (p) => p.seat?.state === 'refused');
    expect((await w.sayYes(sam.browser, door)).says).toContain('Whoever runs this group has put you out');
    // Leaving and coming again doesn't undo it.
    await w.chat(sam.browser, door, 'leave');
    await w.rounds(5);
    await w.chat(sam.browser, door, 'join');
    expect((await w.sayYes(sam.browser, door)).says).toContain('Whoever runs this group has put you out');
    await w.wait(WEEK + 60n);
    await w.rounds(5);
    expect(await has(now, account)).toBe('no role');
    expect(await w.balance(maya)).toBe(usd(50));
    // Only the leader can, and they do it in Discord itself.
    await inDiscord(`/guilds/${at.server}/members/${account}/roles/${now.role}`, 'PUT');
    await w.until('them to be in again', sam, id, (p) => p.seat?.state === 'in');
  });

  it('never tells somebody who left and came back that the leader put them out, and tells it to whoever is banned', async () => {
    const maya = await w.person('maya');
    const { sam, id, door, at, account } = await member(maya);
    // Back by anybody's invitation before it was noticed: they are there without the rooms, and their own door opens them.
    await w.chat(sam.browser, door, 'leave');
    await w.chat(sam.browser, door, 'join');
    const left = await w.until('it to be noticed', sam, id, (p) => p.seat?.state === 'left');
    expect(left.can).toContain('door');
    await w.sayYes(sam.browser, left.seat?.door ?? '');
    await w.until('the rooms to open', sam, id, (p) => p.seat?.state === 'in');
    // Back by their own door before it was noticed.
    await w.chat(sam.browser, door, 'leave');
    await w.sayYes(sam.browser, door);
    await until('the rooms to open again', () => has(at, account), { good: (is) => is === 'the role' });
    await w.rounds(5);
    expect((await w.read(sam, id)).seat?.state).toBe('in');

    await inDiscord(`/guilds/${at.server}/bans/${account}`, 'PUT');
    expect((await w.sayYes(sam.browser, door)).says).toContain('Whoever runs this group has put you out');
    expect((await w.read(sam, id)).seat?.state).toBe('refused');
  });

  it('charges nobody while the bot is out of the server, and the leader lets it back in by the same way', async () => {
    const maya = await w.person('maya');
    const { sam, id, group, offer, leaderIn } = await member(maya);
    const read = () => w.ok(maya, call.GROUP_READ, { params: { id: group.id } });
    await w.chat(leaderIn, `${w.env.GET_PAID_DISCORD_LINK}/oauth2/authorize?scope=bot`, 'remove_doorman');
    const away = await until('the trouble to be known', read, { good: (g) => g.state === 'trouble' });
    expect(away.says).toBe('The bot isn’t in the server any more. Add it again.');
    expect((await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })).shut).toBe('door');
    await w.wait(WEEK + 60n);
    await w.rounds(5);
    expect((await w.read(sam, id)).payments[1]).toMatchObject({ state: 'held', why: 'door' });
    await w.sayYes(leaderIn, away.door ?? '', maya);
    expect((await read()).state).toBe('ready');
    await w.until('it to go on', sam, id, (p) => p.payments[1]?.state === 'arrived');
  });
});
