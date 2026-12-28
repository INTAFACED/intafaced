import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readKernelStart } from './local-test-state.mjs';
import { olderFiles } from './older-files.mjs';
import { removedAtExit } from './temp-dir.test-util.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** A checkout of its own, whose build tools are stand-ins: they write down what they were asked and what the build note said then. */
function box() {
  const root = removedAtExit(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'build-beside-'))));
  const at = (...p) => path.join(root, ...p);
  const put = (file, text, mode) => {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), text, { mode });
  };
  fs.cpSync(path.join(REPO, 'tooling'), at('repo/tooling'), { recursive: true, filter: (f) => !/node_modules$|\.test\.mjs$/.test(f) });
  const app = path.join(REPO, 'apps/customer');
  for (const name of fs.readdirSync(app).filter((n) => n === 'deployment' || n.endsWith('.conf')))
    fs.cpSync(path.join(app, name), at('repo/apps/customer', name), { recursive: true });
  put('repo/packages/db/src/index.ts', 'one');
  const git = (...args) => {
    const who = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
    const r = spawnSync('git', [...who, ...args], { cwd: at('repo'), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q');
  git('add', 'packages');
  git('commit', '-qm', 'the version that serves');
  const served = git('rev-parse', 'HEAD');
  put('repo/packages/db/src/index.ts', 'two');
  git('commit', '-qam', 'the next version');
  put('repo/apps/customer/dist/index.html', 'served');
  put('repo/apps/customer/dist/assets/room-1a2b3c4d.js', 'a room of the served page');
  put('state/build-stamp.json', JSON.stringify({ head: served, repo: at('repo') }));
  try {
    fs.mkdirSync(at('bin'));
    fs.linkSync(process.execPath, at('bin/node'));
  } catch {
    fs.copyFileSync(process.execPath, at('bin/node'));
  }
  const tool = (name, body) => put(`bin/${name}`, `#!/bin/sh\n${body}\n`, 0o755);
  tool(
    'pnpm',
    `echo "$(grep -c '"head": null' '${at('state/build-stamp.json')}') $*" >> '${at('asked')}'
for a in "$@"; do case "$a" in --outDir=*) mkdir -p "\${a#--outDir=}"; echo next > "\${a#--outDir=}/index.html";; esac; done
case "$*" in *"$(cat '${at('fails')}' 2>/dev/null || echo nothing-fails)"*) exit 1;; esac`,
  );
  tool(
    'cargo',
    'mkdir -p "$CARGO_TARGET_DIR/release"; for a in "$@"; do case "$a" in svc-*) : > "$CARGO_TARGET_DIR/release/$a";; esac; done',
  );
  const disk = (gb) => tool('df', `echo head; echo "/dev/x 1 1 ${gb * 1024 * 1024} 1% /"`);
  disk(100);
  const build = (...flags) => {
    fs.rmSync(at('asked'), { force: true });
    const env = {
      PATH: `${at('bin')}:${process.env.PATH}`,
      HOME: root,
      LOCAL_STACK_STATE: at('state'),
      LOCAL_STACK_PROFILE: 'launch-desk',
      // As the beta does: a slot of its own, so it never queues for a shared one.
      LOCAL_STACK_SLOT: '1',
    };
    const r = spawnSync(at('bin/node'), [at('repo/tooling/scripts/local-test-stack.mjs'), 'build', ...flags], { env, encoding: 'utf8' });
    const asked = fs.existsSync(at('asked')) ? fs.readFileSync(at('asked'), 'utf8').trim().split('\n') : [];
    return { status: r.status, asked, said: `${r.stdout}${r.stderr}` };
  };
  const note = () => JSON.parse(fs.readFileSync(at('state/build-stamp.json'), 'utf8'));
  const page = () => fs.readFileSync(at('repo/apps/customer/dist/index.html'), 'utf8').trim();
  return { at, put, build, note, page, disk, next: git('rev-parse', 'HEAD') };
}

// Catches: testers closed out for a whole build (project-state#5207), a page whose files leave before the restart, and a
// build that broke off and still counts as built, so the way back starts half of a version (its exam, 23 December).
test('a build beside a running stack leaves it alone, builds the Customer app last, and counts as built only once it is whole', async () => {
  const { at, put, build, note, page, disk, next } = box();
  const argv = [process.execPath, '-e', 'setInterval(()=>{},1e3)'];
  const edge = spawn(argv[0], argv.slice(1), { stdio: 'ignore' });
  try {
    await once(edge, 'spawn');
    const record = { pid: edge.pid, argv, startedAt: new Date().toISOString(), kernelStart: readKernelStart(edge.pid) };
    put('state/run/processes.json', JSON.stringify({ edge: record }));
    const alone = build();
    assert.deepEqual([alone.status, alone.asked], [2, []], `without --beside it refuses: ${alone.said}`);

    disk(1);
    assert.deepEqual([build('--beside').status, page()], [1, 'served'], 'a full disk is refused before anything is touched');
    assert.notEqual(note().head, null);
    disk(100);

    put('fails', '--filter @intafaced/customer run build');
    const broken = build('--beside');
    assert.equal(broken.status, 1, broken.said);
    assert.deepEqual([note().head, page()], [null, 'served'], 'a build that broke off is not built, and the served page stays');

    fs.rmSync(at('fails'));
    const whole = build('--beside');
    assert.equal(whole.status, 0, whole.said);
    assert.match(whole.asked.at(-1), /@intafaced\/customer run build/, 'the Customer app goes last');
    assert.ok(
      whole.asked.length > 2 && whole.asked.every((line) => line.startsWith('1 ')),
      `not built, from its first step to its last: ${whole.asked.join(' | ')}`,
    );
    assert.deepEqual([note().head, page()], [next, 'next']);
    const room = olderFiles(at('state/older-files/customer')).file('room-1a2b3c4d.js');
    assert.equal(room && fs.readFileSync(room, 'utf8'), 'a room of the served page', 'a page that is still open finds its rooms');
    assert.equal(edge.exitCode, null, 'what serves was never touched');
  } finally {
    edge.kill('SIGKILL');
  }
});
