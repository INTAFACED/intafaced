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
const RULE = 'garden/no-call-by-name';

function lint(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-call-by-name-'));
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

test("each caller that hands a helper the call's name by a string is a finding, the helper's own file or another", skip, () => {
  const ROOM = 'apps/customer/src/features/money/bank-account/AccountRoom.tsx';
  const BANNER = 'apps/customer/src/features/money/bank-overview/Banner.tsx';
  const diagnostics = lint({
    [ROOM]: [
      'export function useAccountRead(procedure: string, schema: S, version: number) {',
      "  return api.query('bank', `bankAccount.${procedure}`, {}, schema);",
      '}',
      'function useBank(procedure: string, input: unknown, schema: S, base: string, rev = 0) {',
      "  return useResource(() => api.query('bank', procedure, input, schema), base);",
      '}',
      'function useOverview(name: string) { return useBank(name, {}, s, "-"); }',
      'function useChange(after: () => void) {',
      '  async function run(procedure: string, body: unknown, schema: S) {',
      "    return api.mutate('bank', procedure, body, schema);",
      '  }',
      '  return { run, busy };',
      '}',
      "const a = useAccountRead('onboarding', s, 0);",
      "const b = useBank('businessTeam.roles', input, s, key, rev);",
      "const c = useOverview('businessTeam.overview');",
      "function One() { const change = useChange(() => {}); change.run('businessTeam.approve', {}, s); }",
      "function Two() { const change = useChange(() => {}); void change.run('businessTeam.reject', {}, s); }",
      'const d = useBank(name, input, s, key);',
      "const e = useChange(() => {}).busy; const f = other.run('businessTeam.approve');",
    ].join('\n'),
    [BANNER]: [
      "import { useAccountRead } from '../bank-account/AccountRoom';",
      "const read = useAccountRead('onboarding', s, 0);",
      'function run(x: string) { return 1; }',
    ].join('\n'),
  });
  const helper = diagnostics.filter((d) => d.message.startsWith("a helper given the call's name"));
  assert.deepEqual(
    helper.map((d) => `${d.filename} ${/`([^`]+)`/u.exec(d.message)[1]}`).sort(),
    [`${BANNER} useAccountRead`, `${ROOM} run`, `${ROOM} run`, `${ROOM} useAccountRead`, `${ROOM} useBank`, `${ROOM} useOverview`].sort(),
  );
  assert.deepEqual(countOf(diagnostics, RULE), { total: 9, files: { [ROOM]: 8, [BANNER]: 1 } });
  for (const d of helper) assert.match(d.message, /api\.call\(<RECORD>, input\)/u);
});
