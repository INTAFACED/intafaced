import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

// Catches: two builders on one computer, and a number that was mistaken or has gone on to the other steers or stops the other's tester.
// The real commands run against a GitHub that is a folder: `gh` is a small program, and the branches lie in a repository beside it.

const WALK = path.join(import.meta.dirname, 'walk.mjs');

/** Answers what walk.mjs asks: the run of a commit, its artifacts, one of them as a zip, and a cancel, which it writes down. */
const GH = String.raw`#!/usr/bin/env node
const fs = require('node:fs');
const zlib = require('node:zlib');
const dir = process.env.FAKE_GITHUB;
const args = process.argv.slice(2);
const route = args.find((a) => a.startsWith('repos/')).replace('repos/INTAFACED/intafaced/actions/', '');
const json = (body) => process.stdout.write('HTTP/2.0 200 OK\r\netag: "x"\r\n\r\n' + JSON.stringify(body));
const zip = (name, text) => {
  const [n, d] = [Buffer.from(name), Buffer.from(text)];
  const same = Buffer.alloc(26);
  same.writeUInt16LE(20, 0);
  same.writeUInt32LE(zlib.crc32(d), 10);
  same.writeUInt32LE(d.length, 14);
  same.writeUInt32LE(d.length, 18);
  same.writeUInt16LE(n.length, 22);
  const local = Buffer.concat([Buffer.from('PK\x03\x04'), same, n, d]);
  const central = Buffer.concat([Buffer.from('PK\x01\x02\x14\x00'), same, Buffer.alloc(14), n]);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06');
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, end]);
};
let m;
if ((m = /^runs\/(\d+)\/cancel$/.exec(route))) fs.appendFileSync(dir + '/cancelled', m[1] + '\n');
else if ((m = /^runs\?head_sha=([0-9a-f]+)/.exec(route)))
  json({ workflow_runs: [{ id: parseInt(m[1].slice(0, 8), 16), name: 'Walk', html_url: 'https://run.invalid' }] });
else if ((m = /^runs\/(\d+)\/artifacts.*name=(\w+)/.exec(route))) json({ artifacts: [{ id: m[2] }] });
else if ((m = /^artifacts\/(\w+)\/zip$/.exec(route)))
  process.stdout.write(zip('answer.json', JSON.stringify({ ok: true, said: m[1] === 'ready' ? '1,000' : 'did it\n' })));
else process.exit(1);
`;

/** When the file `swap` lies there, the number goes on to somebody else during the push: before it is refused, or after it went in. */
const hook = (when) => `#!/bin/sh
cat > /dev/null
[ "$(cat "$FAKE_GITHUB/swap" 2> /dev/null)" = ${when} ] || exit 0
rm "$FAKE_GITHUB/swap"
cp "$FAKE_GITHUB/next.json" "$WALKS_HOME/g1/tester.json"
printf 'the process of ben' > "$WALKS_HOME/g1/held"
${when === 'refused' ? 'echo "non-fast-forward" >&2; exit 1' : ''}
`;

