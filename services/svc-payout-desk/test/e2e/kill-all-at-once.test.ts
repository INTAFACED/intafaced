import { describe, expect, it } from 'vitest';
import type { Payout } from '@intafaced/payout-desk-contract';
import type { StopPoint } from '../../src/stop-point.js';
import { everybodyPaidOnce, inAWorldOfItsOwn, SHORT, whoGotWrong } from '../support/kill.js';
import { codeOf, usdc, type TestFirm } from '../support/world.js';

const PAYOUTS_OF_EACH = SHORT ? 6 : 22;
const unanswered = () => undefined;

// In a file of its own: it takes as long as all of kill.test.ts, so the two run on two machines.
describe(`${PAYOUTS_OF_EACH * 5} payouts at once, with the server killed again and again while they run`, () => {
  it(
    'every payout lands once and every person is paid once',
    () =>
      inAWorldOfItsOwn('all at once', async (w) => {
        await w.start();
        const firms = await Promise.all([1, 2, 3, 4, 5].map((n) => w.newFirm(n % 2 ? 'one' : 'two', usdc(1_000_000))));
        const lists = firms.map(() => Array.from({ length: PAYOUTS_OF_EACH }, (_, i) => w.people(1 + (i % 4))));
        const asked: Array<{ firm: TestFirm; payout: Payout }> = [];
        for (const [i, firm] of firms.entries())
          for (const people of lists[i]!) {
            // On a slow computer this takes minutes, and the desk refuses when the newest block is two minutes old.
            await w.chain.client.mine({ blocks: 1 });
            asked.push({ firm, payout: await w.asked(firm, people) });
          }
        const approvals = await Promise.all(
          asked.flatMap(({ firm, payout }) =>
            firm.signers.map(async (s) => ({ path: `/v1/approvals/${codeOf(payout.approveUrl!)}`, body: await w.approvalBody(payout, s) })),
          ),
        );
        await w.kill();

        // Each server gets the approvals again, works until its stop point, and is killed there.
        const points: StopPoint[] = [
          'approval.stored',
          'relay.stored',
          'relay.sent',
          'scan.seen',
          'scan.read',
          'scan.written',
          'scan.confirmed',
          'scan.final',
          'webhook.sent',
          'relay.stored',
          'relay.sent',
        ];
        const reached: StopPoint[] = [];
        const missed: string[] = [];
        // From `scan.seen` on, a stop point needs a payout that nobody has sent yet, and how many the servers before it send is up to the
        // computer. So one more payout is approved for each of these servers.
        const needsNew = points.indexOf('scan.seen');
        const heldBack = asked.slice(needsNew - points.length).map((a) => codeOf(a.payout.approveUrl!));
        for (const [n, stopAt] of points.entries()) {
          const doomed = await w.start({ stopAt });
          const later = heldBack.slice(Math.max(0, n - needsNew + 1));
          const now = approvals.filter((a) => !later.some((code) => a.path.endsWith(code)));
          const sent = now.map((a) => w.call('POST', a.path, { body: a.body }).catch(unanswered));
          // Not reached in time, or the local chain did not take a block: that is not the same, so the reason is kept.
          // To be only seen, no more blocks may come, as below.
          await w.stopped(doomed, stopAt, stopAt !== 'scan.seen').then(
            () => reached.push(stopAt),
            (err) => missed.push(`${reached.length + missed.length + 1}. ${stopAt}: ${String(err).slice(0, 500)}`),
          );
          await w.kill(doomed);
          await Promise.all(sent);
          // One that is missed has waited for four minutes, and it is said below. The others would wait as long.
          if (missed.length > 0) break;
        }

        await w.start();
        for (const a of approvals) await w.call('POST', a.path, { body: a.body });
        const left = async () => {
          const [row] = await w.sql<{ left: number }[]>`
        SELECT count(*)::int AS left FROM payouts WHERE state <> 'paid' AND id = ANY(${asked.map((a) => a.payout.id)}::uuid[])`;
          return row!.left;
        };
        await w.until('all of them', async () => (await left()) === 0, { seconds: 900 }).catch(unanswered);
        // Who got money comes first and in any case, whatever else is to be said about this run.
        expect({ wrong: await whoGotWrong(w, lists.flat(2)), left: await left(), missed }).toEqual({ wrong: [], left: 0, missed: [] });
        expect(reached).toEqual(points);
        for (const { firm, payout } of asked) await w.untilFinal(firm, payout.id);
        for (const [i, firm] of firms.entries()) await everybodyPaidOnce(w, firm, lists[i]!);
        for (const { firm, payout } of asked.slice(0, 10)) expect((await w.statement(firm, payout.id)).check.matches).toBe(true);
        await w.kill();
      }),
    3_600_000,
  );
});
