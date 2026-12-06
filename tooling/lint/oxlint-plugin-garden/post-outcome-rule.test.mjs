// garden/no-hand-post-outcome on planted files: the past mistakes fire (svc-trade's own hold-refusal list, never-sent
// reading and in-flight wait from services/svc-trade/src/spot/hold-outcome.ts at 7ce5c26805, intafaced#12410; the
// `err.code === 'ledger.insufficient_funds'` release from services/svc-trade/src/convert/settle.ts at 535962bc21), each
// message names refusedWith; the one way (also under an alias), a copy table, a built error, the key-taken code, other files and tests stay quiet.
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
const RULE = 'garden/no-hand-post-outcome';

/** oxlint's JSON diagnostics over planted files, linted with the root config. */
function lint(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-post-outcome-'));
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

const HOLD = 'services/svc-trade/src/spot/new-hold-outcome.ts';
const SETTLE = 'services/svc-trade/src/convert/new-settle.ts';

test('a hand reading of a failed post fires, and the message names refusedWith', skip, () => {
  const diagnostics = lint({
    [HOLD]: [
      "import { LedgerError } from '@intafaced/ledger-client';",
      'export const HOLD_UNKNOWN_IN_FLIGHT_BOUND_SECONDS = 7 * 60;',
      'const DEFINITE_HOLD_REFUSAL_CODES = new Set([',
      "  'ledger.insufficient_funds',",
      "  'ledger.invalid_entry',",
      "  'ledger.unbalanced',",
      "  'ledger.owner_identity_space',",
      "  'ledger.frozen',",
      "  'ledger.unauthenticated',",
      "  'ledger.freeze_attributed',",
      "  'ledger.caller_unbound',",
      "  'ledger.caller_forbidden',",
      ']);',
      "const NEVER_SENT_CAUSE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);",
      'export function classifyHoldPostError(err: unknown): string {',
      "  if (err instanceof LedgerError && DEFINITE_HOLD_REFUSAL_CODES.has(err.code)) return 'refused';",
      "  return NEVER_SENT_CAUSE_CODES.size > 0 ? 'unsent' : 'unknown';",
      '}',
    ].join('\n'),
    [SETTLE]: [
      "import { InsufficientFundsError, LedgerError } from '@intafaced/ledger-client';",
      "const FROZEN = 'ledger.frozen';",
      'export async function settle(ledger: { postRecipe(r: unknown): Promise<unknown> }, plan: { hold: unknown; holdRelease: unknown }) {',
      '  try { await ledger.postRecipe(plan.hold); } catch (err) {',
      "    if (err instanceof LedgerError && err.code === 'ledger.insufficient_funds') await ledger.postRecipe(plan.holdRelease);",
      "    if (!(err instanceof LedgerError) || err.code !== 'ledger.frozen') throw err;",
      '    switch ((err as LedgerError).code) {',
      "      case 'ledger.unauthenticated': return;",
      '    }',
      "    if (['ledger.invalid_entry'].includes((err as LedgerError).code)) return;",
      '    if ((err as LedgerError).code === `ledger.unbalanced`) return;',
      '    if (err instanceof InsufficientFundsError) await ledger.postRecipe(plan.holdRelease);',
      '    if ((err as LedgerError).code === FROZEN) return;',
      '  }',
      '}',
    ].join('\n'),
  });
  const { total, files } = countOf(diagnostics, RULE);
  // hold: the in-flight copy, nine listed codes, three socket codes; settle: two comparisons, a case, an array entry,
  // a template string, an instanceof and a named copy of a code.
  assert.deepEqual(files, { [HOLD]: 13, [SETTLE]: 7 });
  assert.equal(total, 20);
  for (const d of diagnostics.filter((x) => x.code === 'garden(no-hand-post-outcome)')) {
    assert.match(d.message, /decide with '@intafaced\/ledger-client': `refusedWith\(err, \['ledger\.<code>'\]\)`/u);
    assert.match(d.message, /Site by site: tooling\/lint\/post-outcome\/RECIPE\.md/u);
  }
});

test('the one way, copy tables, a built error, the key-taken code, other files and tests stay quiet', skip, () => {
  const bad = "export const r = (e: { code: string }) => e.code === 'ledger.insufficient_funds';";
  const diagnostics = lint({
    [SETTLE]: [
      "import { refusedWith, refusedWith as refused, provesPostNotCommitted, POST_IN_FLIGHT_BOUND_SECONDS } from '@intafaced/ledger-client';",
      'export const wait = POST_IN_FLIGHT_BOUND_SECONDS;',
      "export const short = (err: unknown) => refusedWith(err, ['ledger.insufficient_funds', 'ledger.frozen']);",
      "export const shortAgain = (err: unknown) => refused(err, ['ledger.insufficient_funds']);",
      'export const free = (err: unknown) => provesPostNotCommitted(err);',
      "export const COPY = { 'ledger.insufficient_funds': 'notEnough', 'ledger.frozen': 'paused' };",
      "export const built = { code: 'ledger.insufficient_funds', message: 'short' };",
      "export const taken = (e: { code: string }) => e.code === 'ledger.idempotency_conflict';",
      "export const read = (e: { code: string }) => e.code === 'ledger.history_cursor_invalid';",
    ].join('\n'),
    // a chain RPC's socket codes, in a file that does not talk to the ledger
    'services/svc-indexer/src/chain/availability.ts': "export const DOWN = new Set(['ECONNREFUSED', 'ENOTFOUND']);",
    'packages/ledger-client/src/post-outcome.ts': bad,
    'services/svc-ledger/src/door.ts': bad,
    'apps/customer/src/data/refusal.ts': bad,
    'services/svc-trade/src/convert/new-settle.test.ts': bad,
    'services/svc-trade/src/testing/memory.ts': bad,
  });
  assert.deepEqual(countOf(diagnostics, RULE), { total: 0, files: {} });
});
