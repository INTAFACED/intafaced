import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { buildMarks, partsToSwitch, schemasBehind, shutDoor, switchParts } from './stack-switch.mjs';

const box = () => fs.mkdtempSync(path.join(os.tmpdir(), 'switch-'));

// Catches: a switch slower than the front's crash limit, which let a tester's calls through to an app that was not up yet (1 January, 71.6 s).
test('the door stays shut while a slow switch lives, and once opened stays open', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const dir = box();
  const file = path.join(dir, 'pause');
  const long = new Date(Date.now() - 61_000);
  shutDoor(file);
  fs.utimesSync(file, long, long);
  t.mock.timers.tick(10_000);
  assert.ok(Date.now() - fs.statSync(file).mtimeMs < 50_000);
  fs.rmSync(file);
  t.mock.timers.tick(10_000);
  assert.equal(fs.existsSync(file), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Catches: a moving beta that runs the old and the new version of a money service side by side, or cuts off an answer it already
// promised. Found by watching a tester through a real move on 23 December; only real processes show the order.
test('the new version loads while the old one serves, and no old part ever runs next to a new one', async () => {
  const dir = box();
  const told = path.join(dir, 'told');
  const lines = () => fs.readFileSync(told, 'utf8').trim().split('\n');
  const put = (name, text) => (fs.writeFileSync(path.join(dir, name), text), path.join(dir, name));
  put('loads.mjs', `import fs from 'node:fs'; fs.appendFileSync(process.env.TOLD, 'loaded ' + process.env.PART + '\\n');`);
  const entry = put(
    'entry.mjs',
    `import './loads.mjs'; import fs from 'node:fs'; import http from 'node:http'; import { Worker } from 'node:worker_threads';
const say = (w) => fs.appendFileSync(process.env.TOLD, w + ' ' + process.env.PART + '\\n');
const server = http.createServer((q, a) => (q.url === '/slow' ? (say('asked'), setTimeout(() => a.end('kept'), 600)) : a.end('ok')));
process.on('SIGTERM', () => server.close(() => { say('stopped'); process.exit(0); }));
// svc-trade checks signatures on a thread of its own. Such a thread once waited to be let in as well, for ever, and no order got through (#16746).
new Worker(process.env.THREAD).once('message', () => server.listen(process.env.SOCKET, () => say('running')));`,
  );
  const also = put(
    'also.mjs',
    `import fs from 'node:fs'; fs.appendFileSync(process.env.TOLD, 'loaded what runs ' + process.env.PART + '\\n');`,
  );
  const thread = put('thread.mjs', `import { parentPort } from 'node:worker_threads'; parentPort.postMessage('ready');`);
  // Both versions must bind the same address. A socket in this test's own directory can't be claimed by another port probe (#18427).
  const socket = (name) => path.join(dir, `${name}.sock`);
  const slowRequest = async () => {
    const [response] = await once(http.get({ socketPath: socket('door'), path: '/slow', agent: false }), 'response');
    return text(response);
  };
  fs.writeFileSync(told, '');
  const said = (line) =>
    new Promise((resolve, reject) => {
      const over = AbortSignal.timeout(40_000);
      const watcher = fs.watch(told, { signal: over }, () => look());
      over.addEventListener('abort', () => reject(new Error(`"${line}" never came`)));
      const look = () => lines().includes(line) && (watcher.close(), resolve());
      look();
    });
  const children = [];
  const run = (part, argv, env) => {
    assert.deepEqual(argv, part.argv, 'the tools that act on the stack know a service by its exact command');
    if (part.env.NODE_OPTIONS) {
      assert.ok((env.NODE_OPTIONS ?? '').includes(part.env.NODE_OPTIONS));
      assert.match(env.NODE_OPTIONS ?? '', /warm-start\.mjs/);
    }
    const child = spawn(argv[0], argv.slice(1), { env: { ...process.env, ...env }, stdio: 'inherit' });
    child.gone = new Promise((r) => child.once('exit', r));
    children.push(child);
    return child;
  };
  const alive = (child) => child.exitCode === null && child.signalCode === null;
  const healthy = (part) => said(`running ${part.env.PART}`);
  const part = (name, version, extraEnv = {}) => ({
    name,
    argv: [process.execPath, entry],
    env: { PART: `${version} ${name}`, SOCKET: socket(name), TOLD: told, THREAD: thread, ...extraEnv },
  });
  try {
    const old = new Map();
    for (const name of ['money', 'door']) {
      const p = part(name, 'old');
      old.set(name, run(p, p.argv, p.env));
      await healthy(p);
    }
    fs.writeFileSync(told, '');
    const loads = pathToFileURL(also).href;
    const parts = [
      { ...part('money', 'new', { NODE_OPTIONS: '--max-semi-space-size=2' }), loads },
      { ...part('door', 'new'), after: ['money'] },
    ];
    let asked;
    // Left by a switch that was cut off. Seven moves in a row then let the new part in beside the old one, and every open page was reloaded.
    fs.mkdirSync(path.join(dir, 'warm'));
    for (const name of ['money', 'tables'])
      for (const end of ['ready', 'go']) fs.writeFileSync(path.join(dir, 'warm', `${name}.${end}`), '');
    const seams = {
      dir: path.join(dir, 'warm'),
      drain: 'door',
      spawn: run,
      alive,
      stop: async (p) => (old.get(p.name).kill('SIGTERM'), old.get(p.name).gone),
      keep: () => {},
      pause: async () => {
        assert.deepEqual(
          lines().sort(),
          ['loaded new door', 'loaded new money', 'loaded new tables', 'loaded what runs new money'],
          'all are loaded, and none runs yet',
        );
        asked = slowRequest();
        await said('asked old door');
      },
      steps: [{ name: 'tables', argv: [process.execPath, put('tables.mjs', `import './loads.mjs'; import fs from 'node:fs'; fs.appendFileSync(process.env.TOLD, 'new tables\\n');`)], env: { PART: 'new tables', TOLD: told } }], // prettier-ignore
      migrated: async () => {},
      healthy,
    };
    await switchParts(parts, seams);
    assert.equal(await asked, 'kept', 'an answer that was promised still comes');
    assert.deepEqual(lines().slice(5), ['stopped old door', 'stopped old money', 'new tables', 'running new money', 'running new door']);

    // Parts that share one process: it loads beside the old one too, and takes over once everything old is gone.
    const steps = [];
    const did = (what) => async () => void steps.push(what);
    const shared = {
      ...seams,
      steps: [],
      spawn: () => assert.fail('a part of the shared process has none of its own'),
      stop: async (p) => did(`stop ${p.name}`)(),
      pause: did('shut'),
      healthy: async (p, rec) => did(`${p.name} ${rec}`)(),
      host: { load: did('load'), enter: did('enter'), drop: did('drop') },
    };
    const inHost = ['money', 'door'].map((name) => ({ name, after: name === 'door' ? ['money'] : [], letIn: async () => 'answers' }));
    await switchParts(inHost, shared);
    assert.deepEqual(steps, ['load', 'shut', 'stop door', 'stop money', 'enter', 'money answers', 'door answers']);
    steps.length = 0;
    const load = () => Promise.reject(new Error('money: /load refused'));
    const stays = await switchParts(inHost, { ...shared, host: { ...shared.host, load } }).catch((e) => e);
    assert.deepEqual([stays.shut, steps], [false, ['drop']], 'one that can’t load ends, and the door never shut');

    const bad = { ...parts[0], argv: [process.execPath, put('bad.mjs', `import './none.mjs';`)] };
    const refused = await switchParts([bad, parts[1]], { ...seams, pause: () => assert.fail('the door shut for a version that cannot load') }).catch((e) => e); // prettier-ignore
    assert.match(refused.message, /money: the new version ended while it loaded/);
    assert.equal(refused.shut, false, 'so whoever asked knows the old version still serves');
    await children.at(-1).gone;
  } finally {
    for (const child of children) child.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a service restarts when what it runs on changed, and a new table is never left out', () => {
  const dir = box();
  const put = (at, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, at)), { recursive: true });
    fs.writeFileSync(path.join(dir, at), text);
  };
  put('pnpm-lock.yaml', '');
  for (const name of ['a', 'b']) {
    put(`packages/${name}/package.json`, JSON.stringify({ name: `@x/${name}`, dependencies: name === 'a' ? { '@x/b': '1' } : {} }));
    put(`packages/${name}/dist/index.js`, '1');
  }
  put('services/svc-one/package.json', JSON.stringify({ dependencies: { '@x/a': '1' } }));
  put('services/svc-two/package.json', '{}');
  const both = () => ['one', 'two'].map((name) => buildMarks(dir).service(name));
  const [one, two] = both();
  put('packages/b/dist/index.js.map', 'x');
  assert.deepEqual(both(), [one, two], 'a source map runs nowhere');
  put('packages/b/dist/index.js', '2');
  assert.notEqual(both()[0], one, 'a package under a package counts');
  assert.equal(both()[1], two);
  const [three, four] = [both()[0], buildMarks(dir).rust('four')];
  put('services/svc-one/drizzle/0002_b.sql', '');
  put('crates/svc-four/migrations/0002_b.sql', '');
  assert.notEqual(both()[0], three, 'a version that only adds a database step still takes its service along, so the step runs');
  assert.notEqual(buildMarks(dir).rust('four'), four);
  assert.equal(both()[1], two);
  const venue = () => buildMarks(dir).script(['packages/a']);
  const [site, five] = [buildMarks(dir).script(), venue()];
  put('services/svc-one/dist/index.js', '2');
  assert.equal(venue(), five, 'the TEST venue stays when nothing it runs on changed');
  put('packages/b/dist/index.js', '3');
  assert.notEqual(venue(), five, 'it goes along when its adapter changed, or a package under that (#16826)');
  assert.equal(buildMarks(dir).script(), site, 'and the sites beside it stay');
  const host = () => buildMarks(dir).host(['two'], []);
  const shared = host();
  put('packages/a/dist/index.js', '4');
  put('services/svc-two/dist/index.js', '4');
  assert.equal(host(), shared, 'the shared process stays when no package its services load changed');
  put('services/svc-two/package.json', JSON.stringify({ dependencies: { '@x/a': '1' } }));
  const loadsA = host();
  assert.notEqual(loadsA, shared);
  put('packages/b/dist/index.js', '5');
  assert.notEqual(host(), loadsA, 'it goes along with a package under a package one of them loads');
  const all = ['test-venue', 'trade', 'pay', 'edge'].map((name) => ({ name }));
  const goes = (...moved) => partsToSwitch(all, moved.map((name) => ({ name }))).map((p) => p.name); // prettier-ignore
  assert.deepEqual(goes('test-venue'), ['test-venue', 'trade', 'edge'], 'svc-trade asks a new venue again what it pays out on (#16523)');
  assert.deepEqual(goes('pay'), ['pay', 'edge']);
  const seams = { filesOf: () => ['0001_a.sql', '0002_b.sql'], recorded: (s) => (s === 'ops' ? ['0001_a', '0002_b'] : ['0001_a.sql']) };
  assert.deepEqual(schemasBehind(['trade', 'ops'], seams), ['trade']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('buildMarks persists a stat-keyed cache, invalidates on edits, and ignores unwritable or corrupt cache paths', () => {
  const dir = box();
  const put = (at, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, at)), { recursive: true });
    fs.writeFileSync(path.join(dir, at), text);
  };
  const futureClock = { now: () => Date.now() + 10_000 };
  try {
    put('pnpm-lock.yaml', 'lock');
    put('packages/a/package.json', JSON.stringify({ name: '@x/a' }));
    put('packages/a/dist/index.js', 'console.log(1);\n');
    put('services/svc-one/package.json', JSON.stringify({ dependencies: { '@x/a': '1' } }));
    put('services/svc-one/dist/index.js', 'console.log("one");\n');

    const first = buildMarks(dir, futureClock).service('one');
    const cachePath = path.join(dir, 'node_modules', '.cache', 'intafaced-build-marks.json');
    assert.equal(fs.existsSync(cachePath), true, 'cache file is created atomically on miss');
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    assert.equal(cached.version, 1);
    assert.ok(cached.entries['services/svc-one/dist']?.hash, 'service dist hash is stored');

    // Warm hit returns byte-for-byte identical mark.
    assert.equal(buildMarks(dir, futureClock).service('one'), first);

    // Replacing with a same-size file via atomic rename (new inode) invalidates the cache.
    const tmp = path.join(dir, 'services/svc-one/dist/index.js.new');
    fs.writeFileSync(tmp, 'console.log("two");\n');
    fs.renameSync(tmp, path.join(dir, 'services/svc-one/dist/index.js'));
    const changedIno = buildMarks(dir, futureClock).service('one');
    assert.notEqual(changedIno, first);

    // Changing size also invalidates the cache.
    put('services/svc-one/dist/index.js', 'console.log("three!");\n');
    const changedSize = buildMarks(dir, futureClock).service('one');
    assert.notEqual(changedSize, changedIno);

    // Corrupt cache JSON is gracefully ignored and rebuilt.
    fs.writeFileSync(cachePath, '{not valid json');
    assert.equal(buildMarks(dir, futureClock).service('one'), changedSize);
    assert.equal(JSON.parse(fs.readFileSync(cachePath, 'utf8')).version, 1);

    // Unwritable cache path (a file blocking the cache directory) never breaks buildMarks.
    fs.rmSync(path.join(dir, 'node_modules'), { recursive: true, force: true });
    fs.writeFileSync(path.join(dir, 'node_modules'), 'not a directory');
    assert.equal(buildMarks(dir, futureClock).service('one'), changedSize);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
