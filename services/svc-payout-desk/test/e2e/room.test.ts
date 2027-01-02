import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { payCall, type PayoutTerms } from '../../src/chain/desk.js';
import type { ReceivedFromDesk, RoomPayout } from '@intafaced/payout-desk-contract';
import { Promises } from '../../src/room/promises.js';
import { localAccount } from '../support/local-chain.js';
import { AppTown, type Someone } from '../support/town.js';
import { usdc } from '../support/world.js';

/**
 * THE DESK INSIDE THE APP: whose it is, and that nobody else opens it, sees it, signs in it or learns from a no that it is there. The real server and a real
 * Postgres, on a network in memory, with the app's own services played by `AppTown`.
 */
let town: AppTown;
beforeAll(async () => void (town = await AppTown.open()));
afterAll(() => town?.close());

const people = (count: number) => town.world.people(count);
let made = 0;
/** Two people nobody has met before: one opens a desk, the other approves for it. */
async function firm(holds = 50_000): Promise<{ owner: Someone; second: Someone }> {
  const n = ++made;
  return { owner: await town.person(`owner-${n}`, holds), second: await town.person(`second-${n}`) };
}
async function opened(holds?: number): Promise<{ owner: Someone; second: Someone }> {
  const both = await firm(holds);
  const { approver } = await both.owner.opens(both.second.handle);
  await both.second.joins(approver!.code);
  return both;
}
const asked = async (owner: Someone, count = 2): Promise<RoomPayout> => owner.asks(await owner.makes(people(count)));
/** How often the owner was asked to keep dollars for a payout, by the number of each question. */
const keysFor = (id: string) => town.takes.flatMap(({ takes }) => takes.map(({ key }) => key)).filter((key) => key.includes(id));
const sum = (lines: readonly { amount: string }[]) => lines.reduce((all, { amount }) => all + usdc(amount), 0n);

it('an account has one desk, however often and from wherever it is opened', async () => {
  const owner = await town.person('twice');
  const all = await Promise.all([1, 2, 3, 4].map((n) => owner.opens(null, `Firm ${n}`)));
  expect(new Set(all.map(({ name }) => name)).size).toBe(1);
  expect((await owner.room()).desk).toEqual(all[0]);
  expect(all[0]!.wallet).toBe(owner.wallet.address);
  const [{ n }] = await town.world.sql<[{ n: number }]>`SELECT count(*)::int AS n FROM room_desks WHERE account_id = ${owner.id}`;
  expect(n).toBe(1);
});

it('nobody gets in without being signed in, by a header of their own, or with a key of the other desk', async () => {
  const tries: Record<string, string>[] = [{}, { authorization: 'Bearer pd_anything' }, { 'x-intafaced-principal': 'eyJ1c2VySWQiOiJ4In0' }];
  for (const headers of tries)
    for (const path of ['/v1/room', `/v1/room/payouts/${randomUUID()}`, '/v1/room/moved']) {
      const answer = await fetch(town.world.server.url + path, { headers });
      expect(answer.status, path).toBe(401);
    }
  // The calls and pages of the desk at its own address aren't there at all.
  for (const path of ['/v1/info', '/desk', '/v1/payouts', '/v1/firm'])
    expect((await fetch(town.world.server.url + path)).status, path).toBe(404);
});

