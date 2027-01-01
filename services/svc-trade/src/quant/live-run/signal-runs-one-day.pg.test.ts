import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { compare, formatAmount, parseAmount as a, sub, ZERO } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { VenueIntent } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { DayCounter, startOfUtcDay } from '../../venue/daily-loss.js';
import { changed, VenueDailyLossLimits } from '../../venue/daily-loss-limit.js';
import { OwnRuleWatch, type OwnRuleWatchDeps } from '../../venue/own-rule-watch.js';
import { PersonDayCounter } from '../../venue/person-day.js';
import { signalWorld, type SignalWorld } from './signal-runs.testkit.js';

const REACHED = { code: 'trade.daily_loss_limit_reached' };
const UNREAD = { code: 'trade.daily_loss_unreadable' };

describe('one daily limit for everything a person trades, by hand and by itself', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  const world = (over?: Parameters<typeof signalWorld>[1]) => {
    const made = signalWorld(db.sql, over);
    worlds.push(made);
    return made;
  };
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    vi.restoreAllMocks();
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const dayOf = async (w: SignalWorld, subAccount: string | null, days = new DayCounter()) =>
    (await days.count(w.venue, { ...w.main, subAccount }, { asset: 'USDC', since: startOfUtcDay(w.now()) })).result;

  /** A loss of this many dollars, give or take 50 cents, on one account, fees included. Nothing stays open. */
  const lose = async (w: SignalWorld, dollars: number, subAccount: string | null = null) => {
    if (dollars === 0) return;
    await w.agree();
    const had = await dayOf(w, subAccount);
    const press = (intent: VenueIntent) => (subAccount === null ? w.press(intent) : w.atTheExchange(intent, subAccount));
    await press(w.byHand('buy', '0.05'));
    // What it costs to go in and out at one price is about $3.80, and 60 cents less at the exchange itself, where our fee isn't in it.
    w.price(Math.round(60_000 - (dollars - (subAccount === null ? 3.8 : 3.2)) / 0.05));
    await press(w.byHand('sell', '0.05', { reduceOnly: true }));
    w.price(60_000);
    const lost = sub(had, await dayOf(w, subAccount));
    expect(Math.abs(Number(formatAmount(lost)) - dollars)).toBeLessThan(0.5 + dollars / 1000);
  };
  const outcome = async (w: SignalWorld, run: { userId: string; runId: string }) => (await w.first.store.latestSignal(run))?.outcome;
  const reachedAt = async (w: SignalWorld) =>
    (await w.personLimits.get({ userId: w.userId, venueId: 'practice', owner: w.owner }))?.reachedAt ?? null;

  // Catches: a loss of a strategy that the desk doesn't count, and with it a limit of $100 that is really $100 for each account.
  it.each([
    { desk: 120, beside: [], opens: false },
    { desk: 20, beside: [300], opens: false },
    { desk: 0, beside: [2000], opens: false },
    { desk: 60, beside: [45], opens: false },
    { desk: 40, beside: [35, 35], opens: false },
    { desk: 60, beside: [30], opens: true },
  ])('of 100, with $desk lost by hand and $beside by strategies, an opening by hand passes: $opens', async ({ desk, beside, opens }) => {
    const w = world();
    await w.agree();
    const accounts: string[] = [];
    for (const _ of beside) accounts.push(await w.account('3000'));
    await w.press(w.byHand('buy', '0.01'));
    await lose(w, desk);
    for (const [at, loss] of beside.entries()) await lose(w, loss, accounts[at]);
    await w.setPersonLimit('100');
    const before = w.sent.length;
    const opening = w.press(w.byHand('buy', '0.01'));
    if (opens) await opening;
    else await expect(opening).rejects.toMatchObject(REACHED);
    expect(w.sent.length - before).toBe(opens ? 1 : 0);
    expect((await reachedAt(w)) !== null).toBe(!opens);
    // A way out is never held back.
    await w.press(w.byHand('sell', '0.01', { reduceOnly: true }));
  });

  // Catches: money that a person moves to a strategy, or takes back, read as a loss or as a gain of the day.
  it('leaves out what moves between their own accounts', async () => {
    const w = world();
    await w.account('4000');
    await w.setPersonLimit('100');
    expect(formatAmount(await dayOf(w, null, new PersonDayCounter()))).toBe('0');
    await w.press(w.byHand('buy', '0.01'));
  });

  // Catches: a limit that a strategy reached and the hand doesn't know of, also after the price came back.
  it('stops the hand for the day once a strategy reached it, and lets it reduce', async () => {
    const w = world();
    const run = await w.start({ signal: { stopPercent: '4', orderValue: '1000' } });
    await w.press(w.byHand('buy', '0.04'));
    await w.setPersonLimit('60');
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect(await outcome(w, run)).toBe('opened');
    expect(await reachedAt(w)).toBeNull();
    w.price(58_800);
    w.wait(31_000);
    await w.first.runs.tick();
    expect(await reachedAt(w)).toEqual(w.now());
    w.price(61_000);
    await expect(w.press(w.byHand('buy', '0.01'))).rejects.toMatchObject(REACHED);
    await w.press(w.byHand('sell', '0.02', { reduceOnly: true }));
    expect((await w.look(null)).positions).toEqual([{ side: 'long', size: '0.02' }]);
    // The next day everything may open again.
    await w.press(w.byHand('sell', '0.02', { reduceOnly: true }));
    await w.first.runs.liquidate(w.person, run.runId, { seq: 1 });
    for (let look = 0; look < 2; look += 1) await w.first.runs.tick();
    w.wait(12 * 60 * 60_000);
    await w.press(w.byHand('buy', '0.01'));
  });

  // Catches: a limit that the hand reached and the strategies don't know of, or a strategy that keeps what it holds.
  it('ends every strategy once the hand reached it, and closes what they hold', async () => {
    const w = world();
    const [holds, waits] = [await w.start({ signal: { stopPercent: '4' } }), await w.start()];
    await w.signal(holds, 'long');
    await w.first.runs.tick();
    w.wait(1_000);
    await lose(w, 70);
    await w.setPersonLimit('60');
    await expect(w.press(w.byHand('buy', '0.01'))).rejects.toMatchObject(REACHED);
    w.price(62_000);
    w.wait(60_000);
    await w.signal(waits, 'long');
    for (let look = 0; look < 2; look += 1) await w.first.runs.tick();
    for (const run of [waits, holds]) expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'person_daily_loss' });
    expect((await w.look(holds.subAccount)).positions).toEqual([]);
    expect((await w.look(waits.subAccount)).positions).toEqual([]);
  });

  // Catches: an account nobody can read, taken for one that lost nothing.
  it('opens nothing by hand while one of their accounts can not be read, and lets it reduce', async () => {
    const w = world();
    const beside = await w.account('1000');
    await w.press(w.byHand('buy', '0.02'));
    await w.setPersonLimit('100');
    const fills = w.venue.fills.bind(w.venue);
    vi.spyOn(w.venue, 'fills').mockImplementation(async (account, ...rest) => {
      if (account.subAccount?.toLowerCase() === beside) throw new Error('TEST: no answer');
      return fills(account, ...rest);
    });
    await expect(w.press(w.byHand('buy', '0.01'))).rejects.toMatchObject(UNREAD);
    await w.press(w.byHand('sell', '0.01', { reduceOnly: true }));
  });

  // Catches: an account that is opened, and trades, while the others are being added up.
  it('knows no sum while an account is being opened', async () => {
    const w = world();
    await w.account('1000');
    const list = w.venue.subAccounts.bind(w.venue);
    let asked = 0;
    vi.spyOn(w.venue, 'subAccounts').mockImplementation(async (account) => {
      const answer = await list(account);
      return (asked += 1) === 1 ? { ...answer, value: [] } : answer;
    });
    await expect(dayOf(w, null, new PersonDayCounter())).rejects.toMatchObject({ why: 'unread' });
  });

  // Catches: a figure in the settings or a watch over waiting orders that still counts the desk alone.
  it('says one figure in the settings, and the watch over waiting orders reaches the same one', async () => {
    const w = world();
    const beside = await w.account('3000');
    await lose(w, 20);
    await lose(w, 110, beside);
    await w.press(w.byHand('buy', '0.01'));
    await w.press(w.byHand('buy', '0.01'), beside);
    await w.setPersonLimit('100');
    const days = new PersonDayCounter();
    const limits = partial<OwnRuleWatchDeps['limits']>({
      blocking: async (venueId, now) => (await w.personLimits.blocking(venueId, now)).filter((one) => one.userId === w.userId),
      get: (key) => w.personLimits.get(key),
      noteReached: (key, at, since) => w.personLimits.noteReached(key, at, since),
      countedDay: (key) => w.personLimits.countedDay(key),
      keepCounted: (key, day) => w.personLimits.keepCounted(key, day),
    });
    const keys = partial<OwnRuleWatchDeps['keys']>({ signingKeyFor: async () => null });
    const watch = new OwnRuleWatch({
      door: w.first.door,
      limits,
      coolDowns: { holding: async () => [], pausing: async () => [] },
      orderedSince: async () => [],
      tellStays: async () => {},
      keys,
      now: w.now,
      days,
    });
    // A price on the other account is a little older than here.
    const positions = w.venue.positions.bind(w.venue);
    vi.spyOn(w.venue, 'positions').mockImplementation(async (account, opts) => {
      const answer = await positions(account, opts);
      return account.subAccount === null ? answer : { ...answer, asOf: new Date(answer.asOf.getTime() - 5_000) };
    });
    await watch.tick();
    expect(await reachedAt(w)).toEqual(w.now());
    const seen = await new VenueDailyLossLimits({ door: w.first.door, store: w.personLimits, now: w.now, days }).get(w.person, w.owner);
    expect(seen.today).toMatchObject({ reached: true });
    expect(compare(a(seen.today?.loss ?? '0'), a('100'))).toBeGreaterThan(0);
  });

  // Catches: a watch over waiting orders that counts on from the desk alone, and misses for a minute what a strategy lost.
  it('sees a loss on another account on its next look', async () => {
    const w = world();
    const beside = await w.account('3000');
    await w.press(w.byHand('buy', '0.02'), beside);
    await w.setPersonLimit('50');
    const limits = partial<OwnRuleWatchDeps['limits']>({
      blocking: async (venueId, now) => (await w.personLimits.blocking(venueId, now)).filter((one) => one.userId === w.userId),
      get: (key) => w.personLimits.get(key),
      noteReached: (key, at, since) => w.personLimits.noteReached(key, at, since),
      countedDay: (key) => w.personLimits.countedDay(key),
      keepCounted: (key, day) => w.personLimits.keepCounted(key, day),
    });
    const keys = partial<OwnRuleWatchDeps['keys']>({ signingKeyFor: async () => null });
    const days = new PersonDayCounter();
    const watch = new OwnRuleWatch({
      door: w.first.door,
      limits,
      coolDowns: { holding: async () => [], pausing: async () => [] },
      orderedSince: async () => [],
      tellStays: async () => {},
      keys,
      now: w.now,
      days,
    });
    await watch.tick();
    expect(await reachedAt(w)).toBeNull();
    w.price(56_000);
    w.wait(5_000);
    await watch.tick();
    expect(await reachedAt(w)).toEqual(w.now());
  });

  // Catches: funding of an hour ago, added to prices of now as if it were the whole of today.
  it.each([
    { old: 'fundingPayments' as const, whose: 'desk' },
    { old: 'fundingPayments' as const, whose: 'run' },
    { old: 'fills' as const, whose: 'desk' },
    { old: 'accountSummary' as const, whose: 'run' },
  ])('opens nothing by itself on old figures: $old of the $whose', async ({ old, whose }) => {
    const w = world();
    const run = await w.start();
    await w.setPersonLimit('100');
    const real = w.venue[old].bind(w.venue) as (...args: readonly unknown[]) => Promise<{ readonly asOf: Date }>;
    vi.spyOn(w.venue, old as 'fills').mockImplementation(async (account, ...rest) => {
      const answer = await real(account, ...rest);
      const isIt = (account.subAccount === null) === (whose === 'desk');
      return (isIt ? { ...answer, asOf: new Date(answer.asOf.getTime() - 20_000) } : answer) as Awaited<ReturnType<typeof w.venue.fills>>;
    });
    await w.signal(run, 'long');
    await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    expect((await w.said(run)).join('\n')).toContain('is only known as it was 20 seconds ago');
  });

  // Catches: an assistant, or an agent of their own, that opens on an account of its own after the person's limit is reached.
  it('holds for whoever trades on an account of its own, and only while strategies are on', async () => {
    const ask = async (strategyRuns: boolean, reduceOnly = false) => {
      const w = world({ strategyRuns });
      await lose(w, 120);
      await w.setPersonLimit('100');
      const clientOrderKey = `agent:${w.userId}:${String(reduceOnly)}`;
      const intent = { ...w.byHand(reduceOnly ? 'sell' : 'buy', '0.01', { reduceOnly }), clientOrderKey };
      const signer = { role: 'agent' as const, address: `0x${'a1'.repeat(20)}` };
      return w.first.door.prepare(w.person, { owner: w.owner, subAccount: null, signer, intent }, { agentAccount: true });
    };
    await expect(ask(true)).rejects.toMatchObject(REACHED);
    // These two pass the limit. The exchange, asked after it, doesn't know this key.
    const later = { refusal: { code: 'signer_not_authorised' } };
    await expect(ask(true, true)).rejects.toMatchObject(later);
    await expect(ask(false)).rejects.toMatchObject(later);
  });

  // Catches: a hand and a strategy that arrive together, and a loss beyond the limit that nobody has put a number on.
  it('a hand order and an order of a strategy at the same moment: what the day can lose beyond its limit', async () => {
    const w = world();
    const run = await w.start({ signal: { stopPercent: '3' } });
    await lose(w, 60);
    await w.setPersonLimit('100');
    const byNow = await dayOf(w, null);
    const [byItself, handOver] = [w.process(), w.process({ signals: false })];
    await w.signal(run, 'long');
    await Promise.all([byItself.runs.tick(), w.press(w.byHand('buy', '0.02'), null, { on: handOver })]);
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
    // The run loses what it reserved. The hand order has no stop, so it goes on with the price.
    w.price(58_190);
    w.wait(31_000);
    for (let look = 0; look < 2; look += 1) await byItself.runs.tick();
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    const ofRun = await dayOf(w, run.subAccount);
    const all = await dayOf(w, null, new PersonDayCounter());
    // Of the $40 that were left the run alone never takes more.
    expect(compare(ofRun, a('-40'))).toBeGreaterThan(0);
    expect(compare(all, a('-100'))).toBeLessThan(0);
    // Beyond the limit is what the hand order itself lost, and no more: its $1,200 fell 3 percent.
    expect(compare(sub(a('-100'), all), sub(ZERO, sub(await dayOf(w, null), byNow)))).toBeLessThan(0);
    // From here on nothing opens, from no side.
    await expect(w.press(w.byHand('buy', '0.01'), null, { on: handOver })).rejects.toMatchObject(REACHED);
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'person_daily_loss' });
    expect(ofRun < ZERO).toBe(true);
  });

  // Catches: an idea that trades again on the day on which the limit was reached, because a softer one that was asked for the day before begins.
  it.each(['blocking', 'advisory'] as const)(
    'a day that is over stays over for ideas when a wider limit begins at noon: %s',
    async (mode) => {
      const w = world();
      const run = await w.start();
      const key = { userId: w.userId, venueId: 'practice', owner: w.owner };
      await w.setPersonLimit('100');
      const yesterday = new Date(w.now().getTime() - 23 * 60 * 60_000);
      await w.personLimits.update(key, (rec) => changed(rec!, { mode, limit: a('500') }, yesterday));
      await lose(w, 120);
      await expect(w.press(w.byHand('buy', '0.01'))).rejects.toMatchObject(REACHED);
      w.wait(61 * 60_000);
      await w.signal(run, 'long');
      for (let look = 0; look < 2; look += 1) await w.first.runs.tick();
      expect((await w.look(run.subAccount)).positions).toEqual([]);
    },
  );

  // Catches: a desk that behaves otherwise for somebody while strategies are switched off.
  it('counts the desk alone while strategies are off, as it always did', async () => {
    const w = world({ strategyRuns: false });
    await lose(w, 20);
    await w.setPersonLimit('100');
    const list = vi.spyOn(w.venue, 'subAccounts');
    await w.press(w.byHand('buy', '0.01'));
    expect(list).not.toHaveBeenCalled();
    await lose(w, 100);
    await expect(w.press(w.byHand('buy', '0.01'))).rejects.toMatchObject(REACHED);
  });
});
