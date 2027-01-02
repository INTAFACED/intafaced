import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Context } from '@intafaced/contracts/trpc';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { subAccountTransferAssetOf, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { COPY_HAS_IT, START_HAS_IT } from '../../venue/account-use.js';
import { switchesOf } from '../../venue/by-itself.js';
import { SqlPreparedActionStore } from '../../venue/prepared-action-store.js';
import { EverythingOff } from './everything-off.js';
import { keyOf } from './runs-judge.testkit.js';
import { BUILDER, madeUpTrader, moment, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import { StrategyDoor } from './strategy-door.js';
import { strategyRunsRouter } from './strategy-runs-router.js';

const MINUTE = 60_000;

describe('who has an account right now', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  const world = (market: Parameters<typeof signalWorld>[1] = {}) => {
    const made = signalWorld(db.sql, market);
    worlds.push(made);
    return made;
  };
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const callerOf = (w: SignalWorld, { door, runs, signals, live }: SignalWorld['first'] = w.first) => {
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
    const forwardedPrincipal = { raw: 'TEST', signature: 'TEST', region: 'DE' };
    return strategyRunsRouter(service).createCaller({
      principal: w.person,
      service: null,
      region: 'DE',
      requestId: 'r',
      forwardedPrincipal,
    } as Context);
  };
  type Caller = ReturnType<typeof callerOf>;
  type Sign = NonNullable<Awaited<ReturnType<Caller['bringBack']>>['sign']>;
  const signed = async (w: SignalWorld, { actionKey, digest, typedData }: Sign) => ({
    actionKey,
    signature: await w.sign({ digest, typedData } as PreparedVenueAction),
  });
  const askedOf = (w: SignalWorld): Parameters<Caller['start']>[0] => ({
    runId: randomUUID(),
    owner: w.owner,
    name: 'TEST trend',
    symbol: 'BTC-PERP',
    intervalMs: MINUTE,
    money: '1000',
    orderValue: '1000',
    stopPercent: '1',
    source: 'alert',
    testId: null,
    limits: {
      maxOrder: '1100',
      maxOpen: '2000',
      maxLeverage: '5',
      dailyLoss: '100',
      totalLoss: '100',
      ordersPerMinute: 60,
      markets: ['BTC-PERP'],
    },
  });
  const saidTo = async (press: Promise<unknown>) =>
    press.then(
      () => 'taken',
      (error: { message: string }) => error.message,
    );
  const resting = (w: SignalWorld) => w.byHand('buy', '0.01', { type: 'limit', timeInForce: 'GTC', price: a('50000') });

  describe('two processes close', () => {
    it('only what their look saw: a position that opened after it stays', async () => {
      // Catches: a process that stood still closes the position of a newer signal, for a signal that another one carried out long ago.
      const w = world();
      const run = await w.start();
      const { subAccount } = run;
      await w.signal(run, 'long');
      await w.first.runs.tick();
      w.wait(MINUTE);
      await w.signal(run, 'flat');
      const slow = w.process();
      const [reached, goes] = [moment(), moment()];
      const seen = slow.store.triesOf.bind(slow.store);
      slow.store.triesOf = async (...of) => {
        reached.now();
        await goes.is;
        return seen(...of);
      };
      const late = slow.runs.tick();
      await reached.is;
      await w.first.runs.tick();
      expect((await w.look(subAccount)).positions).toEqual([]);
      w.wait(MINUTE);
      await w.signal(run, 'long');
      await w.first.runs.tick();
      const opened = (await w.look(subAccount)).positions;
      expect(opened).toHaveLength(1);
      goes.now();
      await late;
      expect((await w.look(subAccount)).positions).toEqual(opened);
      // It isn't held back by that for good: the next way out closes it.
      w.wait(MINUTE);
      await w.signal(run, 'flat');
      await slow.runs.tick();
      expect((await w.look(subAccount)).positions).toEqual([]);
    });
  });

  describe('frozen while it was still closing', () => {
    const holds = async (what: 'an idea' | 'a copied trader') => {
      if (what === 'an idea') {
        const w = world();
        const run = await w.start();
        await w.signal(run, 'long');
        return { w, run };
      }
      const trader = madeUpTrader();
      const w = world({ trader });
      w.price(10_000);
      const run = await w.follows(trader.followId);
      trader.holds('BTC', '0.03');
      w.wait(3_000);
      return { w, run };
    };
    const closing = async (what: 'an idea' | 'a copied trader' = 'an idea') => {
      const { w, run } = await holds(what);
      await w.first.runs.tick();
      await w.first.runs.all(w.person, { closes: true }, run.runId);
      return { w, run, caller: callerOf(w) };
    };
    const outOf = async (w: SignalWorld, caller: Caller, runId: string) => {
      let answer = await caller.bringBack({ runId, closes: true });
      const did: string[] = [];
      while (answer.sign && did.length < 4) {
        did.push(answer.closing ? 'closes' : 'moves');
        answer = await caller.bringBack({ runId, closes: true, signed: await signed(w, answer.sign) });
      }
      return did;
    };

    it.each(['at once', 'after the next look', 'also when nobody told us'])(
      'its person closes it and brings the money home, %s',
      async (when) => {
        // Catches: "only your own wallet can close it", and every order of that wallet is turned down for as long as the freeze lasts.
        const { w, run, caller } = await closing();
        w.freeze.frozenUsers.add(w.userId);
        if (when !== 'also when nobody told us') await w.first.runs.applySelfFreeze(w.userId);
        if (when !== 'at once') await w.first.runs.tick();
        expect(await caller.get({ runId: run.runId })).toMatchObject({ isClosing: false, needsThem: true });
        expect((await w.look(run.subAccount)).positions).toHaveLength(1);
        expect(await outOf(w, caller, run.runId)).toEqual(['closes', 'moves']);
        expect(await w.look(run.subAccount)).toMatchObject({ positions: [], equity: 0n });
      },
    );

    it('its person may also trade there by hand at once when it copied a trader, and not before', async () => {
      // Catches: the account of a copy that can close nothing any more and still counts as the copy's own.
      const { w, run } = await closing('a copied trader');
      const less = () => w.press(w.byHand('sell', '0.03', { reduceOnly: true }), run.subAccount);
      expect(await saidTo(less())).toBe(COPY_HAS_IT);
      w.freeze.frozenUsers.add(w.userId);
      await w.first.runs.applySelfFreeze(w.userId);
      expect(await callerOf(w).get({ runId: run.runId })).toMatchObject({ isClosing: false, needsThem: true });
      expect(await saidTo(less())).toBe('taken');
      expect((await w.look(run.subAccount)).positions).toEqual([]);
    });

    it('it still hears what became of the close that had left, and then the account is theirs', async () => {
      // Catches: an order without an answer keeps the account for the whole freeze, because nobody asks about it any more.
      const { w, run, caller } = await closing();
      w.wire.submit = async (prepared, forward) => {
        if (!keyOf(prepared).startsWith('algo:liquidate:')) return forward();
        await forward();
        return { definite: false, reason: 'connection_lost' };
      };
      await w.first.runs.tick();
      expect(await w.first.store.unsettled(run)).toHaveLength(1);
      w.freeze.frozenUsers.add(w.userId);
      await w.first.runs.applySelfFreeze(w.userId);
      w.wire.submit = null;
      const sent = w.sent.length;
      await w.first.runs.tick();
      expect(await w.first.store.unsettled(run)).toEqual([]);
      expect(w.sent.length).toBe(sent);
      expect(await outOf(w, caller, run.runId)).toEqual(['moves']);
    });
  });

  describe('while a start is being made ready', () => {
    it('nobody lays an order there by hand, and money may still come', async () => {
      // Catches: an order laid in the moment in which the account is given to a start that doesn't stand yet.
      const w = world();
      const subAccount = await w.account('1000');
      const [by, account] = [
        { userId: w.userId, runId: randomUUID() },
        { venueId: 'practice', subAccount },
      ];
      const before = resting(w);
      await w.press(before, subAccount);
      expect(await w.first.store.hold(account, { ...by, at: w.now() })).toBe('held');
      expect(await saidTo(w.press(w.byHand('buy', '0.01'), subAccount))).toBe(START_HAS_IT);
      expect(await saidTo(w.press(resting(w), subAccount, { on: w.process() }))).toBe(START_HAS_IT);
      // What rested there before can go: the start wants an account on which nothing is.
      const takesBack = { kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: before.clientOrderKey } as const;
      expect(await saidTo(w.press(takesBack, subAccount))).toBe('taken');
      expect(
        await saidTo(
          w.press({
            kind: 'sub_account_transfer',
            subAccount,
            direction: 'into_sub_account',
            asset: subAccountTransferAssetOf({}, 'USDC'),
            amount: a('10'),
            moveKey: `own:move:${randomUUID()}`,
          }),
        ),
      ).toBe('taken');
      // Their main account isn't held back, and neither is this one once that start is gone.
      expect(await saidTo(w.press(w.byHand('buy', '0.01')))).toBe('taken');
      await w.first.store.letGo(account, by);
      expect(await saidTo(w.press(w.byHand('buy', '0.01'), subAccount))).toBe('taken');
    });

    it.each(['an order that rests', 'a position'] as const)('it ends when %s from before is found there', async (what) => {
      // Catches: an order signed right before the start and answered after its first look. It would open beside the idea, with borrowed money and no stop.
      const w = world();
      const subAccount = await w.account('1000');
      const caller = callerOf(w);
      const [reached, goes] = [moment(), moment()];
      w.wire.submit = async (prepared, forward) => {
        if (prepared.intent.kind !== 'place_order') return forward();
        reached.now();
        await goes.is;
        return forward();
      };
      const order = w.press(what === 'a position' ? w.byHand('buy', '0.01') : resting(w), subAccount, { on: w.process() });
      await reached.is;
      const start = askedOf(w);
      // The account looks empty, and the order that was signed is still on its way: nothing is asked for on top of that.
      await expect(caller.start(start)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      goes.now();
      await order;
      expect(await saidTo(caller.start(start))).toMatch('the account for this has a position or order of its own');
      expect(await w.state({ userId: w.userId, runId: start.runId })).toMatchObject({ state: 'abandoned' });
      expect((await w.venue.agents({ ...w.main, subAccount })).value).toEqual([]);
    });

    it('it doesn’t even begin on an account on which an order rests', async () => {
      const w = world();
      const subAccount = await w.account('1000');
      await w.press(resting(w), subAccount);
      await expect(w.first.runs.start(w.person, {}, w.asked(subAccount), 'DE')).rejects.toMatchObject({
        code: 'quant.signal_account_in_use',
      });
      expect(await w.first.live.listForUser(w.userId)).toEqual([]);
    });

    it('what their wallet laid there at the exchange itself ends it as well, before it may trade', async () => {
      const w = world();
      await w.account('1000');
      const caller = callerOf(w);
      const start = askedOf(w);
      const { sign } = await caller.start(start);
      expect(sign?.step).toBe('let_it_trade');
      const run = await w.first.live.find(w.userId, start.runId);
      await w.atTheExchange(resting(w), run!.subAccount);
      await expect(caller.start({ ...start, signed: await signed(w, sign!) })).rejects.toMatchObject({ code: 'CONFLICT' });
      expect((await w.venue.agents({ ...w.main, subAccount: run!.subAccount })).value).toEqual([]);
    });
  });

  describe('an order by hand whose answer was lost', () => {
    const LOST = { definite: false, reason: 'connection_lost' } as const;
    /** Signed on this account, and the connection broke before the exchange had it. `send`: the same signed order once more. */
    const lostOn = async (w: SignalWorld, subAccount: string) => {
      const { actionKey, prepared } = await w.first.door.prepare(w.person, {
        owner: w.owner,
        subAccount,
        signer: { role: 'owner', address: w.owner },
        intent: w.byHand('buy', '0.01'),
      });
      const signature = await w.sign(prepared);
      const send = async (on = w.first) => (await on.door.submit(w.person, actionKey, signature)).outcome;
      w.wire.submit = async () => LOST;
      expect(await send()).toEqual(LOST);
      w.wire.submit = null;
      return { prepared, signature, send, left: () => w.sent.filter(({ digest }) => digest === prepared.digest).length };
    };

    it('goes out no more while an idea has the account, and does again once that is stopped', async () => {
      // Catches: the same signed order sent a second time, after an idea began there. It would open beside the idea, with no stop and no limit.
      const w = world();
      const subAccount = await w.account('1000');
      const { send, left } = await lostOn(w, subAccount);
      const run = await w.begin(w.asked(subAccount));
      for (const on of [w.first, w.process()]) expect(await send(on)).toEqual(LOST);
      expect(left()).toBe(0);
      expect((await w.look(subAccount)).positions).toEqual([]);
      await w.first.runs.all(w.person, { closes: true }, run.runId);
      await w.first.runs.tick();
      expect(await send()).toMatchObject({ definite: true, accepted: true });
      expect(left()).toBe(1);
    });

    it('holds a start back for as long as the exchange would still take it', async () => {
      // Catches: a start that waits two minutes for an order that is good for five.
      const w = world();
      const subAccount = await w.account('1000');
      await lostOn(w, subAccount);
      const [caller, start] = [callerOf(w), askedOf(w)];
      for (const minutes of [0, 3, 2]) {
        w.wait(minutes * MINUTE);
        await expect(caller.start(start)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      }
      w.wait(2 * MINUTE);
      expect((await caller.start(start)).sign?.step).toBe('let_it_trade');
    });

    it('that names no last moment holds it back from each time that it is sent', async () => {
      // Catches: a start in the moment in which an older order goes out once more: neither of the two would see the other.
      const w = world();
      const subAccount = await w.account('1000');
      const { prepared, signature } = await lostOn(w, subAccount);
      w.wait(7 * MINUTE);
      const store = new SqlPreparedActionStore(db.sql);
      const { signedExpiryMs: _, ...forever } = prepared;
      const [hand, itself] = [`test:hand:${randomUUID()}`, `test:itself:${randomUUID()}`];
      const asks = () => w.first.store.isTradedByHand({ userId: w.userId, venueId: 'practice', subAccount }, w.now());
      expect(await asks()).toBe(false);
      const assistant = { sender: 'assistant', id: 'TEST' } as const;
      const by = { ...assistant, stops: await store.stopsOf(w.userId, switchesOf(assistant)) };
      for (const [key, decision] of [[hand, null] as const, [itself, by] as const]) {
        await store.insertOnce(w.userId, key, forever, w.now());
        await store.signOnce(w.userId, key, signature, w.now(), null, decision);
      }
      expect(await asks()).toBe(true);
      w.wait(3 * MINUTE);
      expect(await asks()).toBe(false);
      const claim = { at: w.now(), until: new Date(w.now().getTime() + 30_000) };
      expect(await store.claimSend(w.userId, hand, claim)).toBe(true);
      expect(await asks()).toBe(true);
      await store.recordOutcome(w.userId, hand, LOST, w.now(), claim.until);
      expect(await asks()).toBe(true);
      w.wait(3 * MINUTE);
      expect(await asks()).toBe(false);

      const may = () =>
        Promise.all([hand, itself].map((businessKey) => store.mayGoAgain({ userId: w.userId, businessKey, prepared }, w.now())));
      expect(await may()).toEqual([true, true]);
      const run = await w.begin(w.asked(subAccount));
      expect(await may()).toEqual([false, false]);
      await w.signal(run, 'long');
      await w.first.runs.tick();
      // Stopped, and what it holds isn't closed yet: that is its person's by now, and nobody else's.
      w.wire.submit = async () => LOST;
      await w.first.runs.all(w.person, { closes: true }, run.runId);
      expect(await may()).toEqual([true, false]);
    });
  });

  it('is asked in one place, by everything that sends', () => {
    // Catches: a new door that sends by itself, stores a signature, or looks up by itself whose an account is, and so passes the one question.
    const root = path.resolve(import.meta.dirname, '../..');
    const files = (at: string): string[] =>
      readdirSync(at, { withFileTypes: true }).flatMap((one) =>
        one.isDirectory() ? files(path.join(at, one.name)) : /(?<!\.test|\.testkit)\.ts$/.test(one.name) ? [path.join(at, one.name)] : [],
      );
    const all = files(root).map((file) => ({ file: path.relative(root, file), text: readFileSync(file, 'utf8') }));
    const having = (what: RegExp) =>
      all
        .filter(({ text }) => what.test(text))
        .map(({ file }) => file)
        .toSorted();
    // Our own fees, from our own wallet, are the one thing that isn't somebody's account.
    expect(having(/\bvenue\.submit\(/)).toEqual([
      'builder-fee/own-funds-claim.ts',
      'builder-fee/own-funds-sweep.ts',
      'venue/user-venue-door.ts',
    ]);
    expect(having(/UPDATE trade\.user_venue_actions SET signature\b/)).toEqual(['venue/prepared-action-store.ts']);
    // What was signed before asks once more before it goes out again, and there is one line that sends.
    const door = all.find(({ file }) => file === 'venue/user-venue-door.ts')!.text;
    expect(door.match(/\bmayGoAgain\([\s\S]*\bvenue\.submit\(/)?.[0].match(/\bvenue\.submit\(/g)).toHaveLength(1);
    expect(door.match(/\bvenue\.submit\(/g)).toHaveLength(1);
    expect(having(/\bassertMayTouch\(/)).toEqual(['venue/account-use.ts', 'venue/prepared-action-store.ts']);
    expect(having(/FROM trade\.quant_account_holds\s+WHERE starts_with/)).toEqual(['venue/account-use.ts']);
    expect(having(/INSERT INTO trade\.quant_live_run_orders/)).toEqual(['quant/live-run/signal-store.ts', 'quant/live-run/sql-store.ts']);
  });
});