it('naming somebody says nothing about whether they exist, and their link opens for them alone', async () => {
  const { owner, second } = await firm();
  const there = await owner.opens(second.handle);
  const other = await town.person('stranger');
  const notThere = await other.opens('nobody_has_this_name');
  const shape = ({ approver }: typeof there) => ({ ...approver, code: typeof approver?.code, handle: '' });
  expect(shape(notThere)).toEqual(shape(there));

  // Before the second person has said yes they see nothing of it, and nobody else ever does.
  expect(await second.room()).toMatchObject({ desk: null, approvesFor: [], payouts: [] });
  const link = `/join/${there.approver!.code}`;
  for (const one of [other, owner])
    for (const method of ['GET', 'POST'] as const) {
      const [theirs, wrong] = [
        await one.call(method, link, method === 'POST' ? {} : undefined),
        await one.call('GET', `/join/${'x'.repeat(there.approver!.code.length)}`),
      ];
      expect(theirs.status).toBe(404);
      expect(theirs.body).toEqual(wrong.body);
    }
  expect(await second.does('GET', link)).toEqual({ firm: 'North Studio', by: owner.handle, joined: false });
  await second.joins(there.approver!.code);
  expect((await second.room()).approvesFor).toEqual([{ firm: 'North Studio', by: owner.handle }]);
  expect((await owner.room()).desk?.approver).toMatchObject({ handle: second.handle, joined: true });
  // Whoever has joined can't be put aside: that would take the second signature away.
  const away = await owner.call('POST', '/desk/approver', { approver: null });
  expect([away.status, away.body.error?.code]).toEqual([409, 'payout_desk.approver_joined']);
});

it('a link ends when somebody else is named, and nobody approves for themselves', async () => {
  const { owner, second } = await firm();
  const { approver } = await owner.opens(second.handle);
  await owner.does('POST', '/desk/approver', { approver: 'somebody_else' });
  expect((await second.call('POST', `/join/${approver!.code}`, {})).status).toBe(404);
  for (const name of [owner.handle, `@${owner.handle.toUpperCase()}`]) {
    const own = await owner.call('POST', '/desk/approver', { approver: name });
    expect([own.status, own.body.error?.code]).toEqual([400, 'payout_desk.second_approver_not_allowed']);
  }
});

it('somebody else’s payout answers like one that isn’t there, whatever is asked of it', async () => {
  const { owner, second } = await opened();
  const other = await town.person('looks-around', 1_000);
  await other.opens(null, 'Another firm');
  const draft = await owner.makes(people(2));
  const body = { list: { version: 1, list: { lines: people(1) } }, ask: { version: 1, acceptWarnings: 0 } };
  const sign = { version: 1, signature: `0x${'11'.repeat(65)}` };
  const calls = (id: string) =>
    [
      ['GET', `/payouts/${id}`],
      ['POST', `/payouts/${id}/list`, body.list],
      ['POST', `/payouts/${id}/ask`, body.ask],
      ['POST', `/payouts/${id}/sign`, sign],
      ['POST', `/payouts/${id}/withdraw`, {}],
      ['POST', `/payouts/${id}/go-on`, {}],
    ] as const;
  const nowhere = calls(randomUUID());
  const same = async (one: Someone) => {
    for (const [i, [method, path, input]] of calls(draft.id).entries()) {
      const [answer, wrong] = [await one.call(method, path, input), await one.call(method, nowhere[i]![1], nowhere[i]![2])];
      expect(answer, path).toEqual(wrong);
      expect(answer.status, path).toBe(404);
    }
  };
  await same(other);
  // A list that nobody was asked to approve yet is its owner's alone.
  await same(second);
  await owner.asks(draft);
  await same(other);
  expect((await other.room()).payouts).toEqual([]);
  // From now on the second person sees it and signs it. Changing it stays the owner's.
  const shown = await second.payout(draft.id);
  expect(shown).toMatchObject({ role: 'approver', waitsForMe: true, people: 2, total: draft.total, firm: 'North Studio' });
  for (const [method, path, input] of calls(draft.id).filter(([, path]) => /(list|ask|withdraw|go-on)$/.test(path)))
    expect((await second.call(method, path, input)).status, path).toBe(404);
  expect((await owner.payout(draft.id)).state).toBe('awaiting_approval');
});

