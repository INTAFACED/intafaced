import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { UserVenueOrder, VenueIntent } from '@intafaced/venue-contracts';
import { InMemoryDailyLossLimitStore, type DailyLossMode } from './daily-loss-limit-store.js';
import { OwnRuleWatch, waitingEntries, type OwnRuleWatchDeps } from './own-rule-watch.js';
import { InMemoryServerAgentKeyStore, ServerAgentKeys } from './server-agent-keys.js';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import type { UserVenueDoor } from './user-venue-door.js';

const a = parseAmount;
const ETH = 'ETH-PERP';

// Catches: a sale of coins or a way out that is taken for a new trade, and an order that would turn a position round and is taken for a way out.
it('knows what opens something from what gets somebody out', () => {
  const order = (over: Partial<UserVenueOrder>) =>
    partial<UserVenueOrder>({ symbol: ETH, side: 'sell', remaining: a('1'), reduceOnly: false, status: 'open', ...over });
  const all = [
    order({ remaining: a('1') }),
    order({ remaining: a('1.1') }),
    order({ side: 'buy' }),
    order({ side: 'buy', reduceOnly: true }),
    order({ waitsForEntry: true, side: 'buy' }),
    order({ symbol: 'BTC-USDC' }),
    order({ symbol: 'BTC-USDC', side: 'buy' }),
  ];
  const long = [{ symbol: ETH, side: 'long' as const, size: a('1') }];
  const going = (positions: typeof long) => waitingEntries(all, positions, (symbol) => symbol === 'BTC-USDC').map((o) => all.indexOf(o));
  expect(going(long)).toEqual([1, 2, 6]);
  expect(going([])).toEqual([0, 1, 2, 6]);
});

