import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type VenueIntent } from '@intafaced/venue-contracts';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import type { DoorCaller, UserVenueDoor } from './user-venue-door.js';

const a = parseAmount;
const HALF_A_DAY = 12 * 60 * 60 * 1000;

const stopLoss = (clientOrderKey: string) =>
  ethPerp(clientOrderKey, {
    side: 'sell',
    type: 'market',
    timeInForce: 'IOC',
    price: a('1900'),
    reduceOnly: true,
    trigger: { price: a('2000'), source: 'mark', role: 'stop_loss' },
  });
const ladder = (actionKey: string): VenueIntent => ({
  kind: 'place_orders',
  actionKey,
  orders: [ethPerp(`${actionKey}:1`), ethPerp(`${actionKey}:2`, { price: a('1990') })],
});
const spot = (clientOrderKey: string) => ethPerp(clientOrderKey, { symbol: 'BTC-USDC', amount: a('0.01'), price: a('30000') });
const idsOf = (venueId: string, intent: VenueIntent) =>
  (intent.kind === 'place_orders' ? intent.orders : intent.kind === 'place_order' ? [intent] : []).map((o) =>
    venueClientOrderId(venueId, o.clientOrderKey),
  );

/** The kit's agent key becomes the key of the person's own trading session. */
const startSession = async (kit: TestVenueDoor) => {
  const approval = await kit.sim.prepare(
    kit.account,
    { role: 'owner', address: kit.owner },
    { kind: 'approve_agent', agentAddress: kit.agent.address.toLowerCase(), agentName: 'door', validUntil: null },
  );
  const key = `session-key:${kit.principal.userId}:${kit.sim.venue.id}:${kit.principal.fam}.1`;
  await kit.store.insertOnce(kit.principal.userId, key, approval, new Date(kit.clock));
};

