// garden/no-unlocked-read-modify-write on planted files: the past mistake fires (services/svc-trade/src/futures/
// matched-orders.ts `settleLiquidationBook` at 4ab7bf4ad4: the position and its rung read without a lock, a release
// posted from the read, the row written back after), and its message names claimRow; claimRow, a locked read, a read of
// a table the function never writes, a function that posts nothing, other folders and tests stay quiet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countOf } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden/no-unlocked-read-modify-write';

/** oxlint's JSON diagnostics over planted files, linted with the root config. */
function lint(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-unlocked-read-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', ...Object.keys(files)], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return JSON.parse(out).diagnostics ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SETTLE = 'services/svc-trade/src/futures/new-settle.ts';

test('the liquidation settlement that wedged after a funding charge fires twice, and the message names claimRow', skip, () => {
  const diagnostics = lint({
    [SETTLE]: [
      'export class Book {',
      '  async settleLiquidationBook(orderId, rungId) {',
      '    const [position] = await this.deps.sql`',
      '      SELECT id, user_id, status, size, margin_current, margin_asset',
      '        FROM trade.positions WHERE id = ${orderId}',
      '    `;',
      "    if (!position || position.status !== 'open') return null;",
      '    const [rung] = await this.deps.sql`SELECT state FROM trade.liquidation_rungs WHERE rung_id = ${rungId}`;',
      "    if (!rung || rung.state !== 'planned') return null;",
      '    const margin = position.margin_current;',
      '    await this.deps.ledger.postRecipe({ releaseId: `${orderId}:release`, amount: margin / 2n });',
      '    await this.deps.sql.begin(async (tx) => {',
      '      await tx`SELECT id FROM trade.positions WHERE id = ${position.id} FOR UPDATE`;',
      '      const [live] = await tx`SELECT state FROM trade.liquidation_rungs WHERE rung_id = ${rungId} FOR UPDATE`;',
      "      if (!live || live.state !== 'planned') return;",
      '      await tx`',
      '        UPDATE trade.positions SET margin_current = margin_current - ${margin / 2n}::numeric',
      "         WHERE id = ${position.id} AND status = 'open' AND margin_current = ${margin}::numeric",
      '      `;',
      "      await tx`UPDATE trade.liquidation_rungs SET state = 'posted' WHERE rung_id = ${rungId}`;",
      '    });',
      '  }',
      '}',
      '',
    ].join('\n'),
  });
  const mine = diagnostics.filter((d) => String(d.code).includes('no-unlocked-read-modify-write'));
  assert.equal(countOf(diagnostics, RULE).total, 2, JSON.stringify(mine.map((d) => d.message)));
  assert.match(mine[0].message, /`trade\.(positions|liquidation_rungs)` read without its row lock/);
  for (const d of mine) assert.match(d.message, /claimRow/);
});

test('claimRow, a locked read, a read-only table, a function that posts nothing, other folders and tests stay quiet', skip, () => {
  const settled = [
    "import { claimRow } from '@intafaced/db';",
    'export async function settle(sql, ledger, id) {',
    '  const plan = await claimRow(sql, {',
    '    lock: (tx) => tx`SELECT margin_current FROM trade.positions WHERE id = ${id} FOR UPDATE`,',
    '    decide: async ([row], tx) => {',
    '      await tx`UPDATE trade.positions SET margin_current = margin_current - ${row.margin_current} WHERE id = ${id}`;',
    '      return row.margin_current;',
    '    },',
    '  });',
    '  const [market] = await sql`SELECT symbol FROM trade.markets WHERE id = ${id}`;',
    '  await ledger.postRecipe({ id, plan, symbol: market.symbol });',
    '  await sql`DELETE FROM trade.payouts WHERE id = ${id}`;',
    '}',
    'export async function lockedHandCopy(sql, ledger, id) {',
    '  await sql.begin(async (tx) => {',
    '    const [row] = await tx`SELECT margin_current FROM trade.positions WHERE id = ${id} FOR NO KEY UPDATE`;',
    '    await ledger.postRecipe({ id, amount: row.margin_current });',
    '    await tx`UPDATE trade.positions SET margin_current = 0 WHERE id = ${id}`;',
    '  });',
    '}',
    'export async function noPost(sql, id) {',
    '  const [row] = await sql`SELECT size FROM trade.positions WHERE id = ${id}`;',
    '  await sql`UPDATE trade.positions SET size = ${row.size} WHERE id = ${id}`;',
    '}',
    '',
  ].join('\n');
  const copy = [
    'export async function f(sql, ledger, id) {',
    '  const [row] = await sql`SELECT margin_current FROM trade.positions WHERE id = ${id}`;',
    '  await ledger.postRecipe({ id, amount: row.margin_current });',
    '  await sql`UPDATE trade.positions SET margin_current = 0 WHERE id = ${id}`;',
    '}',
    '',
  ].join('\n');
  const diagnostics = lint({
    'services/svc-trade/src/futures/settled.ts': settled,
    'services/svc-trade/src/futures/settle.test.ts': copy,
    'services/svc-ledger/src/own.ts': copy,
    'packages/db/src/own.ts': copy,
    'apps/customer/src/own.ts': copy,
  });
  assert.equal(
    countOf(diagnostics, RULE).total,
    0,
    JSON.stringify(diagnostics.filter((d) => String(d.code).includes('unlocked')).map((d) => `${d.filename}: ${d.message}`)),
  );
});

test('the same hand copy in a service file fires once per unlocked read of the written table', skip, () => {
  const diagnostics = lint({
    'services/svc-pay/src/new-refund.ts': [
      'export const refund = async (sql, deps, id) => {',
      '  const [row] = await sql`SELECT amount FROM pay.refunds r JOIN pay.payments p ON p.id = r.payment_id WHERE r.id = ${id}`;',
      '  await deps.ledgerClient.post({ id, amount: row.amount });',
      "  await sql`UPDATE pay.refunds SET state = 'sent' WHERE id = ${id}`;",
      '};',
      '',
    ].join('\n'),
  });
  assert.equal(countOf(diagnostics, RULE).total, 1);
});
