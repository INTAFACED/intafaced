import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { FINAL_IN_ROOMS, closeGap, gapLine, missingOnChain, openGap, readFromKept, readGap } from './local-test-chain-missing.mjs';
import { localPgBin } from './local-test-state.mjs';

const REPO = path.resolve(import.meta.dirname, '..', '..');

// Catches: a chain that went on from an older copy and told nobody which minutes it had lost (#23600).
test('a start from a copy says from when to when payments may be missing', () => {
  const line = gapLine({ savedAt: Date.parse('2027-01-02T01:50:31Z') }, Date.parse('2027-01-02T03:17:00Z'));
  assert.match(line, /between 2027-01-02T01:50:31\.000Z and 2027-01-02T03:17:00\.000Z may be missing/);
});

// Catches: payments and refunds that count as paid for ever, although the chain lost them and nobody was told.
test('what a room counts as final and the chain lost is named, and nothing is ever sent', async () => {
  const asked = [];
  const ask = async (method, [tx]) => {
    asked.push(method);
    return { '0xhere': { status: '0x1' }, '0xfailed': { status: '0x0' } }[tx] ?? null;
  };
  const rows = {
    'get_paid.payments': [
      { id: 'a', tx: '0xhere' },
      { id: 'b', tx: '0xlost' },
      { id: 'c', tx: '0xfailed' },
    ],
    'money.promises': [{ id: 'get-paid b', tx: '0xlost' }],
    'personal_pay.payments': [{ id: 'd', tx: '0xhere' }],
  };
  const read = async ({ table, sql }, [block]) => {
    assert.equal(block, 41);
    assert.match(sql, /^SELECT /);
    if (table === 'savings.runs') throw new Error('no answer');
    return rows[table] ?? null;
  };
  const said = await missingOnChain({ block: 41, read, ask });
  assert.equal(said.failed, true, 'savings gave no answer');
  assert.deepEqual(said.lines, [
    "  chain: Get paid counts 2 as final that it doesn't hold any more: b (0xlost), c (0xfailed)",
    '  chain: what Savings counts as final could not be compared with it (no answer)',
    "  chain: Promised dollars counts 1 as final that it doesn't hold any more: get-paid b (0xlost)",
  ]);
  assert.deepEqual(new Set(asked), new Set(['eth_getTransactionReceipt']));
  for (const schema of ['get_paid', 'personal_pay', 'payout_desk', 'savings', 'money'])
    assert.ok(
      FINAL_IN_ROOMS.some(({ table }) => table.startsWith(`${schema}.`)),
      `${schema} is looked at`,
    );
});

