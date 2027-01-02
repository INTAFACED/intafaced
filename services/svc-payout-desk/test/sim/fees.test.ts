import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { App } from '../../src/app.js';
import { Relayer, spent } from '../../src/chain/relayer.js';
import { readChain } from '../../src/chain/scanner.js';
import type { KeyHolder } from '../../src/domain/firms.js';
import { withdraw } from '../../src/domain/payouts.js';
import { Lines } from '../../src/chain/line.js';
import type { Sql } from '../../src/store/db.js';
import { addressOf, FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { approved, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/** What we count of our own network fees, compared with the chain's receipts. */
let sql: Sql;
let stop: () => Promise<void>;
let chain: SimChain;
let app: App;
let holder: KeyHolder;
let relayer: Relayer;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

const FIRM = addressOf(1);
const line = (n: number) => ({ address: addressOf(10 + n), amount: `${10 + n}`, reference: `person-${n}` });
const DAY = 86_400n;
const now = () => chain.blocks.at(-1)!.time;
const counted = async () => (await spent(sql, null)).all;
const real = () => chain.fees(now() - DAY);
const statuses = async () =>
  (await sql<{ s: string }[]>`SELECT status || CASE WHEN empty THEN ' empty' ELSE '' END AS s FROM relay_status ORDER BY created_at`).map(
    (r) => r.s,
  );
async function round(): Promise<void> {
  await sql`UPDATE relay_jobs SET next_try_at = now()`;
  await sql`UPDATE relay_transactions SET sent_at = sent_at - interval '30 seconds' WHERE NOT settled`;
  await readChain(app);
  await relayer.tick();
  await relayer.idle();
}
async function rounds(n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    chain.mine();
    await round();
  }
}
/**
 * Signed while the network is dear, and the relayer goes off before it reaches anybody. Later the network is cheap again, so the very same
 * transaction is sent, and not a dearer one with a date of its own.
 */
async function signedAndNotSent(work: () => Promise<void> = () => rounds(1)): Promise<void> {
  chain.asks *= 20n;
  chain.automine = false;
  await work();
  chain.waiting.length = 0;
  await off(25);
  chain.asks /= 20n;
  chain.automine = true;
}
/** Nothing of ours runs for so long, and the chain goes on. What waits in the network lands at the end of it. */
async function off(hours: number): Promise<void> {
  chain.time(hours * 3_600);
  chain.pass(FINAL_AFTER + 2);
  await sql`UPDATE relay_transactions SET created_at = created_at - ${hours} * interval '1 hour', sent_at = sent_at - ${hours} * interval '1 hour'`;
}
beforeEach(async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const address = account.address.toLowerCase() as Address;
  chain = new SimChain(address);
  app = simApp(sql, chain, address, 400_000);
  relayer = new Relayer(app, account);
  holder = await simFirm(sql, FIRM);
  chain.mine([{ kind: 'move', who: FIRM, units: 1_000_000_000n }]);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
});

it('off for 25 hours, then on again: what is sent only now counts now, and the day has room again 24 hours after it landed', async () => {
  const [one, two] = [await approved(app, holder, [line(1)]), await approved(app, holder, [line(2)])];
  // Both are written down and signed, and none of them ever reaches the chain before the relayer goes off.
  await signedAndNotSent(async () => {
    for (let i = 0; i < 3; i++) {
      await rounds(1);
      chain.waiting.length = 0;
    }
    expect(await statuses()).toEqual(['open', 'open']);
  });
  await rounds(FINAL_AFTER + 4);
  expect(await statuses()).toEqual(['succeeded', 'succeeded']);
  expect([(await payoutOf(sql, one.id)).final, (await payoutOf(sql, two.id)).final]).toEqual([true, true]);
  const fees = await real();
  expect(fees).toBeGreaterThan(0n);
  expect(await counted()).toBe(fees);
  // The limit holds because of it: there is no room for a third one.
  Object.assign(app.settings.relayLimits, { perDay: fees + 1n });
  const three = await approved(app, holder, [line(3)]);
  await rounds(3);
  expect(app.relayer).toBe('limit_reached');
  expect((await payoutOf(sql, three.id)).state).toBe('approved');
  // A day after they landed they count no more.
  await off(25);
  await rounds(1);
  expect([await counted(), await real()]).toEqual([0n, 0n]);
  Object.assign(app.settings.relayLimits, { perDay: 10n ** 24n });
  await rounds(6);
  expect((await payoutOf(sql, three.id)).state).toBe('paid');
  expect(await counted()).toBe(await real());
});

it('killed right after sending, so nobody wrote down when: it counts from its block all the same', async () => {
  const { id } = await approved(app, holder, [line(1)]);
  await signedAndNotSent();
  // On again: it is sent now, it lands, and the server dies before it has written down that it was sent.
  await round();
  await sql`UPDATE relay_transactions SET sent_at = NULL`;
  await rounds(FINAL_AFTER + 3);
  expect((await payoutOf(sql, id)).final).toBe(true);
  expect((await sql`SELECT sent_at FROM relay_transactions WHERE block_number IS NOT NULL`)[0]).toEqual({ sent_at: null });
  expect(await real()).toBeGreaterThan(0n);
  expect(await counted()).toBe(await real());
});

