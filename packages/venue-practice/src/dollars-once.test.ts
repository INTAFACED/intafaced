import { expect, it } from 'vitest';
import { subAccountTransferAssetOf, type VenueIntent } from '@intafaced/venue-contracts';
import { freshFiles } from './fresh-file.testkit.js';
import { a, market, money, person, send, signed, world, type Person, type World } from './practice.testkit.js';

const freshFile = freshFiles();
let nth = 0;
const move = (subAccount: string, amount: string, direction: 'into_sub_account' | 'out_of_sub_account'): VenueIntent => ({
  kind: 'sub_account_transfer',
  subAccount,
  direction,
  asset: subAccountTransferAssetOf({}, 'USDC'),
  amount: a(amount),
  moveKey: `test:once:${++nth}`,
});
async function withRun(name: string) {
  const w = world({ path: freshFile() });
  w.live('BTC', { bid: '60000', ask: '60010' });
  const who = person(name);
  const opened = await send(w, who, { kind: 'create_sub_account', name: 'run', subAccountKey: `test:once:${++nth}` });
  if (!opened.definite || !opened.accepted || !opened.venueRef) throw new Error('not opened');
  const run: Person = { ...who, account: { ...who.account, subAccount: opened.venueRef } };
  await send(w, who, move(opened.venueRef, '4000', 'into_sub_account'));
  return { w, who, run, id: opened.venueRef };
}
const seen = async (w: World, who: Person) => (await w.venue.practiceRuns(who.account)).value;

// Catches: dollars that are counted twice, or are gone, because some stand on an account beside the one that gets more or begins again.
it('counts every dollar once through more dollars, a fresh start and the way back', async () => {
  const { w, who, run } = await withRun('once');
  const { turn, now } = await seen(w, who);
  // What stands beside the account isn't lost: it made nothing.
  expect(now).toMatchObject({
    worth: a('6000'),
    made: a('0'),
    strategies: { accounts: 1, worth: a('4000'), whole: { worth: a('10000') } },
  });
  await w.venue.addToRun(who.account, { turn, nth: 0, amount: a('500') });
  await w.venue.addToRun(who.account, { turn, nth: 0, amount: a('500') });
  expect([await money(w, who), await money(w, run)]).toEqual(['6500', '4000']);
  expect((await seen(w, who)).now).toMatchObject({ added: a('500'), made: a('0') });

  const fresh = (await w.venue.startRun(who.account, { turn, start: a('10000') })).value;
  expect(fresh).toMatchObject({
    refused: null,
    now: { worth: a('10000'), added: a('0'), made: a('0') },
    kept: [{ worth: a('6500'), strategies: { worth: a('4000'), whole: { worth: a('10500') } } }],
  });
  expect(fresh.now.strategies).toBeNull();
  await w.venue.addToRun(who.account, { turn, nth: 1, amount: a('500') });
  expect(await money(w, who)).toBe('10000');

  await w.venue.bringRunBack(who.account, { turn: fresh.turn, run: fresh.kept[0]!.run });
  expect([await money(w, who), await money(w, run)]).toEqual(['6500', '4000']);
});

// Catches: dollars of the account before that reach the fresh one, with a move that was signed before it or one that is signed after.
it('brings no dollar of the account before into the fresh one', async () => {
  const { w, who, id } = await withRun('across');
  const early = await signed(w, who, move(id, '4000', 'out_of_sub_account'));
  const { turn } = await seen(w, who);
  await w.venue.startRun(who.account, { turn, start: a('10000') });
  const late = await w.venue.submit(early.prepared, early.signature).catch((error: unknown) => error);
  expect(late).not.toMatchObject({ accepted: true });
  await expect(send(w, who, move(id, '4000', 'out_of_sub_account'))).rejects.toMatchObject({ refusal: { code: 'unknown_sub_account' } });
  expect(await money(w, who)).toBe('10000');
});

// Catches: a profit made beside the account that is told as a loss or a profit of the account itself.
it('tells what each account made on its own', async () => {
  const { w, who, run, id } = await withRun('made');
  await send(w, run, market('buy', { amount: '0.05', price: '61000' }));
  expect((await seen(w, who)).now).toMatchObject({ open: 0, strategies: { open: 1, whole: { open: 1 } } });
  w.live('BTC', { bid: '62000', ask: '62010' });
  await send(w, run, market('sell', { amount: '0.05', price: '60000', reduceOnly: true }));
  const has = await money(w, run);
  expect(a(has)).toBeGreaterThan(a('4000'));
  const made = a(has) - a('4000');
  const withRuns = { accounts: 1, worth: a(has), made, open: 0, whole: { worth: a('10000') + made, made, open: 0 } };
  expect((await seen(w, who)).now.strategies).toEqual(withRuns);
  expect((await w.venue.accountSummary(who.account)).value).toMatchObject({ equity: a('6000'), strategies: withRuns });
  expect((await w.venue.accountSummary(run.account)).value).not.toHaveProperty('strategies');
  await send(w, who, move(id, has, 'out_of_sub_account'));
  // The money is back, and what was made there still counts for the whole.
  expect((await seen(w, who)).now).toMatchObject({
    made: a('0'),
    strategies: { accounts: 0, worth: a('0'), made, whole: { worth: a('10000') + made, made } },
  });
  expect(a(await money(w, who))).toBe(a('6000') + a(has));
  expect((await seen(w, who)).now.made).toBe(a('0'));
});

// Catches: a second figure for somebody who has no strategies, where nothing may look different.
it('says nothing about strategies to somebody who has none', async () => {
  const w = world({ path: freshFile() });
  w.live('BTC', { bid: '60000', ask: '60010' });
  const who = person('none');
  await send(w, who, market('buy', { amount: '0.05', price: '61000' }));
  expect((await seen(w, who)).now.strategies).toBeNull();
  expect((await w.venue.accountSummary(who.account)).value).not.toHaveProperty('strategies');
});
