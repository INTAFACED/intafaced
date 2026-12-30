import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import type { TestDatabase } from '@intafaced/db';
import { partial } from '@intafaced/service-kit/testing';
import { createTradeDatabase } from '../../trade-database.testkit.js';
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
