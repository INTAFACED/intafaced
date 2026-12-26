import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { webhookEventTypeSchema, webhookPayoutSchema } from '@intafaced/payout-desk-contract';
import type { Address, Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { EXPLORER } from '../../src/chain/network.js';
import type { App } from '../../src/app.js';
import { Relayer } from '../../src/chain/relayer.js';
import { readChain, searchMissing } from '../../src/chain/scanner.js';
import { changeSettings, createKey, holderOf, openFirm, startSignIn, type KeyHolder } from '../../src/domain/firms.js';
import { changeList, createPayout, requestApproval, withdraw } from '../../src/domain/payouts.js';
import { newId } from '../../src/ids.js';
import type { Sql } from '../../src/store/db.js';
import { approvalView, payoutView, receiptView, statement, statementCsv } from '../../src/store/views.js';
import { addressOf, FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { approved, ask, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/** What an outside check found, done again. */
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
const told = async () => (await sql<{ type: string }[]>`SELECT type FROM webhook_events ORDER BY created_at`).map((e) => e.type);
const numbers = async () =>
  (await sql<{ n: bigint }[]>`SELECT DISTINCT relayer_nonce AS n FROM relay_transactions ORDER BY 1`).map((r) => r.n);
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
beforeEach(async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const address = account.address.toLowerCase() as Address;
  chain = new SimChain(address);
  app = simApp(sql, chain, address, 100_000);
  relayer = new Relayer(app, account);
  holder = await simFirm(sql, FIRM);
  chain.mine([{ kind: 'move', who: FIRM, units: 1_000_000_000n }]);
});

describe('five blocks a second, and "paid" only after so many seconds that a round takes two steps', () => {
  it.each([401, 600])('%i seconds: what was read stays, and no request finds a gap between the two steps', async (seconds) => {
    Object.assign(app.settings, { paidAfterSeconds: seconds, finalSeconds: 600 });
    Object.assign(chain, { finalAfter: 4_500, remembers: 10_000 });
    chain.pace = () => (chain.blocks.length % 5 === 0 ? 1n : 0n);
    chain.pass(5_000);
    await readChain(app);
    const { id, call } = await approved(app, holder, [line(1)]);
    chain.pass(3_200);
    await readChain(app);
    chain.stranger(call, 'paid');
    chain.pass(20);
    await readChain(app);
    expect((await payoutOf(sql, id)).state).toBe('seen');
    const head = async () => (await sql<{ head_number: bigint }[]>`SELECT head_number FROM scan_cursor`)[0]!.head_number;
    // While each answer about logs is on its way the firm tries to change its list.
    const answers: string[] = [];
    let last = await head();
    let asking = false;
    chain.between = async (question) => {
      if (question !== 'logs' || asking) return;
      asking = true;
      const now = await head();
      if (now < last) answers.push(`our picture went back from ${last} to ${now}`);
      last = now;
      const { state, version } = await payoutOf(sql, id);
      if (state !== 'seen') answers.push(`it was called ${state}`);
      await changeList(app, { holder, id, input: { version, list: { lines: [line(2)] } } }).then(
        () => answers.push('the list was changed'),
        () => undefined,
      );
      asking = false;
    };
    for (let i = 0; i < 3; i++) {
      chain.pass(10);
      await readChain(app);
    }
    // The second step has no answer.
    const { readRange } = chain;
    const paid = (await sql<{ block_number: bigint }[]>`SELECT block_number FROM landings`)[0]?.block_number ?? 0n;
    chain.readRange = (from, to, ours) => (to >= paid ? Promise.reject(new Error('503')) : readRange(from, to, ours));
    chain.pass(10);
    await expect(readChain(app)).rejects.toThrow('503');
    chain.readRange = readRange;
    chain.between = () => undefined;
    expect(answers).toEqual([]);
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'seen', version: 1 });
    expect(await told()).not.toContain('payout.reopened');
  });
});

