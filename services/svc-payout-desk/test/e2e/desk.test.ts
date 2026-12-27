import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { getAddress } from 'viem';
import type { Delivery, KeyInfo, Line, Payout, Retry } from '@intafaced/payout-desk-contract';
import { localAccount } from '../support/local-chain.js';
import { codeOf, ServerProcess, usdc, World } from '../support/world.js';

/** The rules around the money: the same thing twice, limits, time, and who may do what. */
let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
// Most tests here share one server. One that failed in the middle must not leave its own to the others.
afterEach(async ({ task }) => {
  if (task.result?.state !== 'fail') return;
  await w.tidy();
  await w.start();
});
afterAll(() => w?.stop());
const refusal = async (reply: ReturnType<World['call']>) => {
  const { status, body } = await reply;
  return `${status} ${body.error?.code.replace('payout_desk.', '')}`;
};

describe('the same thing twice', () => {
  it('the same request gives the same payout, ten times at once as well; another list under its key is refused', async () => {
    const firm = await w.newFirm();
    const people = w.people(20);
    const made = await Promise.all(Array.from({ length: 10 }, () => w.create(firm, people, 'one')));
    expect(new Set(made.map((m) => m.id)).size).toBe(1);
    const other = { key: firm.key, idempotencyKey: 'one', body: { title: 'December', list: { lines: w.people(1) } } };
    expect(await refusal(w.call('POST', '/v1/payouts', other))).toBe('409 idempotency_key_reused');
    expect(await refusal(w.call('POST', '/v1/payouts', { ...other, idempotencyKey: undefined }))).toBe('400 idempotency_key_missing');
  });

  it('the same file uploaded again: its references are refused while the first is under way and after it is paid', async () => {
    const firm = await w.newFirm();
    const people = w.people(3);
    const first = await w.asked(firm, people);
    const second = await w.create(firm, people);
    expect(second.problems.filter((p) => p.code === 'reference_already_used').length).toBe(3);
    await w.approveAll(firm, first);
    await w.untilState(firm, first.id, 'paid');
    const third = await w.create(firm, people);
    expect(third.problems.filter((p) => p.code === 'reference_already_used').length).toBe(3);
    // The same reference at another firm is another payment.
    expect((await w.create(await w.newFirm(), people)).errors).toBe(0);
  });

  it('the same file without references: a warning that a person has to accept, by its number', async () => {
    const firm = await w.newFirm();
    const people = w.people(2).map(({ address, amount }) => ({ address, amount }));
    const first = await w.asked(firm, people);
    await w.approveAll(firm, first);
    await w.untilState(firm, first.id, 'paid');
    const second = await w.create(firm, people);
    expect(second.problems.map((p) => p.code)).toEqual(['same_list_as_before', 'paid_before', 'paid_before']);
    expect(second.lines.every((l) => !l.newAddress)).toBe(true);
    const ask = (acceptWarnings: number, payAgainFor?: string) =>
      w.call('POST', `/v1/payouts/${second.id}/request`, { key: firm.key, body: { version: 1, acceptWarnings, payAgainFor } });
    expect(await refusal(ask(0))).toBe('409 warnings_not_accepted');
    // To accept them is not enough to pay the same people once more: the firm says what the new payment is for.
    expect(await refusal(ask(3))).toBe('409 pays_again');
    expect((await ask(3, 'January 2027')).status).toBe(200);
  });

  it('a list that is changed and changed back within one block is a new thing to sign, and is paid once', async () => {
    const firm = await w.newFirm();
    const people = w.people(2);
    const change = async (payout: Payout, lines: unknown) =>
      w.request(
        firm,
        await w.ok<Payout>('POST', `/v1/payouts/${payout.id}/list`, { key: firm.key, body: { version: payout.version, list: { lines } } }),
      );
    const first = await w.asked(firm, people);
    const last = await change(await change(first, w.people(1)), people);
    expect(last.version).toBe(3);
    expect(last.approval!.authorization).not.toBe(first.approval!.authorization);
    await w.approveAll(firm, last);
    await w.untilState(firm, last.id, 'paid');
    expect((await w.takenFrom(firm)).length).toBe(1);
  });

  it('two drafts with one reference, asked for at the same moment: one of them gets it', async () => {
    const firm = await w.newFirm();
    const people = w.people(2);
    const drafts = await Promise.all([w.create(firm, people), w.create(firm, [people[0]!])]);
    const replies = await Promise.all(
      drafts.map((d) => w.call('POST', `/v1/payouts/${d.id}/request`, { key: firm.key, body: { version: 1, acceptWarnings: 0 } })),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});

describe('time', () => {
  it('nobody approves: it expires by the chain, the references are free, and asking again works', async () => {
    const main = w.server;
    const short = await w.start({ env: { PAYOUT_DESK_APPROVAL_SECONDS: '600' } });
    const firm = await w.newFirm();
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    const late = await w.approvalBody(asked, firm.signers[0]!);
    await w.chain.client.increaseTime({ seconds: 601 });
    const expired = await w.untilState(firm, asked.id, 'expired');
    expect(expired).toMatchObject({ outcome: 'open', lines: [{ state: 'not_paid' }, { state: 'not_paid' }] });
    const path = `/v1/approvals/${codeOf(asked.approveUrl!)}`;
    expect(await refusal(w.call('POST', path, { body: late }))).toBe('409 not_possible_now');
    expect((await w.create(firm, people)).errors).toBe(0);
    const again = await w.request(firm, expired);
    expect(again).toMatchObject({ version: 2, state: 'awaiting_approval' });
    await w.approveAll(firm, again);
    await w.untilState(firm, asked.id, 'paid');
    expect((await w.takenFrom(firm)).length).toBe(1);
    await w.kill(short);
    w.server = main;
  });

  it('withdrawn after signing: never sent, its references stay taken until the signature is dead, then it is closed', async () => {
    const main = w.server;
    const quiet = await w.start({ relayer: false, env: { PAYOUT_DESK_APPROVAL_SECONDS: '600' } });
    await w.kill(main);
    const firm = await w.newFirm();
    const people = w.people(2);
    const asked = await w.asked(firm, people);
    await w.approveAll(firm, asked);
    const gone = await w.ok<Payout>('POST', `/v1/payouts/${asked.id}/withdraw`, { key: firm.key });
    expect(gone).toMatchObject({ state: 'withdrawn', outcome: 'open' });
    expect((await w.create(firm, people)).errors).toBe(2);
    await w.kill(quiet);
    await w.start({ env: { PAYOUT_DESK_APPROVAL_SECONDS: '600' } });
    await w.chain.client.mine({ blocks: 10 });
    // Somebody who approved after that is paid, so the relayer has been past the withdrawn one.
    const other = await w.newFirm();
    const later = await w.asked(other, w.people(1));
    await w.approveAll(other, later);
    await w.untilState(other, later.id, 'paid');
    expect(await w.takenFrom(firm)).toEqual([]);
    await w.chain.client.increaseTime({ seconds: 601 });
    expect(await w.untilState(firm, asked.id, 'closed')).toMatchObject({ outcome: 'never' });
    await w.until('told', async () => w.events(firm, 'payout.closed')[0]);
    expect((await w.create(firm, people)).errors).toBe(0);
    await w.kill();
    await w.start();
  });

  it('a draft that nobody could sign is over at once', async () => {
    const firm = await w.newFirm();
    const draft = await w.create(firm, w.people(1));
    expect(await w.ok('POST', `/v1/payouts/${draft.id}/withdraw`, { key: firm.key })).toMatchObject({ state: 'closed', outcome: 'never' });
  });
});

describe('limits', () => {
  it("the firm's own limits, and nobody can loosen ours", async () => {
    const firm = await w.newFirm();
    const person = w.people(1)[0]!;
    const amount = (n: string) => [{ ...person, amount: n }];
    expect((await w.create(firm, amount('10000.000001'))).problems).toMatchObject([{ code: 'over_limit_per_person' }]);
    expect((await w.settings(firm, { maxPerPerson: '50' })).status).toBe(200);
    expect((await w.create(firm, amount('50.000001'))).problems).toMatchObject([{ code: 'over_limit_per_person' }]);
    expect((await w.create(firm, amount('50'))).errors).toBe(0);
    await w.settings(firm, { maxPerPerson: '999999' });
    expect((await w.create(firm, amount('10001'))).errors).toBe(1);
  });

  it('one firm with a day limit used up, and one that never has money, do not hold up the others', async () => {
    const main = w.server;
    const tight = await w.start({ env: { PAYOUT_DESK_RELAY_MAX_ETH_PER_FIRM_PER_DAY: '0.0009' } });
    await w.kill(main);
    const [greedy, poor, good] = [await w.newFirm(), await w.newFirm('one', 0n), await w.newFirm()];
    const stuck = [];
    for (let i = 0; i < 12; i++) {
      const asked = await w.asked(poor, w.people(1));
      await w.approveAll(poor, asked);
      stuck.push(asked);
    }
    await w.until('the limit', async () => {
      const asked = await w.asked(greedy, w.people(1));
      await w.approveAll(greedy, asked);
      const became = await w.until('it to be sent or refused', async () => {
        const payout = await w.payout(greedy, asked.id);
        return (['sending', 'seen', 'paid'].includes(payout.state) || payout.note?.includes('for this firm today')) && payout;
      });
      return became.note?.includes('for this firm today');
    });
    const asked = await w.asked(good, w.people(2));
    await w.approveAll(good, asked);
    // The other two wait for as long as this server runs, so whoever had to wait for them would never be paid.
    await w.untilState(good, asked.id, 'paid');
    expect((await w.payout(poor, stuck[0]!.id)).note).toContain('does not hold enough');
    await w.kill(tight);

    // A limit that nothing fits under: the firm sends its approved payout itself.
    await w.start({ env: { PAYOUT_DESK_RELAY_MAX_ETH_PER_FIRM_PER_DAY: '0.000000001' } });
    const limited = await w.asked(greedy, w.people(1));
    await w.approveAll(greedy, limited);
    await w.until('the reason', async () => (await w.payout(greedy, limited.id)).note?.includes('for this firm today'));
    const call = await w.ok('GET', `/v1/payouts/${limited.id}/transaction`, { key: greedy.key });
    await w.chain.client.sendTransaction({ account: localAccount(4), to: call.to, data: call.data });
    await w.untilState(greedy, limited.id, 'paid');
    await w.kill();
    await w.start();
  });
});

describe('who may do what', () => {
  it('a firm sees and changes only its own payouts', async () => {
    const [mine, theirs] = [await w.newFirm(), await w.newFirm()];
    const payout = await w.create(mine, w.people(1));
    const { key } = theirs;
    const id = `/v1/payouts/${payout.id}`;
    expect(await refusal(w.call('GET', id, { key }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('GET', `${id}/statement`, { key }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('GET', `${id}/transaction`, { key }))).toBe('404 payout_not_found');
    const list = { lines: w.people(1) };
    expect(await refusal(w.call('POST', `${id}/list`, { key, body: { version: 1, list } }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('POST', `${id}/request`, { key, body: { version: 1, acceptWarnings: 0 } }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('POST', `${id}/withdraw`, { key }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('GET', id))).toBe('401 key_invalid');
    expect((await w.ok('GET', '/v1/payouts', { key })).payouts).toEqual([]);
    const receipt = codeOf((await w.request(mine, payout)).lines[0]!.receiptUrl!);
    expect(await refusal(w.call('GET', `/v1/receipts/${receipt}x`))).toBe('404 receipt_not_found');
  });

  it('a key that may only prepare adds payouts and sees those, and nothing else', async () => {
    const firm = await w.newFirm();
    const { apiKey: key } = await w.ok('POST', '/v1/keys', { key: firm.key, body: { scope: 'prepare', revokeOthers: false } });
    const own = await w.create({ ...firm, key }, w.people(1));
    const other = await w.create(firm, w.people(1));
    expect((await w.ok('GET', '/v1/payouts', { key })).payouts.map((p: Payout) => p.id)).toEqual([own.id]);
    expect(await refusal(w.call('GET', `/v1/payouts/${other.id}`, { key }))).toBe('404 payout_not_found');
    const ask = { key, body: { version: 1, acceptWarnings: 0 } };
    expect(await refusal(w.call('POST', `/v1/payouts/${own.id}/request`, ask))).toBe('403 key_may_only_prepare');
    expect(await refusal(w.call('POST', '/v1/keys', { key, body: { scope: 'full', revokeOthers: false } }))).toBe(
      '403 key_may_only_prepare',
    );
    // Neither can a full key: whoever stole one cannot make it last. And every key has an end.
    const full = await w.ok('POST', '/v1/keys', { key: firm.key, body: { scope: 'full', revokeOthers: false, days: 10 } });
    expect(Math.round((Date.parse(full.expiresAt) - Date.now()) / 86_400_000)).toBe(10);
    // Each key hears about itself, and about no other.
    const asked = await w.ok('GET', '/v1/firm', { key: full.apiKey });
    expect(asked).toMatchObject({ id: firm.id, key: { scope: 'full', expiresAt: full.expiresAt } });
    expect(Object.keys(asked.key)).toEqual(['scope', 'expiresAt']);
    expect((await w.ok('GET', '/v1/firm', { key })).key.scope).toBe('prepare');
    expect((await w.ok('GET', '/v1/firm', { key: firm.key })).key.scope).toBe('session');
    const more = { key: full.apiKey, body: { scope: 'full', revokeOthers: false } };
    expect(await refusal(w.call('POST', '/v1/keys', more))).toBe('403 key_needs_wallet');
    await w.sql`UPDATE firm_keys SET expires_at = now() WHERE scope = 'full' AND firm_id = ${firm.id}`;
    expect(await refusal(w.call('GET', '/v1/firm', { key: full.apiKey }))).toBe('401 key_invalid');
    await w.ok('POST', '/v1/keys', { key: firm.key, body: { scope: 'full', revokeOthers: true } });
    expect(await refusal(w.call('GET', '/v1/payouts', { key }))).toBe('401 key_invalid');
  });

  it('one key is shut or one webhook removed, with the wallet; a stolen key can only shut itself and silences nobody', async () => {
    const [firm, stranger] = [await w.newFirm(), await w.newFirm()];
    const newKey = async (scope: string) =>
      (await w.ok('POST', '/v1/keys', { key: firm.key, body: { scope, revokeOthers: false } })).apiKey as string;
    const [stolen, server, adds] = [await newKey('full'), await newKey('full'), await newKey('prepare')];
    const works = async (key: string) => (await w.call('GET', '/v1/firm', { key })).status === 200;
    const { keys } = await w.ok<{ keys: KeyInfo[] }>('GET', '/v1/keys', { key: firm.key });
    const of = (key: string) => keys.find((k) => k.ending === key.slice(-4))!;
    expect(keys.map((k) => k.scope).sort()).toEqual(['full', 'full', 'prepare', 'session']);
    expect([of(firm.key).own, of(server).own]).toEqual([true, false]);
    // What is listed is not a key, and says no more of one than its end.
    for (const key of [stolen, server, adds, firm.key]) expect(JSON.stringify(keys)).not.toContain(key.slice(-6));

    const [hook] = (await w.ok<{ webhooks: Array<{ id: string; url: string; madeBy: string }> }>('GET', '/v1/webhooks', { key: stolen }))
      .webhooks;
    expect(hook).toMatchObject({ url: firm.hook, madeBy: getAddress(firm.wallet) });
    const shut = (key: string, id: string) => w.call('POST', `/v1/keys/${id}/shut`, { key });
    const remove = (key: string, id = hook!.id) => w.call('POST', `/v1/webhooks/${id}/remove`, { key });
    // Everything a thief would like to do, with a full key.
    expect(await refusal(w.call('GET', '/v1/keys', { key: stolen }))).toBe('403 key_needs_wallet');
    for (const key of [firm.key, server, adds]) expect(await refusal(shut(stolen, of(key).id))).toBe('403 key_needs_wallet');
    expect(await refusal(w.call('POST', '/v1/keys', { key: stolen, body: { scope: 'full', revokeOthers: true } }))).toBe(
      '403 key_needs_wallet',
    );
    expect(await refusal(remove(stolen))).toBe('403 key_needs_wallet');
    expect(await refusal(remove(adds))).toBe('403 key_may_only_prepare');
    expect(await refusal(shut(adds, of(server).id))).toBe('403 key_needs_wallet');
    // Another firm, signed in with its wallet.
    expect(await refusal(shut(stranger.key, of(server).id))).toBe('404 key_not_found');
    expect(await refusal(remove(stranger.key))).toBe('404 webhook_not_found');
    expect(await refusal(shut(firm.key, 'nonsense'))).toBe('404 key_not_found');
    for (const key of [stolen, server, adds, firm.key]) expect(await works(key)).toBe(true);

    // The firm shuts the stolen one, and only that one. Twice is no error.
    for (let i = 0; i < 2; i++) expect((await shut(firm.key, of(stolen).id)).status).toBe(200);
    expect([await works(stolen), await works(server), await works(adds)]).toEqual([false, true, true]);
    // Any key may end itself.
    expect((await shut(adds, 'self')).status).toBe(200);
    expect((await shut(server, of(server).id)).status).toBe(200);
    expect([await works(server), await works(adds), await works(firm.key)]).toEqual([false, false, true]);

    // What waits for a removed address is dropped, and cannot be woken. Added again it is a new one, with a new secret.
    w.firmServer.failures = 1_000;
    const asked = await w.asked(firm, w.people(1));
    await w.approveAll(firm, asked);
    const deliveries = async () => (await w.ok<{ deliveries: Delivery[] }>('GET', '/v1/webhook-deliveries', { key: firm.key })).deliveries;
    await w.until('a try', async () => (await deliveries()).some((d) => d.tries > 0));
    const old = w.firmServer.secrets.get(firm.id);
    expect((await remove(firm.key)).status).toBe(200);
    // One that was on its way when the address was removed still arrives, and is refused.
    await w.until(
      'the last try to end',
      async () => (await w.sql`SELECT 1 FROM webhook_deliveries WHERE endpoint_id = ${hook!.id} AND finished_at IS NULL`).length === 0,
    );
    w.firmServer.failures = 0;
    await w.untilFinal(firm, asked.id);
    // All of it is due at once. What another firm is told later arrives, so whatever is still sent for the removed one would have as well.
    await w.sql`UPDATE webhook_outbox SET state = 'pending', tries_left = 3, next_try_at = now() WHERE endpoint_id = ${hook!.id}`;
    const theirs = await w.asked(stranger, w.people(1));
    await w.approveAll(stranger, theirs);
    await w.until('another firm to be told', async () => w.events(stranger, 'payout.paid')[0]);
    const left = await deliveries();
    expect(new Set(left.map((d) => d.state))).toEqual(new Set(['dropped']));
    expect(w.events(firm)).toEqual([]);
    expect(await refusal(w.call('POST', `/v1/webhook-deliveries/${left[0]!.id}/resend`, { key: firm.key }))).toBe('404 delivery_not_found');
    const again = await w.ok('POST', '/v1/webhooks', { key: firm.key, body: { url: firm.hook } });
    expect(again.id).not.toBe(hook!.id);
    expect(again.secret).not.toBe(old);
    expect((await w.ok('GET', '/v1/webhooks', { key: firm.key })).webhooks.map((x: { id: string }) => x.id)).toEqual([again.id]);
  });

  it('a key that may only prepare follows the people it listed through every retry, reads nothing else and nothing about approvals', async () => {
    const firm = await w.newFirm();
    const newKey = async () => (await w.ok('POST', '/v1/keys', { key: firm.key, body: { scope: 'prepare', revokeOthers: false } })).apiKey;
    const [key, otherKey] = [await newKey(), await newKey()];
    const people = w.people(2);
    /** Paid by the firm, with the first person blocked, so that this one comes back. */
    const pay = async (payout: Payout) => {
      const asked = await w.request(firm, payout);
      await w.chain.block(people[0]!.address);
      await w.approveAll(firm, asked);
      await w.untilFinal(firm, asked.id);
      await w.chain.unblock(people[0]!.address);
    };
    const retryOf = (id: string) => w.ok<Payout>('POST', `/v1/payouts/${id}/retry`, { key: firm.key });
    const first = await w.create({ ...firm, key }, people, 'campaign-again');
    await pay(first);
    const second = await retryOf(first.id);
    await pay(second);
    const third = await retryOf(second.id);
    const asked = await w.request(firm, third);
    await w.approveAll(firm, asked);
    await w.untilFinal(firm, third.id);

    expect((await w.ok<Payout>('GET', `/v1/payouts/${first.id}`, { key })).retriedBy).toBe(second.id);
    const last = await w.ok<Payout>('GET', `/v1/payouts/${third.id}`, { key });
    expect(last).toMatchObject({ outcome: 'paid', retryOf: second.id, approval: null, approveUrl: null });
    expect(last.lines).toMatchObject([{ reference: people[0]!.reference, state: 'paid' }]);
    const listed = (await w.ok<{ payouts: Payout[] }>('GET', '/v1/payouts', { key })).payouts;
    expect(new Set(listed.map((p) => p.id))).toEqual(new Set([first.id, second.id, third.id]));
    expect(listed.filter((p) => p.approveUrl !== null).map((p) => p.id)).toEqual([first.id]);
    // The same through `find`, also for the key that comes after this one: who was paid in the end, and nothing about approvals.
    const after = await newKey();
    const { payout, retries } = await w.ok('GET', '/v1/payouts/find', { key: after, idempotencyKey: 'campaign-again' });
    expect(payout.lines.map((l: Line) => l.state)).toEqual(['returned', 'paid']);
    expect(retries).toMatchObject([
      { id: second.id, retryOf: first.id, outcome: 'paid', final: true, lines: [{ reference: people[0]!.reference, state: 'returned' }] },
      { id: third.id, retryOf: second.id, outcome: 'paid', final: true, lines: [{ reference: people[0]!.reference, state: 'paid' }] },
    ]);
    expect(JSON.stringify(retries)).not.toMatch(/approve|approval|signature|receipt/i);
    // Reading is all, and only for the key whose list it was.
    const calls = {
      request: { version: 1, acceptWarnings: 0 },
      withdraw: undefined,
      retry: undefined,
      list: { version: 1, list: { lines: people } },
    };
    for (const [path, body] of Object.entries(calls))
      expect(await refusal(w.call('POST', `/v1/payouts/${third.id}/${path}`, { key, body }))).toBe('403 key_may_only_prepare');
    expect(await refusal(w.call('GET', `/v1/payouts/${third.id}/transaction`, { key }))).toBe('403 key_may_only_prepare');
    for (const payout of [first, second, third])
      expect(await refusal(w.call('GET', `/v1/payouts/${payout.id}`, { key: otherKey }))).toBe('404 payout_not_found');
    const unrelated = await w.create(firm, w.people(1));
    expect(await refusal(w.call('GET', `/v1/payouts/${unrelated.id}`, { key }))).toBe('404 payout_not_found');
  });

  it('a payout is found by its Idempotency-Key, by the key that replaced the one that made it, and nothing is made by asking', async () => {
    const firm = await w.newFirm();
    const newKey = async (revokeOthers: boolean) =>
      (await w.ok('POST', '/v1/keys', { key: firm.key, body: { scope: 'prepare', revokeOthers } })).apiKey as string;
    const find = (key: string, idempotencyKey?: string) =>
      w.call<{ payout: Payout | null; retries: Retry[] }>('GET', '/v1/payouts/find', {
        key,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      });
    const found = async (key: string, idempotencyKey: string) => {
      const { status, body } = await find(key, idempotencyKey);
      expect(status).toBe(200);
      expect(body.retries).toEqual([]);
      return body.payout;
    };
    const old = await newKey(false);
    const [listed, salaries] = [w.people(2), w.people(1)];
    const made = await w.create({ ...firm, key: old }, listed, 'campaign-1');
    const byHand = await w.create(firm, salaries, 'salaries');
    // What the network would cost changes with every block.
    const same = { ...made, networkCost: expect.anything() };
    expect(await found(old, 'campaign-1')).toEqual(same);
    const key = await newKey(true);
    expect(await refusal(find(old, 'campaign-1'))).toBe('401 key_invalid');
    // The new key reads all of it but the approval link, which goes to whoever sends the same request again.
    expect(await found(key, 'campaign-1')).toEqual({ ...same, approveUrl: null });
    expect(await found(firm.key, 'campaign-1')).toEqual(same);
    // Sending the same request again, word for word, hands it over only because the old key is over; and never what a person made.
    const again = (name: string, title: string, lines: unknown) =>
      w.call<Payout>('POST', '/v1/payouts', { key, idempotencyKey: name, body: { title, list: { lines } } });
    // A guessed word does not open what somebody else put in, and is not answered with "none" either.
    expect(await refusal(find(key, 'salaries'))).toBe('403 made_by_a_full_key');
    expect(await refusal(again('salaries', 'December', salaries))).toBe('403 made_by_a_full_key');
    expect(await refusal(w.call('GET', `/v1/payouts/${byHand.id}`, { key }))).toBe('404 payout_not_found');
    expect((await found(firm.key, 'salaries'))?.id).toBe(byHand.id);
    expect(await found(key, 'campaign-2')).toBeNull();
    expect(await refusal(find(key))).toBe('400 idempotency_key_missing');

    // Another firm gets the very same answer as for a key that nobody ever used.
    const stranger = await w.newFirm();
    expect(await find(stranger.key, 'campaign-1')).toEqual(await find(stranger.key, 'never-used'));
    expect(await found(stranger.key, 'campaign-1')).toBeNull();
    const theirs = await w.create(stranger, w.people(1), 'campaign-1');
    expect((await found(stranger.key, 'campaign-1'))?.id).toBe(theirs.id);
    expect((await found(key, 'campaign-1'))?.id).toBe(made.id);

    // Asking changed nothing: no new payout, and the one that was found still belongs to the key that made it.
    const rows = await w.sql<{ id: string; scope: string; revoked: boolean }[]>`
      SELECT p.id, k.scope, k.revoked_at IS NOT NULL AS revoked FROM payouts p JOIN firm_keys k ON k.id = p.made_with
      WHERE p.firm_id = ${firm.id} ORDER BY p.created_at`;
    expect([...rows]).toEqual([
      { id: made.id, scope: 'prepare', revoked: true },
      { id: byHand.id, scope: 'session', revoked: false },
    ]);

    expect((await again('campaign-1', 'December', listed)).body).toEqual(same);
    expect(await found(key, 'campaign-1')).toEqual(same);
    // Between two keys that are both in use nothing changes hands.
    const third = await newKey(false);
    const theirs2 = await w.call<Payout>('POST', '/v1/payouts', {
      key: third,
      idempotencyKey: 'campaign-1',
      body: { title: 'December', list: { lines: listed } },
    });
    expect(theirs2.body).toEqual({ ...same, approveUrl: null });
    expect(await found(key, 'campaign-1')).toEqual(same);

    // The database does not answer as it should: we do not know, and we say that.
    await w.sql`ALTER TABLE payout_desk.payouts RENAME TO payouts_away`;
    const during = await find(firm.key, 'campaign-1').finally(() => w.sql`ALTER TABLE payout_desk.payouts_away RENAME TO payouts`);
    expect(await refusal(Promise.resolve(during))).toBe('503 not_known');
    expect((await found(firm.key, 'campaign-1'))?.id).toBe(made.id);
  });

  it('only the named approvers, with their own signature, for this payout', async () => {
    const firm = await w.newFirm('two');
    const [one, two] = [await w.asked(firm, w.people(1)), await w.asked(firm, w.people(1))];
    const path = `/v1/approvals/${codeOf(one.approveUrl!)}`;
    const good = await w.approvalBody(one, firm.signers[0]!);
    const stranger = localAccount(3);
    expect(await refusal(w.call('POST', path, { body: { ...good, wallet: stranger.address } }))).toBe('403 not_an_approver');
    expect(await refusal(w.call('POST', path, { body: { ...good, wallet: firm.signers[1]!.address } }))).toBe('400 signature_invalid');
    const elsewhere = await w.approvalBody(two, firm.signers[0]!);
    expect(await refusal(w.call('POST', path, { body: elsewhere }))).toBe('400 signature_invalid');
    const removed = await w.newFirm('safe');
    const asked = await w.asked(removed, w.people(1));
    const mine = await w.approvalBody(asked, removed.signers[0]!);
    const third = { ...mine, wallet: stranger.address };
    expect(await refusal(w.call('POST', `/v1/approvals/${codeOf(asked.approveUrl!)}`, { body: third }))).toBe('403 not_an_approver');
  });

  it('a sign-in works once, and only for its own wallet', async () => {
    const [wallet, stranger] = [localAccount(1), localAccount(3)];
    const { message } = await w.ok('POST', '/v1/sign-in', { body: { wallet: wallet.address } });
    const open = (signature: string) => w.call('POST', '/v1/firms', { body: { name: 'x', message, signature } });
    expect(await refusal(open(await stranger.signMessage({ message })))).toBe('401 sign_in_invalid');
    const signature = await wallet.signMessage({ message });
    expect((await open(signature)).status).toBe(200);
    expect(await refusal(open(signature))).toBe('401 sign_in_invalid');
  });
});

it('text that breaks other things is stored and shown', async () => {
  const firm = await w.newFirm();
  const [a, b] = w.people(2);
  const lines = [
    { ...a!, name: '=HYPERLINK("http://x")\u0000', reference: "'; DROP TABLE x; --" },
    { ...b!, name: '\ud800 <img src=x>', reference: 'é"\n,' },
    { address: '\u0000', amount: '\ud800', name: '\u0000', reference: '\u0000' },
  ];
  const made = await w.create(firm, lines, 'odd', '\u0000');
  expect(made).toMatchObject({ title: 'No title', errors: 2 });
  const fixed = await w.ok('POST', `/v1/payouts/${made.id}/list`, {
    key: firm.key,
    body: { version: 1, list: { lines: lines.slice(0, 2) } },
  });
  const asked = await w.request(firm, fixed as never);
  await w.approveAll(firm, asked);
  await w.untilState(firm, asked.id, 'paid');
  const csv = await fetch(`${w.server.url}/v1/payouts/${asked.id}/statement.csv`, { headers: { authorization: `Bearer ${firm.key}` } });
  expect(await csv.text()).toContain(`"'=HYPERLINK(""http://x"")"`);
});

describe('it refuses to start', () => {
  const env = {
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/none',
    PAYOUT_DESK_PAID_AFTER_SECONDS: '2',
    PAYOUT_DESK_RPC_URL: 'http://127.0.0.1:1',
    PAYOUT_DESK_CONTRACT: `0x${randomBytes(20).toString('hex')}`,
    PAYOUT_DESK_MAX_PEOPLE: '10',
    PAYOUT_DESK_MAX_USDC_PER_PERSON: '10',
    PAYOUT_DESK_MAX_USDC_PER_PAYOUT: '10',
  };
  it.each([
    ['paid_after_unset', { PAYOUT_DESK_PAID_AFTER_SECONDS: '' }],
    ['contract_unset', { PAYOUT_DESK_CONTRACT: '' }],
    ['limits_unset', { PAYOUT_DESK_MAX_USDC_PER_PERSON: '' }],
    ['limits_unset', { PAYOUT_DESK_MAX_PEOPLE: '' }],
    ['secret_unset', {}],
    ['node_unset', { PAYOUT_DESK_RPC_URL: '' }],
  ])('%s', async (code, change) => {
    await expect(ServerProcess.start({ ...env, ...change })).rejects.toThrow(`payout_desk.${code}`);
  });
  it('with an address that is not our contract, and with a relayer that has no limits', async () => {
    const main = w.server;
    await expect(w.start({ env: { PAYOUT_DESK_CONTRACT: localAccount(1).address } })).rejects.toThrow('payout_desk.contract_wrong');
    await expect(w.start({ env: { PAYOUT_DESK_RELAY_MAX_ETH_PER_FIRM_PER_DAY: '' } })).rejects.toThrow('payout_desk.relay_limits_unset');
    w.server = main;
  });
});

it('adds up: for every firm, what left its wallet is what its people got', async () => {
  const rows = await w.sql<{ wallet: `0x${string}`; paid: string }[]>`
    SELECT f.wallet, coalesce(sum(g.paid), 0)::numeric(38, 6)::text AS paid FROM firms f JOIN payouts p ON p.firm_id = f.id
    JOIN landings g ON g.payout_id = p.id AND g.version IS NOT NULL GROUP BY f.wallet`;
  expect(rows.length).toBeGreaterThan(3);
  for (const row of rows) expect(await w.balance(row.wallet)).toBe(usdc(100_000) - usdc(row.paid));
  expect(await w.balance(w.chain.contract)).toBe(0n);
});

it('the migration run again changes nothing: every start of a new version runs it', async () => {
  await w.kill();
  const before = await w.sql`SELECT count(*)::int AS n FROM payouts`;
  const again = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
    env: { ...process.env, DATABASE_URL: w.databaseUrl },
    encoding: 'utf8',
  });
  expect(again.status, again.stderr).toBe(0);
  expect(await w.sql`SELECT count(*)::int AS n FROM payouts`).toEqual(before);
});
