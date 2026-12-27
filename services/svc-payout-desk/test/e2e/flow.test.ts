import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, inject, it as inVitest } from 'vitest';
import type { Payout, Receipt } from '@intafaced/payout-desk-contract';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { Address } from 'viem';
import { copyOf } from '../support/database.js';
import { localAccount } from '../support/local-chain.js';
import { codeOf, usdc, World, type TestFirm } from '../support/world.js';

/**
 * The real server over HTTP and a real Postgres, on a local chain with Circle’s and Safe’s own code.
 *
 * Most of the time a test waits: for blocks and for a delivery. So they run side by side, most of them as firms of one server on a network
 * that makes its own blocks.
 */
const ends: Array<() => Promise<void>> = [];
afterAll(() => Promise.all(ends.map((end) => end())));
async function newWorld(chain: { blockSeconds?: number }): Promise<World> {
  const { url, drop } = await copyOf(inject('ready')!);
  const w = await World.create(url, chain, true);
  ends.push(() => w.stop().finally(drop));
  return w;
}
let shared: Promise<World> | undefined;
const it = inVitest.extend<{ w: World }>({
  // oxlint-disable-next-line no-empty-pattern -- vitest reads from this pattern what is needed
  w: async ({}, use) => {
    shared ??= newWorld({ blockSeconds: 0.2 }).then((w) => w.start().then(() => w));
    await use(await shared);
  },
}).concurrent;

/** Asks the desk only when it is written down: many that ask all the time what it says would keep the server from its work. */
async function untilPaid(w: World, firm: TestFirm, id: string): Promise<Payout> {
  await w.until('payout paid', async () => (await w.sql`SELECT 1 FROM payouts WHERE id = ${id} AND state = 'paid'`).length > 0, {
    mine: false,
  });
  return w.untilState(firm, id, 'paid', { mine: false });
}

/** For a test that sends by itself or holds up the blocks: they have another world, whose blocks come with each transaction, one at a time. */
let turn: Promise<unknown> = Promise.resolve();
let quiet: Promise<World> | undefined;
let relays: boolean | undefined;
const test = inVitest.extend<{ w: World; server: (relayer: boolean) => Promise<void> }>({
  w: async ({ task }, use) => {
    const before = turn;
    let done = () => {};
    turn = new Promise<void>((resolve) => (done = resolve));
    await before;
    try {
      const w = await (quiet ??= newWorld({}));
      await use(w);
      // One that failed in the middle must not leave its own to the others.
      if (task.result?.state === 'fail') await w.tidy().then(() => (relays = undefined));
    } finally {
      done();
    }
  },
  /** Every server before it is gone, and there is one that relays, or one that does not. */
  server: async ({ w }, use) => {
    await use(async (relayer) => {
      if (relays === relayer) return;
      await w.tidy();
      await w.start({ relayer });
      relays = relayer;
    });
  },
}).concurrent;

// The longest go first, so that the short ones fill the time beside them.
describe.concurrent('two approvers at the same moment', () => {
  it('both count, there is one job and one payment, twenty times', async ({ w }) => {
    // The relayer sends one payout of a firm at a time, so four firms with five each are paid sooner than one with twenty.
    const five = async () => {
      const firm = await w.newFirm('two');
      const [a, b] = firm.signers;
      const mine = [];
      for (let i = 0; i < 5; i++) {
        const asked = await w.asked(firm, w.people(1));
        const both = await Promise.all([a!, b!].map((s) => w.approvalBody(asked, s)));
        const path = `/v1/approvals/${codeOf(asked.approveUrl!)}`;
        const replies = await Promise.all([...both, ...both].map((body) => w.call('POST', path, { body })));
        expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200]);
        mine.push({ firm, asked });
      }
      return mine;
    };
    const all = (await Promise.all([five(), five(), five(), five()])).flat();
    expect(all).toHaveLength(20);
    for (const { firm, asked } of all) await untilPaid(w, firm, asked.id);
    for (const firm of new Set(all.map((one) => one.firm))) expect(await w.takenFrom(firm)).toHaveLength(5);
    const received = await w.received();
    for (const { asked } of all) expect(received.get(asked.lines[0]!.address.toLowerCase())).toEqual([usdc(asked.lines[0]!.amount)]);
  });
});