function computer(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'walks-whose-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const [home, far, bin] = ['home', 'github', 'bin'].map((name) => path.join(dir, name));
  for (const d of [home, bin]) mkdirSync(d);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const script = (file, text) => (writeFileSync(file, text), chmodSync(file, 0o755));

  git('init', '-q', '-b', 'main', far);
  for (const d of ['tooling/walk', '.github/workflows']) mkdirSync(path.join(far, d), { recursive: true });
  cpSync(WALK, path.join(far, 'tooling/walk/walk.mjs'));
  writeFileSync(path.join(far, '.github/workflows/walk.yml'), 'name: Walk\n');
  git('-C', far, 'add', '.');
  git('-C', far, '-c', 'user.name=walk', '-c', 'user.email=walk@local-test.invalid', 'commit', '-q', '-m', 'one');
  git('-C', far, 'branch', 'walks/root');
  git('-C', far, 'config', 'uploadpack.allowFilter', 'true');
  git('-C', far, 'config', 'core.hooksPath', path.join(far, '.git/hooks'));
  mkdirSync(path.join(far, '.git/hooks'), { recursive: true });
  script(path.join(far, '.git/hooks/pre-receive'), hook('refused'));
  script(path.join(far, '.git/hooks/post-receive'), hook('taken'));
  git('init', '-q', '--bare', path.join(home, 'repo.git'));
  git('-C', path.join(home, 'repo.git'), 'remote', 'add', 'origin', `file://${far}`);
  script(path.join(bin, 'gh'), GH);

  const file = (n, name) => path.join(home, n, name);
  return {
    far: (...args) => git('-C', far, ...args),
    file,
    tester: (n) => JSON.parse(readFileSync(file(n, 'tester.json'), 'utf8')),
    branch() {
      return `walks/${readFileSync(path.join(home, 'name'), 'utf8')}-1`;
    },
    /** All other numbers are taken, so the next start gets g1 again. */
    onlyOne() {
      for (let i = 2; i <= 40; i++) {
        mkdirSync(path.join(home, `g${i}`), { recursive: true });
        writeFileSync(file(`g${i}`, 'held'), 'somebody');
      }
    },
    /** While the next step is pushed, g1 becomes `next`. */
    swap(when, next) {
      writeFileSync(path.join(dir, 'next.json'), JSON.stringify(next));
      writeFileSync(path.join(dir, 'swap'), when);
    },
    /** Every run cancelled so far, once `run` is among them: the command leaves the cancel to a program of its own. */
    cancelled(run) {
      const file = path.join(dir, 'cancelled');
      const all = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []);
      return new Promise((done) => {
        const watcher = watch(dir, () => look());
        const look = () => {
          if (run !== undefined && !all().includes(`${run}`)) return;
          watcher.close();
          done(all());
        };
        look();
      });
    },
    /** One command as this chat types it. `ids` are the names the chat's program sets, and none in an ordinary terminal. */
    walk(ids, args, input = '') {
      const env = {
        ...process.env,
        WALKS_HOME: home,
        WALK_ASK_AT_ONCE: '1',
        FAKE_GITHUB: dir,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      };
      for (const id of ['T3CODE_THREAD_ID', 'LC_NITRO_CHAT', 'COLUMBIA_CHAT', 'WALK_TOOL', 'WALK_PRIVATE']) delete env[id];
      return new Promise((done) => {
        const child = execFile(process.execPath, [WALK, ...args], { env: { ...env, ...ids } }, (e, stdout, stderr) =>
          done({ ok: !e, stdout, stderr }),
        );
        child.stdin.end(input);
      });
    },
  };
}
const start = async (c, ids) => {
  const r = await c.walk(ids, ['start']);
  assert.ok(r.ok, r.stderr);
  return /tester (g\d+)/.exec(r.stdout)[1];
};
const refused = (r, why) => {
  assert.equal(r.ok, false, r.stdout);
  assert.match(r.stderr, why);
  assert.match(r.stderr, /Start a fresh one: node tooling\/walk\/walk\.mjs start/);
};
const A = { T3CODE_THREAD_ID: 'chat-of-anna' };
const B = { T3CODE_THREAD_ID: 'chat-of-ben' };

test('only the chat that started a tester steers and stops it', async (t) => {
  const c = computer(t);
  const n = await start(c, A);
  const before = c.tester(n);
  for (const other of [B, {}, { LC_NITRO_CHAT: 'chat-of-ben' }]) {
    for (const r of [await c.walk(other, ['do', n], 'print(1)'), await c.walk(other, ['stop', n])]) {
      refused(r, /belongs to another chat/);
      assert.ok(!r.stderr.includes('chat-of-'), 'the other chat is not named');
    }
  }
  assert.deepEqual(c.tester(n), before);
  assert.ok(existsSync(c.file(n, 'held')));
  assert.equal(c.far('rev-parse', c.branch()), before.tip);

  // The first of the three names counts, whatever else is set.
  const did = await c.walk({ ...A, LC_NITRO_CHAT: 'x', COLUMBIA_CHAT: 'y' }, ['do', n], 'print(2)');
  assert.deepEqual([did.ok, did.stdout], [true, 'did it\n'], did.stderr);
  const { tip, run } = c.tester(n);
  assert.equal(c.far('show', `${tip}:STEP`), 'print(2)');
  for (const sha of c.far('log', '--format=%H', c.branch()).split('\n'))
    assert.ok(!`${c.far('show', '--format=fuller', sha)}`.includes('chat-of-'), 'no commit names the chat');

  assert.ok((await c.walk(A, ['stop', n])).ok);
  assert.deepEqual(await c.cancelled(run), [`${run}`]);
  assert.ok(!existsSync(c.file(n, 'held')));
  refused(await c.walk(A, ['do', n], 'print(3)'), /is not open/);
});