it('two people approve, ten are paid once, and each sees their own part and nobody else’s', async () => {
  const { owner, second } = await opened();
  const reads = await town.person('one-of-ten');
  const ten = people(10);
  ten[3] = { ...ten[3]!, address: reads.wallet.address };
  const id = randomUUID();
  // The answer got lost, and the app asks again under the same number.
  const [draft, again] = [await owner.makes(ten, id), await owner.makes(ten, id)];
  expect(again.id).toBe(draft.id);
  const payout = await owner.asks(draft);
  await owner.signs(payout);
  expect(await owner.payout(payout.id)).toMatchObject({ state: 'awaiting_approval', waitsForMe: false, toSign: null });
  await Promise.all([second.signs(payout), second.tries(payout).catch(() => undefined)]);
  const paid = await owner.until(payout.id, 'paid');
  expect(paid.result).toMatchObject({ paidPeople: 10, returnedPeople: 0 });
  const received = await town.world.received();
  for (const one of ten) expect(received.get(one.address.toLowerCase())).toEqual([usdc(one.amount)]);
  expect(await town.world.balance(owner.wallet.address)).toBe(usdc(50_000) - sum(ten));
  // All of it was one promise.
  expect(new Set(keysFor(payout.id))).toEqual(new Set([`payout:${payout.id}:1:1`]));
  expect(town.takes.find(({ takes }) => takes[0]!.key.includes(payout.id))).toMatchObject({
    userId: owner.id,
    wallet: owner.wallet.address.toLowerCase(),
    takes: [{ amount: paid.total, what: { kind: 'payout', title: 'January' } }],
  });

  const mine = await reads.does<{ received: ReceivedFromDesk[] }>('GET', '/moved');
  expect(mine.received).toEqual([expect.objectContaining({ firm: 'North Studio', title: 'January', amount: ten[3]!.amount })]);
  expect(mine.received[0]!.id).toContain(paid.transaction!);
  expect(JSON.stringify(mine)).not.toContain(paid.total!);
  expect((await reads.call('GET', `/payouts/${payout.id}`)).status).toBe(404);
  // Whoever paid finds it under their own payment, once. The second person paid nothing and got nothing.
  expect(await owner.does('GET', '/moved')).toEqual({
    received: [],
    paid: [{ id: payout.id, transaction: paid.transaction, title: 'January', people: 10, firm: 'North Studio', back: null }],
  });
  expect(await second.does('GET', '/moved')).toEqual({ received: [], paid: [] });
});

// Catches: a payout to the payer's own second wallet that reads as money that came back, because nobody hears how much did (#23792).
it('whoever paid hears how much of a payout nobody could take and came back', async () => {
  const { owner, second } = await opened();
  const list = people(3);
  const payout = await owner.asks(await owner.makes(list));
  await town.world.chain.block(list[1]!.address);
  await owner.signs(payout);
  await second.signs(payout);
  await owner.until(payout.id, 'paid');
  expect(await owner.does('GET', '/moved')).toMatchObject({ paid: [{ id: payout.id, people: 3, back: list[1]!.amount }] });
});

it('nobody signs for somebody else, and a signature that isn’t theirs asks for no dollars', async () => {
  const { owner, second } = await opened();
  const payout = await asked(owner);
  // The owner's own account with the second person's hand, and the other way round.
  for (const [who, by] of [
    [owner, second],
    [second, owner],
  ] as const) {
    const answer = await who.tries(payout, await who.signature(payout, by.wallet));
    expect([answer.status, answer.body.error?.code]).toEqual([400, 'payout_desk.signature_invalid']);
  }
  // Each of them hands in what the other one signed.
  const [first, last] = [await owner.signature(payout), await second.signature(payout)];
  for (const answer of [await owner.tries(payout, last), await second.tries(payout, first)])
    expect(answer.body.error?.code).toBe('payout_desk.signature_invalid');
  expect(keysFor(payout.id)).toEqual([]);
  expect((await owner.payout(payout.id)).approval?.approvers.map(({ approvedAt }) => approvedAt)).toEqual([null, null]);
});

it('no list is asked for while the second person has not opened their link', async () => {
  const { owner, second } = await firm();
  const { approver } = await owner.opens(second.handle);
  const draft = await owner.makes(people(1));
  const early = await owner.call('POST', `/payouts/${draft.id}/ask`, { version: 1, acceptWarnings: 0 });
  expect([early.status, early.body.error?.code]).toEqual([409, 'payout_desk.approver_waits']);
  await second.joins(approver!.code);
  expect((await owner.asks(draft)).state).toBe('awaiting_approval');
});