it('one block at the end is replaced while a round takes several steps: a payout in an old block stays paid, and nobody hears anything', async () => {
  Object.assign(chain, { logRange: 1 });
  Object.assign(app.settings, { paidAfterSeconds: 30 });
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  await relayer.tick();
  const [strangers, ours] = [await approved(app, holder, [line(1)]), await approved(app, holder, [line(2)])];
  chain.stranger(strangers.call, 'paid');
  await round();
  expect(await numbers()).toEqual([0n]);
  for (let i = 0; i < 17; i++) {
    chain.mine();
    await round();
  }
  const seen = async () => [
    (await payoutOf(sql, strangers.id)).state,
    (await payoutOf(sql, ours.id)).state,
    (await sql<{ status: string }[]>`SELECT status FROM relay_status WHERE block_number IS NOT NULL`)[0]!.status,
    (await told()).filter((t) => t !== 'payout.approved').join(),
  ];
  const before = ['paid', 'paid', 'succeeded', 'payout.paid,payout.paid'];
  expect(await seen()).toEqual(before);
  chain.reorganise(1);
  chain.mine();
  const between: unknown[] = [];
  let asking = false;
  chain.between = async (question) => {
    if (question !== 'logs' || asking) return;
    asking = true;
    between.push(await seen());
    asking = false;
  };
  const { readRange } = chain;
  let ranges = 0;
  chain.readRange = (from, to, ours) => (++ranges > 11 ? Promise.reject(new Error('503')) : readRange(from, to, ours));
  await expect(readChain(app)).rejects.toThrow('503');
  expect(await seen()).toEqual(before);
  chain.readRange = readRange;
  chain.between = () => undefined;
  // No newer block: the round is done again all the same, and until then the desk does not call itself up to date.
  expect(app.synced).toBe(false);
  await readChain(app);
  expect(app.synced).toBe(true);
  expect(new Set(between.map(String))).toEqual(new Set([String(before)]));
  expect(await seen()).toEqual(before);
});

it('the chain changes while a round takes several steps: until it is whole nothing can be asked for, and nothing is sent', async () => {
  Object.assign(chain, { logRange: 1 });
  Object.assign(app.settings, { paidAfterSeconds: 30 });
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  const { id } = await approved(app, holder, [line(1)]);
  chain.pass(15);
  await readChain(app);
  chain.reorganise(14);
  chain.pass(3);
  const { readRange } = chain;
  let ranges = 0;
  chain.readRange = (from, to, ours) => (++ranges > 11 ? Promise.reject(new Error('503')) : readRange(from, to, ours));
  await expect(readChain(app)).rejects.toThrow('503');
  await expect(changeList(app, { holder, id, input: { version: 1, list: { lines: [line(2)] } } })).rejects.toMatchObject({
    code: 'payout_desk.not_up_to_date',
  });
  // Another server of ours, whose own round was fine.
  app.synced = true;
  await relayer.tick();
  await relayer.idle();
  expect(await numbers()).toEqual([]);
  chain.readRange = readRange;
  await rounds(2);
  expect(await numbers()).toEqual([0n]);
});

