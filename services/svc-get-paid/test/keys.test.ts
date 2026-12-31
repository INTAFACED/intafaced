import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browserOf } from '../src/ids.js';
import { newKey } from './practice-town/people.js';
import { until, World, type Stranger } from './support/world.js';

/** The key of a purchase opens it for whoever has it. So it is nowhere where somebody else reads: no log, no list of the leader, no group. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.startApart('never', { log: 'trace' });
});
afterAll(() => w.stop());

it('a new key ends the old one, and neither is in a log, in what the leader sees, or in the chat', async () => {
  const maya = await w.person('maya');
  const { offer, group } = await w.club(maya, { every: 'week' });
  const sam = await w.stranger(500);
  // Who they are in the chat is one thing, and what opens their purchase another.
  const account = newKey();
  const id = await w.buy(sam, offer.code);
  await w.join({ ...sam, account }, id);
  await w.until('the first week', sam, id, (p) => p.state === 'on');

  const next: Stranger = { ...sam, browser: newKey() };
  const change = { params: { id }, body: { browser: browserOf(next.browser) } };
  expect(await w.no(await w.stranger(), call.OPEN_BUY_REKEY, change)).toBe('404 get_paid.not_found');
  expect(await w.no(next, call.OPEN_BUY_REKEY, change)).toBe('404 get_paid.not_found');
  expect((await w.ok(sam, call.OPEN_BUY_REKEY, change)).id).toBe(id);
  // With the old one nothing can be read, signed, stopped or changed any more.
  expect(await w.no(sam, call.OPEN_BUY_READ, { params: { id } })).toBe('404 get_paid.not_found');
  expect(await w.no(sam, call.OPEN_BUY_WORDS, { params: { id } })).toBe('404 get_paid.not_found');
  expect(await w.no(sam, call.OPEN_BUY_STOP, { params: { id } })).toBe('404 get_paid.not_found');
  expect(await w.no(sam, call.OPEN_BUY_REKEY, change)).toBe('404 get_paid.not_found');
  await w.ok(next, call.OPEN_BUY_STOP, { params: { id } });
  expect((await w.read(next, id)).state).toBe('ends');
  // A refused call and one that fails are logged differently from one that works.
  await w.ask(next, call.OPEN_BUY_READ, { params: { id: randomUUID() } });

  const seen = {
    'the log': w.log,
    'the leader’s morning': JSON.stringify(await w.ok(maya, call.MORNING_READ)),
    'the list of members': JSON.stringify(await w.ok(maya, call.MEMBERS_READ, { params: { id: offer.id } })),
    'the group': JSON.stringify(await w.ok(maya, call.GROUP_READ, { params: { id: group.id } })),
    'the page': JSON.stringify(await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })),
    // It is written down a moment after it happened.
    'the chat': await until('the chat to be kept', () => readFileSync(w.townFile, 'utf8'), { good: (all) => all.includes(account) }),
  };
  expect(seen['the log']).toContain('/v1/open/buys/:id');
  expect(seen['the chat']).toContain('My trading group');
  for (const [where, text] of Object.entries(seen))
    for (const { browser } of [sam, next])
      for (const secret of [browser, browserOf(browser)]) expect(text.includes(secret), where).toBe(false);
});