it('a frozen account can’t ask, sign or approve, and nothing is promised for it', async () => {
  const { owner, second } = await opened();
  const payout = await asked(owner);
  const [mine, theirs] = [await owner.signature(payout), await second.signature(payout)];
  for (const [who, signed] of [
    [owner, mine],
    [second, theirs],
  ] as const) {
    town.freeze(who, true);
    const no = await who.tries(payout, signed);
    expect([no.status, no.body.error?.code]).toEqual([403, 'payout_desk.frozen']);
    town.freeze(who, false);
  }
  expect(keysFor(payout.id)).toEqual([]);
  town.freeze(owner, true);
  const draft = await owner.makes(people(1));
  expect((await owner.call('POST', `/payouts/${draft.id}/ask`, { version: 1, acceptWarnings: 0 })).status).toBe(403);
  town.freeze(owner, false);
  // Nobody could say whether it is frozen: that is no yes.
  town.silent = true;
  const unknown = await owner.tries(payout, mine);
  town.silent = false;
  expect([unknown.status, unknown.body.error?.code]).toEqual([503, 'payout_desk.freeze_unknown']);
  expect(keysFor(payout.id)).toEqual([]);
});

it('what was signed before a freeze never goes by itself, not after it has ended either', async () => {
  // The owner froze after their signature, and it ended before the second person pressed.
  const one = await opened();
  const payout = await asked(one.owner);
  await one.owner.signs(payout);
  town.freeze(one.owner, true);
  town.freeze(one.owner, false);
  const late = await one.second.tries(payout);
  expect([late.status, late.body.error?.code]).toEqual([409, 'payout_desk.not_possible_now']);
  // The second person hears that it was cancelled, and not that somebody froze an account or that it needs them again.
  expect(late.body.error?.message).toBe('This payout was cancelled. Nothing was sent.');
  const theirs = await one.second.payout(payout.id);
  expect(theirs.stoppedBy).toBe('stopped');
  expect(JSON.stringify(theirs)).not.toMatch(/froz|freez/i);
  expect((await one.owner.payout(payout.id)).stoppedBy).toBe('frozen');
  // One that its owner simply took back looks the same to them, and answers in the same words.
  const other = await asked(one.owner);
  await one.owner.signs(other);
  const read = await one.second.signature(other);
  await one.owner.does('POST', `/payouts/${other.id}/withdraw`, {});
  const alike = await one.second.tries(other, read);
  expect([alike.status, alike.body]).toEqual([late.status, late.body]);
  const taken = await one.second.payout(other.id);
  expect([taken.stoppedBy, taken.state, taken.noteCode]).toEqual([theirs.stoppedBy, theirs.state, theirs.noteCode]);
  expect((await one.owner.payout(other.id)).stoppedBy).toBeNull();

  // Everybody has signed, it waits for somebody to say that its dollars are kept, and then the second person freezes their account.
  const { owner, second } = await opened();
  const held = await asked(owner);
  await owner.signs(held);
  town.noMoney = true;
  await second.signs(held);
  await town.world.until('it to wait', async () => (await owner.payout(held.id)).noteCode === 'payments_wait', { mine: false });
  town.freeze(second, true);
  town.noMoney = false;
  const stopped = await town.world.until(
    'it to be stopped',
    async () => {
      const now = await owner.payout(held.id);
      return now.stoppedBy !== null && now;
    },
    { mine: false },
  );
  expect(['withdrawn', 'closed']).toContain(stopped.state);
  expect(stopped.stoppedBy).toBe('stopped');
  expect(JSON.stringify(stopped)).not.toMatch(/froz|freez/i);
  expect((await second.payout(held.id)).stoppedBy).toBe('frozen');
  town.freeze(second, false);
  // The same list goes on only as a new version with two new signatures.
  const fresh = await owner.does<RoomPayout>('POST', `/payouts/${held.id}/go-on`, {});
  expect(fresh).toMatchObject({ version: 2, state: 'draft', stoppedBy: null, approval: null });
  const again = await owner.asks(fresh);
  await owner.signs(again);
  await town.world.caughtUp();
  expect(await town.world.balance(owner.wallet.address)).toBe(usdc(50_000));
  await second.signs(again);
  await owner.until(held.id, 'paid');
  expect(await town.world.balance(owner.wallet.address)).toBe(usdc(50_000) - usdc(again.total!));
});