describe.concurrent('one person cannot be paid', () => {
  it('that money goes back, the others are paid, and a retry pays only that person', async ({ w }) => {
    const firm = await w.newFirm();
    const people = w.people(4);
    const unlucky = people[1]!;
    const asked = await w.asked(firm, people);
    // Blocked after the check and before it is sent: the only way this can happen.
    await w.chain.block(unlucky.address);
    await w.approveAll(firm, asked);
    const paid = await untilPaid(w, firm, asked.id);
    expect(paid.result).toMatchObject({ paidPeople: 3, returnedPeople: 1, returned: unlucky.amount });
    // Until it is final that person can still be paid after all.
    expect(paid.lines.map((l) => l.state)).toEqual(['paid', 'refused', 'paid', 'paid']);
    const statement = await w.statement(firm, asked.id);
    expect(statement.check.matches).toBe(true);
    const spent = people.filter((p) => p !== unlucky).reduce((all, p) => all + usdc(p.amount), 0n);
    expect(await w.balance(firm.wallet)).toBe(usdc(100_000) - spent);
    const page = async () => (await w.ok<Receipt>('GET', `/v1/receipts/${codeOf(paid.lines[1]!.receiptUrl!)}`)).state;
    expect(await page()).toBe('refused');

    // The network could still change it, and then that person would be paid at both addresses.
    const early = await w.call('POST', `/v1/payouts/${asked.id}/retry`, { key: firm.key });
    expect(early.body.error?.code).toBe('payout_desk.not_possible_now');
    expect(early.body.error?.message).toContain('15 minutes');
    // A few blocks at a time: while a server reads many at once, it answers everybody "Try again in a moment".
    for (let blocks = w.chain.finalAfter + 2; blocks > 0; blocks -= 4) {
      await w.chain.client.mine({ blocks: Math.min(blocks, 4) });
      await w.caughtUp();
    }
    await w.until('a final payout', async () => (await w.payout(firm, asked.id)).final, { mine: false });
    // It is only shown, so the service remembers it for two seconds.
    const left = formatAmount(parseAmount('100000') - parseAmount(statement.paid));
    await w.until(`${left} in the firm's wallet`, async () => (await w.ok('GET', '/v1/firm', { key: firm.key })).holds === left, {
      mine: false,
    });
    expect(await page()).toBe('returned');
    const { deliveries } = await w.ok<{ deliveries: Array<{ madeBy: string }> }>('GET', '/v1/webhook-deliveries', { key: firm.key });
    expect(new Set(deliveries.map((d) => d.madeBy.toLowerCase()))).toEqual(new Set([firm.wallet.toLowerCase()]));
    const again = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(() => w.ok('POST', `/v1/payouts/${asked.id}/retry`, { key: firm.key })));
    expect(new Set(again.map((a) => a.id)).size).toBe(1);
    expect(again[0]!.problems).toMatchObject([{ code: 'address_blocked' }]);
    // The person gives another address. The reference is free again, because nothing was paid under it.
    const other = { ...unlucky, address: w.people(1)[0]!.address };
    const fixed = await w.ok('POST', `/v1/payouts/${again[0]!.id}/list`, { key: firm.key, body: { version: 1, list: { lines: [other] } } });
    const second = await w.request(firm, fixed as never);
    await w.approveAll(firm, second);
    await untilPaid(w, firm, second.id);
    const { payouts } = await w.ok('GET', '/v1/payouts', { key: firm.key });
    expect(payouts.map((p: { id: string; retryOf: string | null }) => [p.id, p.retryOf])).toEqual([
      [second.id, asked.id],
      [asked.id, null],
    ]);
    const received = await w.received();
    expect(received.get(other.address)).toEqual([usdc(unlucky.amount)]);
    expect(received.get(unlucky.address)).toBeUndefined();
    for (const p of people) if (p !== unlucky) expect(received.get(p.address)).toEqual([usdc(p.amount)]);
  });
});

