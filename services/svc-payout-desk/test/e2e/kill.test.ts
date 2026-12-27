import { describe, expect, inject, it } from 'vitest';
import type { Payout } from '@intafaced/payout-desk-contract';
import { STOP_POINTS, type StopPoint } from '../../src/stop-point.js';
import { copyOf } from '../support/database.js';
import { codeOf, usdc, World, type Person, type StartOptions, type TestFirm } from '../support/world.js';

/**
 * The real server process is killed at a named point, a new one takes over on the same database, and the payments are counted in the
 * token's own transfers on the chain. Whoever was waiting for an answer asks again, as a person or program would.
 *
 * Most of the time a test waits: for blocks, for a server that starts, for a delivery that is tried again. So they run side by side, and each
 * has a database, a network, a firm's server and servers of its own.
 */
async function inAWorldOfItsOwn(name: string, test: (w: World) => Promise<void>): Promise<void> {
  const { url, drop } = await copyOf(inject('ready')!);
  const w = await World.create(url, {}, true);
  try {
    // While a server is waited for, the chain goes only as fast as that server reads (`stopped`). On a slow computer it would fall behind the
    // clock, and with a newest block that is two minutes old the desk rightly sends nothing. So it begins a quarter of an hour ahead.
    await w.chain.client.increaseTime({ seconds: 900 });
    await w.chain.client.mine({ blocks: 1 });
    await test(w);
  } catch (err) {
    // A server that stands still at its stop point holds its locks. What a test that failed has left is kept.
    await w.tidy();
    process.stdout.write(`KEPT: ${await w.keep(name)}\n`);
    throw err;
  } finally {
    await w.stop();
    await drop();
  }
}

/** Fewer where the network is only a pretend one: there the short run looks whether anything is broken at all. */
const SHORT = process.env.PAYOUT_DESK_TEST_CHAIN === 'pretend';
const PEOPLE = SHORT ? 10 : 100;
const PAYOUTS_OF_EACH = SHORT ? 6 : 22;
const unanswered = () => undefined;
const RAISE: StartOptions = { env: { PAYOUT_DESK_RELAY_BUMP_SECONDS: '1' } };

/** By the token's own transfers and balances: who of these did not get exactly their amount, once. */
async function whoGotWrong(w: World, people: readonly Person[]): Promise<string[]> {
  const received = await w.received();
  const wrong: string[] = [];
  for (const p of people) {
    const got = received.get(p.address.toLowerCase()) ?? [];
    const holds = await w.balance(p.address);
    if (got.length !== 1 || got[0] !== usdc(p.amount) || holds !== usdc(p.amount))
      wrong.push(`${p.name} should have ${p.amount} once, got ${got.length} payments and holds ${holds}`);
  }
  return wrong;
}
/** Everybody in these lists got exactly their amount, once, and the firm paid each list once. */
async function everybodyPaidOnce(w: World, firm: TestFirm, lists: ReadonlyArray<readonly Person[]>): Promise<void> {
  expect(await whoGotWrong(w, lists.flat())).toEqual([]);
  const sums = lists.map((l) => l.reduce((all, p) => all + usdc(p.amount), 0n));
  const byValue = (a: bigint, b: bigint) => (a < b ? -1 : 1);
  expect((await w.takenFrom(firm)).sort(byValue)).toEqual(sums.sort(byValue));
  expect(await w.balance(w.chain.contract)).toBe(0n);
}

// The two longest go first, so that the short ones fill the time beside them.
describe.concurrent(`${PAYOUTS_OF_EACH * 5} payouts at once, with the server killed again and again while they run`, () => {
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
