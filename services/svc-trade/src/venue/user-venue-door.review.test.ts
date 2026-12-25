import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { makeRef, parseRef, type Ref } from '@intafaced/contracts/actions/ref';
import type { Guard } from '@intafaced/contracts/actions/guard';
import type { PlaceUserOrderIntent, PreparedVenueAction } from '@intafaced/venue-contracts';
import { ActionGuards } from './action-guard.js';
import { InMemoryPositionOpenings } from './position-openings.js';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import type { UserVenueDoor } from './user-venue-door.js';

const a = parseAmount;
const market = (key: string, side: 'buy' | 'sell', amount: string, over: Partial<PlaceUserOrderIntent> = {}) =>
  ethPerp(key, { side, type: 'market', timeInForce: 'IOC', amount: a(amount), price: a(side === 'buy' ? '3100' : '2900'), ...over });
const close = (key: string, amount: string) => market(key, 'sell', amount, { reduceOnly: true });

describe('what a person confirmed is checked again before anything is sent', () => {
  let kit: TestVenueDoor;
  let door: UserVenueDoor;
  let ethMarket: Ref;

  beforeEach(async () => {
    kit = await TestVenueDoor.start();
    await kit.onVenue(market('order:review:entry', 'buy', '1'));
    door = kit.door();
    ethMarket = makeRef({ kind: 'market', venue: kit.sim.venue.id, symbol: 'ETH-PERP' });
  });
  afterEach(() => kit.stop());

  const review = (order: PlaceUserOrderIntent, target: Ref = ethMarket) => door.review(kit.principal, { owner: kit.owner, target, order });
  const position = async () => (await door.positionRefs(kit.principal, kit.owner)).positions[0]!.ref;
  const prepare = (order: PlaceUserOrderIntent, guard: Guard) => kit.prepare(door, order, { guard });
  const submit = async (actionKey: string, prepared: PreparedVenueAction) =>
    (await door.submit(kit.principal, actionKey, await kit.sign(prepared))).outcome;
  async function confirmed(order: PlaceUserOrderIntent, target: Ref = ethMarket) {
    const asked = await review(order, target);
    return { ...asked, ...(await prepare(asked.order, asked.guard)) };
  }

  // Catches: F2. An address that moves on every read, so a link, a pin or a review loses its position; or one kept by a position opened after the first was closed.
  it('gives a position one address for as long as it is open, and a new one when it is opened again', async () => {
    const first = await position();
    kit.setClock(kit.clock + 60_000);
    expect(await position()).toBe(first);
    await kit.onVenue(market('order:review:more', 'buy', '0.5'));
    expect(await position()).toBe(first);
    expect(await kit.door().positionRefs(kit.principal, kit.owner)).toMatchObject({ positions: [{ ref: first, size: '1.5' }] });

    await kit.onVenue(close('close:review:all', '1.5'));
    kit.setClock(kit.clock + 1000);
    expect((await door.positionRefs(kit.principal, kit.owner)).positions).toEqual([]);
    await kit.onVenue(market('order:review:again', 'buy', '1.5'));
    const second = await position();
    expect(second).not.toBe(first);
    await expect(review(close('close:review:old', '1.5'), first)).rejects.toMatchObject({ code: 'trade.venue_target_gone' });
    expect((await review(close('close:review:new', '1.5'), second)).guard.target.ref).toBe(second);
  });

  // Catches: an account address that shows the wallet, is the same for two people, or is served with no secret behind it.
  it('names an account by an id that only our secret can tie to a wallet', async () => {
    const { account } = await door.positionRefs(kit.principal, kit.owner);
    const guards = (seed: string) => new ActionGuards({ seed, openings: new InMemoryPositionOpenings() });
    expect(account).toMatch(/^acc-[0-9a-f]{32}$/);
    expect(account).not.toContain(kit.owner.slice(2, 10));
    const other = (await kit.door({ guards: guards('another TEST seed') }).positionRefs(kit.principal, kit.owner)).account;
    const someoneElse = (await door.positionRefs({ ...kit.principal, userId: 'someone-else' }, kit.owner)).account;
    expect(new Set([account, other, someoneElse]).size).toBe(3);
    await expect(kit.door({ guards: guards(' ') }).positionRefs(kit.principal, kit.owner)).rejects.toMatchObject({
      code: 'trade.venue_review_off',
    });
  });

  // Catches: a 1.0 reverse signed while the position shrinks to 0.2 that still sends 2.0.
  it('sends nothing when the position changes while the wallet signs, and frees the market', async () => {
    const reverse = market('order:review:reverse', 'sell', '2');
    const { actionKey, prepared, position: shown } = await confirmed(reverse);
    expect(shown).toMatchObject({ before: { side: 'long', size: a('1') }, after: { side: 'short', size: a('1') } });
    await kit.onVenue(close('close:review:shrink', '0.8'));
    await expect(submit(actionKey, prepared)).rejects.toMatchObject({
      code: 'trade.venue_target_changed',
      message: expect.stringContaining('long 1, it is long 0.2'),
    });
    expect(kit.sends).toBe(0);
    expect(await kit.positions()).toEqual([`long ${a('0.2')}`]);
    const again = await confirmed(reverse);
    expect(again.actionKey).toBe(`${actionKey}:retry:2`);
    expect(await submit(again.actionKey, again.prepared)).toMatchObject({ accepted: true });
  });

  // Catches: F3. Bytes that never reached the venue sent again after the position they were signed for has shrunk.
  it('does not deliver a lost order again once its position has changed, and does when nothing changed', async () => {
    const { actionKey, prepared } = await confirmed(market('order:review:lost', 'sell', '2'));
    const signature = await kit.sign(prepared);
    kit.wire = 'never arrives';
    expect((await door.submit(kit.principal, actionKey, signature)).outcome.definite).toBe(false);
    kit.wire = 'through';
    await kit.onVenue(close('close:review:shrink', '0.8'));
    expect((await door.submit(kit.principal, actionKey, signature)).outcome.definite).toBe(false);
    expect(kit.sends).toBe(1);
    expect(await kit.positions()).toEqual([`long ${a('0.2')}`]);

    await kit.onVenue(market('order:review:back', 'buy', '0.8'));
    expect((await door.submit(kit.principal, actionKey, signature)).outcome).toMatchObject({ accepted: true });
    expect(await kit.positions()).toEqual([`short ${a('1')}`]);
  });

  // Catches: an order we stopped after it was signed, kept as one the venue refused, so its later answers blame the venue (#16862).
  it('keeps an order it stopped after signing as never sent', async () => {
    const { actionKey, prepared } = await confirmed(market('order:review:stopped', 'sell', '2'));
    const signature = await kit.sign(prepared);
    const signOnce = kit.store.signOnce.bind(kit.store);
    vi.spyOn(kit.store, 'signOnce').mockImplementationOnce(async (...args) => {
      const signed = await signOnce(...args);
      await kit.onVenue(close('close:review:meanwhile', '0.8'));
      return signed;
    });
    await expect(door.submit(kit.principal, actionKey, signature)).rejects.toMatchObject({ code: 'trade.venue_target_changed' });
    expect(kit.sends).toBe(0);
    expect(await door.orderByKey(kit.principal, actionKey)).toMatchObject({ state: 'refused', refusal: { code: 'never_sent' } });
  });

  // Catches: a review that opens for an order the venue already says it won't take, so a person confirms and signs for nothing.
  it('opens no review of an order the venue would refuse', async () => {
    const refusal = { venueId: kit.sim.venue.id, code: 'venue_rejected', detail: 'TEST: not at this price' } as const;
    const refusing = kit.door({ connect: () => kit.connectWith({ refusal }) });
    const asked = { owner: kit.owner, target: ethMarket, order: market('order:review:refused', 'buy', '0.1') };
    await expect(refusing.review(kit.principal, asked)).rejects.toThrow('TEST: not at this price');
  });

  // Catches: a price confirmed a minute ago, or an order signed after its time, still sent.
  it('refuses a quote that is too old at each step, and asks for a new review of the same draft', async () => {
    const order = market('order:review:old', 'buy', '0.1');
    const asked = await review(order);
    kit.setClock(kit.clock + asked.guard.maxAgeMs + 1);
    await expect(prepare(order, asked.guard)).rejects.toMatchObject({ code: 'trade.venue_review_stale' });
    const { actionKey, prepared, guard } = await confirmed(order);
    expect(prepared.signedExpiryMs).toBeLessThanOrEqual(Date.parse(guard.deadline));
    kit.setClock(kit.clock + guard.maxAgeMs + 1);
    const late = await door.submit(kit.principal, actionKey, await kit.sign(prepared)).catch((err: unknown) => err);
    expect(late).toMatchObject({ outcome: { definite: true, accepted: false } });
    expect(kit.sends).toBe(0);
    const again = await confirmed(order);
    expect(await submit(again.actionKey, again.prepared)).toMatchObject({ accepted: true });
    expect(kit.sends).toBe(1);
  });

  // Catches: an order that isn't the one on the review reaching the wallet, or a review taken from another person's account.
  it('prepares only the order that was confirmed, for the account it was confirmed on', async () => {
    const order = market('order:review:same', 'buy', '0.1');
    const { guard } = await review(order);
    const INVALID = { code: 'trade.venue_review_invalid' };
    for (const other of [{ amount: a('0.2') }, { price: a('3200') }, { side: 'sell' }, { reduceOnly: true }] as const) {
      await expect(prepare({ ...order, ...other }, guard), JSON.stringify(Object.keys(other))).rejects.toMatchObject(INVALID);
    }
    const theirs = `acc-${'0'.repeat(32)}`;
    await expect(kit.prepare(door, order, { guard: { ...guard, account: theirs } })).rejects.toMatchObject(INVALID);
    await expect(kit.prepare(door, order, { guard: { ...guard, size: 0.1 } })).rejects.toMatchObject(INVALID);
    expect((await prepare(order, guard)).reused).toBe(false);
    expect((await prepare(order, guard)).reused).toBe(true);
  });

  // Catches: a fee that rose after the review, or a higher risk tier nobody accepted, charged without a word.
  it('refuses a fee above the one confirmed, and a higher risk tier that was not accepted', async () => {
    const order = market('order:review:fee', 'buy', '0.1');
    const { guard } = await review(order);
    expect(a(guard.maxFee)).toBeGreaterThan(0n);
    await expect(prepare(order, { ...guard, maxFee: '0.000001' })).rejects.toMatchObject({ code: 'trade.venue_fee_above_review' });

    const tiered = kit.door({ connect: () => kit.connectWith({ riskTier: 2 }) });
    const refused = kit.prepare(tiered, order, { guard });
    await expect(refused).rejects.toMatchObject({ code: 'trade.venue_risk_tier_unconfirmed' });
    expect((await kit.prepare(tiered, order, { guard, acceptedRiskTier: 2 })).reused).toBe(false);
  });

  // Catches: a reduce-only order larger than its position, which some venues let through as a new position, or a close that grows past it.
  it('refuses a reduce-only order that would flip, and caps a close at its position', async () => {
    const FLIP = { code: 'trade.venue_reduce_only_flip' };
    await expect(review(market('order:review:flip', 'sell', '1.1', { reduceOnly: true }))).rejects.toMatchObject(FLIP);
    await expect(review(market('order:review:flip', 'buy', '0.1', { reduceOnly: true }))).rejects.toMatchObject(FLIP);
    const ref = await position();
    expect(parseRef(ref)).toMatchObject({ kind: 'position', side: 'long' });
    const whole = await confirmed(close('close:review:big', '5'), ref);
    expect(whole).toMatchObject({ order: { amount: a('1') }, position: { before: { side: 'long', size: a('1') }, after: null } });
    expect(await submit(whole.actionKey, whole.prepared)).toMatchObject({ accepted: true });
    expect(await kit.positions()).toEqual([]);
  });

  // Catches: a review that hides the order still in flight, or shows yesterday's size after that order landed.
  it('shows the order still without an answer, lets a full close through, and shows the new size once it is known', async () => {
    const first = await confirmed(market('order:review:pending', 'buy', '0.5'));
    const signature = await kit.sign(first.prepared);
    kit.wire = 'never arrives';
    await door.submit(kit.principal, first.actionKey, signature);
    kit.wire = 'through';
    const waiting = { side: 'buy', size: a('0.5') };
    expect((await review(market('order:review:plain', 'buy', '0.1'))).pending).toMatchObject({ ...waiting, blocks: true });
    expect((await review(close('close:review:half', '0.5'), await position())).pending).toMatchObject({ ...waiting, blocks: true });
    const all = await review(close('close:review:all', '1'), await position());
    expect(all.pending).toMatchObject({ ...waiting, blocks: false, resolvesBy: new Date(first.prepared.signedExpiryMs! + 60_000) });

    expect((await kit.sim.submit(first.prepared, signature)).definite).toBe(true);
    const landed = await review(market('order:review:plain', 'buy', '0.1'));
    expect(landed).toMatchObject({ pending: null, position: { before: { size: a('1.5') }, after: { size: a('1.6') } } });
    expect(formatAmount(landed.position.before!.size)).toBe('1.5');
  });

  it('reviewedOrderKey reuses the loaded row without a redundant store.find while preserving guard, fresh lookup after withdrawal, and lost-reply reuse', async () => {
    const order = market('order:review:dedup', 'buy', '0.1');
    const findSpy = vi.spyOn(kit.store, 'find');

    // Fresh reviewed order: retryOrderSlot finds base once, prepare existingRead finds base once (no duplicate find in reviewedOrderKey).
    const asked1 = await review(order);
    findSpy.mockClear();
    const prep1 = await prepare(asked1.order, asked1.guard);
    expect(prep1).toMatchObject({ actionKey: order.clientOrderKey, reused: false });
    expect(findSpy.mock.calls.filter(([, k]) => k === order.clientOrderKey)).toHaveLength(2);

    // Same guard while unsigned on base: reuses without withdrawing or duplicate find.
    findSpy.mockClear();
    const prep1Again = await prepare(asked1.order, asked1.guard);
    expect(prep1Again).toMatchObject({ actionKey: order.clientOrderKey, reused: true });
    expect(findSpy.mock.calls.filter(([, k]) => k === order.clientOrderKey)).toHaveLength(2);

    // New guard while unsigned on base: withdraws unsent and advances to :retry:2 via fresh lookup.
    kit.setClock(kit.clock + 1_000);
    const asked2 = await review(order);
    const prep2 = await prepare(asked2.order, asked2.guard);
    expect(prep2).toMatchObject({ actionKey: `${order.clientOrderKey}:retry:2`, reused: false });

    // Same guard while unsigned on :retry:2 (loaded via listByPrefix): preserves guard, reuses without withdrawing, and does not issue a redundant store.find for :retry:2.
    findSpy.mockClear();
    const prep2Again = await prepare(asked2.order, asked2.guard);
    expect(prep2Again).toMatchObject({ actionKey: `${order.clientOrderKey}:retry:2`, reused: true });
    expect(findSpy.mock.calls.filter(([, k]) => k === `${order.clientOrderKey}:retry:2`)).toHaveLength(1);

    // Lost reply on signed :retry:2: even with a fresh guard, keeps :retry:2 (never withdraws or opens :retry:3) and issues no redundant store.find.
    kit.wire = 'never arrives';
    expect((await submit(prep2.actionKey, prep2.prepared)).definite).toBe(false);
    kit.wire = 'through';
    kit.setClock(kit.clock + 1_000);
    const asked3 = await review(order);
    findSpy.mockClear();
    const prepLost = await prepare(asked3.order, asked3.guard);
    expect(prepLost).toMatchObject({ actionKey: `${order.clientOrderKey}:retry:2`, reused: true, signed: true });
    expect(findSpy.mock.calls.filter(([, k]) => k === `${order.clientOrderKey}:retry:2`)).toHaveLength(1);
  });
});

// Catches: an account that holds a long and a short side by side, shown a review of an order that cannot say which of the two it means.
it('refuses a review on an account in hedge mode, in the words of the venue', async () => {
  const kit = await TestVenueDoor.start({ bothModes: true });
  try {
    const target = makeRef({ kind: 'market', venue: kit.sim.venue.id, symbol: 'ETH-PERP' });
    const order = market('order:review:mode', 'buy', '0.4');
    const review = () => kit.door().review(kit.principal, { owner: kit.owner, target, order });
    expect((await review()).position).toEqual({ before: null, after: { side: 'long', size: a('0.4') } });
    await kit.onVenue({ kind: 'set_position_mode', symbol: 'ETH-PERP', mode: 'hedge', changeKey: 'mode:review:hedge' });
    await expect(review()).rejects.toThrow('ETH-PERP is in hedge mode on this account');
  } finally {
    await kit.stop();
  }
});
