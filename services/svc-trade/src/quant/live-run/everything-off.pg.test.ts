import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts/trpc';
import type { TestDatabase } from '@intafaced/db';
import { formatAmount } from '@intafaced/ledger-client/money';
import { EXAMPLES } from '@intafaced/onchain-desk-contract';
import { emptyOverview, overview, repeats } from '@intafaced/personal-pay-contract/examples';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { CopiesSeen } from '../../venue/account-copy.js';
import { practiceRunsRouter } from '../../venue/practice-runs.js';
import { ReachedByAccount } from '../../venue/reached-by-account.js';
import { stillWorking } from '../../venue/still-working.js';
import { EverythingOff, type Other } from './everything-off.js';
import { asksStill, type AsksStill } from './still-acts.js';
import { moment, signalWorld, type SignalWorld } from './signal-runs.testkit.js';

const AS_PERSON = { 'x-intafaced-principal': 'TEST who asks', 'x-intafaced-principal-sig': 'TEST signed by the front door' };

describe('everything that trades for a person by itself, stopped at once', () => {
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

  const off = (w: SignalWorld, others: readonly Other[] = [], still: readonly AsksStill[] = []) => {
    const everything = new EverythingOff({ paired: async () => [], byItself: w.first.door.byItself, runs: w.first.runs, others, still });
    return {
      now: (who: Principal) => everything.now(who, AS_PERSON),
      stop: (who: Principal, how: { readonly closes: boolean }) => everything.stop(who, how, AS_PERSON),
    };
  };
  it('includes paired connections in the confirmed stop and reads them back', async () => {
    const w = world();
    const paired = vi.fn(async (_user: string, _stop: boolean): Promise<readonly string[]> => ['paired']);
    const deps = { byItself: w.first.door.byItself, runs: w.first.runs, others: [], still: [], paired };
    const all = new EverythingOff(deps);
    const stop = () => all.stop(w.person, { closes: true }, AS_PERSON);
    expect((await off(w).now(w.person)).isOff).toBe(true);
    const connected = { isOff: false, hasAssistantAccess: true, tradesNothing: true, others: [] };
    expect(await all.now(w.person, AS_PERSON)).toMatchObject(connected);
    expect(await stop()).toMatchObject(connected);
    expect(paired).toHaveBeenCalledWith(w.person.userId, true);
    paired.mockRejectedValue(new Error('no reply'));
    expect(await stop()).toMatchObject({ isOff: false, tradesNothing: false, unread: ['assistant'] });
    paired.mockResolvedValue([]);
    expect(await stop()).toMatchObject({ isOff: true, hasAssistantAccess: false, tradesNothing: true });
  });
  const tick = async (w: SignalWorld, times = 3) => {
    for (let look = 0; look < times; look += 1) await w.first.runs.tick();
  };
  const holding = async (w: SignalWorld) => {
    const run = await w.start();
    await w.signal(run, 'long');
    await tick(w, 1);
    return run;
  };

  // Catches: a strategy that goes on, a second closing order for a second press, or an answer that doesn't say what is open and what protects it.
  it('stops every run, says what each holds and what protects it, and may be pressed as often as somebody likes', async () => {
    const w = world();
    const [holds, waits] = [await holding(w), await w.start()];
    const unsigned = w.asked(await w.account('1000'));
    const { next } = await w.first.runs.start(w.person, {}, unsigned, 'DE');
    if (!next) throw new Error('nothing to sign');
    expect(await off(w).now(w.person)).toMatchObject({ isOff: false, runs: { length: 3 } });

    const presses = await Promise.all([1, 2, 3, 4, 5].map(() => off(w).stop(w.person, { closes: true })));
    const last = await off(w).stop(w.person, { closes: true });
    // Nothing trades from the first press on. "Off" is said once what was told to close is closed.
    for (const seen of [...presses, last]) expect(seen).toMatchObject({ isOff: false, tradesNothing: true });
    const of = (id: string) => last.runs.find((one) => one.runId === id);
    expect(of(holds.runId)).toEqual({
      runId: holds.runId,
      name: 'TEST trend',
      state: 'stopped',
      trades: false,
      isOnItsWay: false,
      isCertain: true,
      isClosing: true,
      isLeft: true,
      left: null,
      needsThem: false,
      open: [{ symbol: 'BTC-PERP', side: 'long', size: expect.any(BigInt), stop: { at: expect.any(BigInt), loss: expect.any(BigInt) } }],
    });
    expect(of(waits.runId)).toMatchObject({ trades: false, open: [] });
    // The one that waited for a signature was never begun, and that signature starts nothing any more.
    await expect(w.first.runs.submit(w.person, unsigned.runId, next.actionKey, await w.sign(next.prepared))).rejects.toMatchObject({
      code: 'quant.run_not_signing',
    });

    await tick(w);
    expect(w.orders('place_order')).toEqual({ left: 1, different: 1 });
    expect(await w.look(holds.subAccount)).toMatchObject({ positions: [], stops: [] });
    w.wait(60_000);
    await Promise.all([w.signal(holds, 'long'), w.signal(waits, 'long')]);
    await tick(w);
    expect(w.orders('place_orders')).toEqual({ left: 1, different: 1 });
    expect((await off(w).now(w.person)).runs.every((one) => one.open?.length === 0 && !one.isClosing)).toBe(true);
  });

  // Catches: "off" said from a list that was read before the stops, while a strategy trades that began in that moment.
  it.each([
    { closes: false, begins: 'while the others are stopped' },
    { closes: true, begins: 'while the others are stopped' },
    { closes: false, begins: 'after the last stop' },
    { closes: true, begins: 'after the last stop' },
    { closes: null, begins: 'while the page is read' },
  ])('never says "off" while a strategy trades that began $begins (closes: $closes)', async ({ closes, begins }) => {
    const w = world();
    const first = await holding(w);
    if (closes === null) await off(w).stop(w.person, { closes: true });
    if (closes === null) await tick(w);
    const { runs } = w.first;
    let begun: Awaited<ReturnType<typeof w.start>> | null = null;
    const begin = async () => {
      begun ??= await w.start();
      await w.signal(begun, 'long');
      await w.process().runs.tick();
      expect((await w.look(begun.subAccount)).positions).toHaveLength(1);
    };
    const all = runs.all.bind(runs);
    let reads = 0;
    // Another kind of thing is read once for its stop, and once more after all stops.
    const buys: Other = {
      kind: 'recurring_buy',
      on: async () => {
        reads += 1;
        if (begins === 'after the last stop' && reads === 2) await begin();
        return [];
      },
      stop: async () => undefined,
    };
    if (begins !== 'after the last stop')
      vi.spyOn(runs, 'all').mockImplementationOnce(async (...asked) => {
        const read = await all(...asked);
        await begin();
        return read;
      });
    const seen = closes === null ? await off(w, [buys]).now(w.person) : await off(w, [buys]).stop(w.person, { closes });
    const id = (begun as Awaited<ReturnType<typeof w.start>> | null)?.runId;
    const isStopped = begins === 'while the others are stopped';
    expect(seen).toMatchObject({ isOff: isStopped && !closes, tradesNothing: isStopped });
    expect(seen.runs.map(({ runId, trades }) => ({ runId, trades })).toSorted((x) => (x.runId === id ? 1 : -1))).toEqual([
      { runId: first.runId, trades: false },
      { runId: id, trades: !isStopped },
    ]);
    // The next press stops that one too, and then it is off.
    await off(w).stop(w.person, { closes: true });
    await tick(w);
    expect(await off(w).now(w.person)).toMatchObject({ isOff: true, tradesNothing: true });
    expect((await w.look(begun!['subAccount'])).positions).toEqual([]);
  });

  // Catches: a position that somebody wanted to keep and lost, or one that a later press can't close.
  it('leaves what is open with its stop when they say so, and closes it on a later press', async () => {
    const w = world();
    const run = await holding(w);
    const kept = await off(w).stop(w.person, { closes: false });
    expect(kept.runs).toMatchObject([{ trades: false, isClosing: false, open: [{ side: 'long' }] }]);
    expect(kept.runs[0]?.open?.[0]?.stop).not.toBeNull();
    await tick(w);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
    expect((await off(w).stop(w.person, { closes: true })).runs).toMatchObject([{ isClosing: true }]);
    // A press that would keep it takes no close back that is under way.
    expect((await off(w).stop(w.person, { closes: false })).runs).toMatchObject([{ isClosing: true }]);
    await tick(w);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [] });
  });

  // Catches: an order that had not left when "off" was said, and leaves after it.
  it.each([{ closes: false }, { closes: true }])(
    'nothing leaves any more that had not left at the press (closes: $closes)',
    async (how) => {
      const w = world();
      const run = await w.start();
      await w.signal(run, 'long');
      const [there, go] = [moment(), moment()];
      const prepare = w.first.door.prepare.bind(w.first.door);
      vi.spyOn(w.first.door, 'prepare').mockImplementationOnce(async (...asked) => {
        there.now();
        await go.is;
        return prepare(...asked);
      });
      const looking = w.first.runs.tick();
      await there.is;
      expect(await off(w).stop(w.person, how)).toMatchObject({ isOff: true, runs: [{ trades: false, isOnItsWay: false, open: [] }] });
      go.now();
      await looking;
      await tick(w);
      expect(w.orders('place_orders').left).toBe(0);
      expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: [] });
      expect(await w.first.store.unsettled(run)).toEqual([]);
    },
  );

  // Catches: an order that is on its way during the press and fills after it: "off" while it does, or a position nobody closes.
  it.each([{ closes: false }, { closes: true }])(
    'names what is on its way, and is "off" once that is answered (closes: $closes)',
    async (how) => {
      const w = world();
      const run = await w.start();
      await w.signal(run, 'long');
      const [left, arrives] = [moment(), moment()];
      w.wire.submit = async (_prepared, forward) => {
        left.now();
        await arrives.is;
        return forward();
      };
      const looking = w.first.runs.tick();
      await left.is;
      // The press doesn't wait for the order that is out there.
      const onItsWay = { isOff: false, tradesNothing: false, runs: [{ trades: true, isOnItsWay: true }] };
      expect(await off(w).stop(w.person, how)).toMatchObject(onItsWay);
      expect(await off(w).now(w.person)).toMatchObject(onItsWay);
      w.wire.submit = null;
      arrives.now();
      await looking;
      await tick(w);
      expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'user_stop' });
      const after = await off(w).now(w.person);
      expect(after).toMatchObject({ isOff: true, runs: [{ trades: false, isOnItsWay: false }] });
      // What filled is closed, or it stands there with its stop, and the answer says so.
      expect(after.runs[0]?.open).toHaveLength(how.closes ? 0 : 1);
      expect(await w.look(run.subAccount)).toMatchObject(how.closes ? { positions: [], stops: [] } : { positions: [{}], stops: [{}] });
    },
  );

  // Catches: a "close" that is forgotten because nothing is open yet or because nobody can say what is, so that what fills later stays open.
  it.each(['nothing is open yet', 'nobody can read what is open'])('remembers "close" after a "keep" while %s', async (when) => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    const [left, arrives] = [moment(), moment()];
    w.wire.submit = async (_prepared, forward) => {
      left.now();
      await arrives.is;
      return forward();
    };
    const looking = w.first.runs.tick();
    await left.is;
    expect((await off(w).stop(w.person, { closes: false })).runs).toMatchObject([{ isOnItsWay: true, isClosing: false }]);
    if (when !== 'nothing is open yet') vi.spyOn(w.venue, 'positions').mockRejectedValueOnce(new Error('TEST: no answer'));
    const pressed = await off(w).stop(w.person, { closes: true });
    expect(pressed).toMatchObject({ isOff: false, runs: [{ isOnItsWay: true, isClosing: true }] });
    w.wire.submit = null;
    arrives.now();
    await looking;
    await tick(w);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: [{ side: 'buy' }, { side: 'sell' }] });
    expect(await off(w).now(w.person)).toMatchObject({ isOff: true, runs: [{ isClosing: false, open: [] }] });
  });

  // Catches: a position of a run that was stopped before, left open because the exchange was silent when its person pressed "close".
  it('closes later what it could not see at the press, and says so until then', async () => {
    const w = world();
    const run = await holding(w);
    await off(w).stop(w.person, { closes: false });
    const silent = vi.spyOn(w.venue, 'positions').mockRejectedValue(new Error('TEST: no answer'));
    expect((await off(w).stop(w.person, { closes: true })).runs).toMatchObject([{ isClosing: true, open: null }]);
    await tick(w);
    silent.mockRestore();
    expect((await off(w).now(w.person)).runs).toMatchObject([{ isClosing: true, open: [{ side: 'long' }] }]);
    await tick(w);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [] });
  });

  // Catches: "everything is off" over a position that is still open, because nobody could read it at that moment.
  it.each([
    { closes: true, hasPermission: true },
    { closes: true, hasPermission: false },
    { closes: false, hasPermission: false },
    { closes: false, hasPermission: true },
  ])(
    'does not say "off" while the exchange is silent (closes: $closes, may still trade: $hasPermission)',
    async ({ closes, hasPermission }) => {
      const w = world();
      const run = await holding(w);
      if (!hasPermission) await w.first.live.move(run.userId, run.runId, ['running'], { permission: 'revoked' });
      const silent = vi.spyOn(w.venue, 'positions').mockRejectedValue(new Error('TEST: no answer'));
      expect(await off(w).stop(w.person, { closes })).toMatchObject({ isOff: false, tradesNothing: true, runs: [{ open: null }] });
      expect(await off(w).now(w.person)).toMatchObject({ isOff: false, tradesNothing: true });
      silent.mockRestore();
      await tick(w);
      // Closed by it, kept by its person under its stop, or named as something that only its person can close.
      expect(await off(w).now(w.person)).toMatchObject({
        isOff: hasPermission,
        runs: [{ needsThem: !hasPermission, open: { length: closes && hasPermission ? 0 : 1 } }],
      });
    },
  );

  // Catches: "certain" for a press that could not be written down, so that nobody presses again.
  it('is not certain of a "close" that could not be written down', async () => {
    const w = world();
    await holding(w);
    await off(w).stop(w.person, { closes: false });
    vi.spyOn(w.first.store, 'wantFlat').mockRejectedValueOnce(new Error('TEST: no database'));
    expect(await off(w).stop(w.person, { closes: true })).toMatchObject({ isOff: false, runs: [{ isCertain: false }] });
    expect(await off(w).stop(w.person, { closes: true })).toMatchObject({ isOff: false, runs: [{ isCertain: true, isClosing: true }] });
    await tick(w);
    expect(await off(w).now(w.person)).toMatchObject({ isOff: true, runs: [{ isClosing: false, open: [] }] });
  });

  // Catches: "off" for an order whose answer was lost, which may stand at the exchange.
  it('names an order whose answer was lost, until somebody reads what became of it', async () => {
    const w = world();
    const run = await w.start();
    await w.signal(run, 'long');
    w.wire.submit = async (_prepared, forward) => {
      await forward();
      return { definite: false, reason: 'timeout' };
    };
    vi.spyOn(w.venue, 'orderByClientId').mockRejectedValue(new Error('TEST: no answer'));
    await tick(w, 1);
    expect(await off(w).stop(w.person, { closes: false })).toMatchObject({ isOff: false });
    vi.restoreAllMocks();
    w.wire.submit = null;
    expect(await off(w).now(w.person)).toMatchObject({ isOff: true, runs: [{ isOnItsWay: false, open: [{ side: 'long' }] }] });
  });

  // Catches: "nothing is open" for an account that nobody could read.
  it('says that it does not know, where the exchange can not be read, and stops all the same', async () => {
    const w = world();
    const run = await holding(w);
    vi.spyOn(w.venue, 'positions').mockRejectedValue(new Error('TEST: no answer'));
    expect((await off(w).stop(w.person, { closes: true })).runs).toMatchObject([{ trades: false, open: null, isClosing: true }]);
    vi.restoreAllMocks();
    await tick(w);
    expect((await w.look(run.subAccount)).positions).toEqual([]);
  });

  // Catches: one thing that can't be stopped and holds up the rest, or an answer that calls it stopped.
  it('stops the other things too, and never says that something is off which still trades', async () => {
    const w = world();
    await w.start();
    const buys = new Set(['a', 'b']);
    let isBusy = true;
    const others: Other[] = [
      {
        kind: 'recurring_buy',
        on: async () => [...buys].map((id) => ({ id, isOnItsWay: false })),
        stop: async (_principal, id) => {
          if (id === 'b' && isBusy) throw new Error('TEST: a buy is running');
          buys.delete(id);
        },
      },
      {
        kind: 'assistant',
        on: async () => {
          if (isBusy) throw new Error('TEST: no answer');
          return [];
        },
        stop: async () => undefined,
      },
    ];
    expect(await off(w, others).stop(w.person, { closes: true })).toMatchObject({
      isOff: false,
      runs: [{ trades: false }],
      others: [
        { kind: 'recurring_buy', id: 'a', trades: false },
        { kind: 'recurring_buy', id: 'b', trades: true },
      ],
      unread: ['assistant'],
    });
    // With nothing else left, one kind that can't be read is still not "off".
    const alone = others.filter((one) => one.kind === 'assistant');
    expect(await off(w, alone).stop(w.person, { closes: true })).toMatchObject({ isOff: false, others: [], unread: ['assistant'] });
    isBusy = false;
    expect(await off(w, others).stop(w.person, { closes: true })).toMatchObject({ isOff: true, unread: [] });
  });

  // Catches: strategies that can't be read, and because of them nothing else is stopped and nothing is told.
  it('stops everything else also when nobody can say what the strategies do, and says that', async () => {
    const w = world();
    const buys = new Set(['a']);
    const others: Other[] = [
      {
        kind: 'recurring_buy',
        on: async () => [...buys].map((id) => ({ id, isOnItsWay: false })),
        stop: async (_who, id) => buys.delete(id),
      },
    ];
    const did: string[] = [];
    const { byItself } = w.first.door;
    const switchedOff = vi.spyOn(byItself, 'off').mockImplementation(async () => void did.push('off'));
    vi.spyOn(w.first.runs, 'all').mockImplementation(async () => {
      did.push('asks');
      throw new Error('TEST: no answer');
    });
    expect(await off(w, others).stop(w.person, { closes: true })).toMatchObject({
      isOff: false,
      tradesNothing: false,
      runs: [],
      others: [{ id: 'a', trades: false }],
      unread: ['strategy'],
    });
    // Whatever was decided before the press leaves no more, and that didn't wait for anybody.
    expect(did).toEqual(['off', 'asks', 'off']);
    expect(switchedOff).toHaveBeenCalledWith(w.userId, null);
    expect(await off(w, others).now(w.person)).toMatchObject({ isOff: false, unread: ['strategy'] });
  });

  // Catches: "everything is off" while the person's own wallet goes on buying, somebody is paid each week, or nobody could ask.
  describe('what only the person can end', () => {
    const { acting } = EXAMPLES;
    const [toSign, active, stopping, stopped] = repeats;
    if (!toSign || !active || !stopping || !stopped) throw new Error('the payments have lost their examples');
    const pays = (...all: (typeof repeats)[number][]) => ({ ...emptyOverview, repeats: all });
    const rooms = (wallets: unknown, payments: unknown, signed: unknown = { open: [] }) => {
      const asked: unknown[] = [];
      const answer = async (url: string | URL | Request, init?: RequestInit) => {
        const all = new Map([
          ['http://wallets.test/v1/acting', wallets],
          ['http://payments.test/v1/overview', payments],
          ['http://money.test/v1/open', signed],
        ]);
        if (!all.has(String(url))) throw new Error(`TEST: nothing at ${String(url)}`);
        asked.push(init?.headers);
        const said = all.get(String(url));
        if (said === 'silent') throw new Error('TEST: no answer');
        // A refusal is no answer, whatever it carries.
        return typeof said === 'number' ? Response.json({ ...acting.offNow, ...pays() }, { status: said }) : Response.json(said);
      };
      return {
        asked,
        still: asksStill({ wallets: 'http://wallets.test/', payments: 'http://payments.test', signed: 'http://money.test' }, answer),
      };
    };
    const wallet = acting.on.wallets[0];
    const bought = { kind: 'wallet_orders', wallet: wallet?.wallet, orders: [wallet?.runs[0]?.id], ofOtherApps: [] };
    const paid = (one: typeof active, isStopping: boolean) => ({
      kind: 'payment',
      id: one.id,
      to: one.to.handle,
      amount: one.amount,
      every: one.every,
      isStopping,
    });
    const known = { ...acting.offNow.wallets[0], known: true };
    const month = (n: string, day: string) => ({
      id: `get-paid/${n}`,
      room: 'get-paid',
      state: 'later',
      amount: '49',
      validFrom: `${day}T12:00:00.000Z`,
      what: { kind: 'membership', title: 'A course', payee: 'sam' },
    });
    /** What Pay names itself, what goes into savings, and one that is going now. */
    const notTheirs = [
      { ...month('4', '2027-01-04'), room: 'people-pay' },
      { ...month('5', '2027-01-04'), room: 'save' },
      { ...month('6', '2027-01-04'), state: 'taken' },
    ];

    it.each([
      { is: 'a wallet that buys each week', wallets: acting.on, payments: pays(), trades: true, still: [bought], unread: [] },
      {
        is: 'an order of another app in the wallet',
        wallets: { isOff: false, wallets: [{ ...known, elsewhere: ['0xother'] }] },
        payments: pays(),
        trades: true,
        still: [{ kind: 'wallet_orders', wallet: known.wallet, orders: [], ofOtherApps: ['0xother'] }],
        unread: [],
      },
      {
        is: 'a wallet that nobody could read',
        wallets: acting.unknown,
        payments: pays(),
        trades: true,
        still: [],
        unread: ['wallet_orders'],
      },
      {
        is: 'one wallet that buys beside one that nobody could read',
        wallets: { isOff: false, wallets: [...acting.on.wallets, ...acting.unknown.wallets] },
        payments: pays(),
        trades: true,
        still: [bought],
        unread: ['wallet_orders'],
      },
      {
        is: 'a wallet that is not off and does not say why',
        wallets: { ...acting.offNow, isOff: false },
        payments: pays(),
        trades: true,
        still: [],
        unread: ['wallet_orders'],
      },
      { is: 'wallets that do not answer', wallets: 'silent', payments: pays(), trades: true, still: [], unread: ['wallet_orders'] },
      { is: 'wallets that refuse', wallets: 401, payments: pays(), trades: true, still: [], unread: ['wallet_orders'] },
      { is: 'wallets that answer something else', wallets: {}, payments: pays(), trades: true, still: [], unread: ['wallet_orders'] },
      {
        is: 'a payment each week',
        wallets: acting.offNow,
        payments: overview,
        trades: false,
        still: [paid(active, false), paid(stopping, true)],
        unread: [],
      },
      { is: 'payments that do not answer', wallets: acting.offNow, payments: 503, trades: false, still: [], unread: ['payment'] },
      {
        is: 'a payment that nobody can see just now',
        wallets: acting.offNow,
        payments: pays({ ...active, state: 'unclear' }),
        trades: false,
        still: [],
        unread: ['payment'],
      },
      {
        is: 'the next months of a membership, signed ahead',
        wallets: acting.offNow,
        payments: pays(),
        signed: { open: [month('3', '2027-03-31'), month('1', '2027-01-31'), month('2', '2027-02-28'), ...notTheirs] },
        trades: false,
        still: [
          { kind: 'signed', id: 'get-paid/1', title: 'A course', to: 'sam', amount: '49', from: '2027-01-31T12:00:00.000Z', more: 2 },
        ],
        unread: [],
      },
      {
        is: 'payments signed ahead that nobody can read',
        wallets: acting.offNow,
        payments: pays(),
        signed: 503,
        trades: false,
        still: [],
        unread: ['signed'],
      },
      {
        is: 'so many payments that an older one may be missing',
        wallets: acting.offNow,
        payments: pays(...Array.from({ length: 50 }, () => stopped)),
        trades: false,
        still: [],
        unread: ['payment'],
      },
    ])('is never "off" with $is', async ({ wallets, payments, signed, trades, still, unread }) => {
      const w = world();
      const run = await w.start();
      const { still: asks } = rooms(wallets, payments, signed);
      const seen = await off(w, [], asks).stop(w.person, { closes: true });
      expect(seen).toMatchObject({ isOff: false, tradesNothing: !trades, runs: [{ runId: run.runId, trades: false }] });
      expect(seen.stillActs).toEqual(still);
      expect(seen.unread).toEqual(unread);
      expect(await off(w, [], asks).now(w.person)).toEqual(seen);
    });

    it('is "off" once both say so, asked as the person themselves, and a stop that protects stays', async () => {
      const w = world();
      await w.start();
      const { still, asked } = rooms(acting.offNow, pays(toSign, stopped));
      expect(await off(w, [], still).now(w.person)).toMatchObject({ isOff: false, tradesNothing: false, stillActs: [], unread: [] });
      expect(await off(w, [], still).stop(w.person, { closes: true })).toMatchObject({
        isOff: true,
        tradesNothing: true,
        stillActs: [],
        unread: [],
      });
      expect(asked).toEqual(Array.from({ length: 6 }, () => AS_PERSON));
      // Where neither service runs, nothing was ever begun there.
      expect(asksStill({ wallets: '', payments: ' ', signed: '' })).toEqual([]);
    });
  });

  // Catches: somebody else's strategy that is stopped, or shown.
  it('sees and stops only what belongs to the person who asks', async () => {
    const [mine, theirs] = [world(), world()];
    const run = await theirs.start();
    await mine.start();
    const { runs } = await off(theirs).stop(mine.person, { closes: true });
    expect(runs.map((one) => one.runId)).not.toContain(run.runId);
    expect((await theirs.state(run))?.state).toBe('running');
  });

  const again = (w: SignalWorld) => {
    const nothing = async () => [];
    const working = stillWorking({
      uses: [],
      waitingFor: async () => 0,
      recurring: { listForUser: nothing },
      liveRuns: w.first.live,
      plans: { runningFor: nothing },
    });
    const strategies = (whose: Parameters<typeof working>[0]) => w.first.store.working(whose);
    const told = new ReachedByAccount(db.sql);
    const context = { principal: w.person, service: null, region: 'XX', requestId: 'r' } as Context;
    const caller = practiceRunsRouter(w.first.door, { working, strategies, told }, new CopiesSeen(async () => undefined)).createCaller(
      context,
    );
    return async () => {
      const { turn } = await caller.get({ owner: w.owner });
      return caller.start({ owner: w.owner, turn, start: '10000' });
    };
  };

  // Catches: a person who begins again while a strategy of theirs still trades or still closes something, and an account left behind with it.
  it('beginning again waits until the strategies are stopped and hold nothing', async () => {
    const w = world();
    const run = await holding(w);
    const begin = again(w);
    expect(await begin()).toMatchObject({ refused: 'still_working', kept: [] });
    await off(w).stop(w.person, { closes: true });
    expect(await begin()).toMatchObject({ refused: 'still_working', kept: [] });
    await tick(w);
    const before = await w.look(run.subAccount);
    const begun = await begin();
    expect(begun).toMatchObject({ refused: null, now: { worth: '10000', strategies: null }, kept: [{ strategies: { accounts: 1 } }] });
    expect(begun.kept[0]?.strategies?.worth).toBe(formatAmount(before.equity));
    // A position that was kept with its stop holds it up as well.
    const other = world();
    await holding(other);
    await off(other).stop(other.person, { closes: false });
    expect(await again(other)()).toMatchObject({ refused: 'still_open', kept: [] });
  });

  // Catches: a strategy that starts in the moment of beginning again, and trades on an account that nobody sees any more.
  it.each([
    { holds: false, ends: 'begins again, and the strategy ends without an order' },
    { holds: true, ends: 'does not begin again' },
  ])('a strategy started in between (holds something: $holds) $ends', async ({ holds }) => {
    const w = world();
    await w.agree();
    const start = w.venue.startRun.bind(w.venue);
    let run: Awaited<ReturnType<typeof w.start>> | undefined;
    vi.spyOn(w.venue, 'startRun').mockImplementation(async (...asked) => {
      run = holds ? await holding(w) : await w.start();
      return start(...asked);
    });
    const begun = await again(w)();
    if (!run) throw new Error('nothing started in between');
    const sent = w.orders('place_orders').left;
    await w.signal(run, 'long');
    await tick(w);
    if (holds) {
      expect(begun).toMatchObject({ refused: 'still_open', kept: [] });
      expect((await w.state(run))?.state).toBe('running');
      return;
    }
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'service_away' });
    expect(w.orders('place_orders').left).toBe(sent);
    const now = await again(w)();
    expect(now.kept.map((one) => one.strategies?.whole.worth ?? one.worth)).toEqual(['10000', '10000']);
  });

  // Catches: a day that was over on the account they left, and holds on the new one.
  it('a day that was over is open again once they began again', async () => {
    const w = world();
    await w.agree();
    await w.press(w.byHand('buy', '0.05'));
    w.price(58_000);
    await w.press(w.byHand('sell', '0.05', { reduceOnly: true }));
    await w.setPersonLimit('50');
    await expect(w.press(w.byHand('buy', '0.01'))).rejects.toMatchObject({ code: 'trade.daily_loss_limit_reached' });
    expect((await again(w)()).refused).toBeNull();
    const run = await w.start();
    await w.signal(run, 'long');
    await tick(w, 1);
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
  });
});
