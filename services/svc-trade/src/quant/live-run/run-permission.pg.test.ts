import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Context } from '@intafaced/contracts/trpc';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { EverythingOff } from './everything-off.js';
import { tellPermissionEnds } from './run-permission-notice.js';
import { BUILDER, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import { StrategyDoor } from './strategy-door.js';
import { strategyRunsRouter } from './strategy-runs-router.js';

const [MINUTE, HOUR] = [60_000, 60 * 60_000];
const DAY = 24 * HOUR;
const LOST = { definite: false, reason: 'timeout' } as const;

describe('the permission under which a strategy trades', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    vi.restoreAllMocks();
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const callerOf = (w: SignalWorld, on = w.first) => {
    const { door, runs, signals, live } = on;
    const everything = new EverythingOff({ paired: async () => [], byItself: door.byItself, runs, others: [], still: [] });
    const service = new StrategyDoor({
      door,
      live: runs,
      runs: live,
      signals,
      everything,
      lab: null,
      builder: BUILDER,
      asset: 'USDC',
      now: w.now,
    });
    const forwardedPrincipal = { raw: 'TEST who asks', signature: 'TEST signed by the front door', region: 'DE' };
    const context = { principal: w.person, service: null, region: 'DE', requestId: 'r', forwardedPrincipal } as Context;
    return strategyRunsRouter(service).createCaller(context);
  };
  type Caller = ReturnType<typeof callerOf>;
  type Sign = NonNullable<Awaited<ReturnType<Caller['start']>>['sign']>;
  const signed = async (w: SignalWorld, { actionKey, digest, typedData }: Omit<Sign, 'step'>) => ({
    actionKey,
    signature: await w.sign({ digest, typedData } as PreparedVenueAction),
  });

  /** One that holds something with its stop, so many days after it began. */
  const running = async (days: number) => {
    const w = signalWorld(db.sql, { at: '2026-12-30T12:00:00.000Z' });
    worlds.push(w);
    // The price from when each day began is there.
    const px = a('60000');
    vi.spyOn(w.venue, 'candles').mockImplementation(async (_symbol, _step, ask) => {
      const openAt = new Date((typeof ask === 'object' && ask.openBefore ? ask.openBefore : w.now()).getTime() - HOUR);
      const value = [{ openAt, openPrice: px, highPrice: px, lowPrice: px, closePrice: px, baseVolume: a('1') }];
      return { venueId: 'practice', asOf: w.now(), value };
    });
    const caller = callerOf(w);
    const start = {
      runId: randomUUID(),
      owner: w.owner,
      name: 'TEST trend',
      symbol: 'BTC-PERP',
      intervalMs: MINUTE,
      money: '1000',
      orderValue: '1000',
      stopPercent: '5',
      source: 'alert' as const,
      testId: null,
      limits: {
        maxOrder: '1100',
        maxOpen: '2000',
        maxLeverage: '5',
        dailyLoss: '100',
        totalLoss: '300',
        ordersPerMinute: 60,
        markets: ['BTC-PERP'],
      },
    };
    let answer = await caller.start(start);
    while (answer.sign) answer = await caller.start({ ...start, signed: await signed(w, answer.sign) });
    const run = { userId: w.userId, runId: start.runId };
    const pass = async (more: number) => {
      for (let day = 0; day < more; day += 1) {
        w.wait(DAY);
        w.price(60_000);
        await w.first.runs.tick();
      }
    };
    await pass(days);
    await w.signal(run, 'long');
    await w.first.runs.tick();
    const { account } = answer.run!;
    expect((await w.look(account)).positions).toHaveLength(1);
    const next = async (want: 'long' | 'short' | 'flat') => {
      w.wait(MINUTE);
      w.price(60_000);
      await w.signal(run, want);
      await w.first.runs.tick();
    };
    return { w, caller, run, account, pass, next, get: () => caller.get({ runId: run.runId }) };
  };

  // Catches: a strategy that says it trades and can neither open nor close, and a person who only finds out when it is too late.
  it('keeps what is open under its stop, opens nothing after it ended, says so in time, and goes on with one signature', async () => {
    const { w, caller, run, account, pass, next, get } = await running(75);
    const { runId } = run;
    const told: string[] = [];
    const tell = (fails = false) =>
      tellPermissionEnds(
        db.sql,
        async (notice) => {
          if (notice.userId !== w.userId) return;
          if (fails) throw new Error('TEST: nobody listens');
          told.push(`${notice.when} ${notice.name}`);
        },
        w.now,
      );
    expect(await get()).toMatchObject({ permission: { until: '2027-03-30T12:00:00.000Z', isOver: false, mayRenew: false } });
    expect((await caller.renew({ runId })).sign).toBeNull();
    await tell();
    expect(told).toEqual([]);
    await pass(2);
    expect(await get()).toMatchObject({ permission: { isOver: false, mayRenew: true } });
    await tell(true);
    for (let look = 0; look < 3; look += 1) await tell();
    await pass(12);
    for (let look = 0; look < 2; look += 1) await tell();
    await pass(2);
    for (let look = 0; look < 2; look += 1) await tell();
    expect(told).toEqual(['soon TEST trend', 'last_day TEST trend', 'over TEST trend']);

    const before = w.sent.length;
    await next('short');
    expect(await get()).toMatchObject({
      state: 'running',
      permission: { isOver: true, mayRenew: true },
      open: [{ side: 'long', stop: { at: expect.any(String) } }],
      signals: [{ target: 'short', outcome: 'not opened: its permission to trade has run out' }, { outcome: 'opened' }],
    });
    await next('flat');
    await next('long');
    expect((await get()).signals.slice(0, 2)).toMatchObject([
      { target: 'long', outcome: 'not opened: its permission to trade has run out' },
      { target: 'flat', outcome: null },
    ]);
    expect(w.sent.length).toBe(before);
    expect(await w.look(account)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });

    const asked = await caller.renew({ runId });
    expect(asked.sign).toMatchObject({ step: 'let_it_trade', actionKey: `algo:deploy:signals:${runId}:approve:1` });
    expect((await caller.renew({ runId })).sign).toEqual(asked.sign);
    const done = await caller.renew({ runId, signed: await signed(w, asked.sign!) });
    expect(done).toMatchObject({ sign: null, run: { state: 'running', permission: { isOver: false, mayRenew: false } } });
    // The way out that waited is done now, and then it trades as before, on the same account.
    await w.first.runs.tick();
    expect((await w.look(account)).positions).toEqual([]);
    await next('short');
    expect((await w.look(account)).positions).toMatchObject([{ side: 'short' }]);
    await tell();
    expect(told).toHaveLength(3);
  });

  // Catches: a second permission beside the first, and a strategy that is locked out, because the answer to the signature got lost.
  it.each([{ arrives: true }, { arrives: false }])(
    'goes on by itself when the answer to that signature is lost, and is asked for one alone (it arrived: $arrives)',
    async ({ arrives }) => {
      const { w, caller, run, account, next, get } = await running(80);
      const { runId } = run;
      const { sign } = await caller.renew({ runId });
      const mine = { runId, signed: await signed(w, sign!) };
      let isLost = true;
      w.wire.submit = async (prepared, forward) => {
        if (!isLost || prepared.intent.kind !== 'approve_agent') return forward();
        if (arrives) await forward();
        return LOST;
      };
      if (arrives) expect((await caller.renew(mine)).sign).toBeNull();
      else {
        for (const ask of [mine, { runId }, mine])
          await expect(caller.renew(ask)).rejects.toMatchObject({
            code: 'SERVICE_UNAVAILABLE',
            message: expect.stringContaining('nothing new to sign'),
          });
        // Until the exchange has the new one, the old one goes on.
        await next('flat');
        expect((await w.look(account)).positions).toEqual([]);
        isLost = false;
        expect((await caller.renew({ runId })).sign).toBeNull();
      }
      expect((await w.venue.agents({ venueId: 'practice', owner: w.owner, subAccount: account })).value).toHaveLength(1);
      expect(await get()).toMatchObject({ permission: { until: '2027-06-18T12:00:00.000Z', mayRenew: false } });
      await next('short');
      expect((await w.look(account)).positions).toMatchObject([{ side: 'short' }]);
    },
  );

  // Catches: a new permission that stands at the exchange while the process that brought it is gone: the old key would be refused for ever.
  it('uses the new one also when the process that brought it is gone, and when it was stopped in that moment', async () => {
    const { w, caller, run, account } = await running(80);
    const { runId } = run;
    const { sign } = await caller.renew({ runId });
    const { signature } = await signed(w, sign!);
    await w.first.door.submit(w.person, sign!.actionKey, { ...signature, signedBy: signature.signedBy.toLowerCase() }, { liveRun: true });
    await caller.stop({ runId, positions: 'close' });
    for (let look = 0; look < 3; look += 1) {
      w.wait(6_000);
      w.price(60_000);
      await w.first.runs.tick();
    }
    expect((await w.look(account)).positions).toEqual([]);
    expect((await caller.bringBack({ runId })).sign).not.toBeNull();
  });

  // Catches: somebody who can never sign again after the exchange refused them once, and a strategy that goes on under a freeze, or for somebody else.
  it('asks for a new one after a refusal, and gives none to anybody else, under a freeze, or while strategies are off', async () => {
    const { w, caller, run, account, get } = await running(80);
    const { runId } = run;
    const first = (await caller.renew({ runId })).sign!;
    w.wire.submit = async () => ({
      definite: true,
      accepted: false,
      refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'TEST: not taken' },
      asOf: w.now(),
    });
    const refused = { code: 'BAD_REQUEST', message: expect.stringContaining('Ask for a new one') };
    await expect(caller.renew({ runId, signed: await signed(w, first) })).rejects.toMatchObject(refused);
    w.wire.submit = null;
    const { sign } = await caller.renew({ runId });
    expect(sign!.actionKey).toBe(`algo:deploy:signals:${runId}:approve:2`);

    const mine = { runId, signed: await signed(w, sign!) };
    const other = await running(0);
    await expect(other.caller.renew(mine)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(callerOf(w, w.process({ signals: false })).renew(mine)).rejects.toMatchObject({ code: 'CONFLICT' });
    w.freeze.frozenUsers.add(w.userId);
    await expect(caller.renew(mine)).rejects.toThrow('froze');
    w.freeze.frozenUsers.delete(w.userId);
    expect(await get()).toMatchObject({ permission: { mayRenew: true } });
    expect((await caller.renew(mine)).run.permission).toMatchObject({ mayRenew: false });
    expect((await w.venue.agents({ venueId: 'practice', owner: w.owner, subAccount: account })).value).toHaveLength(1);
  });

  // Catches: a strategy that says it trades while the exchange refuses whatever it sends, a way out included.
  it('says it when the permission is gone before its time, and goes on with one signature', async () => {
    const { w, caller, run, account, next, get } = await running(1);
    const { runId } = run;
    const [agent] = (await w.venue.agents({ venueId: 'practice', owner: w.owner, subAccount: account })).value;
    await w.press({ kind: 'revoke_agent', agentAddress: agent!.address }, account);
    const minutes = async (more: number) => {
      for (let look = 0; look < more; look += 1) {
        w.wait(MINUTE);
        w.price(60_000);
        await w.first.runs.tick();
      }
    };
    await minutes(6);
    expect(await get()).toMatchObject({ state: 'running', permission: { isOver: true, mayRenew: true }, open: [{ stop: {} }] });
    const { sign } = await caller.renew({ runId });
    expect((await caller.renew({ runId, signed: await signed(w, sign!) })).run.permission).toMatchObject({
      isOver: false,
      mayRenew: false,
    });
    await next('flat');
    expect((await w.look(account)).positions).toEqual([]);
    // One look that doesn't show it is not enough, and one that nobody answers says nothing.
    const agents = vi.spyOn(w.venue, 'agents').mockResolvedValueOnce({ venueId: 'practice', asOf: w.now(), value: [] });
    await minutes(3);
    agents.mockRejectedValue(new Error('TEST: nobody answers'));
    await minutes(8);
    expect(await get()).toMatchObject({ permission: { isOver: false } });
  });

  // Catches: a new permission that is taken for gone at the first look, because the one before it was.
  it('needs two looks that miss the new permission as well, whatever was seen of the one before', async () => {
    const { w, caller, run, account, get } = await running(1);
    const { runId } = run;
    const [agent] = (await w.venue.agents({ venueId: 'practice', owner: w.owner, subAccount: account })).value;
    await w.press({ kind: 'revoke_agent', agentAddress: agent!.address }, account);
    const look = async () => {
      w.wait(3 * MINUTE);
      w.price(60_000);
      await w.first.runs.tick();
    };
    await look();
    await look();
    expect(await get()).toMatchObject({ permission: { isOver: true } });
    const { sign } = await caller.renew({ runId });
    await caller.renew({ runId, signed: await signed(w, sign!) });
    const agents = vi.spyOn(w.venue, 'agents').mockResolvedValueOnce({ venueId: 'practice', asOf: w.now(), value: [] });
    await look();
    expect(agents).toHaveBeenCalled();
    expect(await get()).toMatchObject({ permission: { isOver: false } });
    await look();
    expect(await get()).toMatchObject({ permission: { isOver: false } });
    // Gone in truth, it still ends, after two looks.
    agents.mockResolvedValue({ venueId: 'practice', asOf: w.now(), value: [] });
    await look();
    await look();
    expect(await get()).toMatchObject({ permission: { isOver: true } });
  });

  // Catches: a strategy that tries to close for ever with a permission that is gone, and tells nobody, because that one would soon have ended anyway.
  it.each([{ days: 1 }, { days: 80 }])(
    'says that its person has to close when the permission is gone, $days days after it began',
    async ({ days }) => {
      const { w, caller, run, account, get } = await running(days);
      const { runId } = run;
      const [agent] = (await w.venue.agents({ venueId: 'practice', owner: w.owner, subAccount: account })).value;
      await w.press({ kind: 'revoke_agent', agentAddress: agent!.address }, account);
      expect(await caller.stop({ runId, positions: 'close' })).toMatchObject({ isClosing: true });
      for (let look = 0; look < 6; look += 1) {
        w.wait(MINUTE);
        w.price(60_000);
        await w.first.runs.tick();
      }
      expect(await get()).toMatchObject({ state: 'over', isClosing: false, needsThem: true, open: [{ stop: {} }] });
      const { sign } = await caller.bringBack({ runId, closes: true });
      await caller.bringBack({ runId, closes: true, signed: await signed(w, sign!) });
      expect(await get()).toMatchObject({ open: [], needsThem: false });
    },
  );

  // Catches: "it is being closed" from a strategy that can't, and a renewal for one that is over.
  it('says that its person has to close what it holds when it is stopped after it ended', async () => {
    const { w, caller, run, pass, get } = await running(80);
    const { runId } = run;
    await pass(12);
    expect(await get()).toMatchObject({ state: 'running', permission: { isOver: true } });
    expect(await caller.stop({ runId, positions: 'close' })).toMatchObject({
      state: 'over',
      isClosing: false,
      needsThem: true,
      permission: null,
    });
    await w.first.runs.tick();
    expect(await get()).toMatchObject({ isClosing: false, needsThem: true });
    await expect(caller.renew({ runId })).rejects.toMatchObject({ message: expect.stringContaining('is over') });
    const { sign, closing } = await caller.bringBack({ runId, closes: true });
    expect(closing).toMatchObject({ side: 'long' });
    expect((await caller.bringBack({ runId, closes: true, signed: await signed(w, sign!) })).amount).not.toBeNull();
    expect(await get()).toMatchObject({ open: [], needsThem: false });
  });
});