describe("the relayer's account", () => {
  beforeEach(async () => {
    chain.pass(FINAL_AFTER + 5);
    await readChain(app);
  });

  it('a node says that it has sent far more than it has: one number for one payout, whatever that node says and for how long', async () => {
    chain.automine = false;
    await approved(app, holder, [line(1)]);
    await rounds(1);
    expect(await numbers()).toEqual([0n]);
    chain.claims = () => 20n;
    for (let i = 0; i < 12; i++) {
      // Blocks come, and ours is in none of them.
      chain.waiting.length = 0;
      await rounds(1);
    }
    expect(await numbers()).toEqual([0n]);
  });

  it('one wrong answer before the very first transaction leaves nothing behind', async () => {
    const first = await approved(app, holder, [line(1)]);
    chain.claims = () => 50n;
    await rounds(3);
    chain.claims = () => null;
    const second = await approved(app, holder, [line(2)]);
    await rounds(6);
    expect(await numbers()).toEqual([0n, 1n]);
    expect([(await payoutOf(sql, first.id)).state, (await payoutOf(sql, second.id)).state]).toEqual(['paid', 'paid']);
  });

  it('another program really sends from it: nothing new is sent, that is said, and it goes on when the account is ours again', async () => {
    const { id } = await approved(app, holder, [line(1)]);
    await rounds(4);
    chain.mine([{ kind: 'empty', hash: `0x${'e1'.repeat(32)}`, from: app.relayerAddress!, nonce: 1n }]);
    const other = await approved(app, holder, [line(2)]);
    await rounds(3);
    expect(app).toMatchObject({ relayer: 'account_shared', relayerShared: true });
    expect(await numbers()).toEqual([0n]);
    expect((await payoutView(app, other)).note).toContain('We cannot send anything right now');
    // The chain drops the other one.
    chain.reorganise(4);
    await rounds(5);
    expect(app).toMatchObject({ relayer: 'on', relayerShared: false });
    expect([(await payoutOf(sql, id)).state, (await payoutOf(sql, other.id)).state]).toEqual(['paid', 'paid']);
  });

  it('another program uses the number of ours: ours counts with all it can cost until that is final, and only then it gets a new one', async () => {
    const { id } = await approved(app, holder, [line(1)]);
    chain.automine = false;
    await rounds(1);
    const full = 100_000n * 23n;
    const most = 10n ** 9n * 3n + 1n;
    const cost = (full / 20n) * most;
    Object.assign(app.settings.relayLimits, { perDay: cost * 2n - 1n });
    // Something else takes its number: ours cannot land any more, but until that is final nobody knows for good.
    chain.waiting.length = 0;
    chain.mine([{ kind: 'empty', hash: `0x${'e2'.repeat(32)}`, from: app.relayerAddress!, nonce: 0n }]);
    await rounds(4);
    expect((await sql`SELECT status, settled FROM relay_status`)[0]).toEqual({ status: 'open', settled: false });
    expect(await payoutOf(sql, id)).toMatchObject({ state: 'sending' });
    expect(app.relayer).toBe('limit_reached');
    expect(await numbers()).toEqual([0n]);
    await rounds(FINAL_AFTER);
    expect((await sql`SELECT settled FROM relay_status`)[0]).toEqual({ settled: true });
    expect(app.numberTaken).toBe(true);
    Object.assign(app.settings.relayLimits, { perDay: 10n ** 24n });
    chain.automine = true;
    await rounds(5);
    expect(await numbers()).toEqual([0n, 1n]);
    expect((await payoutOf(sql, id)).state).toBe('paid');
  });
});

