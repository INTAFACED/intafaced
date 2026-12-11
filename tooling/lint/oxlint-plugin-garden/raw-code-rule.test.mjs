// garden/no-raw-code-on-screen on planted files, each a past mistake as it was written: it fires on the sign-in form before
// its fix (#13187, PR #13202: a refusal's bare code under the form) and on the flatten verdict before its fix (#13366,
// PR #13499: the all-clear time printed as the stored ISO string), and names the fix; it stays quiet on both fixed forms,
// on a code that is not a failure's (a referral code made to be shared), and in a test file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden(no-raw-code-on-screen)';
const DIR = 'apps/customer/src/features/public';

/** Each planted file's findings of this rule, as unix-format lines. */
function findings(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-raw-code-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'unix', ...Object.keys(files)], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return out.split('\n').filter((l) => l.includes(RULE));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const at = (out, file, line) => out.find((l) => l.startsWith(`${file}:${line}:`));

// AuthForm.tsx before #13202 (#13187), the lines under the form.
const AUTH_BEFORE = [
  'export function Note({ result }) {',
  '  return (',
  '    <div>',
  '      {result.code && <small lang="zxx">{result.code}</small>}',
  '    </div>',
  '  );',
  '}',
].join('\n');
const AUTH_AFTER = AUTH_BEFORE.replace('<small lang="zxx">{result.code}</small>', '<RefusalReference code={result.code} />');
// VenueFlatten.tsx before #13499 (#13366), the all-clear verdict.
const FLATTEN_BEFORE = [
  'export function Verdict({ verdict, t, timeZone }) {',
  '  return (',
  '    <>',
  "      {t('All clear')}{' '}",
  '      <time dateTime={verdict.readAt}>{verdict.readAt}</time>',
  '    </>',
  '  );',
  '}',
].join('\n');
const FLATTEN_AFTER = FLATTEN_BEFORE.replace('>{verdict.readAt}</time>', '>{stamp(verdict.readAt, timeZone)}</time>');
const REFERRAL = ['export function Share({ invite }) {', '  return <p>{invite.code}</p>;', '}'].join('\n');

// Catches: the rule going quiet on the shapes of #13187 and #13366 (a change to its failure-owner names or to how it walks a
// `&&`, `??` or <time> child), which no type or other test would see: the rule is the only reader of these lines.
test('fires on the two past mistakes as they were written, and names the fix', { skip }, () => {
  const out = findings({ [`${DIR}/AuthForm.tsx`]: AUTH_BEFORE, [`${DIR}/VenueFlatten.tsx`]: FLATTEN_BEFORE });
  assert.match(at(out, `${DIR}/AuthForm.tsx`, 4) ?? '', /`code` is printed as it is: .*RefusalReference/, out.join('\n'));
  assert.match(at(out, `${DIR}/VenueFlatten.tsx`, 5) ?? '', /`readAt` is printed as it is: .*locale's formatter/, out.join('\n'));
  assert.equal(out.length, 2, out.join('\n'));
});

// Catches: the rule firing on the fixed forms or on a referral code, which would teach builders to suppress it on sight
// and let the class back in; no other check runs the rule on these shapes.
test('stays quiet on the fixed forms, on a code made to be shared, and in a test file', { skip }, () => {
  const out = findings({
    [`${DIR}/AuthForm.tsx`]: AUTH_AFTER,
    [`${DIR}/VenueFlatten.tsx`]: FLATTEN_AFTER,
    [`${DIR}/Share.tsx`]: REFERRAL,
    [`${DIR}/AuthForm.render.test.tsx`]: AUTH_BEFORE,
  });
  assert.deepEqual(out, []);
});
