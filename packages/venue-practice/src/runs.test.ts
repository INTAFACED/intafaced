import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { ZERO, type Amount } from '@intafaced/ledger-client/money';
import { practiceQuoteKey, withdrawalAssetOf, type UserVenuePracticeRuns } from '@intafaced/venue-contracts';
import { freshFiles } from './fresh-file.testkit.js';
import {
  a,
  BTC,
  f,
  fillsOf,
  key,
  market,
  money,
  openOf,
  positionOf,
  order,
  person,
  send,
  signed,
  world as worldIn,
  type Person,
  type World,
} from './practice.testkit.js';

const freshFile = freshFiles();
const world = (over: Parameters<typeof worldIn>[0] = {}): World => {
  const w = worldIn({ path: freshFile(), ...over });
  w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
  return w;
};
const seen = async (w: World, who: Person) => (await w.venue.practiceRuns(who.account)).value;
const fresh = async (w: World, who: Person, { turn }: Pick<UserVenuePracticeRuns, 'turn'>, start = '10000') =>
  (await w.venue.startRun(who.account, { turn, start: a(start) })).value;
const back = async (w: World, who: Person, { turn }: Pick<UserVenuePracticeRuns, 'turn'>, run: string) =>
  (await w.venue.bringRunBack(who.account, { turn, run })).value;
/** What the line of the account comes to: its worth now, and what it made since it began. */
const line = async (w: World, who: Person) => {
  const { accountValue, pnl } = (await w.venue.accountHistory(who.account, 'all')).value;
  return [accountValue, pnl].map((one) => one.known && one.value.at(-1)?.value);
};
/** Buys at 100,010 and sells at 99,990: 20 dollars for each coin, and the fees. */
async function loses(w: World, who: Person, amount = '0.1') {
  await send(w, who, market('buy', { amount, price: '101000' }));
  await send(w, who, market('sell', { amount, price: '99000', reduceOnly: true }));
}
const takesOut = (w: World, who: Person, amount: string) =>
  send(w, who, {
    kind: 'withdraw',
    asset: withdrawalAssetOf({}, 'USDC'),
    amount: a(amount),
    destination: who.wallet.address,
    withdrawalKey: key('withdraw'),
  });
const paid = (w: World, outcome: 'done' | 'failed' = 'done') => {
  for (const { account, nonce } of w.venue.pendingWithdrawals()) w.venue.settleWithdrawal(account, nonce, { outcome });
};
/** Every dollar ever written down in the file, by the kind of its entry. */
async function entries(w: World, kind?: string): Promise<Amount> {
  const db = new DatabaseSync(await w.copy(), { readOnly: true });
  const rows = db.prepare('SELECT kind, amount FROM entries').all() as { kind: string; amount: string }[];
  db.close();
  return rows.filter((r) => kind === undefined || r.kind === kind).reduce((sum, r) => sum + BigInt(r.amount), ZERO);
}

