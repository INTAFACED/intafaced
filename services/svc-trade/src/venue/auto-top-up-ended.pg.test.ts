import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type http from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { createTestDatabase, resolveTestDatabaseUrl, type TestDatabase } from '@intafaced/db';
import type { PayloadOf } from '@intafaced/events';
import { add, formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { AutoTopUpEnded } from './auto-top-up-ended.js';
import { HttpUserVenue } from './http-user-venue.js';
import { SqlPreparedActionStore } from './prepared-action-store.js';
import { engineActor } from './protections.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const START = Date.parse('2026-12-13T00:00:00.000Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const a = parseAmount;
const ETH = 'ETH-PERP';
const BUILDER = '0x00000000000000000000000000000000000000b3';
type Told = PayloadOf<'venueAutoTopUpEnded'>;

/** Where the version before stopped in the middle of a transfer. */
type StoppedAt = 'claimed' | 'prepared' | 'signed' | 'answer lost' | 'answered';

describe('a top-up that was switched on ends for good', { timeout: 60_000 }, () => {
  let db: TestDatabase;
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let n = 0;

  let wallet: PrivateKeyAccount;
  let agent: PrivateKeyAccount;
  let owner: string;
  let person: Principal;
  let door: UserVenueDoor;
  let connection: MemoryWalletConnectionGate;
  let told: Told[];

  beforeAll(async () => {
    const dbUrl = resolveTestDatabaseUrl(undefined, 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test');
    const migrations = readdirSync(drizzle)
      .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
      .sort()
      .map((f) => readFileSync(join(drizzle, f), 'utf8'));
    db = await createTestDatabase({ service: 'trade', url: dbUrl, migrations });
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.drop();
  });

  const startDoor = () =>
    new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
      appEnv: 'test',
      store: new SqlPreparedActionStore(db.sql),
      stepUp: { check: async () => ({ ok: true }) } as never,
      builder: { address: BUILDER, feeBps: a('1') },
      listings: new StoreVenueRoutingGate(listedTestStore([ETH])),
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      ordersPageMax: 100,
      walletConnection: connection,
      now: () => new Date(),
    } as never);
  const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START);
    sim.setMark(ETH, a('3000'));
    sim.setIndex(ETH, a('3000'));
    await seedTestVenue(sim);
    n += 1;
    wallet = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet auto top-up ended ${n}`)));
    agent = privateKeyToAccount(keccak256(toHex(`intafaced TEST agent auto top-up ended ${n}`)));
    owner = wallet.address.toLowerCase();
    const userId = `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
    person = {
      sub: userId,
      userId,
      sid: '33333333-3333-4333-8333-3333333333d4',
      scopes: ['trade:read', 'trade:write'],
      tier: 'basic',
      mfa: false,
      expiresAt: new Date(START + 10 * DAY),
    } as Principal;
    connection = new MemoryWalletConnectionGate();
    connection.connect(userId, owner);
    door = startDoor();
    told = [];
    await ownerDoes({ kind: 'approve_agent', agentAddress: agent.address.toLowerCase(), agentName: 'protections', validUntil: null });
    sim.deposit(await door.account(owner), 'USDC', a('100000'), `chain:auto-top-up-ended:${n}`);
    await ownerDoes({ kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' });
    await ownerDoes({ kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') });
    await ownerDoes({
      kind: 'place_order',
      symbol: ETH,
      side: 'buy',
      type: 'market',
      amount: a('1'),
      price: a('3100'),
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${owner}:open`,
      builderFee: null,
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    // Every test looks at one person alone.
    await db.sql`TRUNCATE trade.user_venue_auto_top_ups CASCADE`;
  });

  async function sign(key: PrivateKeyAccount, { digest, typedData }: PreparedVenueAction) {
    const t = typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return { digest, signature, signedBy: key.address.toLowerCase() };
  }
  async function ownerDoes(intent: Parameters<UserVenueDoor['prepare']>[1]['intent']) {
    const { actionKey, prepared } = await door.prepare(person, {
      owner,
      signer: { role: 'owner', address: owner },
      intent,
      actionKey: `setup:${owner}:${intent.kind.replaceAll('_', '-')}`,
    });
    expect((await door.submit(person, actionKey, await sign(wallet, prepared))).outcome).toMatchObject({ definite: true, accepted: true });
  }
  const margin = async () => (await sim.positions(await door.account(owner))).value.find((p) => p.symbol === ETH)!.margin;

  /** As the version before wrote it: 10 USDC each time no more than 5,000 is left, which is always. */
  async function switchedOn({ enabled = true } = {}) {
    const id = randomUUID();
    const { venueId } = await door.account(owner);
    const at = new Date();
    await db.sql`
      INSERT INTO trade.user_venue_auto_top_up_permissions (user_id, venue_id, owner, agent_address, asset, cap, created_at)
      VALUES (${person.userId}, ${venueId}, ${owner}, ${agent.address.toLowerCase()}, 'USDC', '50', ${at}) ON CONFLICT DO NOTHING`;
    await db.sql`
      INSERT INTO trade.user_venue_auto_top_ups
        (id, user_id, venue_id, owner, symbol, trigger_level, amount_each, cap, enabled, run, armed, stopped, next_sequence, created_at, updated_at)
      VALUES (${id}, ${person.userId}, ${venueId}, ${owner}, ${ETH}, '5000', '10', '50', ${enabled}, 1, true, NULL, 1, ${at}, ${at})`;
    return id;
  }
  const changeKey = () => `margin:${owner}:eth-perp:auto:1`;

  /** The steps of one transfer as the version before took them, up to where its process stopped. */
  async function transferUntil(id: string, stoppedAt: StoppedAt) {
    const { venueId } = await door.account(owner);
    const at = new Date();
    await db.sql`
      INSERT INTO trade.user_venue_auto_top_up_adds
        (setting_id, sequence, run, user_id, venue_id, owner, symbol, agent_address, amount, change_key, margin_at, state, created_at, updated_at)
      VALUES (${id}, 1, 1, ${person.userId}, ${venueId}, ${owner}, ${ETH}, ${agent.address.toLowerCase()}, '10', ${changeKey()}, '600', 'sending', ${at}, ${at})`;
    await db.sql`UPDATE trade.user_venue_auto_top_ups SET armed = false, next_sequence = 2 WHERE id = ${id}`;
    if (stoppedAt === 'claimed') return;
    const actor = engineActor(person.userId, 'none');
    const { actionKey, prepared } = await door.prepare(actor, {
      owner,
      signer: { role: 'agent', address: agent.address.toLowerCase() },
      intent: { kind: 'update_isolated_margin', symbol: ETH, direction: 'add', amount: a('10'), changeKey: changeKey() },
    });
    if (stoppedAt === 'prepared') return;
    if (stoppedAt !== 'answered') {
      const venue = await door.venue();
      vi.spyOn(venue, 'submit').mockImplementation(async (...args) => {
        if (stoppedAt === 'answer lost') await HttpUserVenue.prototype.submit.apply(venue, args);
        throw new Error('TEST: the process stopped here');
      });
      vi.spyOn(door, 'venue').mockResolvedValue(venue);
    }
    const sent = door.submit(actor, actionKey, await sign(agent, prepared));
    if (stoppedAt === 'answered') expect((await sent).outcome).toMatchObject({ definite: true, accepted: true });
    else await expect(sent).rejects.toThrow('TEST: the process stopped here');
    vi.restoreAllMocks();
  }
  /** The new version starts, on what the last one left in the database. */
  const restart = (tell = async (notice: Told) => void told.push(notice)) => {
    door = startDoor();
    return new AutoTopUpEnded({ sql: db.sql, door, tell, now: () => new Date() });
  };
  const adds = () => db.sql`SELECT state, refusal FROM trade.user_venue_auto_top_up_adds WHERE user_id = ${person.userId}`;
  const isOn = async (id: string) => (await db.sql`SELECT enabled FROM trade.user_venue_auto_top_ups WHERE id = ${id}`)[0]!.enabled;

  // Catches: a top-up that goes on after its button left, or a person who still counts on it because nobody told them.
  it('switched on and waiting: it ends at once, adds nothing, and the person is told once', async () => {
    const id = await switchedOn();
    const before = await margin();
    const { venueId } = await door.account(owner);
    for (const [kind, address] of [
      ['auto-top-up', `0x${'c'.repeat(40)}`],
      ['protections', agent.address.toLowerCase()],
    ] as const) {
      await db.sql`
        INSERT INTO trade.server_venue_agent_keys (user_id, venue_id, owner, kind, generation, agent_address, valid_until, status, created_at)
        VALUES (${person.userId}, ${venueId}, ${owner}, ${kind}, 0, ${address}, ${new Date(START + 90 * DAY)}, 'active', ${new Date()})`;
    }

    expect(await restart().tick()).toEqual({ left: 0 });
    expect(await restart().tick()).toEqual({ left: 0 });
    pass(MINUTE);
    expect(await restart().tick()).toEqual({ left: 0 });

    expect(await isOn(id)).toBe(false);
    expect(await margin()).toBe(before);
    expect(told).toEqual([
      {
        endKey: `auto-top-up-ended:${id}:1`,
        userId: person.userId,
        symbol: ETH,
        unanswered: false,
        endedAt: new Date(START).toISOString(),
      },
    ]);
    // Its own key signs nothing more, and the one of the person's stops goes on.
    const keys = await db.sql`SELECT kind, status FROM trade.server_venue_agent_keys WHERE user_id = ${person.userId} ORDER BY kind`;
    expect(keys.map((k) => [k.kind, k.status])).toEqual([
      ['auto-top-up', 'stopped'],
      ['protections', 'active'],
    ]);
  });

  // Catches: a transfer that was under way when the service restarted is sent a second time, or money that went in is written down as refused.
  it.each([
    { stoppedAt: 'claimed', added: '0', state: 'refused', refusal: 'feature_ended', afterMinutes: 5 },
    { stoppedAt: 'prepared', added: '0', state: 'refused', refusal: 'feature_ended', afterMinutes: 0 },
    { stoppedAt: 'answer lost', added: '10', state: 'added', refusal: null, afterMinutes: 0 },
    { stoppedAt: 'answered', added: '10', state: 'added', refusal: null, afterMinutes: 0 },
  ] as const)('stopped in the middle of a transfer ($stoppedAt): it went in $added, once', async (was) => {
    const id = await switchedOn();
    const before = await margin();
    await transferUntil(id, was.stoppedAt);
    expect(await margin()).toBe(add(before, a(was.added)));

    const ended = restart();
    if (was.afterMinutes > 0) {
      // A process of the version before could still be about to send it.
      expect(await ended.tick()).toEqual({ left: 2 });
      expect(told).toEqual([]);
      pass(was.afterMinutes * MINUTE);
    }
    expect(await ended.tick()).toEqual({ left: 0 });
    expect(await restart().tick()).toEqual({ left: 0 });

    expect(await margin()).toBe(add(before, a(was.added)));
    expect([...(await adds())]).toEqual([{ state: was.state, refusal: was.refusal }]);
    expect(told.map((t) => [t.symbol, t.unanswered])).toEqual([[ETH, false]]);
    expect(await isOn(id)).toBe(false);
  });

  // Catches: signed bytes sent again after the feature ended, or a person told nothing for days because one answer never came.
  it('signed and never sent: it is not sent again, the person is told that no answer came, and it is written off once it can’t arrive', async () => {
    const id = await switchedOn();
    const before = await margin();
    await transferUntil(id, 'signed');

    const ended = restart();
    expect(await ended.tick()).toEqual({ left: 2 });
    expect(told).toEqual([]);
    pass(5 * MINUTE);
    expect(await ended.tick()).toEqual({ left: 1 });
    expect(told.map((t) => [t.symbol, t.unanswered])).toEqual([[ETH, true]]);
    expect(await isOn(id)).toBe(false);
    expect(await margin()).toBe(before);

    pass(3 * DAY);
    expect(await restart().tick()).toEqual({ left: 0 });
    expect([...(await adds())]).toEqual([{ state: 'refused', refusal: 'never_arrived' }]);
    expect(await margin()).toBe(before);
    expect(told).toHaveLength(1);
  });

  // Catches: a process of the version before signs what it had prepared, after this one wrote it off and told the person.
  it('what was written off can’t be sent any more by a process of the version before', async () => {
    const id = await switchedOn();
    const before = await margin();
    await transferUntil(id, 'prepared');
    const old = door;
    expect(await restart().tick()).toEqual({ left: 0 });

    const stored = (await old.stored(person, changeKey()))!;
    const late = await old.submit(engineActor(person.userId, 'none'), changeKey(), await sign(agent, stored.prepared));
    expect(late.outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'never_sent' } });
    expect(await margin()).toBe(before);
  });

  // Catches: a stop between telling and writing it down leaves the person untold, or tells them twice as two different things.
  it('a stop between telling the person and writing it down tells the same thing again', async () => {
    const id = await switchedOn();
    const stopped = restart(async (notice) => {
      told.push(notice);
      throw new Error('TEST: the process stopped here');
    });
    expect(await stopped.tick()).toEqual({ left: 1 });
    expect(await isOn(id)).toBe(true);
    expect(await restart().tick()).toEqual({ left: 0 });
    expect(told.map((t) => t.endKey)).toEqual([`auto-top-up-ended:${id}:1`, `auto-top-up-ended:${id}:1`]);
    expect(await isOn(id)).toBe(false);
  });

  // Catches: one the person had switched off themselves is told as ended, or its open transfer is forgotten.
  it('one that was off already says nothing, and its last transfer still gets its answer', async () => {
    const id = await switchedOn({ enabled: false });
    await transferUntil(id, 'answer lost');
    expect(await restart().tick()).toEqual({ left: 0 });
    expect(told).toEqual([]);
    expect([...(await adds())]).toEqual([{ state: 'added', refusal: null }]);
    expect(formatAmount(await margin())).not.toBe('0');
  });
});
