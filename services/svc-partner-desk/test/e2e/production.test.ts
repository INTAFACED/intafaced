/** The way it runs on the real servers: members join and trade in INTAFACED's app, leaders read their pay here, and nobody is held in a group. */
import { afterAll, expect, it } from 'vitest';
import { World } from '../support/world.js';

let world: World;
afterAll(() => world?.close());

it('sends no order and lets nobody join from here, shows a leader their group, and a member can still leave and end the fee', async () => {
  world = await World.open();
  const { leader, member, desk } = await world.desk();
  const prepared = await member.prepare('before');
  const signature = await member.sign(prepared);
  const newcomer = await world.person();
  await world.restart(undefined, { PARTNER_DESK_PRODUCTION: 'on', PARTNER_DESK_APP_URL: 'https://app.example.com' });
  for (const person of [leader, member, newcomer]) await person.signIn();

  const sent = (await world.venueState()).orderMessages;
  const refused = expect.objectContaining({ code: 'member.only_in_the_app' });
  await expect(member.prepare('after')).rejects.toEqual(refused);
  await expect(member.submit(prepared.order.id, signature)).rejects.toEqual(refused);
  await expect(newcomer.join(desk.id, desk.inviteCode)).rejects.toEqual(refused);
  await expect(member.acceptSplit(desk.id, 1)).rejects.toEqual(refused);
  expect((await world.venueState()).orderMessages).toBe(sent);

  expect((await leader.desk(desk.id)).inviteCode).toBe(desk.inviteCode);
  const { approval } = await member.leave(desk.id);
  expect((await member.approve(desk.id, approval!)).state).toBe('confirmed');
  expect(await member.get('/v1/me')).toMatchObject({ memberOf: null });
});
