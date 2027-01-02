import type { Payout } from '@intafaced/payout-desk-contract';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { App } from '../../src/app.js';
import { readChain } from '../../src/chain/scanner.js';
import type { KeyHolder } from '../../src/domain/firms.js';
import { changeList, createPayout, requestApproval, takeUp, versionOf, withdraw } from '../../src/domain/payouts.js';
import { newId, sha256 } from '../../src/ids.js';
import type { Sql } from '../../src/store/db.js';
import { approvalView, payoutView, receiptView } from '../../src/store/views.js';
import { addressOf, FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { approved, approvedAgain, ask, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/** A payout that waits for money goes out as soon as there is some. Whoever is in it and in a second one is paid twice. */
let sql: Sql;
let stop: () => Promise<void>;
let chain: SimChain;
let app: App;
let holder: KeyHolder;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());
const line = (n: number, amount: string) => ({ address: addressOf(10 + n), amount, name: `Person ${n}` });
beforeEach(async () => {
  chain = new SimChain(addressOf(9));
  app = simApp(sql, chain, addressOf(9), 600);
  holder = await simFirm(sql, addressOf(1));
  chain.mine([{ kind: 'move', who: addressOf(1), units: 5_000_000_000n }]);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await readChain(app);
});
const make = (title: string, lines: Array<ReturnType<typeof line>>) =>
  createPayout(app, { holder, keyed: { key: newId(), hash: sha256(newId()) }, input: { title, list: { lines } } });
const about = async (id: string) => {
  const { problems } = await versionOf(sql, id, (await payoutOf(sql, id)).version);
  return problems.map((p) => `${p.line} ${p.code}`);
};

it('the same people in a second list, with other amounts and no references: said to the firm and to its approver', async () => {
  const first = await approved(app, holder, [line(1, '900'), line(2, '900')]);
  const second = await make('Half', [line(1, '450'), line(2, '450'), line(3, '450')]);
  expect(await about(second)).toEqual(['1 in_open_payout', '2 in_open_payout']);
  await ask(app, holder, second);
  const { payout } = await approvalView(app, (await payoutOf(sql, second)).approval_code);
  expect(payout.problems[0]!.message).toBe(
    'This address is also in "Sim" (Person 1, 900 USDC), which is not paid yet and still can be. With this list it gets 1350 USDC in all.',
  );
  // One that waits for its approval counts as well, and a draft that nobody was asked to approve does not.
  await make('Draft', [line(4, '1')]);
  expect(await about(await make('Third', [line(3, '1'), line(4, '1')]))).toEqual(['1 in_open_payout']);
  // Once the first is paid it is another warning: for the same amount, and for the others when nobody in the list is new.
  chain.stranger(first.call, 'paid');
  await readChain(app);
  expect(await about(await make('Later', [line(1, '900'), line(2, '1')]))).toEqual([
    '1 paid_before',
    '1 in_open_payout',
    '2 paid_before',
    '2 in_open_payout',
  ]);
});

it('the approver of an older payout that still waits: says that the same person is in a newer one, before and after that one is paid', async () => {
  const older = await make('Older', [line(1, '100'), line(2, '5'), line(1, '1')]);
  await ask(app, holder, older);
  const newer = async () => (await approvalView(app, (await payoutOf(sql, older)).approval_code)).newer;
  expect(await newer()).toEqual([]);
  // A draft is nothing that anybody could be paid by.
  await make('Draft', [line(1, '70')]);
  expect(await newer()).toEqual([]);
  const { call, id } = await approved(app, holder, [line(1, '70'), line(3, '1')]);
  const said = (paid: string) => [
    { line: 1, message: `This address is also in "Sim" (Person 1, 70 USDC${paid}). With this list it gets 171 USDC in all.` },
  ];
  expect(await newer()).toEqual(said(''));
  // Its own approver read the same as a warning, and nothing in addition.
  const other = await approvalView(app, (await payoutOf(sql, id)).approval_code);
  expect([other.payout.problems.length, other.newer]).toEqual([1, []]);
  chain.stranger(call, 'paid');
  await readChain(app);
  expect(await newer()).toEqual(said(', paid'));
  // What was withdrawn and cannot be used any more is not said.
  const third = await make('Third', [line(2, '9')]);
  await ask(app, holder, third);
  expect((await newer()).map((n) => n.line)).toEqual([1, 2]);
  chain.time(300);
  await changeList(app, { holder, id: older, input: { version: 1, list: { lines: [line(2, '5')] } } });
  await ask(app, holder, older);
  // Asked for again, it is the newer one itself, and its firm was told.
  expect(await newer()).toEqual([]);
  expect(await about(older)).toEqual(['1 in_open_payout']);
});

it('a list from a file, put back from the box unchanged: the same lines and the same warnings, for the firm and for the approver', async () => {
  await approved(app, holder, [line(1, '900')]);
  const csv = `name,address,amount,reference\n\nAda,${addressOf(11)},12.1250,r-1\n"Müller, ""Jo""",${addressOf(12)},"7",5025\n\nCid,${addressOf(12)},3.5,\n`;
  const id = await createPayout(app, { holder, keyed: { key: newId(), hash: sha256(newId()) }, input: { title: 'File', list: { csv } } });
  const before = await payoutView(app, { id });
  expect(await about(id)).toEqual(['3 in_open_payout', '6 address_twice']);
  await ask(app, holder, id);
  const { csvOf }: { csvOf: (p: Payout) => string } = await import(new URL('../../page/csv.js', import.meta.url).href);
  await changeList(app, { holder, id, input: { version: 1, list: { csv: csvOf(before) } } });
  const plain = (p: Payout) => [p.problems, p.total, p.listHash, p.lines.map(({ receiptUrl: _r, state: _s, ...l }) => l)];
  expect(plain(await payoutView(app, { id }))).toEqual(plain(before));
  await ask(app, holder, id);
  const { payout } = await approvalView(app, (await payoutOf(sql, id)).approval_code);
  expect(payout.problems).toEqual(before.problems);
});

it('a paid list again, without references: refused until the firm says what for, and never twice for the same thing', async () => {
  const people = [line(1, '900'), line(2, '450.5'), line(2, '3'), line(3, '7')];
  const first = await make('December wages', people);
  chain.stranger((await approvedAgain(app, holder, first)).call, 'paid');
  await readChain(app);

  const second = await make('Payout', people);
  const { problems } = await payoutView(app, { id: second });
  const paidAt = expect.stringMatching(/^20\d\d-/);
  expect(problems.filter((p) => p.code === 'paid_before').map((p) => [p.line, p.earlier])).toEqual(
    ['900', '450.5', '3', '7'].map((amount, i) => [i + 1, { title: 'December wages', amount, paidAt }]),
  );
  const refused = expect.objectContaining({ code: 'payout_desk.pays_again' });
  for (const said of [undefined, '', ' . ', 'x', 'December', 'december  WAGES!'])
    await expect(ask(app, holder, second, said), said).rejects.toEqual(refused);
  expect((await payoutOf(sql, second)).state).toBe('draft');
  expect(await sql`SELECT 1 FROM payout_lines WHERE payout_id = ${second} AND reference IS NOT NULL`).toHaveLength(0);

  await ask(app, holder, second, 'January 2027');
  const asked = await payoutView(app, { id: second });
  expect([asked.state, asked.paysAgainFor]).toEqual(['awaiting_approval', 'January 2027']);
  // Each has a reference of its own by now, so the same month is refused in every later list, also with another amount and before it is paid.
  const references = asked.lines.map((l) => l.reference);
  expect(new Set(references).size).toBe(4);
  expect(references[0]).toMatch(/^January 2027, 0x[0-9a-f]{6}…[0-9a-f]{6}$/);
  const third = await make('Payout', people);
  await expect(ask(app, holder, third, 'january 2027')).rejects.toEqual(refused);
  const other = await make('Payout', [line(1, '901'), line(3, '7')]);
  await expect(ask(app, holder, other, 'January 2027')).rejects.toEqual(refused);
  await ask(app, holder, third, 'February 2027');
});

it('two lists at the same moment for the same month: one is asked for, the other refused', async () => {
  chain.stranger((await approved(app, holder, [line(1, '900')])).call, 'paid');
  await readChain(app);
  const ids = await Promise.all([1, 2, 3, 4].map((n) => make(`List ${n}`, [line(1, '900')])));
  const all = await Promise.allSettled(ids.map((id) => ask(app, holder, id, 'January 2027')));
  expect(all.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await sql`SELECT 1 FROM payout_versions WHERE pays_again_for = 'January 2027'`).toHaveLength(1);
});

it('a payout that was withdrawn: the person reads that, and "not paid" only when nobody can use its approval any more', async () => {
  const { id } = await approved(app, holder, [line(1, '5')]);
  const [{ code }] = await sql<[{ code: string }]>`SELECT code FROM payout_lines WHERE payout_id = ${id}`;
  expect((await receiptView(app, code)).state).toBe('waiting');
  await withdraw(app, holder, id);
  expect((await receiptView(app, code)).state).toBe('withdrawn');
  await expect(ask(app, holder, id)).rejects.toThrow('This payout was withdrawn. Make a new one.');
  chain.time(700);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await readChain(app);
  expect((await receiptView(app, code)).state).toBe('not_paid');
});

it('a list that was changed: the version that gives most counts, for as long as somebody can still use it', async () => {
  const { id } = await approved(app, holder, [line(1, '900')]);
  await changeList(app, { holder, id, input: { version: 1, list: { lines: [line(1, '10')] } } });
  const [warning] = (await versionOf(sql, await make('New', [line(1, '1')]), 1)).problems;
  expect(warning!.message).toContain('900 USDC');
  expect(warning!.message).toContain('901 USDC in all');
  const [{ code }] = await sql<[{ code: string }]>`SELECT code FROM payout_lines WHERE payout_id = ${id} AND version = 1`;
  await withdraw(app, holder, id);
  expect(await about(await make('New', [line(1, '1')]))).toEqual(['1 in_open_payout']);
  // This link is of the older list.
  expect((await receiptView(app, code)).state).toBe('replaced');
  chain.time(700);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await readChain(app);
  expect((await payoutOf(sql, id)).state).toBe('closed');
  expect(await about(await make('New', [line(1, '1')]))).toEqual([]);
});

/** Asked for, approved, sent by anybody, and in a block that counts. */
const pay = async (id: string, payAgainFor?: string): Promise<void> => {
  chain.stranger((await approvedAgain(app, holder, id, payAgainFor)).call, 'paid');
  await readChain(app);
};
const refusedAgain = expect.objectContaining({ code: 'payout_desk.pays_again' });
const earlierOf = async (id: string) =>
  (await payoutView(app, { id })).problems.flatMap((p) => (p.earlier ? [[p.line, p.earlier.title, p.earlier.amount]] : []));

it('the same title with every amount a little different: asked about, with what they got, and paid only for something new', async () => {
  await pay(await make('January 2027', [line(1, '10.50'), line(2, '20')]));
  const slips = [
    [line(1, '10.51'), line(2, '20.01')],
    [line(1, '5.25'), line(1, '5.25'), line(2, '40.01')],
    [line(1, '1'), line(3, '7')],
  ];
  for (const title of ['January 2027', ' january  2027!', 'January 2027 wages', 'Jan 2027', 'Payout'])
    for (const [n, slip] of slips.entries()) {
      // Other words are asked about when everybody in the list was paid in the last days. A person's lines count together.
      const isOther = ['Jan 2027', 'Payout'].includes(title);
      const id = await make(title, slip);
      const seen = await earlierOf(id);
      const expected =
        n === 2
          ? [[1, 'January 2027', '10.5']]
          : [
              [1, 'January 2027', '10.5'],
              [n === 1 ? 3 : 2, 'January 2027', '20'],
            ];
      expect(seen, `${title} ${n}`).toEqual(isOther && n === 2 ? [] : expected);
      if (seen.length === 0) continue;
      for (const said of [undefined, 'January 2027', 'january'])
        await expect(ask(app, holder, id, said), `${title} ${n} ${said}`).rejects.toEqual(refusedAgain);
      expect((await payoutOf(sql, id)).state).toBe('draft');
    }

  // A bonus is a payment of its own. After it, both of them are what these people were paid for.
  const bonus = await make('January 2027', [line(1, '3')]);
  await pay(bonus, 'January 2027 bonus');
  const third = await make('January 2027 bonus', [line(1, '4')]);
  expect(await earlierOf(third)).toEqual([[1, 'January 2027', '13.5']]);
  await expect(ask(app, holder, third, 'bonus')).rejects.toEqual(refusedAgain);
  // Somebody who was not in it is asked about nothing.
  expect(await earlierOf(await make('January 2027', [line(3, '10.51')]))).toEqual([]);
});

it('everybody of a list was paid in the last seven days, under any title and with any amount: asked once, and not after that', async () => {
  await pay(await make('January 2027', [line(1, '10.50'), line(2, '20')]));
  await pay(await make('Taxi', [line(1, '2'), line(3, '1')]));
  const id = await make('Jan 2027', [line(1, '10.51'), line(2, '20.01')]);
  const { problems } = await payoutView(app, { id });
  expect(problems.map((p) => [p.line, p.code, p.earlier?.amount, p.message])).toEqual([
    [
      1,
      'paid_before',
      '12.5',
      'This address was paid in the last seven days: "Taxi" (Person 1, 2 USDC, paid) and "January 2027" (Person 1, 10.5 USDC, paid). With this list it gets 23.01 USDC in all.',
    ],
    [2, 'paid_before', '20', expect.stringContaining('With this list it gets 40.01 USDC in all.')],
  ]);
  await expect(ask(app, holder, id)).rejects.toEqual(refusedAgain);
  await ask(app, holder, id, 'Jan 2027');
  // One new person among them, and it is a list like any other.
  expect(await earlierOf(await make('Lunch', [line(1, '3'), line(4, '4')]))).toEqual([]);
  chain.time(7 * 86_400);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await readChain(app);
  expect(await earlierOf(await make('February', [line(1, '10.51'), line(2, '20.01')]))).toEqual([]);
});

it('one that is not paid yet, with the same title and other amounts: asked about as well', async () => {
  await approved(app, holder, [line(1, '10.50')]);
  const id = await make('Sim', [line(1, '10.51')]);
  expect(await earlierOf(id)).toEqual([[1, 'Sim', '10.5']]);
  await expect(ask(app, holder, id)).rejects.toEqual(refusedAgain);
});

it('what somebody got in the last days stands beside their line, and stops nothing', async () => {
  await pay(await make('Trip', [line(1, '10.50'), line(1, '0.000001'), line(2, '20')]));
  await pay(await make('Taxi', [line(1, '2')]), 'Taxi');
  const id = await make('Lunch', [line(1, '7'), line(3, '8')]);
  const { problems, lines } = await payoutView(app, { id });
  expect(problems).toEqual([]);
  expect(lines.map((l) => l.lately)).toEqual([
    { amount: '12.500001', payouts: 2, title: 'Taxi', paidAt: expect.stringMatching(/^20\d\d-/) },
    null,
  ]);
  await ask(app, holder, id);
  // Whoever approves sees the same.
  const { payout } = await approvalView(app, (await payoutOf(sql, id)).approval_code);
  expect(payout.lines.map((l) => l.lately)).toEqual(lines.map((l) => l.lately));
});

it('a withdrawn payout: its words are free once nobody can pay it any more, and until then it can be taken up again', async () => {
  const people = [line(1, '900')];
  const first = await make('January 2027', people);
  const { call } = await approvedAgain(app, holder, first);
  await withdraw(app, holder, first);
  const second = await make('January 2027', people);
  await expect(ask(app, holder, second, 'January 2027')).rejects.toThrow(
    '"January 2027" was withdrawn, and until its approval has ended somebody who saved it could still pay it.',
  );

  // Taken up again it is the same payout, so only one of its lists can ever be paid, whatever was signed before.
  await takeUp(app, holder, first);
  await takeUp(app, holder, first);
  expect(await payoutOf(sql, first)).toMatchObject({ state: 'draft', version: 2, withdrawn_at: null });
  await ask(app, holder, first);
  chain.stranger(call, 'paid');
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await readChain(app);
  expect(await payoutOf(sql, first)).toMatchObject({ state: 'paid', final: true });
  await expect(takeUp(app, holder, first)).rejects.toEqual(expect.objectContaining({ code: 'payout_desk.not_possible_now' }));
  await expect(ask(app, holder, second, 'January 2027')).rejects.toThrow('"January 2027" was already for "January 2027".');
});

// Catches: a list of hundreds that has to be typed in again because a second person didn't approve in time.
it('one whose approval ran out goes on with the same list, as the same payout, and only with a new approval', async () => {
  const first = await make('January 2027', [line(1, '900')]);
  const { call } = await approvedAgain(app, holder, first);
  await expect(takeUp(app, holder, first)).rejects.toEqual(expect.objectContaining({ code: 'payout_desk.not_possible_now' }));
  chain.time(700);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await readChain(app);
  expect(await payoutOf(sql, first)).toMatchObject({ state: 'expired', version: 1 });
  await takeUp(app, holder, first);
  await takeUp(app, holder, first);
  expect(await payoutOf(sql, first)).toMatchObject({ state: 'draft', version: 2 });
  await ask(app, holder, first);
  // What was signed the first time pays nobody any more.
  chain.stranger(call, 'paid');
  await readChain(app);
  expect(await payoutOf(sql, first)).toMatchObject({ state: 'awaiting_approval', version: 2 });
  expect(chain.payments()).toEqual([]);
});

it('a withdrawn payout whose approval has ended unused: the same words are free, and it stays over', async () => {
  const first = await make('January 2027', [line(1, '900')]);
  await approvedAgain(app, holder, first);
  await withdraw(app, holder, first);
  const second = await make('January 2027', [line(1, '900')]);
  // Its time is over, and no final block has shown yet that nobody used it.
  chain.time(700);
  await readChain(app);
  await expect(ask(app, holder, second, 'January 2027')).rejects.toEqual(refusedAgain);
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await readChain(app);
  expect((await payoutOf(sql, first)).state).toBe('closed');
  await expect(takeUp(app, holder, first)).rejects.toThrow('This payout is over for good. Make a new one.');
  const { warnings, version } = await versionOf(sql, second, 1);
  await expect(requestApproval(app, { holder, id: second, input: { version, acceptWarnings: warnings } })).rejects.toEqual(
    expect.objectContaining({ code: 'payout_desk.warnings_not_accepted' }),
  );
  await ask(app, holder, second);
  // One that nobody was ever asked to approve frees them at once.
  const draft = await make('March 2027', [line(4, '1')]);
  await withdraw(app, holder, draft);
  expect(await earlierOf(await make('March 2027', [line(4, '1')]))).toEqual([]);
});
