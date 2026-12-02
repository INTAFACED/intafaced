// garden/no-raw-ledger-post on planted files: a post handed straight to the ledger fires, on every receiver a service
// names it by (`ledger`, `this.ledger`, `deps.ledger?.`, `svc.ledgerClient`), and the message names the postRecipe door;
// an HTTP client's `.post(`, the ledger's own code and a test file stay quiet. The count command reads the same findings.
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
const RULE = 'garden/no-raw-ledger-post';

/** oxlint's JSON diagnostics over planted files, linted with the root config. */
function lint(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-raw-ledger-post-'));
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

const SHARE = 'services/svc-trade/src/copy/new-share.ts';
const PAYOUT = 'services/svc-campaigns/src/new-payout.ts';

test('a post handed to the ledger fires on every receiver and names the postRecipe door', skip, () => {
  const diagnostics = lint({
    // The past mistake, as services/svc-trade/src/copy/venue-fee-share.ts wrote it in commit 32cae3d8e6, plus the other receivers.
    [SHARE]: [
      "import { recipes } from '@intafaced/ledger-client';",
      'export async function share(deps: { ledger: { post(r: unknown): Promise<{ id: string }> } }, input: never) {',
      '  const tx = await deps.ledger.post(recipes.feeShareOwe(input));',
      '  await deps.ledger?.post({ ...recipes.feeShareOwe(input), idempotencyKey: `x` });',
      '  return tx;',
      '}',
    ].join('\n'),
    [PAYOUT]: [
      'export class Payouts {',
      '  constructor(private readonly ledger: { post(r: unknown): Promise<unknown> }, private readonly svc: { ledgerClient: { post(r: unknown): Promise<unknown> } }) {}',
      '  async pay(r: unknown) { await this.ledger.post(r); await (this.svc.ledgerClient as never as { post(r: unknown): Promise<unknown> }).post(r); }',
      '}',
      'export const go = (ledger: { post(r: unknown): Promise<unknown> }, r: unknown) => ledger.post(r);',
    ].join('\n'),
  });
  const { total, files } = countOf(diagnostics, RULE);
  assert.deepEqual(files, { [PAYOUT]: 3, [SHARE]: 2 });
  assert.equal(total, 5);
  for (const d of diagnostics.filter((x) => x.code === 'garden(no-raw-ledger-post)'))
    assert.match(d.message, /a ledger post the caller assembled: post the recipe by name and inputs through the ledger's postRecipe door/u);
});

test("an HTTP client's post, the ledger's own code and tests stay quiet", skip, () => {
  const raw = 'export const go = (ledger: { post(r: unknown): Promise<unknown> }, r: unknown) => ledger.post(r);';
  const diagnostics = lint({
    [SHARE]: [
      'export async function send(http: { post(u: string): Promise<unknown> }, client: { post(u: string): Promise<unknown> }) {',
      "  await http.post('/x');",
      "  await client.post('/ledger');",
      "  const ledgerUrl = 'u'; await fetch(ledgerUrl, { method: 'POST' });",
      '}',
    ].join('\n'),
    'packages/ledger-client/src/post-recipe-client.ts': raw,
    'services/svc-ledger/src/s2s.ts': raw,
    'services/svc-trade/src/copy/new-share.test.ts': raw,
    'services/svc-trade/src/spot/__tests__/fixture.ts': raw,
    'services/svc-trade/src/testing/memory.ts': raw,
    'apps/customer/tests/real-app/J-x.pw.mjs': raw,
  });
  assert.deepEqual(countOf(diagnostics, RULE), { total: 0, files: {} });
});