it('while payments are stopped for everybody nobody signs one', async () => {
  const { owner } = await opened();
  const payout = await asked(owner);
  const signed = await owner.signature(payout);
  town.stopped = true;
  const no = await owner.tries(payout, signed).finally(() => (town.stopped = false));
  expect([no.status, no.body.error?.code]).toEqual([503, 'payout_desk.stopped']);
  expect(keysFor(payout.id)).toEqual([]);
});

it('too little money is said before the signature is kept, and the same payout goes once there is enough', async () => {
  const { owner, second } = await opened(1);
  const payout = await asked(owner);
  const no = await owner.tries(payout);
  expect([no.status, no.body.error?.code]).toEqual([409, 'payout_desk.not_enough']);
  expect((await owner.payout(payout.id)).approval?.approvers[0]).toMatchObject({ role: 'firm', approvedAt: null });
  await town.pay(owner.wallet, 1_000);
  await owner.signs(payout);
  await second.signs(payout);
  await owner.until(payout.id, 'paid');
  // A no is for good, so the second try asked under another number. Nothing was asked twice under two that could both go.
  expect([...new Set(keysFor(payout.id))]).toEqual([`payout:${payout.id}:1:1`, `payout:${payout.id}:1:2`]);
});

it('when the answer about the dollars gets lost, pressing again asks the same question, and it is paid once', async () => {
  const { owner, second } = await opened();
  const payout = await asked(owner);
  town.losesTakes = 1;
  const lost = await owner.tries(payout);
  expect([lost.status, lost.body.error?.code]).toEqual([503, 'payout_desk.money_unseen']);
  // It was asked, and it is this answer that got lost.
  expect([keysFor(payout.id), town.losesTakes]).toEqual([[`payout:${payout.id}:1:1`], 0]);
  await owner.signs(payout);
  await second.signs(payout);
  const paid = await owner.until(payout.id, 'paid');
  expect(new Set(keysFor(payout.id))).toEqual(new Set([`payout:${payout.id}:1:1`]));
  expect(await town.world.balance(owner.wallet.address)).toBe(usdc(50_000) - usdc(paid.total!));
});

// Catches: an amount that the page shows in whole cents and that leaves with parts of one, by any way in.
it('no way in takes parts of a cent, and a list that was stored with them is not asked for', async () => {
  const { owner } = await opened();
  const [one, two] = people(2);
  const fine = { lines: [one, { ...two!, amount: '0.001' }] };
  const csv = { csv: `address,amount\n${one!.address},1.11\n${two!.address},0.001` };
  const wrong = { level: 'error', code: 'amount_too_fine' };
  for (const [list, line] of [
    [fine, 2],
    [csv, 3],
  ] as const) {
    const made = await owner.does<RoomPayout>('POST', '/payouts', { id: randomUUID(), title: 'Fine', list });
    expect(made).toMatchObject({ errors: 1, total: null, problems: [{ ...wrong, line }] });
    const draft = await owner.makes(people(2));
    expect(await owner.does('POST', `/payouts/${draft.id}/list`, { version: 1, list })).toMatchObject({
      errors: 1,
      total: null,
      problems: [{ ...wrong, line }],
    });
  }
  // As a desk stored it before this rule.
  const old = await owner.makes(people(2));
  await town.world.sql`UPDATE payout_lines SET amount_text = '0.001', amount = '0.001' WHERE payout_id = ${old.id} AND idx = 1`;
  const no = await owner.call('POST', `/payouts/${old.id}/ask`, { version: 1, acceptWarnings: 0 });
  expect([no.status, no.body.error?.code]).toEqual([409, 'payout_desk.list_has_errors']);
  expect(await owner.payout(old.id)).toMatchObject({ state: 'draft', errors: 1, problems: [wrong], lines: [{}, { amount: '0.001' }] });
});

