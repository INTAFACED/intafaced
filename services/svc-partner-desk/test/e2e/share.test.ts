/**
 * This service has a share of the points that one address may use at the venue in a minute. Others ask from the same address, so the share
 * is never passed. That is held against the venue's own count in every test that sets one, see `World.close`. Here are the hard cases.
 * Each test failed before the share was kept.
 */
import { afterEach, expect, it } from 'vitest';
import type { ReadyView } from '@intafaced/partner-desk-contract';
import { SMALLEST_SHARE } from '../../src/env.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
it('no share is set: nothing at all is asked, not even the time, and the refusal says so by its name', async () => {
  world = await World.open({ VENUE_WEIGHT_PER_MINUTE: '' });
  const leader = await world.person('0');
  await expect(leader.createDesk('No share', [{ address: leader.address, share: 50_000 }])).rejects.toMatchObject({
    code: 'owner.request_share_unset',
  });
  await pause(3_000);
  expect((await world.venueState()).requests.filter((r) => !r.fromTest)).toEqual([]);
});

it('a share that is too small for certainty about a lost order: readiness says so', async () => {
  world = await World.open({ VENUE_WEIGHT_PER_MINUTE: String(SMALLEST_SHARE - 1) });
  const share = async () => {
    const ready = (await (await fetch(`${world.serviceUrl}/ready`)).json()) as ReadyView;
    return ready.checks.find((c) => c.name === 'request share');
  };
  expect(await share()).toMatchObject({ ok: false, detail: expect.stringContaining(`it takes at least ${SMALLEST_SHARE}`) });
  world.settings.VENUE_WEIGHT_PER_MINUTE = String(SMALLEST_SHARE);
  await world.restart();
  expect(await share()).toEqual({ name: 'request share', ok: true, detail: `${SMALLEST_SHARE} points a minute` });
});

it('killed three times within a minute, and everybody asks at once after each start: what was asked before still counts', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  const members = [member, ...(await Promise.all([1, 2, 3, 4, 5, 6, 7].map(() => world.member(desk))))];
  world.settings.VENUE_WEIGHT_PER_MINUTE = '400';
  await world.restart();
  for (let life = 0; life < 4; life += 1) {
    if (life > 0) await world.restart();
    for (const end = Date.now() + 8_000; Date.now() < end; await pause(200))
      await Promise.all([
        leader.statement(desk.id).catch(() => null),
        ...members.map((m, n) => m.trade(`${life}-${n}-${Date.now()}`, { size: '0.001' }).catch(() => null)),
      ]);
  }
  const [, now] = await world.pointsInAMinute();
  process.stdout.write(`SHARE crashes ${JSON.stringify(now)}\n`);
  expect(now!.most).toBeLessThanOrEqual(400);
  // And it is not stuck afterwards.
  await until(
    'an order going through again',
    () =>
      member.trade(`later-${Date.now()}`, { size: '0.001' }).then(
        (o) => o.state,
        () => pause(1_000).then(() => 'refused'),
      ),
    (state) => state === 'filled',
  );
}, 300_000);

it('the statement says why Hyperliquid was not asked: no room here, or not reachable', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  await member.trade('one', { tif: 'Gtc', limitPrice: '40000' });
  const missed = (why: string) =>
    until(
      why,
      () => leader.statement(desk.id),
      (s) => s.venue_reached === false && s.venue_missed === why,
    );
  // So small that the readings of a page that keeps asking do not fit.
  world.settings.VENUE_WEIGHT_PER_MINUTE = '200';
  await world.restart();
  expect((await missed('no_room')).warnings).toContain('Hyperliquid could not be asked just now. This is what was known before.');
  world.settings.VENUE_WEIGHT_PER_MINUTE = '1000000';
  await world.restart();
  await until(
    'an answer',
    () => leader.statement(desk.id),
    (s) => s.venue_reached === true && s.venue_missed === null,
  );
  await world.set({ failing: ['userFillsByTime', 'referral', 'orderStatus', 'clearinghouseState', 'exchangeStatus'] });
  expect((await missed('not_reachable')).warnings).toContain('Hyperliquid could not be asked just now. This is what was known before.');
});
