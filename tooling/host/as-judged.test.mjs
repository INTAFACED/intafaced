// What a real server builds is what was judged, also when its first start broke off or it comes back (host.mjs).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const FILE = 'tooling/host/countries.mjs';

/** A checkout of its own with a docker and a network that only write down that they were asked. */
function machine(t) {
  const root = mkdtempSync(join(tmpdir(), 'as-judged-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['host', 'ci', 'scripts', 'infra']) cpSync(join(REPO, 'tooling', dir), join(root, 'tooling', dir), { recursive: true });
  const bin = join(root, '.bin');
  const asked = join(root, '.asked');
  mkdirSync(bin);
  for (const name of ['docker', 'curl']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> ${asked}\nexit 1\n`);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(root, '.gitignore'), '.env*\n.bin\n.asked\nnode_modules\n');
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.test', '-c', 'commit.gpgsign=false', ...args], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'judged', '--no-verify');
  const judged = git('rev-parse', 'HEAD');
  mkdirSync(join(root, '.env.d', 'countries'), { recursive: true });
  const written = (as) =>
    writeFileSync(join(root, '.env.d', 'host.json'), JSON.stringify({ as, site: 'x.test', commit: judged, files: [], unfinished: true }));
  const host = (...args) => {
    rmSync(asked, { force: true });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, https_proxy: 'http://127.0.0.1:1' };
    const out = spawnSync(process.execPath, ['tooling/host/host.mjs', ...args], { cwd: root, encoding: 'utf8', env, timeout: 60_000 });
    return { text: out.stdout + out.stderr, asked: existsSync(asked) };
  };
  return { root, git, written, host };
}

// Catches: a start that broke off goes on with another version, or with a file somebody changed since, and the server calls it the judged one.
test('a first start that broke off goes on only with the version that was judged, and with no file changed since', (t) => {
  const { root, git, written, host } = machine(t);
  for (const as of ['production', 'copy']) {
    written(as);
    appendFileSync(join(root, FILE), '\n// by hand\n');
    const changed = host('first');
    assert.match(changed.text, /changed by hand/, as);
    assert.equal(changed.asked, false, 'nothing was built');

    git('commit', '-qam', 'another version', '--no-verify');
    const other = host('first');
    assert.match(other.text, /is what was judged/, as);
    assert.equal(other.asked, false, 'nothing was built');
    git('reset', '-q', '--hard', 'HEAD~1');
  }
});

// Catches: the same on the machine that takes the place of a lost one. It is said while that machine is still empty, so it can be tried again.
test('a machine comes back only from a checkout nobody changed', (t) => {
  const { root, host } = machine(t);
  rmSync(join(root, '.env.d'), { recursive: true });
  const sheet = join(root, '.env-sheet');
  writeFileSync(sheet, 'AS=production\n');
  appendFileSync(join(root, FILE), '\n// by hand\n');
  const changed = host('back', sheet);
  assert.match(changed.text, /changed by hand/);
  assert.equal(changed.asked, false, 'nothing was looked for');
});