test('an ordinary terminal starts, steers and stops its own, and a chat does not reach it', async (t) => {
  const c = computer(t);
  const n = await start(c, {});
  refused(await c.walk({ COLUMBIA_CHAT: 'chat-of-ben' }, ['stop', n]), /belongs to another chat/);
  // A name that is set and empty is none.
  assert.ok((await c.walk({ T3CODE_THREAD_ID: '' }, ['do', n], 'print(1)')).ok);
  const { run } = c.tester(n);
  assert.ok((await c.walk({}, ['stop', n])).ok);
  await c.cancelled(run);
  refused(await c.walk({}, ['stop', 'g7']), /is not open/);
});

test('a number that has gone on to another chat answers only to that one', async (t) => {
  const c = computer(t);
  assert.equal(await start(c, A), 'g1');
  const old = c.tester('g1');
  await c.walk(A, ['stop', 'g1']);
  await c.cancelled(old.run);
  c.onlyOne();
  assert.equal(await start(c, B), 'g1');
  const next = c.tester('g1');
  assert.notEqual(next.run, old.run);
  refused(await c.walk(A, ['do', 'g1'], 'print(1)'), /belongs to another chat/);
  refused(await c.walk(A, ['stop', 'g1']), /belongs to another chat/);
  assert.deepEqual(c.tester('g1'), next);
  assert.deepEqual(await c.cancelled(), [`${old.run}`]);
  assert.ok((await c.walk(B, ['do', 'g1'], 'print(2)')).ok);
});

test('a step under way when its number goes on neither steers nor overwrites the newer tester', async (t) => {
  const c = computer(t);
  await start(c, A);
  const first = c.tester('g1');
  // The newer one is another chat's, or the same chat's second.
  for (const [who, why] of [
    [B, /belongs to another chat/],
    [A, /stands for a newer one/],
  ])
    for (const when of ['refused', 'taken']) {
      const mine = { ...first, tip: c.far('rev-parse', c.branch()) };
      writeFileSync(c.file('g1', 'tester.json'), JSON.stringify(mine));
      const next = { ...mine, chat: who.T3CODE_THREAD_ID, run: 7 };
      c.swap(when, next);
      refused(await c.walk(A, ['do', 'g1'], `print('${when}')`), why);
      assert.deepEqual(c.tester('g1'), next);
      assert.ok(existsSync(c.file('g1', 'held')));
      if (when === 'refused') assert.equal(c.far('rev-parse', c.branch()), mine.tip, 'it was not tried again on the newer one');
    }
});

test('a start that lost its number leaves it to whoever has it now', async (t) => {
  const c = computer(t);
  const next = { n: 'g1', chat: 'chat-of-ben', run: 7 };
  // Anna stops it while it starts, and Ben's start takes the number.
  c.swap('taken', next);
  refused(await c.walk(A, ['start']), /was stopped while it started/);
  assert.equal(readFileSync(c.file('g1', 'held'), 'utf8'), 'the process of ben');
  assert.deepEqual(c.tester('g1'), next);
  // Its own machine is closed, and Ben's goes on.
  const own = parseInt(c.far('rev-parse', c.branch()).slice(0, 8), 16);
  assert.deepEqual(await c.cancelled(own), [`${own}`]);
});
