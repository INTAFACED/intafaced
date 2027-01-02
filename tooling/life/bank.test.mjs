// The stack's pretend bank as it runs there, in a process nobody can talk to but through its signed door, and the sum of adds.mjs over what it says.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { adds, cents, line, said } from './adds.mjs';
import { askBank, moveClock, whichBank } from './bank.mjs';

const data = '/stack/data';
const url = 'http://127.0.0.1:14527';
const given = {
  BANK_TEST_PARTNER: 'test',
  BANK_TEST_PARTNER_WRITES: 'tools',
  RAIL_BANK: 'stand-in',
  RAIL_BANK_URL: url,
  RAIL_BANK_SECRET_FILE: `${data}/test-transfer-bank.signing`,
};
const which = (more) => whichBank({ ...given, ...more }, { url, data });

test('the bank that the service pays through is the one that is asked', () => {
  assert.deepEqual(which(), { is: 'stack', url, file: given.RAIL_BANK_SECRET_FILE, book: `${data}/test-transfer-bank.sqlite` });
  assert.deepEqual(which({ BANK_TEST_PARTNER_WRITES: undefined }), { is: 'own' });
});
test('a service whose transfers are closed, or that pays somewhere else, stays closed', () => {
  for (const more of [
    { RAIL_BANK: undefined, RAIL_BANK_URL: undefined, RAIL_BANK_SECRET_FILE: undefined, RAIL_BANK_STATUS: 'unavailable' },
    { RAIL_BANK_STATUS: 'unavailable' },
    { RAIL_BANK: 'other' },
    { RAIL_BANK_URL: 'http://127.0.0.1:17990' },
    { RAIL_BANK_URL: 'https://example.org' },
    { RAIL_BANK_SECRET_FILE: '/elsewhere/test-transfer-bank.signing' },
    { BANK_TEST_PARTNER: 'off' },
    { BANK_TEST_PARTNER_WRITES: 'people' },
  ])
    assert.deepEqual(which(more), { is: 'closed' }, JSON.stringify(more));
});

/** Without a line to its parent, as the stack starts it. */
async function opens(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'life-bank-'));
  const [file, book] = [path.join(dir, 'signing'), path.join(dir, 'book.sqlite')];
  writeFileSync(file, randomBytes(32), { mode: 0o600 });
  const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../../packages/pretend-rails/src/bank.mjs')], {
    env: { APP_ENV: 'test', RAIL_BANK: 'stand-in', RAIL_BANK_URL: 'http://127.0.0.1:0', RAIL_BANK_SECRET_FILE: file, TEST_BANK_FILE: book },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await once(child, 'exit');
    rmSync(dir, { recursive: true, force: true });
  });
  const [port] = await once(child.stdout.setEncoding('utf8'), 'data');
  return { url: `http://127.0.0.1:${port.trim()}`, file, book };
}
const life = { me: '0xme', id: 'u1', route: '0xroute', exchange: null, payer: null, begun: 0n, cards: [] };
/** 300 came into Spending. `free` is what our own service says is left of it, and the landlord's side is the bank's statement as it stands. */
const sum = (free, { transfers }) =>
  adds(
    {
      ...{ summary: { equity: '0' }, fills: [], funding: [], departures: [], wallet: 0n, mine: [], routed: [], firm: [] },
      standing: { free, beside: '0' },
      landlord: transfers,
      book: [{ kind: 'fund', from_user: 'partner:incoming-payments', to_user: 'u1', amount: '300' }],
    },
    life,
  );

test('a transfer counts once by the bank’s own statement, a return gives all of it back, and a cent shows', async (t) => {
  const bank = await opens(t);
  const statement = () => askBank(bank, { op: 'statement' });
  const send = async (ref, token, minor) => {
    const { debit, fee, currency } = await askBank(bank, { op: 'quote', token, minor });
    return askBank(bank, { op: 'submit', ref, token, minor, debit, fee, currency });
  };
  const holds = async (free, paid) => {
    const s = sum(free, await statement());
    assert.equal(s.off, 0n, line(s));
    assert.equal(said(s.parts['paid by the bank']), paid);
    for (const wrong of [cents(free) - 10_000n, cents(free) + 10_000n])
      assert.notEqual(sum(said(wrong), await statement()).off, 0n, `${said(wrong)} passed for ${free}`);
  };
  await holds('300', '0.00');
  assert.equal((await send('rent', 'gb', '8000')).debit, '10000');
  // Asked again after a lost answer, it is the same transfer.
  await send('rent', 'gb', '8000');
  await holds('200', '100.00');
  await send('back', 'returned', '4000');
  await holds('150', '150.00');
  await moveClock(bank, 4 * 864e5);
  assert.deepEqual(
    (await statement()).transfers.map((x) => [x.ref, x.state]),
    [
      ['rent', 'arrived'],
      ['back', 'returned'],
    ],
  );
  await holds('200', '100.00');
  // No transfer here costs a fee, so one is written into the statement by hand: it has to count as well, and once.
  const { transfers } = await statement();
  const dearer = transfers.map((x) => (x.ref === 'rent' ? { ...x, fee: '25' } : x));
  assert.equal(sum('199.75', { transfers: dearer }).off, 0n);
  assert.equal(said(sum('200', { transfers: dearer }).off), '0.25');
});
test('whoever has the key of another bank gets no statement', async (t) => {
  const [bank, other] = [await opens(t), await opens(t)];
  await assert.rejects(askBank({ ...bank, file: other.file }, { op: 'statement' }), /answered 401/);
});
