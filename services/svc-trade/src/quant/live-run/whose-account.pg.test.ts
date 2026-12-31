import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount as a, sub } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import { subAccountTransferAssetOf, type VenueIntent } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { IDEA_HAS_IT } from '../../venue/account-use.js';
import { UserVenueDoorError } from '../../venue/user-venue-door.js';
import { attachLiveRunRoutes } from './rest.js';
import { signalWorld, type SignalWorld } from './signal-runs.testkit.js';

describe('whose account a strategy may use', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  const world = () => {
    const made = signalWorld(db.sql);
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

  const NOT_THEIRS = new UserVenueDoorError('TEST: that wallet is not connected to this person', 'trade.wallet_connection_none', 412);
  const somebodyElse = (w: SignalWorld) => {
    const userId = randomUUID();
    return partial<Principal>({
      sub: userId,
      userId,
      sid: randomUUID(),
      scopes: ['trade:read', 'trade:write'],
      tier: 'basic',
      mfa: false,
      expiresAt: new Date(w.now().getTime() + 86_400_000),
    });
  };
  const kept = async (userId: string) => ({
    runs: (await db.sql`SELECT run_id FROM trade.quant_live_runs WHERE user_id = ${userId}`).length,
    accounts: (await db.sql`SELECT run_id FROM trade.quant_signal_runs WHERE user_id = ${userId}`).length,
  });

  it.each(['the look at the wallet', 'the permission made ready'] as const)(
    'stores nothing where %s says that the wallet belongs to somebody else, and its person starts there as before',
    // Catches: whoever knows an address could take an account that is not theirs, and its person could never start on it again.
    async (where) => {
      const w = world();
      const subAccount = await w.account('1000');
      const other = somebodyElse(w);
      const { door } = w.first;
      const [connected, prepare] = [door.assertOwnerConnected.bind(door), door.prepare.bind(door)];
      if (where === 'the look at the wallet')
        vi.spyOn(door, 'assertOwnerConnected').mockImplementation(async (principal, ...rest) => {
          if (principal.userId === other.userId) throw NOT_THEIRS;
          return connected(principal, ...rest);
        });
      else
        vi.spyOn(door, 'prepare').mockImplementation(async (principal, ...rest) => {
          if (principal.userId === other.userId) throw NOT_THEIRS;
          return prepare(principal, ...rest);
        });

      await expect(w.first.runs.start(other, {}, w.asked(subAccount), 'DE')).rejects.toMatchObject({
        code: 'trade.wallet_connection_none',
      });
      expect(await kept(other.userId)).toEqual({ runs: 0, accounts: 0 });

      const run = await w.begin(w.asked(subAccount));
      expect((await w.state(run))?.state).toBe('running');
    },
  );

  it('says nothing about an account before the wallet is known to be theirs', async () => {
    // Catches: the answer to a stranger telling whether something is open on somebody's account, or whether that account exists.
    const w = world();
    const subAccount = await w.account('1000');
    vi.spyOn(w.first.door, 'assertOwnerConnected').mockRejectedValue(NOT_THEIRS);
    const looks = vi.spyOn(w.first.door, 'venue');
    for (const account of [subAccount, '0x00000000000000000000000000000000000000c3'])
      await expect(w.first.runs.start(somebodyElse(w), {}, w.asked(account), 'DE')).rejects.toMatchObject({
        code: 'trade.wallet_connection_none',
      });
    expect(looks).not.toHaveBeenCalled();
  });

  it('holds nothing after a start that ended halfway, and the same start again goes on with it', async () => {
    // Catches: a lost answer in the middle of a start leaving an account that no other strategy may ever use.
    const w = world();
    const subAccount = await w.account('1000');
    const lost = w.asked(subAccount);
    const prepare = vi.spyOn(w.first.door, 'prepare').mockRejectedValueOnce(new Error('TEST: no answer'));
    await expect(w.first.runs.start(w.person, {}, lost, 'DE')).rejects.toThrow('TEST: no answer');
    prepare.mockRestore();
    expect(await kept(w.userId)).toEqual({ runs: 0, accounts: 0 });
    const run = await w.begin(lost);
    expect((await w.state(run))?.state).toBe('running');
  });

  /** Its record stands, and the process ended before the start had the account for itself. */
  const halfBegun = async (w: SignalWorld, subAccount: string) => {
    const start = w.asked(subAccount);
    const begins = vi.spyOn(w.first.store, 'begin').mockRejectedValueOnce(new Error('TEST: the process ended'));
    await expect(w.first.runs.start(w.person, {}, start, 'DE')).rejects.toThrow('TEST: the process ended');
    begins.mockRestore();
    w.wait(61_000);
    return start;
  };

  // Catches: a start that comes back and takes the account of the strategy that had it meanwhile, whose position then nobody can close any more.
  it.each([{ first: 'still waits' }, { first: 'was stopped' }])(
    'gives a start that comes back no account that another one had meanwhile: the first one $first',
    async ({ first }) => {
      const w = world();
      const subAccount = await w.account('1000');
      const start = await halfBegun(w, subAccount);
      if (first === 'was stopped') await w.first.runs.all(w.person, { closes: true });
      const run = await w.begin(w.asked(subAccount));
      await w.signal(run, 'long');
      await w.first.runs.tick();
      await w.first.runs.all(w.person, { closes: false }, run.runId);
      const code = first === 'still waits' ? 'quant.signal_account_in_use' : 'quant.run_not_signing';
      await expect(w.first.runs.start(w.person, {}, start, 'DE')).rejects.toMatchObject({ code });
      expect((await w.state({ userId: w.userId, runId: start.runId }))?.state).toBe(first === 'still waits' ? 'abandoned' : 'ended');
      await w.first.runs.all(w.person, { closes: true }, run.runId);
      await w.first.runs.tick();
      expect((await w.look(subAccount)).positions).toEqual([]);
    },
  );
  it('sees in the step that takes the account that another one had it meanwhile', async () => {
    // Catches: the same where nothing is open yet at the moment the start looks, and the other one trades right after it.
    const w = world();
    const subAccount = await w.account('1000');
    const start = await halfBegun(w, subAccount);
    const run = await w.begin(w.asked(subAccount));
    const begin = w.first.store.begin.bind(w.first.store);
    vi.spyOn(w.first.store, 'begin').mockImplementationOnce(async (...asked) => {
      const { signals, runs } = w.process();
      await w.signal(run, 'long');
      await runs.tick();
      await signals.stop((await w.first.live.find(run.userId, run.runId))!, 'user_stop', false);
      return begin(...asked);
    });
    await expect(w.first.runs.start(w.person, {}, start, 'DE')).rejects.toMatchObject({ code: 'quant.signal_account_in_use' });
    await w.first.runs.all(w.person, { closes: true }, run.runId);
    await w.first.runs.tick();
    expect((await w.look(subAccount)).positions).toEqual([]);
  });
  it('gives a start that comes back no account on which its person has opened something, and an empty one it does', async () => {
    const w = world();
    const [taken, empty] = [await w.account('1000'), await w.account('1000')];
    const [first, second] = [await halfBegun(w, taken), await halfBegun(w, empty)];
    await w.press(w.byHand('buy', '0.01'), taken);
    await expect(w.first.runs.start(w.person, {}, first, 'DE')).rejects.toMatchObject({ code: 'quant.signal_account_in_use' });
    expect((await w.state({ userId: w.userId, runId: first.runId }))?.state).toBe('abandoned');
    expect((await w.state(await w.begin(second)))?.state).toBe('running');
  });

  describe('while an idea trades', () => {
    const HELD = { code: 'trade.venue_account_in_use', status: 409, message: IDEA_HAS_IT };
    const moved = (subAccount: string, direction: 'into_sub_account' | 'out_of_sub_account'): VenueIntent => ({
      kind: 'sub_account_transfer',
      subAccount,
      direction,
      asset: subAccountTransferAssetOf({}, 'USDC'),
      amount: a('10'),
      moveKey: `own:move:${randomUUID()}`,
    });
    const saidTo = async (press: Promise<unknown>) =>
      press.then(
        () => 'taken',
        ({ code, status, message }: UserVenueDoorError) => ({ code, status, message }),
      );
    /** One that holds something with its stop, and all that a person can press there by hand. */
    const holding = async () => {
      const w = world();
      const run = await w.start();
      const { subAccount } = run;
      await w.signal(run, 'long');
      await w.first.runs.tick();
      const clientOrderKey = `${(await w.first.store.ordersOf(run))[0]?.actionKey}:stop_loss`;
      const size = (await w.look(subAccount)).positions[0]!.size;
      const hands: Record<string, () => Promise<unknown>> = {
        'buys more': () => w.press(w.byHand('buy', '0.001'), subAccount),
        'closes it': () => w.press(w.byHand('sell', size, { reduceOnly: true }), subAccount),
        'takes the stop away': async () => {
          const { prepared, actionKey } = await w.first.door.prepare(w.person, {
            owner: w.owner,
            subAccount,
            signer: { role: 'owner', address: w.owner },
            actionKey: `test:cancel:${run.runId}`,
            intent: { kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey },
            removesStop: true,
          });
          await w.first.door.submit(w.person, actionKey, await w.sign(prepared));
        },
        'borrows more': () =>
          w.press({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'isolated' }, subAccount),
        'adds money': () => w.press(moved(subAccount, 'into_sub_account')),
        'takes money out': () => w.press(moved(subAccount, 'out_of_sub_account')),
      };
      return { w, run, subAccount, hands };
    };

    // Catches: an order, a stop taken away or money that came or went by hand, which makes wrong what an idea may still hold and lose.
    it('nobody trades there by hand and no money comes or goes, and the answer says how to get at it', async () => {
      const { w, run, subAccount, hands } = await holding();
      const before = await w.look(subAccount);
      for (const press of Object.values(hands)) expect(await saidTo(press())).toEqual(HELD);
      const after = await w.look(subAccount);
      expect([after.positions, after.stops, after.equity]).toEqual([before.positions, before.stops, before.equity]);
      expect((await w.state(run))?.state).toBe('running');
      // Their own account isn't held back by it, nor is a permission that they take away.
      await w.press(w.byHand('buy', '0.001'));
      const [agent] = (await w.venue.agents({ ...w.main, subAccount })).value;
      await w.press({ kind: 'revoke_agent', agentAddress: agent!.address }, subAccount);
    });

    // Catches: money that nobody can reach because our service is slow, or down, after its person stopped the idea.
    it.each(['closes it', 'takes money out'])(
      'it is all theirs with the one press that stops it, before we did anything else: $0',
      async (what) => {
        const { w, run, subAccount, hands } = await holding();
        expect(await saidTo(hands[what]!())).toEqual(HELD);
        const { equity } = await w.look(subAccount);
        // Nobody looks after the press: what it holds is still open.
        await w.first.runs.all(w.person, { closes: true }, run.runId);
        expect((await w.look(subAccount)).positions).toHaveLength(1);
        await hands[what]!();
        const after = await w.look(subAccount);
        if (what === 'closes it') expect(after.positions).toEqual([]);
        else expect(after.equity).toBe(sub(equity, a('10')));
      },
    );

    // Catches: an order laid there while its start is still being signed, which the idea would then find beside its own.
    it('nobody lays an order there between the first signature of a start and the last one', async () => {
      const w = world();
      const subAccount = await w.account('1000');
      await w.first.runs.start(w.person, {}, w.asked(subAccount), 'DE');
      expect(await saidTo(w.press(w.byHand('buy', '0.001'), subAccount))).toEqual(HELD);
      await w.press(moved(subAccount, 'out_of_sub_account'));
    });
  });

  it('starts a run on signals through its own door alone', async () => {
    // Catches: the older route starting a strategy whose test nobody looked at, or that has none.
    const w = world();
    const subAccount = await w.account('1000');
    const app = Fastify();
    attachLiveRunRoutes(
      app,
      w.first.runs,
      partial<Parameters<typeof attachLiveRunRoutes>[2]>({
        requirePrincipal: () => w.person,
        requireTradeJurisdiction: () => true,
        regionOf: () => 'DE',
      }),
    );
    const start = async (payload: object) => app.inject({ method: 'POST', url: '/api/v1/quant/live-runs', payload });
    const asked = w.asked(subAccount, { signal: { testId: randomUUID() } });
    for (const payload of [asked, { ...asked, signal: null }]) {
      const answer = await start(payload);
      expect(answer.statusCode).toBe(409);
      expect(answer.json()).toMatchObject({ intafacedCode: 'quant.signal_start_elsewhere' });
    }
    expect(await kept(w.userId)).toEqual({ runs: 0, accounts: 0 });
    // What the route has always started still gets as far as it did: here no saved strategies are connected.
    const { signal: _signal, ...blocks } = asked;
    expect((await start({ ...blocks, cap: '100' })).json()).toMatchObject({ intafacedCode: 'quant.live_plan_unavailable' });
    await app.close();
  });
});
