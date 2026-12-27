import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { UserVenueOrder, VenueIntent } from '@intafaced/venue-contracts';
import { InMemoryDailyLossLimitStore, type DailyLossMode } from './daily-loss-limit-store.js';
import { OwnRuleWatch, waitingEntries } from './own-rule-watch.js';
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
  let keys: ServerAgentKeys;
  let watch: OwnRuleWatch;
  beforeEach(async () => {
    kit = await TestVenueDoor.start();
    door = kit.door();
    limits = new InMemoryDailyLossLimitStore();
    holds = [];
    const now = () => new Date(kit.clock);
    keys = new ServerAgentKeys({ store: new InMemoryServerAgentKeyStore(), keySeed: 'intafaced unit TEST own rule watch seed', now });
    watch = new OwnRuleWatch({ door, limits, keys, now, coolDowns: { holding: async () => holds.filter((one) => one.until > now()) } });
    kit.sim.setMark(ETH, a('3000'));
    kit.sim.setIndex(ETH, a('3000'));
  });
  afterEach(() => kit.stop());

  const who = () => ({ userId: kit.principal.userId, venueId: kit.account.venueId, owner: kit.owner });
  const allow = () =>
    kit.onVenue({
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

  // Catches: a limit that a waiting order gets past while nobody looks, a way out that goes with it, and a loss that is forgotten once it got smaller.
  it('cancels what waits to open something once the limit is reached, and nothing that gets them out', async () => {
    await allow();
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
    await allow();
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
    await allow();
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
    await allow();
    kit.wire = 'never arrives';
    await later();
    await later();
    kit.wire = 'through';
    await later();
    expect([kit.sends - before, await waits()]).toEqual([3, []]);
    expect(await door.storedByPrefix(kit.principal, 'own-rule-cancel:')).toHaveLength(1);
  });
});
// measuring #19520, run 2