describe('a fresh start', () => {
  // Catches: somebody who lost everything with no way back, or whose lost trades stand in the new account or are gone from the old one.
  it('opens an account with its own dollars, and keeps the one before to the last digit', async () => {
    const w = world();
    const who = person('fresh');
    await loses(w, who);
    const [had, trades] = [await money(w, who), await fillsOf(w, who)];
    const drawn = await line(w, who);
    const first = await seen(w, who);
    expect(first).toMatchObject({ kept: [], holds: null, least: a('10000'), now: { start: a('10000'), made: a(had) - a('10000') } });

    const next = await fresh(w, who, first, '50000');
    expect(next.refused).toBe(null);
    expect(next.stands).not.toBe(first.stands);
    expect(await money(w, who)).toBe('50000');
    expect(await fillsOf(w, who)).toEqual([]);
    expect(next.now).toMatchObject({ start: a('50000'), worth: a('50000'), made: ZERO });
    expect(next.kept).toMatchObject([{ run: first.stands, start: a('10000'), worth: a(had), made: a(had) - a('10000') }]);

    // also after a restart, which adds every entry up again
    w.restart();
    w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    await loses(w, who, '0.2');
    const second = await money(w, who);
    const again = await back(w, who, await seen(w, who), first.stands);
    expect(again).toMatchObject({ refused: null, stands: first.stands, kept: [{ run: next.stands, start: a('50000'), worth: a(second) }] });
    expect(await money(w, who)).toBe(had);
    expect(await fillsOf(w, who)).toEqual(trades);
    expect(await line(w, who)).toEqual(drawn);

    // and it goes on from there
    await loses(w, who);
    expect(await fillsOf(w, who)).toHaveLength(trades.length + 2);
    w.restart();
    expect(await money(w, who)).not.toBe(had);
  });

  // Catches: two presses, two tabs or a call sent again that give the dollars twice.
  it('happens once for each press, whoever sends it again and however late', async () => {
    const w = world();
    const who = person('twice');
    await loses(w, who);
    const first = await seen(w, who);
    const both = await Promise.all([fresh(w, who, first), fresh(w, who, first, '100000')]);
    expect(both[1]).toMatchObject({ stands: both[0].stands, refused: null, now: { start: a('10000') } });
    expect(await entries(w, 'start')).toBe(a('20000'));

    // the first account is back, and only now the lost call arrives
    await back(w, who, both[0], first.stands);
    const late = await fresh(w, who, first);
    expect(late.stands).toBe(first.stands);
    w.restart();
    expect((await fresh(w, who, first)).stands).toBe(first.stands);
    expect(await entries(w, 'start')).toBe(a('20000'));
  });

  // Catches: a position, an order or a payment that is left behind without a word.
  it('waits until nothing is open and nothing is on its way', async () => {
    const w = world();
    const who = person('holds');
    const refused = async (why: string) => {
      const now = await seen(w, who);
      expect(now.holds).toBe(why);
      expect(await fresh(w, who, now)).toMatchObject({ stands: now.stands, refused: why });
    };
    const waiting = order('buy', { amount: '0.01', price: '90000' });
    await send(w, who, waiting);
    await refused('still_open');
    await send(w, who, { kind: 'cancel_order', symbol: BTC, clientOrderKey: waiting.clientOrderKey });
    await send(w, who, market('buy', { amount: '0.01', price: '101000' }));
    await refused('still_open');
    await send(w, who, market('sell', { amount: '0.01', price: '99000', reduceOnly: true }));
    const before = await money(w, who);
    await takesOut(w, who, '100');
    await refused('money_on_its_way');
    paid(w, 'failed');
    expect(await money(w, who)).toBe(before);
    const seenOnChain = {
      depositRef: '1:0xab:0',
      txHash: '0xab',
      asset: 'USDC',
      amount: a('25'),
      confirmations: 1,
      required: 3,
      reason: null,
    };
    w.venue.trackChainDeposit(who.account, { ...seenOnChain, status: 'confirming' });
    await refused('money_on_its_way');
    w.venue.credit(who.account, { asset: 'USDC', amount: a('25'), ref: '1:0xab:0' });
    w.venue.trackChainDeposit(who.account, { ...seenOnChain, status: 'credited', confirmations: 3 });
    expect((await fresh(w, who, await seen(w, who))).refused).toBe(null);
    expect(await money(w, who)).toBe('10000');
    // the same transfer told once more belongs to the account that has it
    expect(w.venue.credit(who.account, { asset: 'USDC', amount: a('25'), ref: '1:0xab:0' })).toBe(false);
  });

  it('refuses an hour of funding that isn’t paid yet, and lets go once it is', async () => {
    const w = world({ now: '2026-12-22T10:50:00Z' });
    const who = person('owes');
    await send(w, who, market('buy', { amount: '0.01', price: '101000' }));
    w.now = Date.parse('2026-12-22T11:00:05Z');
    w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    w.venue.tick();
    await send(w, who, market('sell', { amount: '0.01', price: '99000', reduceOnly: true }));
    expect((await fresh(w, who, await seen(w, who))).refused).toBe('money_on_its_way');
    w.rates.push({ timeMs: Date.parse('2026-12-22T11:00:00Z'), rate: '0.001', premium: null });
    w.now += 60_000;
    w.venue.tick();
    await w.venue.settleFunding();
    expect((await fresh(w, who, await seen(w, who))).refused).toBe(null);
  });

  // Catches: an old practice coin review accepted for a different run before the reviewing tab hears about it.
  it('keeps the run from the price review through preparation and submission in both directions', async () => {
    const w = world();
    const who = person('coins');
    await loses(w, who);
    const first = await seen(w, who);
    const quoted = (account: string) =>
      order('buy', {
        symbol: 'BTC-USDC',
        amount: '0.002',
        price: '101000',
        timeInForce: 'IOC',
        clientOrderKey: `convert:${who.account.owner}:${practiceQuoteKey(account, 'reviewed')}`,
      });
    const old = quoted(first.stands);
    await w.venue.preview(who.account, old);
    const ready = await signed(w, who, old);
    const next = await fresh(w, who, first);
    expect(next.stands).not.toBe(first.stands);
    const wrong = /account you had before/;
    await expect(w.venue.preview(who.account, old)).rejects.toThrow(wrong);
    await expect(signed(w, who, old)).rejects.toThrow(wrong);
    await expect(signed(w, who, { ...old, clientOrderKey: `convert:${who.account.owner}:cq-legacy123` })).rejects.toThrow(wrong);
    expect(await w.venue.submit(ready.prepared, ready.signature)).toMatchObject({ definite: true, accepted: false });
    expect([await money(w, who), await fillsOf(w, who)]).toEqual(['10000', []]);
    const current = quoted(next.stands);
    expect(await send(w, who, current)).toMatchObject({ definite: true, accepted: true });
    expect(await fillsOf(w, who)).toHaveLength(1);
    const again = await back(w, who, await seen(w, who), first.stands);
    expect(again.stands).toBe(first.stands);
    await expect(signed(w, who, current)).rejects.toThrow(wrong);
  });

  // Catches: an order or a withdrawal somebody reviewed on the old account, in another tab, that is carried out with the new dollars.
  it('never carries out on the new account what was signed for the one before', async () => {
    const w = world();
    const who = person('late');
    await loses(w, who);
    const buys = await signed(w, who, market('buy', { amount: '0.1', price: '101000' }));
    const leaves = await signed(w, who, {
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount: a('500'),
      destination: who.wallet.address,
      withdrawalKey: key('withdraw'),
    });
    const done = await signed(w, who, order('buy', { amount: '0.01', price: '90000' }));
    const first = await seen(w, who);
    await fresh(w, who, first);
    for (const { prepared, signature } of [buys, leaves, done])
      expect(await w.venue.submit(prepared, signature)).toMatchObject({ definite: true, accepted: false });
    expect([await money(w, who), await fillsOf(w, who)]).toEqual(['10000', []]);
    // sent once more, also after a restart, it is still not carried out
    w.restart();
    w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    expect(await w.venue.submit(buys.prepared, buys.signature)).toMatchObject({ definite: true, accepted: false });
    expect(await send(w, who, market('buy', { amount: '0.1', price: '101000' }))).toMatchObject({ definite: true, accepted: true });
  });

  it('gives only what there is to begin with, in whole dollars', async () => {
    const w = world();
    const who = person('amount');
    const now = await seen(w, who);
    for (const wrong of ['0', '-10000', '9999', '1000001', '10000.5'])
      expect(await fresh(w, who, now, wrong)).toMatchObject({ refused: 'not_an_amount', stands: now.stands });
    // one that nobody used is nothing to come back to
    expect(await fresh(w, who, now, '1000000')).toMatchObject({ refused: null, kept: [] });
    expect(await money(w, who)).toBe('1000000');
  });

  // Catches: one person bringing back, or seeing, the account of another.
  it('knows only the person’s own', async () => {
    const w = world();
    const [ann, ben] = [person('ann'), person('ben')];
    await loses(w, ann);
    const mine = await seen(w, ann);
    await fresh(w, ann, mine);
    const his = await seen(w, ben);
    expect(his.kept).toEqual([]);
    expect(await back(w, ben, his, mine.stands)).toMatchObject({ refused: 'not_kept', stands: his.stands });
    expect(await money(w, ben)).toBe('10000');
  });

  // Catches: dollars on top that end a trade that is open, read as profit, come twice from two windows, or go to the account that came after.
  it('gives more dollars in the middle of everything, once, and no result changes with them', async () => {
    const w = world();
    const who = person('more');
    const rests = order('buy', { amount: '0.01', price: '90000' });
    await send(w, who, market('buy', { amount: '0.1', price: '101000' }));
    await send(w, who, rests);
    w.live('BTC', { bid: '95000', ask: '95020', mark: '95000' });
    const [open, position, trades] = [await openOf(w, who), await positionOf(w, who), await fillsOf(w, who)];
    const [was, drawn, now] = [await money(w, who), await line(w, who), await seen(w, who)];
    expect(now).toMatchObject({ holds: 'still_open', add: { nth: 0 }, now: { added: ZERO } });
    const wanted = { turn: now.turn, nth: 0, amount: a('5000') };
    const then = (await w.venue.addToRun(who.account, wanted)).value;
    expect(then).toMatchObject({ turn: now.turn, refused: null, add: { nth: 1 }, now: { added: a('5000'), made: now.now.made } });
    // the other window saw the same account, and a lost answer is asked for again after a restart
    for (const amount of ['5000', '80000']) await w.venue.addToRun(who.account, { ...wanted, amount: a(amount) });
    w.restart();
    w.live('BTC', { bid: '95000', ask: '95020', mark: '95000' });
    await w.venue.addToRun(who.account, wanted);
    expect(a(await money(w, who)) - a(was)).toBe(a('5000'));
    expect([await openOf(w, who), await fillsOf(w, who)]).toEqual([open, trades]);
    expect(await positionOf(w, who)).toMatchObject({ size: position!.size, entryPrice: position!.entryPrice });
    expect((await line(w, who))[1]).toBe(drawn[1]);
    expect((await w.venue.arrivals(who.account)).value).toMatchObject([{ kind: 'transfer_in', asset: 'USDC', amount: a('5000') }]);
    for (const wrong of ['0', '-5000', '99', '100.5', '1000001'])
      expect((await w.venue.addToRun(who.account, { ...wanted, nth: 1, amount: a(wrong) })).value).toMatchObject({
        refused: 'not_an_amount',
      });

    // what was asked for on the account before never reaches the next one
    await send(w, who, market('sell', { amount: '0.1', price: '90000', reduceOnly: true }));
    await send(w, who, { kind: 'cancel_order', symbol: BTC, clientOrderKey: rests.clientOrderKey });
    const next = await fresh(w, who, await seen(w, who));
    expect(next).toMatchObject({ refused: null, add: { nth: 0 }, now: { added: ZERO }, kept: [{ added: a('5000') }] });
    await w.venue.addToRun(who.account, { ...wanted, nth: 0 });
    expect(await money(w, who)).toBe('10000');
  });

  it('is nothing for an account that begins with nothing', async () => {
    const w = world({ start: '0' });
    await expect(seen(w, person('none'))).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  });
});