// Catches: "Line 3 pays the same address" about the second of two lines, because the app had put a heading over them.
it('a heading that the app added is no line of the person, and one of their own is', async () => {
  const { owner } = await opened();
  const { address } = people(1)[0]!;
  const rows = `${address},5\n${address},6`;
  const lineIn = async (list: object): Promise<unknown> =>
    (await owner.does<RoomPayout>('POST', '/payouts', { id: randomUUID(), title: 'Twice', list })).problems.find(
      ({ code }) => code === 'address_twice',
    );
  expect(await lineIn({ csv: rows, heading: 'address,amount' })).toMatchObject({ line: 2, message: 'Line 1 pays the same address.' });
  expect(await lineIn({ csv: `address,amount\n${rows}` })).toMatchObject({ line: 3, message: 'Line 2 pays the same address.' });
  const both = await owner.call('POST', '/payouts', {
    id: randomUUID(),
    title: 'x',
    list: { lines: people(1), heading: 'address,amount' },
  });
  expect(both.status).toBe(400);
});

// Catches: a list that was cancelled before anybody approved it, and that still warns "not paid yet and still can be".
it('a list that was cancelled unsigned warns about nobody, and one that its owner signed still does', async () => {
  const { owner } = await opened();
  const list = people(2).map(({ name, address, amount }) => ({ name, address, amount }));
  const warns = async (): Promise<string[]> => (await owner.makes(list)).problems.map(({ code }) => code);
  const first = await owner.asks(await owner.makes(list));
  expect(await warns()).toContain('in_open_payout');
  await owner.does('POST', `/payouts/${first.id}/withdraw`, {});
  expect(await warns()).toEqual([]);
  const signed = await owner.asks(await owner.makes(list));
  await owner.signs(signed);
  await owner.does('POST', `/payouts/${signed.id}/withdraw`, {});
  expect(await warns()).toContain('in_open_payout');
  // Their signature came here and nobody heard whether its dollars were kept. That is no "never signed".
  const other = people(2).map(({ name, address, amount }) => ({ name, address, amount }));
  const lost = await owner.asks(await owner.makes(other));
  town.losesTakes = 1;
  expect((await owner.tries(lost)).status).toBe(503);
  await owner.does('POST', `/payouts/${lost.id}/withdraw`, {});
  expect((await owner.makes(other)).problems.map(({ code }) => code)).toContain('in_open_payout');
});

// Catches: a payout that counts as kept after the limit has refused it, one that doesn't after a lost answer, and a second person who learns of either.
it('what the limit for 24 hours refused is not counted, and what may be kept is, for its owner alone', async () => {
  const { owner, second } = await opened();
  await town.money.payer(owner.id).day('5');
  const elsewhere = { userId: owner.id, asset: 'USDC' as const, key: `card:${owner.id}`, amount: '4' };
  await town.money.spending().take({ ...elsewhere, counts: 'day', happened: false });
  const payout = await asked(owner);
  expect(payout).toMatchObject({ waitsForMe: true, counted: false });
  const no = await owner.tries(payout);
  expect([no.status, no.body.error?.code]).toEqual([409, 'payout_desk.over_day']);
  expect(await owner.payout(payout.id)).toMatchObject({ state: 'awaiting_approval', waitsForMe: true, counted: false });
  await town.money.spending().back(elsewhere);
  // An answer that got lost is no refusal: its dollars may be kept.
  town.losesTakes = 1;
  expect((await owner.tries(payout)).body.error?.code).toBe('payout_desk.money_unseen');
  expect(await owner.payout(payout.id)).toMatchObject({ waitsForMe: true, counted: true });
  expect((await owner.room()).payouts).toMatchObject([{ id: payout.id, counted: true }]);
  expect(await second.payout(payout.id)).toMatchObject({ waitsForMe: true, counted: false });
  await owner.signs(payout);
  expect(await owner.payout(payout.id)).toMatchObject({ waitsForMe: false, counted: true });
  expect((await second.payout(payout.id)).counted).toBe(false);
});

