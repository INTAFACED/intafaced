import { parseAmount } from '@intafaced/money-math';
import type { Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { App } from '../../src/app.js';
import { digestOf } from '../../src/chain/chain.js';
import { readChain } from '../../src/chain/scanner.js';
import { approve, toSign } from '../../src/domain/approvals.js';
import { firmById, type KeyHolder } from '../../src/domain/firms.js';
import { changeList, createPayout, versionOf, withdraw } from '../../src/domain/payouts.js';
import { newId, sha256 } from '../../src/ids.js';
import type { Sql } from '../../src/store/db.js';
import { addressOf, FINAL_AFTER, signed, SimChain } from '../support/sim-chain.js';
import { approved, approvedAgain, ask, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/** From 1,000 USDC on two people approve, and nothing one person can do with several lists gets round it. */
let sql: Sql;
let stop: () => Promise<void>;
let chain: SimChain;
let app: App;
let holder: KeyHolder;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

const from = (amount: string | null) =>
  Object.assign(app.settings.limits, { twoApproversFrom: amount === null ? null : parseAmount(amount) });
const PAID = 5_000_000_000n;
beforeEach(async () => {
  chain = new SimChain(addressOf(9));
  app = simApp(sql, chain, addressOf(9), 600);
  from('1000');
  holder = await simFirm(sql, addressOf(1));
  chain.mine([{ kind: 'move', who: addressOf(1), units: PAID }]);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await readChain(app);
});
let person = 100;
const line = (amount: string) => ({ address: addressOf(person++), amount });
const make = (title: string, ...amounts: string[]) =>
  createPayout(app, { holder, keyed: { key: newId(), hash: sha256(newId()) }, input: { title, list: { lines: amounts.map(line) } } });
const said = async (id: string) => {
  const { problems, version } = await versionOf(sql, id, (await payoutOf(sql, id)).version);
  return { version, errors: problems.filter((p) => p.level === 'error').map((p) => [p.code, p.message]) };
};
const second = (address: Address | null) => sql`UPDATE firms SET second_approver = ${address} WHERE id = ${holder.firmId}`;
const NAME_ONE = 'From 1,000 USDC on a second person has to approve. Name one in your settings.';
const NEEDED = ['second_approver_needed', NAME_ONE];

it('said when the list is made, by the total of everybody in it, and nobody can sign it', async () => {
  const id = await make('December', '400', '400', '200');
  expect((await said(id)).errors).toEqual([NEEDED]);
  await expect(ask(app, holder, id)).rejects.toThrow(NAME_ONE);
  expect(await sql`SELECT 1 FROM payout_versions WHERE valid_before IS NOT NULL`).toHaveLength(0);
  // One millionth less is fine, and so is any amount when nobody has set a limit.
  expect((await said(await make('Less', '400', '400', '199.999999'))).errors).toEqual([]);
  from(null);
  expect((await said(await make('No limit', '9000'))).errors).toEqual([]);
});

it('with a second approver named, the same list goes on as it is, and one signature sends nothing', async () => {
  const id = await make('December', '1000');
  await second(addressOf(2));
  await ask(app, holder, id);
  // Taken out again afterwards: what was asked for stays as it was signed.
  await second(null);
  const firm = await firmById(sql, holder.firmId);
  const payout = await payoutOf(sql, id);
  const version = await versionOf(sql, id, 1);
  const yes = (wallet: Address, role: 'firm' | 'second') =>
    approve(app, payout.approval_code, {
      version: 1,
      wallet,
      signature: signed(wallet, digestOf(toSign(app, { firm, payout, version, role }))),
    });
  expect((await yes(firm.wallet, 'firm')).state).toBe('awaiting_approval');
  expect(await sql`SELECT 1 FROM relay_jobs`).toHaveLength(0);
  // It needs two, so it does not count against what one may do alone: neither now nor once both have approved.
  expect((await said(await make('Meanwhile', '999'))).errors).toEqual([]);
  expect((await yes(addressOf(2), 'second')).state).toBe('approved');
  expect((await said(await make('Alone', '999'))).errors).toEqual([]);
});

it('two lists instead of one: the second is refused, before the first is paid and for an hour after', async () => {
  const first = await approved(app, holder, [line('600')]);
  const why = (all: string) =>
    `Together with "Sim" (600 USDC), which can still be paid or was paid in the last hour, this is ${all} USDC. ${NAME_ONE}`;
  expect((await said(await make('Half', '400'))).errors).toEqual([['second_approver_needed', why('1,000')]]);
  expect((await said(await make('Rest', '399.5'))).errors).toEqual([]);
  chain.stranger(first.call, 'paid');
  await readChain(app);
  expect((await payoutOf(sql, first.id)).state).toBe('seen');
  expect((await said(await make('Half', '400.5'))).errors).toEqual([['second_approver_needed', why('1,000.5')]]);
  chain.time(2_400);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await readChain(app);
  expect((await payoutOf(sql, first.id)).final).toBe(true);
  expect((await said(await make('Half', '400'))).errors).toHaveLength(1);
  chain.time(1_200);
  await readChain(app);
  expect((await said(await make('Later', '400'))).errors).toEqual([]);
});

it('two lists that are both made first: whichever is asked for later is refused then', async () => {
  const [a, b] = [await make('A', '600'), await make('B', '600')];
  expect([(await said(a)).errors, (await said(b)).errors]).toEqual([[], []]);
  const answers = await Promise.allSettled([ask(app, holder, a), ask(app, holder, b)]);
  expect(answers.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(String((answers.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason)).toContain('this is 1,200 USDC');
});

it('a list that is made smaller or withdrawn after the first approval counts with what was approved, as long as that can be paid', async () => {
  const { id } = await approved(app, holder, [line('900')]);
  await changeList(app, { holder, id, input: { version: 1, list: { lines: [line('10')] } } });
  // Itself it is not held up: of its two lists only one can ever be paid.
  await ask(app, holder, id);
  expect((await said(await make('Next', '100'))).errors[0]![1]).toContain('Together with "Sim" (900 USDC)');
  await withdraw(app, holder, id);
  expect((await said(await make('Next', '100'))).errors).toHaveLength(1);
  // Once a final block shows that nothing of it can be paid any more, it is gone.
  chain.time(700);
  chain.pass(FINAL_AFTER + 5);
  for (let i = 0; i < 3; i++) await readChain(app);
  expect((await payoutOf(sql, id)).state).toBe('closed');
  expect((await said(await make('Next', '100'))).errors).toEqual([]);
});

it('a list that was over the limit and is made smaller needs one approver again, and nobody can use the old one', async () => {
  await second(addressOf(2));
  const id = await make('December', '1500');
  await ask(app, holder, id);
  const firm = await firmById(sql, holder.firmId);
  const payout = await payoutOf(sql, id);
  const old = signed(firm.wallet, digestOf(toSign(app, { firm, payout, version: await versionOf(sql, id, 1), role: 'firm' })));
  await approve(app, payout.approval_code, { version: 1, wallet: firm.wallet, signature: old });
  await second(null);
  await changeList(app, { holder, id, input: { version: 1, list: { lines: [line('900')] } } });
  await ask(app, holder, id);
  // The first approval was for the other list: it is worth nothing here.
  await expect(approve(app, payout.approval_code, { version: 2, wallet: firm.wallet, signature: old })).rejects.toThrow(
    'not for this payout',
  );
  await expect(approve(app, payout.approval_code, { version: 1, wallet: firm.wallet, signature: old })).rejects.toThrow('was changed');
  expect(await sql`SELECT 1 FROM relay_jobs`).toHaveLength(0);
});

it('the limit was set after it was asked for: one approval is not enough any more', async () => {
  from(null);
  const id = await make('December', '1500');
  await ask(app, holder, id);
  from('1000');
  await expect(approvedAgain(app, holder, id)).rejects.toThrow(`${NAME_ONE} Then put the list in again and ask for approval.`);
  expect(await sql`SELECT 1 FROM relay_jobs`).toHaveLength(0);
  expect(await sql`SELECT 1 FROM approvals`).toHaveLength(0);
});

it('a Safe: its own number of signatures counts, when the list is made and when the last one signs', async () => {
  const owners = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())];
  let threshold = 1;
  const wallets = owners.map((o) => o.address.toLowerCase() as Address);
  Object.assign(chain, { safe: async () => ({ owners: wallets, threshold }) });
  await sql`UPDATE firms SET wallet_kind = 'safe' WHERE id = ${holder.firmId}`;
  const id = await make('December', '1500');
  const TWO = 'From 1,000 USDC on a second person has to approve. Set your Safe to ask for two signatures.';
  expect((await said(id)).errors).toEqual([['second_approver_needed', TWO]]);
  threshold = 2;
  await ask(app, holder, id);
  // It asks for one again before anybody has signed.
  threshold = 1;
  const firm = await firmById(sql, holder.firmId);
  const payout = await payoutOf(sql, id);
  const digest = digestOf(toSign(app, { firm, payout, version: await versionOf(sql, id, 1), role: 'owner' }));
  const yes = async (n: number) =>
    approve(app, payout.approval_code, { version: 1, wallet: wallets[n]!, signature: await owners[n]!.sign({ hash: digest }) });
  await expect(yes(0)).rejects.toThrow(TWO);
  expect(await sql`SELECT 1 FROM relay_jobs`).toHaveLength(0);
  threshold = 2;
  expect((await yes(0)).state).toBe('awaiting_approval');
  expect((await yes(1)).state).toBe('approved');
  // No answer from the Safe is no yes.
  Object.assign(chain, { safe: async () => null });
  await expect(make('Next', '1')).rejects.toMatchObject({ code: 'payout_desk.chain_unavailable' });
});