it('it waited in the network for a day and landed just before we were on again: it counts from its block', async () => {
  await approved(app, holder, [line(1)]);
  chain.automine = false;
  await rounds(1);
  expect(chain.waiting).toHaveLength(1);
  await off(25);
  await rounds(1);
  expect(await statuses()).toEqual(['succeeded']);
  expect(await real()).toBeGreaterThan(0n);
  expect(await counted()).toBe(await real());
});

/** The node shows no receipt until the number is used up for good, so our transaction seems to be lost to another program. */
async function seemsLost(): Promise<string> {
  const { id } = await approved(app, holder, [line(1)]);
  await rounds(1);
  chain.fallBehind(chain.blocks.length - 2);
  chain.which = (question) => question === 'receipt';
  await rounds(FINAL_AFTER * 2 + 3);
  // The payout is paid, so its number went to an empty one as well.
  expect((await statuses()).sort()).toEqual(['replaced', 'replaced empty']);
  expect(app.numberTaken).toBe(true);
  return id;
}
/** What the log says about transactions that nobody finds. */
function lost(): unknown[] {
  const named: unknown[] = [];
  const warn = (data: object, message: string) =>
    /transaction_not_found/.test(message) && named.push((data as { transaction: Hex }).transaction);
  Object.assign(app, { log: { info: () => undefined, warn } });
  return named;
}
it.each(['the same server', 'after a restart', 'after a restart 25 hours later'])(
  'a transaction that seemed to be lost is found again, and nobody else used our account: %s',
  async (when) => {
    const named = lost();
    const id = await seemsLost();
    // The money is not in doubt because of it.
    expect((await payoutOf(sql, id)).final).toBe(true);
    expect(await counted()).toBe(0n);
    if (when !== 'the same server') Object.assign(app, { lines: new Lines(chain.app), synced: false, numberTaken: false });
    chain.other = null;
    if (when.endsWith('later')) await off(25);
    await rounds(1);
    expect((await statuses()).sort()).toEqual(['replaced empty', 'succeeded']);
    expect(app.numberTaken).toBe(false);
    if (!when.endsWith('later')) expect(await real()).toBeGreaterThan(0n);
    expect(await counted()).toBe(await real());
    await off(25);
    await rounds(2);
    expect(named).toEqual([]);
  },
);

it('one that is not found for a day: the log names it once, and it is not asked for any more', async () => {
  const named = lost();
  await seemsLost();
  await rounds(3);
  expect(named).toEqual([]);
  await off(25);
  await rounds(3);
  const all = await sql<{ tx_hash: Hex }[]>`SELECT tx_hash FROM relay_transactions`;
  expect(named.sort()).toEqual(all.map((t) => t.tx_hash).sort());
  const asked: string[] = [];
  chain.which = (question) => (question === 'receipt' && asked.push(question), false);
  await rounds(2);
  expect(asked).toEqual([]);
  // Nobody has looked yet.
  expect(app.numberTaken).toBe(true);
});

it('it landed right after it was sent, and we were off for 25 hours before we saw it: it counts for that day and not for this one', async () => {
  await approved(app, holder, [line(1)]);
  await rounds(1);
  expect(await statuses()).toEqual(['open']);
  expect(chain.payments()).toHaveLength(1);
  await off(25);
  await rounds(2);
  expect(await statuses()).toEqual(['succeeded']);
  expect([await counted(), await real()]).toEqual([0n, 0n]);
});

it('an empty one that only uses up an old number counts as well, and so does one that failed', async () => {
  const { id } = await approved(app, holder, [line(1)]);
  await signedAndNotSent(async () => {
    await rounds(1);
    chain.waiting.length = 0;
    // Nobody wants it any more: its number goes to an empty one.
    await sql`UPDATE payouts SET state = 'approved' WHERE id = ${id}`;
    await withdraw(app, holder, id);
    await round();
    expect((await statuses()).sort()).toEqual(['open', 'open empty']);
  });
  await rounds(FINAL_AFTER + 4);
  expect((await statuses()).filter((s) => s !== 'replaced')).toEqual(['succeeded empty']);
  // The firm sends it itself, a moment before ours.
  const other = await approved(app, holder, [line(2)]);
  chain.automine = false;
  await round();
  chain.automine = true;
  chain.stranger(other.call, 'first');
  await rounds(FINAL_AFTER + 4);
  expect(await statuses()).toContain('reverted');
  const fees = await real();
  expect(fees).toBe(await chain.fees(0n));
  expect(await counted()).toBe(fees);
});

// Catches: a waiting payout is raised by less than nodes take. Every node then answers "underpriced", and it waits for as long as the network is dear.
it('one that waits is raised by enough for every node, also when the network asks for hardly more than before', async () => {
  await approved(app, holder, [line(1)]);
  chain.automine = false;
  await round();
  const [first] = chain.waiting;
  const gone = async () => {
    await sql`UPDATE relay_transactions SET created_at = created_at - interval '1 hour', sent_at = sent_at - interval '1 hour'`;
    await round();
  };
  for (let raised = 1; raised <= 3; raised++) {
    const before = chain.waiting[0]!;
    await gone();
    expect(chain.waiting).toHaveLength(1);
    expect(chain.waiting[0]!.hash).not.toBe(before.hash);
  }
  expect(chain.waiting[0]!.data).toBe(first!.data);
  chain.automine = true;
  await rounds(FINAL_AFTER + 4);
  expect((await statuses()).filter((s) => s !== 'replaced')).toEqual(['succeeded']);
  expect(chain.payments()).toHaveLength(1);
});
