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
const RULE = 'garden(no-plain-gh)';

function findings(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-one-gh-'));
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
    return out
      .split('\n')
      .filter((l) => l.includes(RULE))
      .map((l) => {
        const [file, line] = l.split(':');
        return { at: `${file}:${line}`, message: l };
      });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ciTime = `
import { execFileSync } from 'node:child_process';
const gh = (path) => {
  return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 1 << 26 }));
};
console.log(gh('rate_limit'));
`;

const f2Survivors = `
import { execFileSync } from 'node:child_process';
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' });
const git = (...a) => run('git', a);
const gh = (...a) => run('gh', a);
console.log(git('status'), gh('api', 'rate_limit'));
`;

// Catches: a CI script that asks GitHub through a plain gh call and goes red on a change that did nothing wrong when the
// hourly budget is spent, as the CI time and F2 survivors ceilings did on 12 Dec 2026.
test('the two scripts that went red on a spent budget are refused, naming runGh (#15507)', { skip }, () => {
  const found = findings({ 'tooling/ci/ci-time.mjs': ciTime, 'tooling/ci/f2-survivors.mjs': f2Survivors });
  assert.deepEqual(found.map((f) => f.at).toSorted(), ['tooling/ci/ci-time.mjs:4', 'tooling/ci/f2-survivors.mjs:5']);
  assert.match(found[0].message, /runGh\(args\)/);
});