const paying = (amount: string) => [{ ...people(1)[0]!, amount }];
// Catches: dollars that stay promised for a day after a cancel, and dollars given back while what was signed for them could still come.
it('a cancelled payout gives its dollars back once the network will never take it, and not before', async () => {
  const { owner, second } = await opened(100);
  const first = await owner.asks(await owner.makes(paying('60')));
  await owner.signs(first);
  const cancelled = await owner.cancels(first);
  expect(cancelled.held).toMatchObject([{ version: 1, amount: '60', stopping: false }]);
  // What it is kept until is the end of what was signed.
  expect(cancelled.held[0]!.until).toBe(
    (
      await town.world.sql<{ at: string }[]>`
    SELECT to_char(to_timestamp(valid_before) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.000"Z"') AS at FROM payout_versions WHERE payout_id = ${first.id}`
    )[0]!.at,
  );
  expect((await second.payout(first.id)).held).toEqual([]);
  const next = await owner.asks(await owner.makes(paying('70')));
  const early = await owner.tries(next);
  expect([early.status, early.body.error?.code]).toEqual([409, 'payout_desk.not_enough']);

  // The answer got lost, and the app hands it in again.
  const signed = await owner.stop(cancelled);
  await town.world.chain.client.setAutomine(false);
  for (const _ of [1, 2]) expect((await owner.call('POST', `/payouts/${first.id}/stop`, signed)).status).toBe(200);
  // While no block has it, the dollars stay kept, and the page says so.
  await town.world.until(
    'it to be handed in',
    async () => (await town.world.sql`SELECT 1 FROM room_stops WHERE tried_at IS NOT NULL`).length > 0,
    { mine: false },
  );
  expect((await owner.payout(first.id)).held).toMatchObject([{ amount: '60', stopping: true, toStop: null }]);
  expect((await owner.tries(next)).body.error?.code).toBe('payout_desk.not_enough');
  await town.world.chain.client.setAutomine(true);
  const free = await owner.untilFree(first.id);
  expect(free.state).toBe('withdrawn');
  expect(await town.world.balance(owner.wallet.address)).toBe(usdc(100));
  await owner.signs(next);
  await second.signs(next);
  await owner.until(next.id, 'paid');
  expect(await town.world.balance(owner.wallet.address)).toBe(usdc(30));
  // The list that was stopped warns about nobody any more, and it goes on as a new version alone.
  expect(
    (await owner.makes([{ ...first.lines[0]!, name: null, reference: null }].map(({ address, amount }) => ({ address, amount })))).problems,
  ).toEqual([]);
});

// Catches: a yes that is still on its way when the payout is cancelled, and that takes the dollars with nobody knowing of it.
it('when a yes and a cancel come together, no dollar stays kept that the page doesn’t name', async () => {
  const { owner, second } = await opened(1_000);
  const ended: string[] = [];
  for (let i = 0; i < 6; i++) {
    const payout = await owner.asks(await owner.makes(paying('60')));
    const signed = await owner.signature(payout);
    const [yes] = await Promise.all([owner.tries(payout, signed), owner.cancels(payout)]);
    expect([200, 409]).toContain(yes.status);
    const now = await owner.payout(payout.id);
    expect(now.state).toMatch(/withdrawn|closed/);
    expect(now.held.length, `round ${i}`).toBe(keysFor(payout.id).length > 0 ? 1 : 0);
    if (now.held.length === 0) continue;
    await owner.stops(now);
    ended.push(payout.id);
  }
  // Nobody heard whether its dollars were kept. They may be, so the page says so.
  const lost = await owner.asks(await owner.makes(paying('60')));
  town.losesTakes = 1;
  expect((await owner.tries(lost)).status).toBe(503);
  const unheard = await owner.cancels(lost);
  expect(unheard.held).toMatchObject([{ amount: '60', stopping: false }]);
  await owner.stops(unheard);
  for (const id of [...ended, lost.id]) await owner.untilFree(id);
  // The cancel stands already when the yes, which was found good before it, comes to ask for the dollars.
  const late = await owner.asks(await owner.makes(paying('60')));
  await owner.cancels(late);
  const door = town.money.door('payouts');
  const promises = new Promises({
    sql: town.world.sql as never,
    door,
    contract: `0x${'de'.repeat(20)}`,
    log: { info: () => undefined, warn: () => undefined },
  });
  promises.told = true;
  await expect(promises.take(late.id, 1)).rejects.toMatchObject({ code: 'payout_desk.not_possible_now' });
  expect((await owner.payout(late.id)).held).toEqual([]);
  // All of it is free again: one payout takes everything there is.
  const all = await owner.asks(await owner.makes(paying('1000')));
  await owner.signs(all);
  await second.signs(all);
  await owner.until(all.id, 'paid');
  expect(await town.world.balance(owner.wallet.address)).toBe(0n);
});