// Catches: a dollar that is in two accounts, or in none, after money went out of one and into another.
it.each([1, 2, 3, 4, 5, 6])('no dollar is made or lost between the accounts and the wallet, whatever the order (%i)', async (seed) => {
  let s = seed * 7919;
  const roll = (to: number) => (s = (s * 48_271) % 2_147_483_647) % to;
  const w = world();
  const who = person(`sum${seed}`);
  let [wallet, granted, sent] = [ZERO, a('10000'), 0];
  await seen(w, who);
  for (let i = 0; i < 40; i++) {
    const now = await seen(w, who);
    const what = roll(7);
    if (what === 0) {
      const start = ['10000', '25000', '100000'][roll(3)]!;
      const next = await fresh(w, who, now, start);
      expect(next.refused).toBe(null);
      granted += a(start);
      await fresh(w, who, now, start);
    } else if (what === 1 && now.kept.length > 0) {
      const one = now.kept[roll(now.kept.length)]!;
      expect(await back(w, who, now, one.run)).toMatchObject({ refused: null, now: { worth: one.worth, made: one.made } });
    } else if (what === 2) {
      const amount = String(2 + roll(500));
      const out = await takesOut(w, who, amount);
      const works = roll(4) > 0;
      paid(w, works ? 'done' : 'failed');
      if (out.definite && out.accepted && works) wallet += a(amount) - a('1');
    } else if (what === 3 && wallet > a('10')) {
      const amount = wallet / 2n - ((wallet / 2n) % a('0.01'));
      const ref = `1:0x${(++sent).toString(16)}:0`;
      expect(w.venue.credit(who.account, { asset: 'USDC', amount, ref })).toBe(true);
      expect(w.venue.credit(who.account, { asset: 'USDC', amount, ref })).toBe(false);
      wallet -= amount;
    } else if (what === 4) await loses(w, who, `0.0${1 + roll(5)}`);
    else if (what === 6) {
      const amount = a(String(100 + roll(9000)));
      const wanted = { turn: now.turn, nth: now.add.nth, amount };
      const [one] = await Promise.all([w.venue.addToRun(who.account, wanted), w.venue.addToRun(who.account, wanted)]);
      expect(one.value).toMatchObject({ refused: null, turn: now.turn, now: { made: now.now.made, worth: now.now.worth! + amount } });
      granted += amount;
    } else if (roll(3) === 0) {
      w.restart();
      w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
    }
  }
  const { now, kept } = await seen(w, who);
  // each one by itself: what it was given, what went in and out, and what trading made
  const db = new DatabaseSync(await w.copy(), { readOnly: true });
  const of = (sql: string, no: string) =>
    (db.prepare(sql).all(no) as { amount: string }[]).reduce((sum, r) => sum + BigInt(r.amount), ZERO);
  let all = ZERO;
  for (const one of [now, ...kept]) {
    const moved = of("SELECT amount FROM entries WHERE account = ? AND kind IN ('deposit', 'withdrawal', 'returned')", one.run);
    expect(f(one.worth!), `account ${one.run}`).toBe(f(of('SELECT amount FROM entries WHERE account = ?', one.run)));
    expect(f(one.worth!)).toBe(f(one.start! + one.added + moved + one.made!));
    all += one.worth!;
  }
  db.close();
  expect((await entries(w, 'start')) + (await entries(w, 'grant'))).toBe(granted);
  // together: every dollar given, less the fee of each payment and what trading cost, lies in an account or in the wallet
  const fees = a('1') * BigInt((await entries(w, 'withdrawal')) === ZERO ? 0 : await payments(w));
  const made = [now, ...kept].reduce((sum, one) => sum + one.made!, ZERO);
  const unused = granted - [now, ...kept].reduce((sum, one) => sum + one.start! + one.added, ZERO);
  expect(f(all + unused + wallet + fees)).toBe(f(granted + made));
});
async function payments(w: World): Promise<number> {
  const db = new DatabaseSync(await w.copy(), { readOnly: true });
  const { n } = db.prepare(`SELECT COUNT(*) AS n FROM withdrawals WHERE body LIKE '%"status":"done"%'`).get() as { n: number };
  db.close();
  return n;
}
