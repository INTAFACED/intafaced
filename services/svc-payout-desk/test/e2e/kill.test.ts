import { describe, expect, it } from 'vitest';
import type { Payout } from '@intafaced/payout-desk-contract';
import { STOP_POINTS } from '../../src/stop-point.js';
import { everybodyPaidOnce, inAWorldOfItsOwn, SHORT } from '../support/kill.js';
import type { StartOptions } from '../support/world.js';

const PEOPLE = SHORT ? 10 : 100;
const unanswered = () => undefined;
const RAISE: StartOptions = { env: { PAYOUT_DESK_RELAY_BUMP_SECONDS: '1' } };

describe.concurrent(`${PEOPLE} people, with the server killed at each point`, () => {
  // The last one waits longest, for a delivery to be tried again, so it goes first.
  it.each([...STOP_POINTS].reverse())(
    '%s: everybody is paid exactly once',
    (stopAt) =>
      inAWorldOfItsOwn(stopAt, async (w) => {
        await w.start();
        const firm = await w.newFirm('two');
        const people = w.people(PEOPLE);
        const key = `kill ${stopAt}`.replace(' ', '-');
        const request = { key: firm.key, idempotencyKey: key, body: { title: stopAt, list: { lines: people } } };
        await w.kill();

        const { client } = w.chain;
        // To have its fee raised, a transaction has to wait: nobody mines until the server stands still.
        const waits = stopAt === 'relay.raised';
        if (waits) await client.setAutomine(false);
        const doomed = await w.start({ stopAt, ...(waits ? RAISE : {}) });
        // At some points the process stands still before it can answer, so every answer may be missing.
        const walk = (async () => {
          const payout = await w.ok<Payout>('POST', '/v1/payouts', request);
          const asked = await w.request(firm, payout);
          await w.approveAll(firm, asked);
        })().catch(unanswered);
        try {
          await (waits ? w.stopped(doomed, stopAt, false) : w.stopped(doomed, stopAt));
        } finally {
          if (waits) await client.setAutomine(true);
        }
        await w.kill(doomed);
        await walk;

        // The next server. The firm and its approvers do again whatever they got no answer to.
        await w.start();
        let payout = await w.ok<Payout>('POST', '/v1/payouts', request);
        if (payout.state === 'draft') payout = await w.request(firm, payout);
        for (const signer of firm.signers)
          if ((await w.payout(firm, payout.id)).state === 'awaiting_approval') await w.approve(payout, signer);
        await w.untilState(firm, payout.id, 'paid');
        const told = await w.until('the webhook', async () => {
          const events = w.events(firm, 'payout.paid');
          return events.length > 0 && events;
        });
        if (stopAt === 'webhook.sent')
          // It arrived before the kill and was not recorded as delivered, so it comes again: twice, but the same event.
          await w.until('an event a second time', async () => {
            const ids = w.events(firm).map((e) => e.id);
            return new Set(ids).size < ids.length;
          });
        expect((await w.untilFinal(firm, payout.id)).outcome).toBe('paid');

        await everybodyPaidOnce(w, firm, [people]);
        expect(new Set(told.map((e) => e.id)).size).toBe(1);
        const last = await w.until('told that it is final', async () => {
          const events = w.events(firm, 'payout.final');
          return events.length > 0 && events;
        });
        expect(new Set(last.map((e) => e.id)).size).toBe(1);
        expect(w.events(firm, 'payout.reopened')).toEqual([]);
        const statement = await w.statement(firm, payout.id);
        expect(statement.check).toEqual({ matches: true, differences: [], transfersRead: PEOPLE });
        await w.kill();
      }),
    1_800_000,
  );
});
