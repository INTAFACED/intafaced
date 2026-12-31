import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { OTHER_KINDS } from '../quant/live-run/everything-off.js';
import { otherSenders } from '../quant/live-run/other-senders.js';
import { signalWorld, type SignalWorld } from '../quant/live-run/signal-runs.testkit.js';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { SENDERS, TurnedOff, type Switch } from './by-itself.js';
import { SqlPreparedActionStore } from './prepared-action-store.js';

/** Whatever trades by itself, sending from one process while it is turned off in another, on one database and one practice exchange. */
describe('what trades by itself, turned off', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  /** A key of ours that may trade on the person's account, in the process that sends, and the process beside it. */
  const world = async () => {
    const w = signalWorld(db.sql);
    worlds.push(w);
    const { door } = w.first;
    const order = await w.ourKey();
    const ready = (over: Parameters<SignalWorld['byHand']>[2] = {}, side: 'buy' | 'sell' = 'buy') => order(w.byHand(side, '0.001', over));
    const bought = async () => (await w.look(null)).positions;
    return { w, door, other: w.process().door, ready, bought };
  };
  const isOn = async () => true;
  const one = (sender: Switch['sender']): Switch => ({ sender, id: randomUUID() });

  // Catches: "off" said by one process while another one still sends what it had decided before.
  it.each(SENDERS.flatMap((sender) => [false, true].map((all) => ({ sender, all, by: all ? 'everything' : 'its own switch' }))))(
    '$sender sends nothing it had decided before it was turned off by $by',
    async ({ sender, all }) => {
      const { w, door, other, ready, bought } = await world();
      const [stopped, goesOn] = [one(sender), one(sender)];
      const before = w.sent.length;
      const first = await ready();
      const decided = await door.byItself.decide(w.userId, stopped, isOn);
      const beside = await door.byItself.decide(w.userId, goesOn, isOn);
      await other.byItself.off(w.userId, all ? null : stopped);
      expect(await other.byItself.left(w.userId)).toEqual([]);
      expect(await first.send(decided!)).toMatchObject({ definite: true, accepted: false, refusal: { code: 'never_sent' } });
      expect(w.sent).toHaveLength(before);
      expect(await bought()).toEqual([]);
      // Sent once more with the same words it stays unsent, and one beside it goes on unless everything was turned off.
      expect(await first.send(decided!)).toMatchObject({ accepted: false });
      expect(await (await ready()).send(beside!)).toMatchObject({ accepted: !all });
      expect(await bought()).toEqual(all ? [] : [{ side: 'long', size: '0.001' }]);
    },
  );

  // Catches: a stop that lasts longer than the person wants, or one person's stop that reaches another.
  it('trades again once it is turned on, and nobody else is turned off with it', async () => {
    const { w, door, other, ready, bought } = await world();
    const run = one('agent_plan');
    const mine = await door.byItself.decide(w.userId, run, isOn);
    await other.byItself.off(randomUUID(), run);
    await other.byItself.off(randomUUID(), null);
    expect(await (await ready()).send(mine!)).toMatchObject({ accepted: true });
    await other.byItself.off(w.userId, run);
    expect(await door.byItself.decide(w.userId, run, async () => false)).toBeNull();
    expect(await (await ready()).send((await door.byItself.decide(w.userId, run, isOn))!)).toMatchObject({ accepted: true });
    expect(await bought()).toEqual([{ side: 'long', size: '0.002' }]);
  });

  // Catches: "off" while an order that had left before has no answer.
  it('is named after the stop until the exchange has said what became of its order', async () => {
    const { w, door, other, ready, bought } = await world();
    const part = one('order_in_parts');
    const { send } = await ready({ type: 'limit', timeInForce: 'GTC' });
    let isSilent = true;
    const reads = w.venue.orderByClientId.bind(w.venue);
    w.venue.orderByClientId = async (...asked) => {
      if (isSilent) throw new Error('TEST: no answer');
      return reads(...asked);
    };
    w.wire.submit = async (_prepared, forward) => {
      await forward();
      return { definite: false, reason: 'timeout' };
    };
    expect(await send((await door.byItself.decide(w.userId, part, isOn))!)).toMatchObject({ definite: false });
    await other.byItself.off(w.userId, null);
    await expect(other.byItself.left(w.userId)).rejects.toThrow('TEST');
    isSilent = false;
    expect(await other.byItself.left(w.userId)).toEqual([]);
    expect(await bought()).toEqual([{ side: 'long', size: '0.001' }]);
  });

  // Catches: a signature stored at the very moment of the stop, which is neither held back nor named.
  it('of a stop and a signature at the same moment, one always sees the other', async () => {
    const { w, ready } = await world();
    const { prepared } = await ready();
    const [here, there] = [new SqlPreparedActionStore(db.sql), new SqlPreparedActionStore(db.sql)];
    const seen = { heldBack: 0, named: 0 };
    const signature = { digest: prepared.digest, signature: '0xTEST', signedBy: prepared.signer.address };
    await Promise.all(
      Array.from({ length: 60 }, async (_, at) => {
        const [id, key] = [randomUUID(), `test:race:${randomUUID()}`];
        const name = `recurring_buy:${id}`;
        await here.insertOnce(w.userId, key, { ...prepared, nonce: `${prepared.nonce}${at}`, venueClientOrderId: null }, w.now());
        const by = { sender: 'recurring_buy' as const, id, stops: await here.stopsOf(w.userId, ['everything', name]) };
        const signing = here.signOnce(w.userId, key, signature, w.now(), null, by).then(
          () => true,
          (error: unknown) => (error instanceof TurnedOff ? false : Promise.reject(error)),
        );
        // The stop comes a little later each time, by as many questions to the database.
        for (let asked = 0; asked < at % 6; asked += 1) await there.stopsOf(w.userId, [name]);
        await there.noteStop(w.userId, name);
        const isNamed = (await there.unansweredByItself(w.userId)).some(({ sentBy }) => sentBy === name);
        expect(await signing).toBe(isNamed);
        seen[isNamed ? 'named' : 'heldBack'] += 1;
      }),
    );
    expect(seen.heldBack + seen.named).toBe(60);
    expect(Math.min(seen.heldBack, seen.named)).toBeGreaterThan(0);
  });

  describe('a sender that is added later', () => {
    // Catches: something new that opens trades with a key of ours and that no switch knows.
    it('is turned away until it says its name, and only what opens something has to', async () => {
      const { w, door, ready, bought } = await world();
      const before = w.sent.length;
      const unnamed = await ready();
      await expect(unnamed.send()).rejects.toMatchObject({ code: 'trade.sender_unnamed' });
      expect(w.sent).toHaveLength(before);
      expect(await door.withdrawUnsent(w.person, unnamed.actionKey)).toBe('withdrawn');
      expect(await (await ready()).send((await door.byItself.decide(w.userId, one('strategy'), isOn))!)).toMatchObject({ accepted: true });
      expect(await (await ready({ reduceOnly: true }, 'sell')).send()).toMatchObject({ accepted: true });
      expect(await bought()).toEqual([]);
      // The person's own order says nothing, as before.
      await w.press(w.byHand('buy', '0.001'));
      expect(await bought()).toEqual([{ side: 'long', size: '0.001' }]);
    });

    // Catches: a name that "Stop everything" doesn't know, or one that nothing uses any more.
    it('is one that "Stop everything" turns off', () => {
      const some = {} as never;
      const known = otherSenders({ buys: some, parts: some, plans: some, assistants: some, entries: some }).map(({ kind }) => kind);
      expect(new Set(['strategy', ...known])).toEqual(new Set(SENDERS));
      expect(new Set(OTHER_KINDS)).toEqual(new Set(known));
    });

    // Catches: a machine that says "a person pressed", and so passes by every switch.
    it('says that a person pressed only where one did', () => {
      const root = new URL('../', import.meta.url);
      const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !/test/u.test(f));
      const says = files.filter((f) => /[,?:=(] *'hand'/u.test(readFileSync(new URL(f, root), 'utf8')) && !f.endsWith('by-itself.ts'));
      expect(says.sort()).toEqual(['venue/own-agent-rebalance.ts', 'venue/own-agent-trading-rest.ts', 'venue/user-venue-door.ts']);
    });
  });
});