describe('an order must land by the deadline signed into it', () => {
  let kit: TestVenueDoor;
  let door: UserVenueDoor;

  beforeAll(async () => {
    kit = await TestVenueDoor.start();
    await kit.onVenue(ethPerp('order:expiry:entry', { type: 'market', timeInForce: 'IOC', amount: a('1'), price: a('3100') }));
    door = kit.door();
  });
  beforeEach(() => {
    kit.setClock(kit.clock + 60_000);
    kit.wire = 'through';
  });
  afterAll(() => kit.stop());

  const openIds = async () => (await kit.sim.openOrders(kit.account)).value.map((o) => o.venueClientOrderId);

  const paths: { path: string; intent: (owner: string, tag: string) => VenueIntent; caller?: DoorCaller; byWallet?: true }[] = [
    { path: 'one leg of a split order', intent: (owner, t) => ethPerp(`order:${owner}:eth-perp:split:${t}`) },
    { path: 'a ladder signed at once', intent: (owner, t) => ladder(`order:${owner}:eth-perp:ladder:${t}`), byWallet: true },
    { path: 'an attached stop loss', intent: (owner, t) => stopLoss(`order:${owner}:eth-perp:${t}:sl`) },
    { path: "an agent's order", intent: (_, t) => ethPerp(`agent:order:test:${t}`), caller: { agentAccount: true, sentBy: 'hand' } },
    { path: "a live run's order", intent: (_, t) => ethPerp(`algo:order:test:${t}`), caller: { liveRun: true, sentBy: 'hand' } },
  ];

  // Catches: an order on an older path that can land two days after its answer was lost, or one taken off the book because the deadline to land had passed. Only the venue's own answer shows either.
  it.each(paths)(
    '$path: refused when it lands late, and resting long after when it landed in time',
    async ({ path, intent, caller, byWallet }) => {
      const as = byWallet ? kit.wallet : kit.agent;
      const tag = path.replaceAll(/[^a-z]/gu, '');
      const late = intent(kit.owner, `${tag}:late`);
      const { prepared } = await kit.prepare(door, late, { ...caller, as });
      const landBy = prepared.signedExpiryMs!;
      expect(landBy - kit.clock).toBe(byWallet ? 300_000 : 60_000);
      const signature = await kit.sign(prepared, as);
      kit.setClock(kit.clock + 20_000);
      const inTime = intent(kit.owner, `${tag}:in-time`);
      const sent = await kit.prepare(door, inTime, { ...caller, as });
      const answer = await door.submit(kit.principal, sent.actionKey, await kit.sign(sent.prepared, as), caller);
      expect(answer.outcome).toMatchObject({ accepted: true });

      kit.setClock(landBy);
      expect(await kit.sim.submit(prepared, signature)).toMatchObject({ definite: true, accepted: false });
      kit.setClock(landBy + HALF_A_DAY);
      const open = await openIds();
      for (const id of idsOf(kit.sim.venue.id, late)) expect(open).not.toContain(id);
      for (const id of idsOf(kit.sim.venue.id, inTime)) expect(open).toContain(id);
    },
  );

  // Catches: the engine's own protective exit given a deadline. It sends the same bytes on every pass until the venue answers, so an outage longer than the deadline would fail the stop.
  it("leaves the engine's protective exit, and a spot order, on the venue's full window", async () => {
    const exit = ethPerp('protection:fire:test:1', {
      side: 'sell',
      type: 'market',
      timeInForce: 'IOC',
      price: a('2900'),
      reduceOnly: true,
    });
    expect((await kit.prepare(door, exit, { protectionEngine: true })).prepared.signedExpiryMs).toBeUndefined();
    expect((await kit.prepare(door, spot('order:expiry:spot'))).prepared.signedExpiryMs).toBeUndefined();
  });

  // Catches: the deadline a person's request names being checked by us only, so the venue still applies a late copy; or an order allowed more time than the server gives.
  it('signs the deadline the request names when it is the earlier one', async () => {
    const at = (ms: number) => new Date(kit.clock + ms).toISOString();
    const soon = await kit.prepare(door, ethPerp('order:expiry:soon'), { requestDeadline: at(20_000) });
    expect(soon.prepared.signedExpiryMs).toBe(kit.clock + 20_000);
    const spotSoon = await kit.prepare(door, spot('order:expiry:spot-soon'), { requestDeadline: at(20_000) });
    expect(spotSoon.prepared.signedExpiryMs).toBe(kit.clock + 20_000);
    kit.setClock(kit.clock + 20_000);
    const far = await kit.prepare(door, ethPerp('order:expiry:far'), { requestDeadline: at(3_600_000) });
    expect(far.prepared.signedExpiryMs).toBe(kit.clock + 60_000);
  });

  // Catches: an order whose answer was lost read as refused while it can still land, or read as unknown for two days after it no longer can.
  it('reads an unanswered order as refused once it can no longer land, and not before', async () => {
    const { actionKey, prepared } = await kit.prepare(door, ethPerp('order:expiry:lost'));
    kit.wire = 'never arrives';
    expect((await door.submit(kit.principal, actionKey, await kit.sign(prepared))).outcome).toMatchObject({ definite: false });
    kit.setClock(prepared.signedExpiryMs! + 59_999);
    expect((await door.orderByKey(kit.principal, actionKey)).state).toBe('unknown');
    kit.setClock(prepared.signedExpiryMs! + 60_000);
    expect((await door.orderByKey(kit.principal, actionKey)).state).toBe('refused');
  });

  // Catches: our own clock running ahead of the venue's, so an order is called refused while the venue would still take it.
  it("waits for the venue's own clock as well as ours", async () => {
    const { actionKey, prepared } = await kit.prepare(door, ethPerp('order:expiry:clock'));
    kit.wire = 'never arrives';
    await door.submit(kit.principal, actionKey, await kit.sign(prepared));
    const past = prepared.signedExpiryMs! + 60_000;
    const ahead = kit.door({ now: () => new Date(past) });
    expect((await ahead.orderByKey(kit.principal, actionKey)).state).toBe('unknown');
    kit.setClock(past);
    expect((await ahead.orderByKey(kit.principal, actionKey)).state).toBe('refused');
  });

  // Catches: stored bytes sent again after their deadline. The venue's refusal then says nothing about the first send, yet would be recorded as the answer.
  it('never sends stored bytes again once their deadline has passed', async () => {
    const { actionKey, prepared } = await kit.prepare(door, ethPerp('order:expiry:resend'));
    const signature = await kit.sign(prepared);
    kit.wire = 'never arrives';
    await door.submit(kit.principal, actionKey, signature);
    const before = kit.sends;
    kit.setClock(prepared.signedExpiryMs!);
    expect((await door.submit(kit.principal, actionKey, signature)).outcome).toMatchObject({ definite: false });
    expect(kit.sends).toBe(before);
    expect((await kit.store.find(kit.principal.userId, actionKey))?.lastOutcome?.definite).not.toBe(true);
    kit.setClock(prepared.signedExpiryMs! + 60_000);
    expect((await door.orderByKey(kit.principal, actionKey)).state).toBe('refused');
  });

  // Catches: an order signed long after it was prepared sent anyway, or its key left for good on "already prepared", so the person can never order again.
  it('sends nothing when the signature comes after the deadline, says so, and gives a retry its own key', async () => {
    const intent = ethPerp('order:expiry:slow-signature');
    const { actionKey, prepared } = await kit.prepare(door, intent);
    const signature = await kit.sign(prepared);
    kit.setClock(prepared.signedExpiryMs!);
    const before = kit.sends;
    const answer = await door.submit(kit.principal, actionKey, signature);
    // Catches: our own stop under the venue's code for an order that has already ended, so the person reads that the venue refused it (#16862).
    expect(answer.outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'never_sent' } });
    expect(kit.sends).toBe(before);
    expect((await kit.store.find(kit.principal.userId, actionKey))?.signature).toBeNull();
    const signer = { role: 'agent', address: kit.agent.address.toLowerCase() } as const;
    const again = await door.prepare(kit.principal, { owner: kit.owner, signer, intent, retryRefused: true });
    expect(again.actionKey).not.toBe(actionKey);
    expect((await door.submit(kit.principal, again.actionKey, await kit.sign(again.prepared))).outcome).toMatchObject({ accepted: true });
  });
});