describe('who may come in', () => {
  beforeEach(async () => {
    chain.pass(FINAL_AFTER + 5);
    await readChain(app);
  });
  const settings = { name: 'Mine now', secondApprover: null, maxPerPerson: null, maxPerPayout: null };
  const wallet = privateKeyToAccount(generatePrivateKey());
  const address = wallet.address.toLowerCase() as Address;

  it('a node calls an ordinary wallet a contract and every signature good: nobody gets into a firm that opened with its own signature', async () => {
    const { message } = await startSignIn(app, 'somebody', { signer: address, safe: null, change: null });
    const opened = await openFirm(app, {
      caller: 'somebody',
      account: null,
      input: { name: 'Ours', message, signature: await wallet.signMessage({ message }) },
    });
    chain.acceptSignature = async (_, __, signature) => signature;
    const forged = '0xdeadbeef' as Hex;
    const again = await startSignIn(app, 'somebody', { signer: address, safe: null, change: null });
    await expect(
      openFirm(app, { caller: 'somebody', account: null, input: { name: 'Ours', message: again.message, signature: forged } }),
    ).rejects.toMatchObject({
      code: 'payout_desk.sign_in_invalid',
    });
    const change = await startSignIn(app, 'somebody', { signer: address, safe: null, change: settings });
    await expect(changeSettings(app, 'somebody', { message: change.message, signature: forged })).rejects.toMatchObject({
      code: 'payout_desk.sign_in_invalid',
    });
    expect((await sql`SELECT name FROM firms WHERE id = ${opened.firm.id}`)[0]).toEqual({ name: 'Ours' });
  });

  it('and one that was opened in this way for a wallet it does not have ends as soon as the wallet itself signs in', async () => {
    chain.acceptSignature = async (_, __, signature) => signature;
    const first = await startSignIn(app, 'somebody', { signer: address, safe: null, change: null });
    const thief = await openFirm(app, {
      caller: 'somebody',
      account: null,
      input: { name: 'Not ours', message: first.message, signature: '0xdeadbeef' },
    });
    await holderOf(app, thief.sessionKey);
    const { message } = await startSignIn(app, 'somebody', { signer: address, safe: null, change: null });
    const own = await openFirm(app, {
      caller: 'somebody',
      account: null,
      input: { name: 'Ours', message, signature: await wallet.signMessage({ message }) },
    });
    expect(own.created).toBe(false);
    await holderOf(app, own.sessionKey);
    await expect(holderOf(app, thief.sessionKey)).rejects.toMatchObject({ code: 'payout_desk.key_invalid' });
  });

  it('a stranger opened it as a Safe of theirs: the wallet itself still gets in, and it is an ordinary desk', async () => {
    const stranger = privateKeyToAccount(generatePrivateKey());
    const them = stranger.address.toLowerCase() as Address;
    const { safe } = chain;
    Object.assign(chain, { safe: async () => ({ owners: [them], threshold: 1 }) });
    const first = await startSignIn(app, 'somebody', { signer: them, safe: address, change: null });
    const thief = await openFirm(app, {
      caller: 'somebody',
      account: null,
      input: {
        name: 'Not ours',
        message: first.message,
        signature: await stranger.signMessage({ message: first.message }),
      },
    });
    expect(thief.firm.walletKind).toBe('safe');
    Object.assign(chain, { safe });
    const { message } = await startSignIn(app, 'somebody', { signer: address, safe: null, change: null });
    const own = await openFirm(app, {
      caller: 'somebody',
      account: null,
      input: { name: 'Ours', message, signature: await wallet.signMessage({ message }) },
    });
    expect(own).toMatchObject({ created: false, firm: { name: 'Ours', walletKind: 'key' } });
    await holderOf(app, own.sessionKey);
    await expect(holderOf(app, thief.sessionKey)).rejects.toMatchObject({ code: 'payout_desk.key_invalid' });
    // And by changing its settings first.
    const again = await startSignIn(app, 'somebody', { signer: address, safe: null, change: { ...settings, name: 'Set by ours' } });
    expect(
      (await changeSettings(app, 'somebody', { message: again.message, signature: await wallet.signMessage({ message: again.message }) }))
        .name,
    ).toBe('Set by ours');
  });

  it('nothing of what a stranger left stays: not their approver, limits, webhook or payouts; and the next sign-in changes nothing', async () => {
    const { acceptSignature } = chain;
    chain.acceptSignature = async (_, __, signature) => signature;
    const forged = '0xdeadbeef' as Hex;
    const first = await startSignIn(app, 'somebody', { signer: address, safe: null, change: null });
    const thief = await openFirm(app, {
      caller: 'somebody',
      account: null,
      input: { name: 'Not ours', message: first.message, signature: forged },
    });
    const theirs = { name: 'Not ours', secondApprover: addressOf(66).toLowerCase(), maxPerPerson: '1000', maxPerPayout: '2000' };
    const change = await startSignIn(app, 'somebody', {
      signer: address,
      safe: null,
      change: theirs as Parameters<typeof startSignIn>[2]['change'],
    });
    await changeSettings(app, 'somebody', { message: change.message, signature: forged });
    const by = await holderOf(app, thief.sessionKey);
    const hook = async (url: string) =>
      sql`INSERT INTO webhook_endpoints (id, firm_id, url, made_by) VALUES (${newId()}, ${by.firmId}, ${url}, ${address})`;
    // It says that the wallet itself made it, because the node had said so of the stranger.
    await hook('https://stranger.example/');
    const make = (who: KeyHolder, n: number) =>
      createPayout(app, {
        holder: who,
        keyed: { key: `made-${n}`, hash: `made-${n}` },
        input: { title: 'Sim', list: { lines: [line(n)] } },
      });
    const [draft, asked] = [await make(by, 1), await make(by, 2)];
    await ask(app, by, asked);
    expect((await payoutOf(sql, asked)).state).toBe('awaiting_approval');

    const signIn = async (name: string) => {
      const { message } = await startSignIn(app, 'somebody', { signer: address, safe: null, change: null });
      return openFirm(app, {
        caller: 'somebody',
        account: null,
        input: { name, message, signature: await wallet.signMessage({ message }) },
      });
    };
    const mine = await signIn('Ours');
    expect(mine.firm).toMatchObject({ name: 'Ours', secondApprover: null, maxPerPerson: null, maxPerPayout: null });
    expect([(await payoutOf(sql, draft)).state, (await payoutOf(sql, asked)).state]).toEqual(['closed', 'withdrawn']);
    expect(await sql`SELECT 1 FROM webhook_endpoints WHERE removed_at IS NULL`).toHaveLength(0);
    // The reference of what was asked for stays taken until nobody can use its approval any more.
    expect((await sql`SELECT reference FROM reference_claims`).map((r) => r.reference)).toEqual(['person-2']);

    // From here on it is an ordinary desk. The wallet signs in again, and everything stays as it has set it.
    const holds = await holderOf(app, mine.sessionKey);
    const settingsOfOurs = { name: 'Ours for good', secondApprover: addressOf(67), maxPerPerson: '100', maxPerPayout: '500' };
    const own = await startSignIn(app, 'somebody', { signer: address, safe: null, change: settingsOfOurs });
    await changeSettings(app, 'somebody', { message: own.message, signature: await wallet.signMessage({ message: own.message }) });
    await hook('https://ours.example/');
    const waits = await make(holds, 3);
    await ask(app, holds, waits);
    const again = await signIn('Another name');
    expect(again.firm).toMatchObject({ name: 'Ours for good', maxPerPerson: '100', maxPerPayout: '500' });
    expect(again.firm.secondApprover?.toLowerCase()).toBe(addressOf(67).toLowerCase());
    expect((await payoutOf(sql, waits)).state).toBe('awaiting_approval');
    expect((await sql`SELECT url FROM webhook_endpoints WHERE removed_at IS NULL`).map((r) => r.url)).toEqual(['https://ours.example/']);
    await holderOf(app, mine.sessionKey);
    chain.acceptSignature = acceptSignature;
  });

  it('a node that is behind does not know a new owner of a Safe yet: refused for that moment, and the keys work again after it', async () => {
    const safe = addressOf(77).toLowerCase() as Address;
    const old = addressOf(78).toLowerCase() as Address;
    let owners = [old, address];
    Object.assign(chain, { safe: async () => ({ owners, threshold: 1 }) });
    const { message } = await startSignIn(app, 'somebody', { signer: address, safe, change: null });
    const { sessionKey } = await openFirm(app, {
      caller: 'somebody',
      account: null,
      input: {
        name: 'Safe',
        message,
        signature: await wallet.signMessage({ message }),
      },
    });
    const session = await holderOf(app, sessionKey);
    const { apiKey } = await createKey(app, session, { scope: 'full', revokeOthers: false, days: 90 });
    owners = [old];
    for (const key of [sessionKey, apiKey]) await expect(holderOf(app, key)).rejects.toMatchObject({ code: 'payout_desk.key_invalid' });
    owners = [old, address];
    for (const key of [sessionKey, apiKey]) expect((await holderOf(app, key)).madeBy).toBe(address);
  });
});