describe.concurrent('the whole way', () => {
  it('a file, its mistakes, two approvals, everybody paid, statement, receipts, webhook', async ({ w }) => {
    const firm = await w.newFirm('two');
    const people = w.people(5);
    const file = (rows: string[]) => ({ csv: ['name,address,amount,reference', ...rows].join('\n') });
    const rows = people.map((p) => `${p.name},${p.address},${p.amount},${p.reference}`);
    const made = await w.ok('POST', '/v1/payouts', {
      key: firm.key,
      idempotencyKey: 'december',
      body: { title: 'December', list: file([rows[0]!, `Bad,0x123,5,z`, ...rows.slice(1)]) },
    });
    expect(made).toMatchObject({ state: 'draft', outcome: 'open', errors: 1, total: null, approveUrl: null });
    expect(made.problems).toMatchObject([{ line: 3, level: 'error', code: 'address_not_valid' }]);
    const early = await w.call('POST', `/v1/payouts/${made.id}/request`, { key: firm.key, body: { version: 1, acceptWarnings: 0 } });
    expect([early.status, early.body.error?.code]).toEqual([409, 'payout_desk.list_has_errors']);

    const fixed = await w.ok('POST', `/v1/payouts/${made.id}/list`, { key: firm.key, body: { version: 1, list: file(rows) } });
    expect(fixed).toMatchObject({ version: 2, errors: 0, warnings: 0, state: 'draft' });
    const asked = await w.request(firm, fixed as never);
    expect(asked).toMatchObject({ state: 'awaiting_approval', approval: { needed: 2 } });
    expect(asked.networkCost?.estimated).toBe(true);

    const [owner, second] = firm.signers;
    // An approver computes from their own copy of the list what the wallet must show, and every value is the same.
    const { terms, toSign, network } = await w.approvalOf(asked);
    const dir = mkdtempSync(join(tmpdir(), 'payout-desk-list-'));
    writeFileSync(join(dir, 'list.csv'), file(rows).csv);
    const args = [join(dir, 'list.csv'), network.contract, firm.wallet, terms!.payout, terms!.secondApprover!, terms!.validBefore];
    const own = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/fingerprint.ts', ...args]);
    rmSync(dir, { recursive: true, force: true });
    const printed = own.stdout.split('\n').map((l) => l.trim().split(/\s+/).join(' '));
    for (const { typedData } of toSign) {
      expect(printed).toContain(`type ${typedData.primaryType}`);
      expect(printed).toContain(`contract ${typedData.domain.verifyingContract}`);
      for (const [name, value] of Object.entries(typedData.message)) expect(printed).toContain(`${name} ${value}`);
    }

    const page = await w.approve(asked, second!);
    expect(page.payout.state).toBe('awaiting_approval');
    expect(page.payout.approval!.approvers.map((a) => a.approvedAt !== null)).toEqual([false, true]);
    expect(await w.takenFrom(firm)).toEqual([]);
    await w.approve(asked, owner!);

    const paid = await untilPaid(w, firm, asked.id);
    const total = people.reduce((all, p) => all + usdc(p.amount), 0n);
    expect(paid).toMatchObject({ outcome: 'open', final: false, result: { version: 2, paidPeople: 5, returnedPeople: 0, returned: '0' } });
    expect(await w.takenFrom(firm)).toEqual([total]);
    const received = await w.received();
    for (const p of people) expect(received.get(p.address)).toEqual([usdc(p.amount)]);

    const statement = await w.statement(firm, asked.id);
    expect(statement.check).toEqual({ matches: true, differences: [], transfersRead: 5 });
    expect(statement.networkCost.estimated).toBe(false);
    const csv = await fetch(`${w.server.url}/v1/payouts/${asked.id}/statement.csv`, { headers: { authorization: `Bearer ${firm.key}` } });
    expect((await csv.text()).split('\r\n')[1]).toContain(`Person 1,${people[0]!.reference}`);

    const receipt = await w.ok<Receipt>('GET', `/v1/receipts/${codeOf(paid.lines[3]!.receiptUrl!)}`);
    expect(receipt).toMatchObject({ firm: 'Test firm', state: 'paid', amount: people[3]!.amount, reference: people[3]!.reference });
    expect(JSON.stringify(receipt).toLowerCase()).not.toContain(people[2]!.address);
    const told = await w.until('the webhook', async () => w.events(firm, 'payout.paid')[0], { mine: false });
    expect(told).toMatchObject({ signed: true, data: { payout: { id: asked.id, state: 'paid', final: false } } });
  });

  test('without our relayer: the firm sends the approved payout itself, and it counts the same', async ({ w, server }) => {
    await server(false);
    const firm = await w.newFirm();
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    const none = await w.call('GET', `/v1/payouts/${asked.id}/transaction`, { key: firm.key });
    expect(none.body.error?.code).toBe('payout_desk.not_possible_now');
    await w.approveAll(firm, asked);
    const call = await w.ok('GET', `/v1/payouts/${asked.id}/transaction`, { key: firm.key });
    await w.chain.client.sendTransaction({ account: localAccount(4), to: call.to as Address, data: call.data });
    await w.untilState(firm, asked.id, 'paid');
    expect((await w.statement(firm, asked.id)).networkCostPaidBy).toBe(localAccount(4).address);
  });
});