describe('a cancel must land by the deadline signed into it (#17346)', () => {
  let kit: TestVenueDoor;
  let door: UserVenueDoor;

  beforeAll(async () => {
    kit = await TestVenueDoor.start();
    door = kit.door();
  });
  beforeEach(() => {
    kit.setClock(kit.clock + 600_000);
    kit.wire = 'through';
  });
  afterAll(() => kit.stop());

  const rest = async (tag: string) => {
    const order = ethPerp(`order:${kit.owner}:cancel:${tag}`);
    expect(await kit.send(door, order)).toMatchObject({ accepted: true });
    return { order, id: venueClientOrderId(kit.sim.venue.id, order.clientOrderKey) };
  };
  /** The exchange may show a cancelled order for one more read. */
  const rests = async (id: string) => (await kit.sim.openOrders(kit.account)).value.some((o) => o.venueClientOrderId === id);
  const cancelOf = (clientOrderKey: string): VenueIntent => ({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey });
  const byAgent = () => ({ role: 'agent', address: kit.agent.address.toLowerCase() }) as const;

  // Catches: a deadline on the cancel of an engine of ours. It sends the same bytes until they are answered, so after the deadline that order could never be cancelled.
  it("leaves an engine's cancel on the venue's full window", async () => {
    const { order } = await rest('engine');
    expect((await kit.prepare(door, cancelOf(order.clientOrderKey))).prepared.signedExpiryMs).toBeUndefined();
    const other = await rest('protection');
    const own = await kit.prepare(door, cancelOf(other.order.clientOrderKey), { protectionEngine: true });
    expect(own.prepared.signedExpiryMs).toBeUndefined();
  });

  describe('signed in a trading session', () => {
    beforeAll(() => startSession(kit));

    // Catches: a cancel whose answer was lost keeping its market shut for two days, or being called over while it can still land.
    it('several at once: over 80 seconds after a lost answer, never applied after that, and then cancelled by the next press', async () => {
      const { id } = await rest('batch');
      const intent: VenueIntent = { kind: 'cancel_orders', orders: [{ symbol: 'ETH-PERP', venueClientOrderId: id }] };
      const ask = { owner: kit.owner, signer: byAgent(), intent, actionKey: `cancel-batch:${kit.owner}:lost` };
      const { actionKey, prepared } = await door.prepare(kit.principal, ask);
      expect(prepared.signedExpiryMs).toBe(kit.clock + 20_000);
      const signature = await kit.sign(prepared);
      kit.wire = 'never arrives';
      expect((await door.submit(kit.principal, actionKey, signature)).outcome).toMatchObject({ definite: false });

      const over = kit.clock + 80_000;
      kit.setClock(over - 1);
      expect(await door.settleUnanswered(kit.principal, actionKey)).toMatchObject({ state: 'waiting' });
      kit.setClock(over);
      expect(await door.settleUnanswered(kit.principal, actionKey)).toMatchObject({ state: 'lapsed' });
      expect(await kit.sim.submit(prepared, signature)).toMatchObject({ definite: true, accepted: false });
      expect(await rests(id)).toBe(true);

      kit.wire = 'through';
      const again = await door.prepare(kit.principal, ask);
      expect((await door.submit(kit.principal, again.actionKey, await kit.sign(again.prepared))).outcome).toMatchObject({ accepted: true });
      await expect.poll(() => rests(id)).toBe(false);
    });

    // Catches: a cancel made ready and not signed in time keeping its key, so that every later press of Cancel is told it expired.
    it.each(['signed too late', 'never signed'])('%s: the next press cancels the order', async (how) => {
      const { order, id } = await rest(how.replaceAll(' ', '-'));
      const first = await kit.prepare(door, cancelOf(order.clientOrderKey));
      const signature = await kit.sign(first.prepared);
      kit.setClock(first.prepared.signedExpiryMs!);
      if (how === 'signed too late') {
        const late = await door.submit(kit.principal, first.actionKey, signature);
        expect(late.outcome).toMatchObject({ definite: true, accepted: false, refusal: { code: 'never_sent' } });
      }
      expect(await rests(id)).toBe(true);
      expect(await kit.send(door, cancelOf(order.clientOrderKey))).toMatchObject({ accepted: true });
      await expect.poll(() => rests(id)).toBe(false);
    });
  });
});