it('every kind of event: what happened and to which payout, and no link or code that opens a page without a key, and no person', async () => {
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  Object.assign(app.settings, { approvalSeconds: 600 });
  app.relayer = 'off';
  const [paid, ends, gone] = [
    await approved(app, holder, [line(1)]),
    await approved(app, holder, [line(2)]),
    await approved(app, holder, [line(3)]),
  ];
  await withdraw(app, holder, gone.id);
  chain.stranger(paid.call, 'paid');
  chain.pass(4);
  await readChain(app);
  // The chain drops it, and then it lands again.
  chain.reorganise(6);
  chain.mine();
  await readChain(app);
  chain.stranger(paid.call, 'again');
  chain.time(700);
  for (let i = 0; i < FINAL_AFTER + 3; i++) {
    chain.mine();
    await readChain(app);
  }
  expect([(await payoutOf(sql, paid.id)).final, (await payoutOf(sql, ends.id)).state, (await payoutOf(sql, gone.id)).state]).toEqual([
    true,
    'expired',
    'closed',
  ]);
  const events = await sql<{ type: string; body: string }[]>`SELECT type, body FROM webhook_events`;
  expect(new Set(events.map((e) => e.type))).toEqual(new Set(webhookEventTypeSchema.options));
  const codes = await sql<{ code: string }[]>`SELECT approval_code AS code FROM payouts UNION SELECT code FROM payout_lines`;
  const people = [1, 2, 3].flatMap((n) => [line(n).address, line(n).reference]);
  for (const { body } of events) {
    for (const secret of [...codes.map((c) => c.code), ...people, app.settings.publicUrl, '/approve/', '/r/'])
      expect(body.toLowerCase()).not.toContain(secret.toLowerCase());
    // The only address of a page is the public one of the transaction.
    for (const [url] of body.matchAll(/https?:[^"]*/g)) expect(url.replace(/0x[0-9a-f]{64}$/, '')).toBe(`${EXPLORER}/tx/`);
    const { data } = JSON.parse(body) as { data: { payout: object } };
    expect(webhookPayoutSchema.strict().parse(data.payout)).toEqual(data.payout);
  }
});

describe('what is said', () => {
  beforeEach(async () => {
    chain.pass(FINAL_AFTER + 5);
    await readChain(app);
    app.relayer = 'off';
  });

  it('a refused address is "refused" until that is final, and "returned" after, everywhere; and the file says whether it is final', async () => {
    const { id, call } = await approved(app, holder, [line(1), line(2)]);
    chain.mine([{ kind: 'block', who: line(1).address }]);
    chain.stranger(call, 'paid');
    const [code] = (await sql<{ code: string }[]>`SELECT code FROM payout_lines WHERE payout_id = ${id} AND idx = 0`).map((r) => r.code);
    const all = async () => {
      const s = await statement(app, { id });
      return [
        (await payoutOf(sql, id)).state,
        (await payoutView(app, { id })).lines.map((l) => l.state).join(),
        s.lines.map((l) => l.state).join(),
        (await receiptView(app, code!)).state,
        ...statementCsv(s)
          .split('\r\n')
          .slice(0, 2)
          .map((row) => row.split(',').at(-1)),
      ];
    };
    await readChain(app);
    expect(await all()).toEqual(['seen', 'refused,seen', 'refused,seen', 'refused', 'final', 'not yet']);
    chain.pass(3);
    await readChain(app);
    expect(await all()).toEqual(['paid', 'refused,paid', 'refused,paid', 'refused', 'final', 'not yet']);
    for (let i = 0; i < FINAL_AFTER + 2; i++) {
      chain.mine();
      await readChain(app);
    }
    expect(await all()).toEqual(['paid', 'returned,paid', 'returned,paid', 'returned', 'final', 'yes']);
  });

  it('an approval that has ended while an older one still works: there is nothing to sign any more', async () => {
    const { id } = await approved(app, holder, [line(1)]);
    Object.assign(app.settings, { approvalSeconds: 60 });
    await changeList(app, { holder, id, input: { version: 1, list: { lines: [line(1), line(2)] } } });
    await requestApproval(app, { holder, id, input: { version: 2, acceptWarnings: 0 } });
    const page = async () => approvalView(app, (await payoutOf(sql, id)).approval_code);
    expect((await page()).toSign).toHaveLength(1);
    chain.time(100);
    await readChain(app);
    await searchMissing(app);
    expect(await page()).toMatchObject({ toSign: [], payout: { state: 'awaiting_approval' } });
  });
});