// Catches: somebody else who stops a payout, one that is stopped while it still goes on, and dollars that a freeze keeps for a day.
it('only its owner stops it, only once it is cancelled, and also while their account is frozen', async () => {
  const { owner, second } = await opened();
  const payout = await asked(owner);
  await owner.signs(payout);
  expect((await owner.payout(payout.id)).held).toEqual([]);
  const fake = { version: 1, signature: `0x${'11'.repeat(65)}` };
  const early = await owner.call('POST', `/payouts/${payout.id}/stop`, fake);
  expect([early.status, early.body.error?.code]).toEqual([409, 'payout_desk.not_possible_now']);
  town.freeze(owner, true);
  await second.tries(payout);
  const stopped = await owner.payout(payout.id);
  expect(stopped).toMatchObject({ stoppedBy: 'frozen', held: [{ version: 1, amount: payout.total, stopping: false }] });
  const other = await owner.call('POST', `/payouts/${payout.id}/stop`, await owner.stop(stopped, second.wallet));
  expect([other.status, other.body.error?.code]).toEqual([400, 'payout_desk.signature_invalid']);
  const good = await owner.stop(stopped);
  const theirs = await second.call('POST', `/payouts/${payout.id}/stop`, good);
  const nowhere = await second.call('POST', `/payouts/${randomUUID()}/stop`, good);
  expect([theirs.status, theirs.body]).toEqual([404, nowhere.body]);
  expect((await owner.payout(payout.id)).held).toMatchObject([{ stopping: false }]);
  await owner.stops(stopped);
  await owner.untilFree(payout.id);
  town.freeze(owner, false);
});

// Catches: "cancelled, and nothing is kept" about a payout that was paid after all.
it('one that is paid although it was cancelled is never called cancelled with nothing kept', async () => {
  const { owner, second } = await opened();
  const payout = await asked(owner, 1);
  const [first, last] = [await owner.signature(payout), await second.signature(payout)];
  await owner.signs(payout);
  const { chain, sql } = town.world;
  const [row] = await sql<{ id: string; ends: bigint }[]>`
    SELECT p.chain_payout_id AS id, v.valid_before AS ends FROM payouts p JOIN payout_versions v ON v.payout_id = p.id WHERE p.id = ${payout.id}`;
  await owner.cancels(payout);
  // Somebody else has both signatures and hands them in.
  const terms: PayoutTerms = {
    contract: chain.contract,
    firm: owner.wallet.address,
    chainPayoutId: row!.id as `0x${string}`,
    secondApprover: second.wallet.address,
    validBefore: row!.ends,
  };
  const lines = payout.lines.map(({ address, amount }) => ({ address: address as `0x${string}`, units: usdc(amount) }));
  const data = payCall(terms, { lines, firmSignature: first.signature, secondSignature: last.signature });
  await chain.client.sendTransaction({ account: localAccount(5), to: chain.contract, data } as never);
  const said: string[] = [];
  for (const end = Date.now() + 30_000; Date.now() < end && said.at(-1) !== 'paid 0';) {
    const now = await owner.payout(payout.id);
    said.push(`${now.state} ${now.held.length}`);
  }
  expect(new Set(said)).toContain('withdrawn 1');
  expect([...new Set(said)].filter((one) => !['withdrawn 1', 'seen 0', 'paid 0'].includes(one))).toEqual([]);
  expect(said.at(-1)).toBe('paid 0');
});