describe('the own rules of somebody whose desk is closed', { timeout: 60_000 }, () => {
  let kit: TestVenueDoor;
  let door: UserVenueDoor;
  let limits: InMemoryDailyLossLimitStore;
  let holds: { userId: string; owner: string; until: Date }[];
  let pauses: { userId: string; owner: string; minutes: number }[];
  let keys: ServerAgentKeys;
  let watch: OwnRuleWatch;
  let told: Parameters<OwnRuleWatchDeps['tellStays']>[0][];
  const tellStays: OwnRuleWatchDeps['tellStays'] = async (notice) => void told.push(notice);
  beforeEach(async () => {
    kit = await TestVenueDoor.start();
    door = kit.door();
    limits = new InMemoryDailyLossLimitStore();
    holds = [];
    pauses = [];
    told = [];
    const now = () => new Date(kit.clock);
    keys = new ServerAgentKeys({ store: new InMemoryServerAgentKeyStore(), keySeed: 'intafaced unit TEST own rule watch seed', now });
    const coolDowns = { holding: async () => holds.filter((one) => one.until > now()), pausing: async () => pauses };
    watch = new OwnRuleWatch({ door, limits, keys, now, coolDowns, orderedSince, tellStays });
    kit.sim.setMark(ETH, a('3000'));
    kit.sim.setIndex(ETH, a('3000'));
  });
  afterEach(() => kit.stop());

  const orderedSince: OwnRuleWatchDeps['orderedSince'] = (venueId, since) => kit.store.orderedSince(venueId, since);
  const who = () => ({ userId: kit.principal.userId, venueId: kit.account.venueId, owner: kit.owner });
  const allow = () =>
    kit.stands({
      kind: 'approve_agent',
      agentAddress: keys
        .derive({ kind: 'protections', userId: kit.principal.userId, owner: kit.owner, generation: 0 })
        .address.toLowerCase(),
      agentName: 'stops',
      validUntil: null,
    });
  const limit = (mode: DailyLossMode, most: string) =>
    limits.update(who(), () => ({
      ...who(),
      asset: 'USDC',
      active: { mode, limit: a(most) },
      pending: null,
      createdAt: new Date(kit.clock),
      updatedAt: new Date(kit.clock),
    }));
  const later = async (ms = 61_000) => {
    kit.setClock(kit.clock + ms);
    await watch.tick();
  };
  /** A cancelled order still shows for a read or two, as it does at the real venue. */
  const waits = async () => {
    for (let read = 0; read < 3; read += 1) await kit.sim.openOrders(kit.account);
    return (await kit.sim.openOrders(kit.account)).value
      .map((o) => `${o.side} ${formatAmount(o.amount)} at ${formatAmount(o.trigger?.price ?? o.price)}`)
      .sort();
  };
  const place = async (key: string, over: Parameters<typeof ethPerp>[1] = {}) => {
    const taken = await kit.send(door, ethPerp(key, over));
    if (!taken.definite || !taken.accepted)
      throw new Error(`the TEST venue refused ${key}: ${taken.definite ? taken.refusal.detail : 'no answer'}`);
    kit.setClock(kit.clock + 15_000);
  };
  /** Long 1 ETH with a stop, and one bid. */
  async function trading() {
    await place('order:watch:in', { type: 'market', timeInForce: 'IOC', amount: a('1'), price: a('3030') });
    await place('order:watch:stop', {
      side: 'sell',
      amount: a('1'),
      price: a('2300'),
      reduceOnly: true,
      trigger: { price: a('2400'), role: 'stop_loss', source: 'mark' },
    });
    await place('order:watch:bid', { amount: a('0.5'), price: a('2000') });
  }
  const STAYS = ['sell 1 at 2400'];

  async function practice() {
    const venue = await door.venue();
    Object.assign(venue, { venue: { ...venue.venue, practice: true }, accountCopy: undefined });
    const state = { revision: 1, stale: false, account: '1' };
    const read = venue.positions.bind(venue);
    const positions = vi.spyOn(venue, 'positions').mockImplementation(async (account, opts) => ({
      ...(await read(account)),
      account: state.account,
      ...(opts?.fresh && { practiceRevision: state.revision }),
      ...(state.stale && { reportedAt: new Date(kit.clock - 120_000) }),
    }));
    const orders = venue.openOrders.bind(venue);
    vi.spyOn(venue, 'openOrders').mockImplementation(async (account) => ({ ...(await orders(account)), account: state.account }));
    const fills = vi.spyOn(venue, 'fills');
    return { state, positions, fills };
  }

  // Catches: a moving mark ignored between counts, a full history read per mark or a protective stop taken with the entry.
  it('prices the same practice account each turn and sends just one cancel on reaching the limit', async () => {
    allow();
    await trading();
    await limit('blocking', '200');
    const { fills } = await practice();
    await watch.tick();
    kit.sim.setMark(ETH, a('2900'));
    await later(1000);
    expect(await waits()).toHaveLength(2);
    kit.sim.setMark(ETH, a('2700'));
    await later(1000);
    expect(await waits()).toEqual(STAYS);
    expect(fills).toHaveBeenCalledTimes(1);
    await later(1000);
    expect(await door.storedByPrefix(kit.principal, 'own-rule-cancel:')).toHaveLength(1);
  });

  // Catches: an account trading back to flat before the worker's next look.
  it('counts a whole practice round trip between two flat reads and respects a tighter limit on the same revision', async () => {
    allow();
    await place('order:watch:waiting');
    await limit('blocking', '100');
    const { state, fills } = await practice();
    await watch.tick();
    await later(1000);
    expect(fills).toHaveBeenCalledTimes(1);
    await place('order:watch:round-in', { type: 'market', timeInForce: 'IOC', amount: a('1'), price: a('3030') });
    await place('order:watch:round-out', {
      type: 'market',
      timeInForce: 'IOC',
      amount: a('1'),
      side: 'sell',
      reduceOnly: true,
      price: a('2970'),
    });
    state.revision++;
    expect(await kit.positions()).toEqual([]);
    fills.mockClear();
    await later(1000);
    expect(fills).toHaveBeenCalledTimes(1);
    expect(await waits()).toHaveLength(1);
    await limit('blocking', '0.01');
    await later(1000);
    expect(await waits()).toEqual([]);
  });

  // Catches: stale marks or an account replaced during the count making an irreversible decision for the day.
  it('retries stale practice reads and changed accounts before recording a loss', async () => {
    allow();
    await trading();
    await limit('blocking', '200');
    kit.sim.setMark(ETH, a('2700'));
    const { state, fills } = await practice();
    state.stale = true;
    await watch.tick();
    expect(fills).not.toHaveBeenCalled();
    state.stale = false;
    const get = limits.get.bind(limits);
    vi.spyOn(limits, 'get').mockImplementationOnce(async (key) => {
      state.account = '2';
      return get(key);
    });
    await later(1000);
    expect((await limits.get(who()))?.reachedAt).toBeUndefined();
    expect(await waits()).toHaveLength(2);
    await later(1000);
    expect(await waits()).toEqual(STAYS);
  });

  it('discards a practice count crossing midnight and a rule changed while counting', async () => {
    allow();
    await trading();
    await limit('blocking', '200');
    kit.sim.setMark(ETH, a('2700'));
    await practice();
    const get = limits.get.bind(limits);
    vi.spyOn(limits, 'get').mockImplementationOnce(async (key) => {
      await limit('advisory', '200');
      return get(key);
    });
    await watch.tick();
    expect((await limits.get(who()))?.reachedAt).toBeUndefined();
    await limit('blocking', '200');
    vi.spyOn(limits, 'get').mockImplementationOnce(async (key) => {
      kit.setClock(kit.clock + 86_400_000);
      return get(key);
    });
    await later(1000);
    expect((await limits.get(who()))?.reachedAt).toBeUndefined();
    expect(await waits()).toHaveLength(2);
  });

  it('stays within the practice cancellation permission and reuses an uncertain cancel', async () => {
    await place('order:watch:bid');
    await practice();
    holds = [{ userId: kit.principal.userId, owner: kit.owner, until: new Date(kit.clock + 3_600_000) }];
    const before = kit.sends;
    await watch.tick();
    expect(kit.sends).toBe(before);
    allow();
    kit.wire = 'never arrives';
    await later();
    kit.wire = 'through';
    await later(10_000);
    expect([kit.sends - before, await waits()]).toEqual([2, []]);
    expect(await door.storedByPrefix(kit.principal, 'own-rule-cancel:')).toHaveLength(1);
  });

  it('shares four practice looks per turn across the whole queue, and counts no more than four days a minute at an exchange', async () => {
    await limit('blocking', '100');
    const row = (await limits.get(who()))!;
    for (let i = 1; i < 9; i++) {
      const another = { ...row, userId: 'person-' + i, owner: '0x' + String(i).padStart(40, '0') };
      await limits.update(another, () => another);
    }
    const venue = await door.venue();
    const first = vi.spyOn(venue, 'fills');
    await watch.tick();
    await later(1000);
    // A count is the dearest thing there is, and no more than four fit into a minute.
    expect(first.mock.calls.length).toBeGreaterThan(0);
    expect(first.mock.calls.length).toBeLessThanOrEqual(4);
    first.mockRestore();
    watch = new OwnRuleWatch({
      door,
      limits,
      keys,
      now: () => new Date(kit.clock),
      coolDowns: { holding: async () => [], pausing: async () => [] },
      orderedSince,
      tellStays,
    });
    const { positions } = await practice();
    for (let i = 1; i <= 3; i++) {
      await later(1000);
      expect(positions).toHaveBeenCalledTimes(4 * i);
    }
    expect(new Set(positions.mock.calls.map(([account]) => account.owner)).size).toBe(9);
  });

  // Catches: an entry that rested before the loss and fills in the pause, a stop that goes with it, or the next pause missed because the last look said "nothing".
  it.each(['practice', 'outside'])('takes back what waits to open something once a loss starts the pause (%s)', async (kind) => {
    allow();
    await trading();
    pauses = [{ userId: kit.principal.userId, owner: kit.owner, minutes: 30 }];
    const on = kind === 'practice' ? await practice() : null;
    await later();
    await later(1000);
    expect(await waits()).toHaveLength(2);
    if (on) expect(on.fills).toHaveBeenCalledTimes(1);
    // A loss on part of it: what is left keeps its stop.
    kit.sim.setMark(ETH, a('2900'));
    await place('order:watch:half', {
      side: 'sell',
      type: 'market',
      timeInForce: 'IOC',
      amount: a('0.5'),
      price: a('2850'),
      reduceOnly: true,
    });
    if (on) on.state.revision = 2;
    await later();
    expect(await waits()).toEqual(STAYS);
    // The pause is over, and so is the watch's part in it.
    kit.setClock(kit.clock + 31 * 60_000);
    await place('order:watch:next', { amount: a('0.5'), price: a('2000') });
    await later();
    expect(await waits()).toHaveLength(2);
  });

  // Catches: a practice account that began as a copy of another one, whose waiting orders nobody signed here, filling in the pause; and an order of
  // theirs at a real exchange that was placed somewhere else and goes with it.
  it.each(['practice', 'outside'])(
    'takes back what came with a copied account, and nothing that was placed elsewhere (%s)',
    async (kind) => {
      allow();
      await trading();
      await kit.onVenue(ethPerp('copy:entry', { amount: a('0.3'), price: a('1900') }));
      const trigger = { price: a('3900'), role: 'take_profit', source: 'mark' } as const;
      await kit.onVenue(ethPerp('copy:target', { side: 'sell', amount: a('1'), price: a('3800'), reduceOnly: true, trigger }));
      if (kind === 'practice') await practice();
      await later();
      await later(1000);
      expect(await waits()).toHaveLength(4);
      holds = [{ userId: kit.principal.userId, owner: kit.owner, until: new Date(kit.clock + 3_600_000) }];
      await later();
      const stays = [...STAYS, 'sell 1 at 3900'];
      expect(await waits()).toEqual(kind === 'practice' ? stays : ['buy 0.3 at 1900', ...stays]);
    },
  );

  // Catches: a limit that a waiting order gets past while nobody looks, a way out that goes with it, and a loss that is forgotten once it got smaller.
  it('cancels what waits to open something once the limit is reached, and nothing that gets them out', async () => {
    allow();
    await trading();
    await limit('blocking', '200');
    await later();
    expect(await waits()).toHaveLength(2);
    kit.sim.setMark(ETH, a('2700'));
    await later();
    expect(await waits()).toEqual(STAYS);
    kit.sim.setMark(ETH, a('3000'));
    await place('order:watch:late');
    await later();
    expect(await waits()).toEqual(STAYS);
    expect((await limits.get(who()))?.reachedAt).toBeInstanceOf(Date);
  });

  // Catches: an order whose price somebody changed, which then looks like one that was not placed here and stays.
  it('knows an order again after its price was changed', async () => {
    allow();
    await place('order:watch:bid', { amount: a('0.5'), price: a('2000') });
    const [bid] = (await kit.sim.openOrders(kit.account)).value;
    const { actionKey, prepared } = await door.prepare(kit.principal, {
      owner: kit.owner,
      signer: { role: 'agent', address: kit.agent.address.toLowerCase() },
      actionKey: 'replace:watch:bid-up',
      intent: {
        kind: 'replace_order',
        symbol: ETH,
        venueClientOrderId: bid!.venueClientOrderId!,
        order: ethPerp('order:watch:bid-up', { amount: a('0.5'), price: a('2100') }),
      },
    });
    await door.submit(kit.principal, actionKey, await kit.sign(prepared));
    expect(await waits()).toEqual(['buy 0.5 at 2100']);
    holds = [{ userId: kit.principal.userId, owner: kit.owner, until: new Date(kit.clock + 3_600_000) }];
    await later();
    expect(await waits()).toEqual([]);
  });

  it('cancels nothing for a limit that only warns, and nothing that our door did not place', async () => {
    allow();
    await trading();
    await limit('advisory', '200');
    kit.sim.setMark(ETH, a('2700'));
    await later();
    expect(await waits()).toHaveLength(2);
    kit.sim.testApplyUnsigned(
      kit.account,
      { role: 'owner', address: kit.owner },
      ethPerp('elsewhere:1', { price: a('1900') }) as VenueIntent,
    );
    holds = [{ userId: kit.principal.userId, owner: kit.owner, until: new Date(kit.clock + 3_600_000) }];
    await later();
    expect(await waits()).toEqual(['buy 0.1 at 1900', ...STAYS]);
  });

  // Catches: an answer that got lost and is read as "cancelled", or a new cancel each time while the first is still on its way.
  it('sends the same cancel again after a lost answer, and nothing at all without the permission', async () => {
    await place('order:watch:bid');
    holds = [{ userId: kit.principal.userId, owner: kit.owner, until: new Date(kit.clock + 3_600_000) }];
    const before = kit.sends;
    await later();
    expect([kit.sends - before, await waits()]).toEqual([0, ['buy 0.1 at 2000']]);
    allow();
    kit.wire = 'never arrives';
    await later();
    await later();
    kit.wire = 'through';
    await later();
    expect([kit.sends - before, await waits()]).toEqual([3, []]);
    expect(await door.storedByPrefix(kit.principal, 'own-rule-cancel:')).toHaveLength(1);
  });

  // Catches: the twentieth order of somebody that waits for nineteen answers, a stop taken with them, and an order that stays because its batch got lost.
  it("takes all of somebody's waiting orders back in one action, also after a lost answer", async () => {
    allow();
    await trading();
    for (const n of [1, 2, 3]) await place(`order:watch:more-${n}`, { price: a(String(1900 + n)) });
    holds = [{ userId: kit.principal.userId, owner: kit.owner, until: new Date(kit.clock + 3_600_000) }];
    const before = kit.sends;
    await later();
    expect([kit.sends - before, await waits()]).toEqual([1, STAYS]);
    for (const n of [4, 5]) await place(`order:watch:more-${n}`, { price: a(String(1900 + n)) });
    kit.wire = 'never arrives';
    await later();
    kit.wire = 'through';
    await later();
    await later();
    expect(await waits()).toEqual(STAYS);
    expect(await door.storedByPrefix(kit.principal, 'own-rule-cancels:')).toHaveLength(2);
  });

  // Catches: an order that still waits after every cancel was refused, and a person away who never hears of it. Or hears it every minute.
  it('tells them which order still stands once the exchange takes no cancel, and says it once', async () => {
    allow();
    await trading();
    holds = [{ userId: kit.principal.userId, owner: kit.owner, until: new Date(kit.clock + 3_600_000) }];
    kit.wire = 'refuses cancels';
    await later();
    expect(told).toEqual([]);
    for (let i = 0; i < 20; i++) await later();
    expect(await door.storedByPrefix(kit.principal, 'own-rule-cancel:')).toHaveLength(5);
    expect(await waits()).toHaveLength(2);
    expect(told).toEqual([
      expect.objectContaining({ userId: kit.principal.userId, symbol: ETH, side: 'buy', amount: '0.5', price: '2000', orders: 1 }),
    ]);
  });

  it('tells them at once where we may not cancel, and nothing where the order went', async () => {
    await place('order:watch:bid');
    holds = [{ userId: kit.principal.userId, owner: kit.owner, until: new Date(kit.clock + 3_600_000) }];
    await later();
    await later();
    expect(told).toMatchObject([{ side: 'buy', amount: '0.1', price: '2000', orders: 1 }]);
    allow();
    told = [];
    await later();
    expect([await waits(), told]).toEqual([[], []]);
  });
});
