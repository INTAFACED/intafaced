/**
 * A world asks its own service and no other. Two that start at the same moment can be given the same port. The one that came too late once took
 * the other's answer for its own service's, and then asked a service that knew none of its people, or one that had ended (#19530).
 */
import { afterEach, expect, it, vi } from 'vitest';
import { call } from '../support/client.js';
import { World } from '../support/world.js';

/** The ports that are given out first, before any that is free. */
const given = vi.hoisted((): number[] => []);
vi.mock('@intafaced/feature-test-kit', async (original) => {
  const kit = await original<typeof import('@intafaced/feature-test-kit')>();
  return { ...kit, freePort: async () => given.shift() ?? kit.freePort() };
});

const worlds: World[] = [];
const open = async (): Promise<World> => {
  const world = await World.open();
  worlds.push(world);
  return world;
};
afterEach(async () => {
  given.length = 0;
  for (const world of worlds.splice(0)) await world.close();
});
const portOf = (url: string): number => Number(new URL(url).port);

it('a world whose port another service took first starts its own on the next one', async () => {
  const first = await open();
  const { leader, desk } = await first.desk();

  given.push(portOf(first.serviceUrl));
  const second = await open();
  expect(given).toEqual([]);
  expect(second.serviceUrl).not.toBe(first.serviceUrl);
  expect(second.service.ended).toBe(false);
  // Whoever signs in there is known in its own database, and the first world's service still answers for the first world.
  const other = await second.desk();
  expect(await second.sql`SELECT id FROM partner_desk.desks`).toEqual([{ id: other.desk.id }]);
  expect(await first.sql`SELECT id FROM partner_desk.desks`).toEqual([{ id: desk.id }]);
  await expect(leader.statement(desk.id)).resolves.toBeDefined();

  // The same after a restart, which is where it happened.
  given.push(portOf(first.serviceUrl));
  await second.restart();
  expect(given).toEqual([]);
  expect(second.serviceUrl).not.toBe(first.serviceUrl);
  await expect(other.leader.statement(other.desk.id)).resolves.toBeDefined();
  await expect(leader.statement(desk.id)).resolves.toBeDefined();
});

it('one more copy never takes the service it stands beside for itself', async () => {
  const world = await open();
  given.push(portOf(world.serviceUrl));
  const copy = await world.copy(async () => undefined);
  expect(given).toEqual([]);
  expect(copy).not.toBe(world.serviceUrl);
  await expect(call(copy, 'GET', '/health')).resolves.toMatchObject({ ok: true });
});