describe('a leverage change must land by the deadline signed into it (#17356)', () => {
  let kit: TestVenueDoor;
  let door: UserVenueDoor;

  beforeAll(async () => {
    kit = await TestVenueDoor.start();
    door = kit.door();
  });
  beforeEach(() => {
    kit.setClock(kit.clock + 600_000);
    kit.wire = 'through';
  });
  afterAll(() => kit.stop());

  const ask = (times: number, tag: string, caller: DoorCaller = {}) =>
    door.prepare(
      kit.principal,
      {
        owner: kit.owner,
        signer: { role: 'agent', address: kit.agent.address.toLowerCase() },
        intent: { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: times * 10_000, marginMode: 'isolated' },
        actionKey: `leverage:${kit.owner}:eth-perp:isolated:${times}:${tag}`,
      },
      caller,
    );
  const send = async ({ actionKey, prepared }: Awaited<ReturnType<typeof ask>>) =>
    (await door.submit(kit.principal, actionKey, await kit.sign(prepared))).outcome;
  const settle = (actionKey: string) => door.settleUnanswered(kit.principal, actionKey);
  const times = async () => (await kit.sim.leverage(kit.account, 'ETH-PERP')).value!.leverageBps / 10_000;

  // Catches: a deadline on a leverage change of an engine of ours. It sends the same bytes until they are answered, so after the deadline its order could never go out.
  it("leaves an engine's change on the venue's full window", async () => {
    expect((await ask(3, 'no-session')).prepared.signedExpiryMs).toBeUndefined();
    await startSession(kit);
    expect((await ask(3, 'live-run', { liveRun: true })).prepared.signedExpiryMs).toBeUndefined();
  });

  describe('signed in a trading session', () => {
    beforeAll(() => startSession(kit));

    // Catches: a change whose answer was lost keeping its market shut for two days, or a second one going out beside it while it can still land.
    it('over 80 seconds after a lost answer, never applied after that, and then made by the next press', async () => {
      const first = await ask(7, 'lost');
      expect(first.prepared.signedExpiryMs).toBe(kit.clock + 20_000);
      const before = await times();
      kit.wire = 'never arrives';
      expect(await send(first)).toMatchObject({ definite: false });

      const over = kit.clock + 80_000;
      kit.setClock(over - 1);
      expect(await settle(first.actionKey)).toMatchObject({ state: 'waiting' });
      expect((await ask(7, 'lost')).actionKey).toBe(first.actionKey);
      kit.setClock(over);
      expect(await settle(first.actionKey)).toMatchObject({ state: 'lapsed' });
      expect(await kit.sim.submit(first.prepared, await kit.sign(first.prepared))).toMatchObject({ definite: true, accepted: false });
      expect(await times()).toBe(before);

      kit.wire = 'through';
      expect(await send(await ask(7, 'lost'))).toMatchObject({ accepted: true });
      expect(await times()).toBe(7);
    });

    // Catches: the desk saying that a change never reached the exchange when it did, and only its answer was lost.
    it('says that it went through when only the answer was lost', async () => {
      const landed = await ask(9, 'landed');
      kit.wire = 'answer lost';
      expect(await send(landed)).toMatchObject({ definite: false });
      expect(await times()).toBe(9);
      kit.setClock(kit.clock + 80_000);
      expect(await settle(landed.actionKey)).toMatchObject({ state: 'accepted' });
    });

    // Catches: a change made ready and not signed in time keeping its key, so that every later press is told it expired.
    it.each([
      ['signed too late', 11],
      ['never signed', 12],
    ])('%s: the next press makes the change', async (how, wanted) => {
      const tag = how.replaceAll(' ', '-');
      const first = await ask(wanted, tag);
      kit.setClock(first.prepared.signedExpiryMs!);
      if (how === 'signed too late')
        expect(await send(first)).toMatchObject({ definite: true, accepted: false, refusal: { code: 'never_sent' } });
      expect(await times()).not.toBe(wanted);
      expect(await send(await ask(wanted, tag))).toMatchObject({ accepted: true });
      expect(await times()).toBe(wanted);
    });
  });
});