/** A Postgres of its own with the rooms' real tables, without their network. */
async function tablesOf(t, services) {
  const dir = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'chain-gap-'));
  const bin = localPgBin();
  const pg = (tool, ...args) => {
    const r = spawnSync(path.join(bin, tool), args, {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, LC_ALL: 'C' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    assert.equal(r.status, 0, r.stderr || r.error?.message);
  };
  const data = path.join(dir, 'data');
  pg('initdb', '-D', data, '-U', 'somebody', '--auth=trust', '--no-sync');
  pg('pg_ctl', 'start', '-w', '-D', data, '-l', path.join(dir, 'log'), '-o', `-c listen_addresses= -c fsync=off -k ${dir}`);
  const found = createRequire(path.join(REPO, 'packages/db/package.json'))('postgres');
  const sql = (found.default ?? found)({ host: dir, username: 'somebody', database: 'postgres', max: 1, onnotice: () => undefined });
  t.after(async () => {
    await sql.end({ timeout: 2 }).catch(() => undefined);
    pg('pg_ctl', 'stop', '-m', 'immediate', '-D', data);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const [schema, service] of Object.entries(services)) {
    await sql.unsafe(`CREATE SCHEMA ${schema}`);
    const steps = path.join(REPO, 'services', service, 'drizzle');
    for (const file of fs.readdirSync(steps).sort())
      if (file.endsWith('.sql')) await sql.unsafe(fs.readFileSync(path.join(steps, file), 'utf8'));
  }
  return sql;
}

// Catches: payments that count as paid for ever after the chain lost them, one that then goes out a second time by itself, and rooms that refuse the chain
// until somebody writes into their tables by hand. On the rooms' real tables, so a column that changes there is noticed here.
test('what the chain lost counts as paid no longer, nothing signed is left to send, and the rooms read on from the kept block', async (t) => {
  const sql = await tablesOf(t, { get_paid: 'svc-get-paid', personal_pay: 'svc-personal-pay', money: 'svc-money', savings: 'svc-savings' });
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const hex = (n, long = 64) => `0x${n.toString(16).padStart(long, '0')}`;
  const [me, you] = [hex(1, 40), hex(2, 40)];
  const [kept, lost] = [hex(10), hex(11)];
  const late = 4_000_000_000;
  /** Of each kind one that the chain still holds, in block 5, and one that it lost, in block 15. All could still be sent for years. */
  for (const [n, tx, block] of [
    [1, kept, 5],
    [2, lost, 15],
  ]) {
    const seen = { seen_tx: tx, seen_block: block, seen_block_hash: hex(block) };
    const sent = { signature: '0xaa', signed_at: new Date(), sent_tx: tx, sent_at: new Date() };
    await sql`INSERT INTO personal_pay.payments ${sql({
      ...{
        id: id(n),
        given: id(n),
        kind: 'send',
        creator: id(91),
        from_user: id(91),
        to_user: id(92),
        from_wallet: me,
        to_wallet: you,
        from_handle: 'a',
      },
      ...{
        to_handle: 'b',
        units: 5,
        note: '',
        valid_after: 0,
        valid_before: late,
        nonce: hex(100 + n),
        request_hash: 'r',
        seen: 'paid',
        outcome: 'paid',
      },
      ...{ ...seen, ...sent, promised_at: new Date(), take_no: n },
    })}`;
    await sql`INSERT INTO personal_pay.links ${sql({
      ...{
        id: id(n),
        given: id(n),
        code: `c${n}`,
        owner: id(91),
        owner_handle: 'a',
        from_wallet: me,
        claim_key: hex(50 + n, 40),
        units: 5,
        note: '',
      },
      ...{
        link_id: hex(200 + n),
        expires: late,
        put_in_before: late,
        request_hash: 'r',
        collect_to: you,
        collect_signature: '0xbb',
        collect_at: new Date(),
      },
      ...{ ...seen, ...sent, seen: 'collected', seen_to: you, outcome: 'collected', promised_at: new Date() },
    })}`;
    await sql`INSERT INTO personal_pay.spends ${sql({
      ...{
        id: id(n),
        owner: id(91),
        way: 'w',
        payee: 'p',
        title: 't',
        partner: you,
        guard: hex(3, 40),
        units: 5,
        ours: 0,
        agreed: 'x',
        sign_within: 1,
      },
      ...{
        open_for: 1,
        request_hash: 'r',
        from_wallet: me,
        spend_id: hex(300 + n),
        put_in_before: late,
        until: late,
        said: 'made',
        said_signature: '0xcc',
      },
      ...{ ...seen, ...sent, left_tx: tx, seen: 'paid', outcome: 'paid', promised_at: new Date() },
    })}`;
    await sql`INSERT INTO personal_pay.spend_refunds ${sql({
      ...{ id: id(n), spend: id(1), before: n, units: 1, refund_id: hex(400 + n), valid_before: late, signature: '0xdd', sent_tx: tx },
      ...{ ...seen, seen: 'arrived', outcome: 'arrived' },
    })}`;
    await sql`INSERT INTO money.promises ${sql({
      ...{
        room: 'people-pay',
        key: `payment:${n}`,
        user_id: id(91),
        wallet: me,
        units: 5,
        signed: [5],
        pay_to: you,
        nonce: hex(100 + n),
        dies_at: late,
      },
      ...{
        kind: 'send',
        title: 't',
        carried: false,
        taken_at: new Date(),
        seen: 'moved',
        seen_log: 0,
        seen_units: 5,
        seen_at: 1,
        ended: 'final',
        ...seen,
      },
    })}`;
    await sql`INSERT INTO money.signatures ${sql({ wallet: me, nonce: hex(100 + n), user_id: id(91), units: 5, dies_at: late, pay_to: you, went: 5, went_at: 1, went_to: you })}`;
    await sql`INSERT INTO money.refunds ${sql({
      ...{
        wallet: me,
        nonce: hex(100 + n),
        user_id: id(91),
        pay_to: you,
        units: 5,
        dies_at: late,
        came_from: you,
        came_nonce: hex(700 + n),
        came_units: 5,
      },
      ...{ sure: true, went: 5, went_at: 1 },
    })}`;
    await sql`INSERT INTO money.came_back ${sql({ room: 'people-pay', key: 'payment:1', tx, log: 0, units: 1, at: 1, sure: true })}`;
    await sql`INSERT INTO savings.runs ${sql({ run: hex(500 + n), wallet: me, way: 'in', units: 5, tx, block, at: 1 })}`;
  }
  await sql`INSERT INTO get_paid.offers ${sql({ id: id(1), given: id(1), owner: id(92), code: 'o', kind: 'once', title: 't', units: 5, to_wallet: you, request_hash: 'r' })}`;
  await sql`INSERT INTO get_paid.members ${sql({ id: id(1), given: id(1), offer_id: id(1), buyer: 'me', wallet: me, name: 'a', door: 'd', request_hash: 'r' })}`;
  for (const [n, tx, block] of [
    [1, kept, 5],
    [2, lost, 15],
  ])
    await sql`INSERT INTO get_paid.payments ${sql({
      ...{
        id: id(n),
        kind: 'pay',
        member_id: id(1),
        offer_id: id(1),
        owner: id(92),
        n,
        from_wallet: me,
        to_wallet: you,
        units: 5,
        valid_after: 0,
      },
      ...{
        valid_before: late,
        nonce: hex(600 + n),
        request_hash: 'r',
        signature: '0xaa',
        signed_at: new Date(),
        seen: 'paid',
        seen_units: 5,
        seen_at: 1,
      },
      ...{ seen_tx: tx, seen_block: block, seen_block_hash: hex(block), outcome: 'paid' },
    })}`;
  const pool = hex(4, 40);
  await sql`INSERT INTO savings.people ${sql({ user_id: id(91), wallet: me, pool })}`;
  await sql`INSERT INTO savings.plans ${sql({
    ...{
      id: id(1),
      user_id: id(91),
      wallet: me,
      pool,
      runner: you,
      keep: 1,
      most: 9,
      number: 1,
      ends_at: late,
      permits: false,
      permit_until: late,
    },
    ...{ dollars_nonce: 0, shares_nonce: 0 },
  })}`;
  for (const n of [1, 2])
    await sql`INSERT INTO savings.moves ${sql({
      ...{ id: id(n), user_id: id(91), plan_id: id(1), wallet: me, way: 'in', because: 'level', units: 5, run: hex(500 + n), before: late },
      ...{ promised_at: new Date(), sent_at: new Date(), sent_tx: n === 1 ? kept : lost },
    })}`;
  const [far, at] = [hex(20), hex(10_000)];
  await sql`INSERT INTO money.network ${sql({ final_number: 20, final_hash: far, final_time: 20, newest_time: 20 })}`;
  await sql`INSERT INTO savings.counted ${sql({ final_block: 20, final_hash: far, final_time: 20, head_block: 25, head_hash: far, head_time: 25 })}`;
  await sql`INSERT INTO personal_pay.refunds_read ${sql({ block: 20 })}`;

  const run = async ({ sql: words, table }, values) => {
    const [{ there }] = await sql`SELECT to_regclass(${table}) IS NOT NULL AS there`;
    return there ? sql.unsafe(words, values) : null;
  };
  const ask = async (method, [what]) => {
    if (method === 'eth_getBlockByNumber') return { hash: at, timestamp: what };
    assert.equal(method, 'eth_getTransactionReceipt', 'the chain is only ever read');
    return what === kept ? { status: '0x1' } : null;
  };
  const only = await missingOnChain({ block: 9, read: run, ask });
  const named = [
    'Get paid',
    'Pay',
    'Pay, by link',
    'Pay, at a shop',
    'Pay, refunds',
    'Savings',
    'Promised dollars',
    'Dollars that came back',
  ];
  assert.deepEqual(
    only.lines.map((line) => /chain: (.*) counts 1 as final/.exec(line)?.[1] ?? line),
    named,
  );
  const count = async () => (await sql`SELECT count(*)::int AS n FROM personal_pay.payments WHERE outcome = 'paid'`)[0].n;
  assert.equal(await count(), 2, 'without being told to, it only reads');

  const mended = await missingOnChain({ block: 9, read: run, ask, reopen: run });
  assert.equal(mended.failed, false, mended.lines.join('\n'));
  const both = (rows) => rows.map((row) => Object.values(row));
  const word = sql`coalesce(outcome, 'open') AS is, signature IS NULL AS unsigned`;
  const still = ['paid', false];
  assert.deepEqual(both(await sql`SELECT ${word} FROM personal_pay.payments ORDER BY id`), [still, ['open', true]]);
  assert.deepEqual(both(await sql`SELECT ${word}, collect_signature IS NULL AS free FROM personal_pay.links ORDER BY id`), [
    ['collected', false, false],
    ['open', true, true],
  ]);
  assert.deepEqual(both(await sql`SELECT ${word}, said IS NULL AS silent FROM personal_pay.spends ORDER BY id`), [
    [...still, false],
    ['open', true, true],
  ]);
  assert.deepEqual(both(await sql`SELECT ${word} FROM personal_pay.spend_refunds ORDER BY id`), [
    ['arrived', false],
    ['missed', true],
  ]);
  // Here the signature stays, because the page says by it that it had been paid. `dead_at`: the service never sends it again.
  assert.deepEqual(
    both(
      await sql`SELECT coalesce(outcome, 'open') AS is, dead_at IS NOT NULL AS dead, undone_at IS NOT NULL AS undone FROM get_paid.payments ORDER BY id`,
    ),
    [
      ['paid', false, false],
      ['open', true, true],
    ],
  );
  assert.deepEqual(both(await sql`SELECT coalesce(ended, 'open') AS is, seen_tx FROM money.promises ORDER BY id`), [
    ['final', kept],
    ['open', null],
  ]);
  // Nothing that was signed waits to go: a signature is still the one that went, and a refund is given up.
  assert.deepEqual(both(await sql`SELECT went, went_at, over_at IS NULL AS stands FROM money.signatures ORDER BY nonce`), [
    ['5', '1', true],
    ['5', '1', true],
  ]);
  assert.deepEqual(both(await sql`SELECT went, over_at IS NOT NULL AS over FROM money.refunds ORDER BY nonce`), [
    ['5', false],
    [null, true],
  ]);
  for (const table of ['signatures', 'refunds'])
    assert.equal(
      (await sql`SELECT 1 FROM ${sql(`money.${table}`)} WHERE went IS NULL AND over_at IS NULL`).length,
      0,
      `${table}: nothing waits to go`,
    );
  assert.deepEqual(both(await sql`SELECT tx FROM money.came_back`), [[kept]]);
  // Its service sends what has no run and wasn't given up.
  assert.deepEqual(both(await sql`SELECT gave_up FROM savings.moves ORDER BY id`), [[null], ['ran_out']]);

  const back = await readFromKept({ block: 9, ask, write: run });
  assert.deepEqual(back, { ahead: 3, lines: [] });
  assert.deepEqual(both(await sql`SELECT final_number, final_hash FROM money.network`), [['9', at]]);
  assert.deepEqual(both(await sql`SELECT final_block, head_block, final_hash FROM savings.counted`), [['9', '9', at]]);
  assert.deepEqual(both(await sql`SELECT block FROM personal_pay.refunds_read`), [['9']]);
  assert.equal((await readFromKept({ block: 9, ask, write: run })).ahead, 0, 'a room that has read less is left where it is');
});

// Catches: dollars that go out twice, should the service that keeps the promises ever send by itself: then what it read on the chain can't be opened again.
test('the keeper of promises only reads the chain, so what is opened again there sends nothing', () => {
  const dir = path.join(REPO, 'services/svc-money/src');
  const files = fs.readdirSync(dir, { recursive: true }).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
  assert.ok(files.includes('watch.ts') && files.includes('network.ts'));
  const sends = /WalletClient|writeContract|send(Raw)?Transaction|privateKeyToAccount|signTransaction|eth_send/i;
  assert.deepEqual(
    files.filter((file) => sends.test(fs.readFileSync(path.join(dir, file), 'utf8'))),
    [],
  );
});

// Catches: a start that dies in the middle, after which nobody ever puts right what was lost.
test('a gap stays open until it is put right, and two that follow each other are one', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chain-gap-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'gap.json');
  openGap(file, { block: 50, savedAt: 1_000 }, 2_000);
  const two = openGap(file, { block: 70, savedAt: 3_000 }, 4_000);
  assert.deepEqual([two.open, two.block, two.savedAt, two.until], [true, 50, 1_000, 4_000]);
  closeGap(file, two, { anew: true, failed: true });
  assert.equal(readGap(file).open, true, 'a room that gave no answer is asked again at the next start');
  closeGap(file, two, { anew: true, failed: false });
  const next = openGap(file, { block: 90, savedAt: 9_000 }, 9_500);
  assert.deepEqual([next.block, next.savedAt, next.anew], [90, 9_000, 4_000]);
});
