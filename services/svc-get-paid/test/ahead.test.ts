import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { usd, World } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w.stop());

// Catches: a sum of the days ahead that counts what nobody signed, what somebody stopped, or a price that isn't asked any more.
it('a leader sees what is signed for the next 30 days, and who goes', async () => {
  const maya = await w.person('maya');
  const { offer } = await w.club(maya, { every: 'week' });
  const ahead = async () => {
    const { ahead: is } = await w.ok(maya, call.MORNING_READ);
    return is && { ...is, goes: is.goes.map((g) => [g.name, g.why]), days: is.days.map((d) => [d.amount, d.count]) };
  };
  expect(await ahead()).toMatchObject({ amount: '0', count: 0, days: [], goes: [] });
  const sam = await w.stranger(500);
  const id = await w.buy(sam, offer.code);
  await w.join(sam, id);
  await w.until('the first week', sam, id, (p) => p.state === 'on');
  const paidUntil = new Date((Number(w.app.head?.time) + 3 * 86_400) * 1000).toISOString();
  await w.ok(maya, call.MEMBERS_BRING, { params: { id: offer.id }, body: { people: [{ name: '@ana', paidUntil }] } });
  // They signed for twelve weeks, and four of those begin within 30 days. What has come already is no part of it.
  const week = ['50', 1];
  expect(await ahead()).toMatchObject({ amount: '200', count: 4, days: [week, week, week, week], goes: [['@ana', 'unsigned']], more: 0 });
  await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '40' } });
  expect(await ahead()).toMatchObject({ amount: '160', count: 4 });
  const { toSign } = await w.ok(sam, call.OPEN_BUY_STOP, { params: { id }, body: {} });
  await w.ok(sam, call.OPEN_BUY_STOP_SIGN, { params: { id }, body: await w.signed(sam.wallet, toSign) });
  const { goes, ...none } = (await ahead()) ?? { goes: [] };
  expect(none).toMatchObject({ amount: '0', count: 0, days: [] });
  expect(goes).toEqual([
    ['@ana', 'unsigned'],
    [expect.stringMatching(/^@guest_\d+$/), 'stopped'],
  ]);
  expect(await w.balance(sam)).toBe(usd(450));
  // Nobody else sees any of it.
  expect((await w.ok(await w.person('eve'), call.MORNING_READ)).ahead).toMatchObject({ count: 0, goes: [] });
});