describe.concurrent('the list changes after approval', () => {
  it('one of two had approved: that approval no longer counts, and an old signature is refused', async ({ w }) => {
    const firm = await w.newFirm('two');
    const [first, second] = [w.people(3), w.people(2)];
    const asked = await w.asked(firm, first);
    const [owner, other] = firm.signers;
    await w.approve(asked, other!);
    const old = await w.approvalBody(asked, owner!);
    const changed = await w.ok('POST', `/v1/payouts/${asked.id}/list`, { key: firm.key, body: { version: 1, list: { lines: second } } });
    expect(changed).toMatchObject({ state: 'draft', version: 2, approval: null });
    const path = `/v1/approvals/${codeOf(asked.approveUrl!)}`;
    expect((await w.call('POST', path, { body: old })).body.error?.code).toBe('payout_desk.list_changed');
    const again = await w.request(firm, changed as never);
    expect(again.approval!.approvers.every((a) => a.approvedAt === null)).toBe(true);
    // The old signature does not fit the new list either.
    expect((await w.call('POST', path, { body: { ...old, version: 2 } })).body.error?.code).toBe('payout_desk.signature_invalid');
    await w.approveAll(firm, again);
    await untilPaid(w, firm, again.id);
    const received = await w.received();
    for (const p of first) expect(received.has(p.address)).toBe(false);
    for (const p of second) expect(received.get(p.address)).toEqual([usdc(p.amount)]);
    const receipt = await w.ok<Receipt>('GET', `/v1/receipts/${codeOf(asked.lines[0]!.receiptUrl!)}`);
    expect(receipt.state).toBe('replaced');
  });

  test('somebody kept the old approved call and sends it after the change: the old list is paid, the new one never', async ({
    w,
    server,
  }) => {
    await server(false);
    const firm = await w.newFirm();
    const [first, second] = [w.people(3), w.people(3)];
    const asked = await w.asked(firm, first);
    await w.approveAll(firm, asked);
    const kept = await w.ok('GET', `/v1/payouts/${asked.id}/transaction`, { key: firm.key });
    const changed = await w.ok('POST', `/v1/payouts/${asked.id}/list`, { key: firm.key, body: { version: 1, list: { lines: second } } });
    const again = await w.request(firm, changed as never);
    await w.approveAll(firm, again);
    const newer = await w.ok('GET', `/v1/payouts/${asked.id}/transaction`, { key: firm.key });
    await w.chain.client.sendTransaction({ account: localAccount(4), to: kept.to, data: kept.data });
    await expect(w.chain.client.sendTransaction({ account: localAccount(4), to: newer.to, data: newer.data })).rejects.toThrow();
    const paid = await w.untilState(firm, asked.id, 'paid');
    // The page shows what was really paid, not what the firm last typed.
    expect(paid).toMatchObject({ version: 1, result: { version: 1 } });
    expect((await w.statement(firm, asked.id)).check.matches).toBe(true);
    expect((await w.takenFrom(firm)).length).toBe(1);
  });

  test('it is already on its way: no change and no withdrawal', async ({ w, server }) => {
    await server(true);
    const firm = await w.newFirm();
    const asked = await w.asked(firm, w.people(2));
    const { client } = w.chain;
    await client.setAutomine(false);
    try {
      await w.approveAll(firm, asked);
      await w.untilState(firm, asked.id, 'sending', { mine: false });
      const change = await w.call('POST', `/v1/payouts/${asked.id}/list`, {
        key: firm.key,
        body: { version: 1, list: { lines: w.people(1) } },
      });
      expect(change.body.error?.code).toBe('payout_desk.list_locked');
      const stop = await w.call('POST', `/v1/payouts/${asked.id}/withdraw`, { key: firm.key });
      expect(stop.body.error?.code).toBe('payout_desk.not_possible_now');
    } finally {
      await client.setAutomine(true);
    }
    await w.untilState(firm, asked.id, 'paid');
  });
});

inVitest('practice does not start on a node that is no practice network, whatever its address is', async () => {
  // Gives money to whoever signs in, so it asks who it speaks to. The others are done with their server by now.
  const start = (await shared!).start({ env: { PAYOUT_DESK_PRACTICE: 'on' } });
  if (process.env.PAYOUT_DESK_TEST_CHAIN === 'pretend') await expect(start).rejects.toThrow('practice.not_a_practice_network');
  else await expect(start).resolves.toBeDefined();
});
