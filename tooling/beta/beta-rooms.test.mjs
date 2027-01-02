import assert from 'node:assert/strict';
import { generateKeyPair, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { betaPaths, syncRooms } from './beta-host.mjs';
import { frontRoom, viewerToken } from './beta-front.mjs';
import { revokeInvited } from './beta-invited.mjs';
import { edgeTrust } from '../scripts/edge-public-key.mjs';
import { mintLocalTestSecret } from '../scripts/local-test-stack.mjs';
import {
  envOf,
  inTurn,
  keep,
  keepOnBeta,
  nextWait,
  offIn,
  exchangeOfTheApp,
  practiceOf,
  practiceUrl,
  roleSql,
  roomPaths,
  serve,
  settingsOf,
  tablesOf,
} from './beta-rooms.mjs';
import { clearStands, makeStand, networkOf, pageOf, standAt } from './beta-rooms-stand.mjs';
import { PARTS, ROOMS, edgeRooms, onBeta, pagesBeside, partSettings, readsOurChain, roomsIn, walletNodesWith } from './beta-rooms-list.mjs';
import { chainGapPath, closeGap, openGap } from '../scripts/local-test-chain-missing.mjs';
import { pgTuningFlags } from '../scripts/local-test-db-state.mjs';
import { ownTemp } from '../scripts/own-temp.test-util.mjs';

process.env.TMPDIR = ownTemp();

/** Two people's keys, made beside the first tests: finding their primes takes a while. */
const keys = Promise.all([1, 2].map(() => promisify(generateKeyPair)('rsa', { modulusLength: 2048 })));
const folder = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `beta-rooms-${name}-`));
/** Lets everything else that is ready run first. */
const turn = () => new Promise((resolve) => setImmediate(resolve));
const turns = async (times) => {
  for (let n = 0; n < times; n += 1) await turn();
};
const until = async (what, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await turn()) if (what()) return;
  assert.fail(`never happened: ${what}`);
};
/** A repository that has every service of the list, by name only. */
const everyService = () => {
  const repo = folder('every');
  for (const name of [
    'trader-record',
    'payout-desk',
    'partner-desk',
    'strategy-lab',
    'personal-pay',
    'get-paid',
    'money',
    'savings',
    'onchain-desk',
    'follow',
  ]) {
    fs.mkdirSync(path.join(repo, 'services', `svc-${name}`), { recursive: true });
    fs.writeFileSync(path.join(repo, 'services', `svc-${name}`, 'package.json'), '{}');
  }
  return repo;
};
const child = () => Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, kill() {} });
/** For a room whose next try no test waits for: its real wait would keep this program open for seconds after the last test. */
const noNextTry = () => new Promise(() => undefined);
const room = (name, more = {}) => ({ ...ROOMS[0], name, settings: {}, files: {}, ...more });
/** The version that stands ready, as a test says it: `is('v2')`, or with what it says about the rooms. */
const versions = (first = 'v1') => {
  const standOf = (version, more = {}) => ({
    sha: version,
    dir: path.join('/stands', version),
    rooms: new Proxy({}, { get: () => ({ version, tables: 't', network: 'n', ...more }) }),
  });
  let now = standOf(first);
  return { is: (version, more) => (now = standOf(version, more)), stands: { now: () => now, first: async () => now } };
};
/** A room whose tables and first answer are there at once. */
const quick = () => ({ say: () => undefined, migrate: async () => undefined, answers: async () => true, ...versions() });

test('a room that crashes, hangs or lacks a setting is tried again by itself, and the ones beside it run on', async () => {
  const paths = roomPaths(folder('planted'));
  const started = { good: 0, crashes: 0 };
  const waits = { crashes: [], lacks: [] };
  const beside = (one, more) => keep(one, { paths, ...quick(), sleep: () => turn(), ...more });
  const running = child();
  const good = beside(room('good'), { start: () => ((started.good += 1), running) });
  const crashes = beside(room('crashes'), {
    start: () => {
      started.crashes += 1;
      const dies = child();
      setImmediate(() => dies.emit('exit', 1, null));
      return dies;
    },
    sleep: (ms) => (waits.crashes.push(ms), turn()),
  });
  const lacks = beside(room('lacks'), {
    migrate: async () => {
      throw new Error('payout_desk.node_unset');
    },
    sleep: (ms) => (waits.lacks.push(ms), turn()),
  });
  const hangs = beside(room('hangs'), { migrate: () => new Promise(() => undefined) });
  await until(() => started.crashes > 9 && waits.lacks.length > 9);
  assert.equal(started.good, 1);
  assert.match(good.state.last, /^runs on/);
  assert.match(lacks.state.last, /node_unset/);
  assert.equal(hangs.state.last, 'not started yet');
  // Each time later, and never more than five minutes: a room that can't start is no load.
  assert.deepEqual(waits.crashes.slice(0, 3), [4_000, 8_000, 16_000]);
  assert.equal(waits.crashes[8], 5 * 60_000);
  assert.equal(nextWait(5 * 60_000, 6 * 60_000), 2_000);
  running.kill = () => setImmediate(() => running.emit('exit', 0, null));
  await Promise.all([good.stop(), crashes.stop(), lacks.stop()]);
});

test('a room starts again on its own new version or setting, and stays up for anybody else', async () => {
  const paths = roomPaths(folder('again'));
  const beta = versions();
  let started = 0;
  let last;
  const one = keep(room('one', { settings: { SHARE: '150' } }), {
    paths,
    ...quick(),
    stands: beta.stands,
    sleep: noNextTry,
    start: (env) => {
      started += 1;
      const runs = Object.assign(child(), { share: env.SHARE });
      runs.kill = () => setImmediate(() => runs.emit('exit', 0, null));
      last = runs;
      return runs;
    },
  });
  await until(() => started === 1);
  beta.is('v1-of-others', { version: 'v1' });
  one.look();
  for (let n = 0; n < 20; n += 1) await turn();
  assert.equal(started, 1, "another version of the beta that doesn't change this room leaves it running");
  beta.is('v2');
  one.look();
  await until(() => started === 2);
  fs.mkdirSync(paths.rooms, { recursive: true });
  fs.writeFileSync(path.join(paths.rooms, 'one.env'), 'SHARE=\n');
  one.look();
  await until(() => started === 3);
  assert.equal(last.share, '', 'blank on the box turns it off');
  beta.is('v3', { why: 'nothing here can build it' });
  one.look();
  for (let n = 0; n < 20; n += 1) await turn();
  assert.equal(started, 3, 'one that can’t be built leaves the one before it running');
  await one.stop();
});

// Catches: get paid and payouts that stay shut after the TEST chain went on from an older copy, because they remember a block that is gone (#23600).
test('a room on our TEST chain begins again after that chain went back, once, and no other room does', async () => {
  const paths = roomPaths(folder('went-back'));
  // Where the stack keeps its secrets it keeps this too, on the beta and on a machine for a walk.
  const chainGap = chainGapPath(path.dirname(paths.stackSecrets));
  fs.mkdirSync(path.dirname(chainGap), { recursive: true });
  const ours = ROOMS.filter(readsOurChain).map((one) => one.name);
  assert.deepEqual(ours.sort(), ['firm-payouts', 'get-paid', 'money', 'people-pay', 'savings']);
  const { PERSONAL_PAY_RPC_URL } = ROOMS.find((one) => one.name === 'people-pay').settings;
  const started = { on: 0, beside: 0 };
  const rooms = Object.keys(started).map((name) =>
    keep(room(name, { settings: name === 'on' ? { PERSONAL_PAY_RPC_URL } : {}, reaches: [] }), {
      paths,
      ...quick(),
      sleep: noNextTry,
      start: () => {
        started[name] += 1;
        const runs = child();
        runs.kill = () => setImmediate(() => runs.emit('exit', 0, null));
        return runs;
      },
    }),
  );
  const looks = async () => {
    for (const one of rooms) one.look();
    await turns(40);
  };
  await until(() => started.on === 1 && started.beside === 1);
  const gap = openGap(chainGap, { block: 7, savedAt: 1_000 }, 900_000);
  await looks();
  assert.deepEqual(started, { on: 1, beside: 1 }, 'not before its tables are right');
  closeGap(chainGap, gap, { anew: true, failed: false });
  await looks();
  await until(() => started.on === 2);
  // The next stop is one that was asked for: it lost seconds, and the word stays as it was.
  closeGap(chainGap, openGap(chainGap, { block: 99, savedAt: 950_000 }, 955_000), { anew: false, failed: false });
  await looks();
  assert.deepEqual(started, { on: 2, beside: 1 });
  await Promise.all(rooms.map((one) => one.stop()));
});

// Catches: wallets, payouts and get paid that answered 502 for up to 49 seconds at each new version of the beta, two copies of a service that
// both send, and a payment lost because its network ended before the service did.
test('at a new version one room after the other is away, never two copies run, and its network ends last and only when it changed', async () => {
  const paths = roomPaths(folder('switch'));
  const beta = versions();
  const seen = [];
  const alive = new Set();
  const runs = (what) => {
    assert.ok(!alive.has(what), `two copies of ${what}`);
    alive.add(what);
    seen.push(`${what} begins`);
    const mine = child();
    const gone = new Promise((resolve) => mine.once('exit', resolve));
    let told = 0;
    mine.kill = () => {
      assert.equal((told += 1), 1, 'a second word would cut off what it is still finishing');
      void turns(20).then(() => (alive.delete(what), seen.push(`${what} ends`), mine.emit('exit', 0, null)));
    };
    return { child: mine, gone };
  };
  const line = inTurn();
  const practice = { setting: 'PLAYS', port: 1, settings: {} };
  const keeps = (name) =>
    keep(room(name, { settings: { PLAYS: 'on' }, practice }), {
      paths,
      ...quick(),
      stands: beta.stands,
      turn: line,
      sleep: noNextTry,
      start: () => runs(name).child,
      practise: () => ({ ...runs(`${name}'s network`), tells: Promise.resolve({ epoch: '20261227000000000' }) }),
      migrate: async () => void seen.push(`${name}'s tables`),
      answers: async () => (await turns(20), seen.push(`${name} answers`), true),
    });
  const both = [keeps('a'), keeps('b')];
  await until(() => alive.size === 4);
  const next = async (sha, more) => {
    seen.length = 0;
    beta.is(sha, more);
    for (const one of both) one.look();
    await until(() => seen.filter((line) => line.endsWith('answers')).length === 2);
    return [...seen];
  };
  assert.deepEqual(await next('v2', { version: 'v2' }), ['a ends', 'a begins', 'a answers', 'b ends', 'b begins', 'b answers']);
  const all = (name) => [
    `${name} ends`,
    `${name}'s network ends`,
    `${name}'s network begins`,
    `${name}'s tables`,
    `${name} begins`,
    `${name} answers`,
  ];
  assert.deepEqual(await next('v3', { version: 'v3', network: 'another', tables: 'more' }), [...all('a'), ...all('b')]);
  seen.length = 0;
  await Promise.all(both.map((one) => one.stop()));
  assert.ok(seen.indexOf('a ends') < seen.indexOf("a's network ends"));
  assert.equal(alive.size, 0);
});

/** A small repository of the app's shape, with the real keeper in it and made-up libraries, where each `version` is a commit that the beta serves. */
function smallApp(name) {
  const [paths, repo] = [roomPaths(folder(name)), folder(`${name}-repo`)];
  const { service, name: roomName } = ROOMS[0];
  const git = (...args) => {
    const ran = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=/dev/null', ...args], {
      encoding: 'utf8',
    });
    assert.equal(ran.status, 0, ran.stderr);
    return ran.stdout.trim();
  };
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  const real = path.join(import.meta.dirname, 'beta-rooms.mjs');
  // What is imported first has happened when the real one looks at who started it.
  write('tooling/beta/as-itself.mjs', `if (process.argv[2] === 'step') process.argv[1] = ${JSON.stringify(real)};\n`);
  const keeper = (text = '') =>
    write('tooling/beta/beta-rooms.mjs', `// ${text}\nimport './as-itself.mjs';\nexport * from ${JSON.stringify(real)};\n`);
  git('init', '-q');
  write('.gitignore', 'node_modules\ndist\nused\n');
  write('package.json', '{}');
  write('pnpm-lock.yaml', '');
  const needsDb = { type: 'module', scripts: { build: 'tsc' }, dependencies: { '@intafaced/db': 'workspace:*' } };
  write(`services/${service}/package.json`, JSON.stringify(needsDb));
  write(`services/${service}/src/index.ts`, '');
  write(`services/${service}/drizzle/0000.sql`, '');
  write('packages/db/package.json', JSON.stringify({ type: 'module' }));
  keeper();
  const serves = (sha, state = 'up') => fs.writeFileSync(paths.status, JSON.stringify({ state, sha }));
  const version = () => {
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'another');
    return git('rev-parse', 'HEAD');
  };
  const makes = (sha) => makeStand({ repo, sha, stands: paths.stands });
  return { paths, repo, service, roomName, write, keeper, serves, version, makes };
}
/** As pnpm does it: each version in a folder of its own, a link to the one that counts, and the old folder gone. */
function install({ repo, write }, libraries, version, before) {
  for (const [name, [dir, text]] of Object.entries(libraries(version))) {
    const at = (v) => path.join('node_modules/.pnpm', `${name}@${v}`, 'node_modules', name);
    write(path.join(at(version), `index-${version}.js`), text);
    write(path.join(at(version), 'package.json'), JSON.stringify({ name, main: `index-${version}.js` }));
    const link = path.join(repo, dir, 'node_modules', name);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.rmSync(link, { force: true });
    fs.symlinkSync(path.relative(path.dirname(link), path.join(repo, at(version))), link);
    if (before) fs.rmSync(path.join(repo, 'node_modules/.pnpm', `${name}@${before}`), { recursive: true });
  }
}
const noted = ({ repo }, what) =>
  `require('node:fs').appendFileSync(${JSON.stringify(path.join(repo, 'used'))}, ${JSON.stringify(`${what}\n`)});`;
/** Only notes that they were used, and emits nothing. */
const pretendLibraries = (app) => (version) => ({
  postgres: [
    'packages/db',
    `module.exports = () => { ${noted(app, `postgres ${version}`)} return Object.assign(async () => [], { unsafe: async () => [], end: async () => {} }); };`,
  ],
  esbuild: ['.', `exports.build = async () => { ${noted(app, `esbuild ${version}`)} };`],
});

// Catches: the partner desks that answered 500 from 02:01 on 27 December, because an update had taken their page away under them.
test('a room keeps every file it was started with, whatever an update does to the checkout', async () => {
  const app = smallApp('gone');
  install(app, pretendLibraries(app), 'v1');
  const file = `services/${app.service}/page/index.html`;
  app.write(file, 'page');
  const stand = await app.makes(app.version());
  app.write(file, 'half of the next one');
  assert.equal(fs.readFileSync(path.join(stand.dir, file), 'utf8'), 'page');
  fs.rmSync(path.join(app.repo, file));
  const next = await app.makes(app.version());
  assert.equal(fs.readFileSync(path.join(stand.dir, file), 'utf8'), 'page');
  assert.equal(fs.existsSync(path.join(next.dir, file)), false);
  // A version that the checkout has left already would stand on the libraries of another one.
  const left = app.version();
  app.write('docs/page.md', 'the beta goes on at once');
  app.version();
  const late = await app.makes(left);
  assert.equal(fs.existsSync(path.join(late.dir, 'docs')), false, 'it is made all the same, and out of its own files');
  clearStands(app.paths.stands, [stand.dir, next.dir]);
  app.write('pnpm-lock.yaml', 'other libraries');
  app.version();
  await assert.rejects(app.makes(left), /has gone on from/);
  assert.equal(standAt(path.join(app.paths.stands, left)), null, 'whole or not at all');
  clearStands(app.paths.stands, [next.dir]);
  assert.ok(standAt(next.dir));
  assert.equal(standAt(stand.dir), null);
});

test('a room starts again by itself after an update that moves a library its start needs', async () => {
  const app = smallApp('moved');
  const { paths, repo } = app;
  const used = () => fs.readFileSync(path.join(repo, 'used'), 'utf8').trim().split('\n').sort();
  app.write('packages/db/src/index.ts', '');
  app.write('packages/db/tsconfig.json', '{}');
  // What the pretend esbuild doesn't make.
  const emitted = "import postgres from 'postgres';\nexport const applyMigrations = async () => void postgres();\n";
  fs.mkdirSync(path.dirname(paths.stackSecrets), { recursive: true });
  fs.writeFileSync(paths.stackSecrets, JSON.stringify({ pgAdmin: 'x' }));
  const makes = async () => {
    const stand = await app.makes(app.version());
    fs.mkdirSync(path.join(stand.dir, 'packages/db/dist'), { recursive: true });
    fs.writeFileSync(path.join(stand.dir, 'packages/db/dist/index.js'), emitted);
    return stand;
  };
  let started = 0;
  install(app, pretendLibraries(app), 'v1');
  let now = await makes();
  const one = keep(
    { ...ROOMS[0], settings: {}, files: {} },
    {
      paths,
      repo,
      dbPort: 1,
      say: () => undefined,
      sleep: noNextTry,
      answers: async () => true,
      stands: { now: () => now, first: async () => now },
      start: () => {
        const runs = child();
        runs.kill = () => setImmediate(() => runs.emit('exit', 0, null));
        started += 1;
        return runs;
      },
    },
  );
  const stands = (times) => until(() => started === times || one.state.last.startsWith('not started:'));
  await stands(1);
  assert.match(one.state.last, /^runs on/);
  assert.deepEqual([...new Set(used())], ['esbuild v1', 'postgres v1']);

  fs.rmSync(path.join(repo, 'used'));
  install(app, pretendLibraries(app), 'v2', 'v1');
  app.write('pnpm-lock.yaml', 'v2');
  app.write(`services/${app.service}/drizzle/0001.sql`, '');
  now = await makes();
  one.look();
  await stands(2);
  assert.match(one.state.last, /^runs on/);
  assert.deepEqual([...new Set(used())], ['esbuild v2', 'postgres v2']);

  // What stops a step is what the room says, in the step's own words.
  fs.writeFileSync(paths.stackSecrets, '{}');
  app.write(`services/${app.service}/drizzle/0002.sql`, '');
  now = await makes();
  one.look();
  await until(() => one.state.last.startsWith('not started:'));
  assert.equal(one.state.last, 'not started: the beta has no database yet');
  await one.stop();
});

// Catches: every room away for most of a minute because a line of this program or of its list changed, which happened ten times a day.
test('a version that changes only this program takes the rooms over as they run, and nothing is made while the beta takes one', async () => {
  const app = smallApp('over');
  const { paths, repo, roomName } = app;
  install(app, pretendLibraries(app), 'v1');
  const first = app.version();
  app.serves(first);
  const [started, ended] = [[], []];
  const options = {
    ...quick(),
    sleep: noNextTry,
    practise: () => assert.fail('no room of this app practises'),
    start: (env, stand) => {
      const runs = child();
      started.push(stand.sha);
      runs.kill = () => (ended.push(stand.sha), setImmediate(() => runs.emit('exit', 0, null)));
      return runs;
    },
  };
  delete options.stands;
  const post = {};
  post.is = serve({ paths, repo, stand: await app.makes(first), post, say: () => undefined, options, lookEveryMs: 50 });
  const begun = post.is;
  await until(() => started.length === 1);
  app.keeper('another version of this program');
  const second = app.version();
  app.serves(first, 'updating');
  let looks = 0;
  const [watched] = begun.kept;
  const look = watched.look;
  watched.look = () => ((looks += 1), look());
  await until(() => looks === 3);
  assert.deepEqual(fs.readdirSync(paths.stands), [first], 'nothing is made out of files that are half old and half new');
  app.serves(second);
  await until(() => post.is !== begun);
  app.write(`services/${app.service}/src/index.ts`, '// more');
  const third = app.version();
  app.serves(third);
  await until(() => started.length === 2);
  assert.deepEqual([started, ended], [[first, third], [first]], `${roomName} ran on through the change of this program`);
  await until(() => !fs.readdirSync(paths.stands).includes(first));
  await post.is.stop();
  assert.deepEqual(ended, [first, third]);
});

// Catches: a practice network that goes on with old code, or that goes down with every version although nothing of it changed.
test('a practice network counts as another one when its own code, its files or its libraries changed, and only then', async () => {
  const dir = folder('network');
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  fs.symlinkSync(path.join(import.meta.dirname, '../../node_modules'), path.join(dir, 'node_modules'));
  write('package.json', '{}');
  const library = (version) => {
    write(`libraries/.pnpm/lib@${version}/node_modules/lib/package.json`, '{"name":"lib"}');
    // Its part for another system isn't installed here, and its link leads nowhere: with that, three rooms never started (#22102).
    fs.symlinkSync('../../lib-musl@1/node_modules/lib-musl', path.join(dir, `libraries/.pnpm/lib@${version}/node_modules/lib-musl`));
    fs.mkdirSync(path.join(dir, 'services/svc-x/node_modules/@intafaced'), { recursive: true });
    fs.rmSync(path.join(dir, 'services/svc-x/node_modules/lib'), { force: true });
    fs.symlinkSync(path.join(dir, `libraries/.pnpm/lib@${version}/node_modules/lib`), path.join(dir, 'services/svc-x/node_modules/lib'));
  };
  library(1);
  fs.symlinkSync(path.join(dir, 'packages/shared'), path.join(dir, 'services/svc-x/node_modules/@intafaced/shared'));
  write('packages/shared/package.json', '{"name":"@intafaced/shared","type":"module","main":"./dist/index.js"}');
  const shared = (used, unused) => {
    write('packages/shared/dist/index.js', "export * from './used.js';\nexport * from './unused.js';\n");
    write('packages/shared/dist/used.js', `export const used = () => ${used};\n`);
    write('packages/shared/dist/unused.js', `import 'lib';\nexport const unused = Object.freeze({ a: ${unused} });\n`);
  };
  shared(1, 1);
  const program = (more = '') =>
    write(
      'services/svc-x/test/net/server.ts',
      `import lib from 'lib';\nimport { used } from '@intafaced/shared';\n${more}\nconst read = (n: string) => new URL(\`../kept/\${n}.json\`, import.meta.url);\nconsole.log(lib, used(), read('a'));\n`,
    );
  program();
  write('services/svc-x/test/kept/a.json', '1');
  const practice = { port: 1, run: ['--import', 'tsx', 'test/net/server.ts'], told: ({ port, anvil }) => ({ PORT: port, ANVIL: anvil }) };
  const is = (anvil = 'one') => networkOf({ service: 'svc-x', practice }, { dir, anvil });
  const first = await is();
  program('// only said better');
  shared(1, 2);
  write('services/svc-x/src/index.ts', 'another service');
  assert.equal(await is(), first);
  const changes = {
    'code it uses': () => shared(2, 2),
    'a file it reads': () => write('services/svc-x/test/kept/a.json', '2'),
    'a library': () => library(2),
    'its own code': () => program('console.log(1);'),
  };
  const all = [first];
  for (const [what, change] of Object.entries(changes)) {
    change();
    const now = await is();
    assert.ok(!all.includes(now), what);
    all.push(now);
  }
  assert.ok(!all.includes(await is('another')), 'the image it runs');
});

test("a room gets nothing of the beta's own, and nobody can point it anywhere else", () => {
  const paths = roomPaths(folder('env'));
  const env = { PATH: '/bin', HOME: '/home/x', TURNKEY_API_PRIVATE_KEY: 'k', DATABASE_URL: 'postgres://admin:p@127.0.0.1/x' };
  const passwords = ROOMS.map((one) => {
    const own = envOf(one, { paths, dbPort: 18460, env });
    assert.equal(own.TURNKEY_API_PRIVATE_KEY, undefined);
    assert.equal(own.HTTP_HOST, '127.0.0.1');
    // `dev` belongs to a chain of this machine alone, and to no room that stands on a real network.
    assert.equal(own.APP_ENV, one.practice?.settings.APP_ENV ?? one.settings.APP_ENV ?? 'staging');
    if (one.settings.APP_ENV !== undefined) {
      assert.equal(one.settings.APP_ENV, 'dev');
      assert.deepEqual(one.reaches, [], `${one.name} may name nothing outside this machine`);
      for (const value of Object.values(own).filter((v) => /^https?:/.test(v))) assert.equal(new URL(value).hostname, '127.0.0.1');
    }
    if (one.door) assert.equal(own[one.door], '127.0.0.1');
    const url = new URL(own.DATABASE_URL);
    assert.equal(url.username, `svc_${one.database ?? one.schema}`);
    // Two rooms on one service never meet in the same tables.
    assert.equal(url.pathname, `/${one.database ?? 'intafaced_local_test'}`);
    // By what the program that makes the tables hears, and it hears it as text: the role it makes is the one the room then comes in as.
    const told = JSON.parse(JSON.stringify(tablesOf(one)));
    assert.ok(roleSql(told, url.password).includes(`CREATE ROLE ${url.username};`));
    assert.equal(roleSql(told, url.password), roleSql(one, url.password));
    assert.deepEqual(envOf(one, { paths, dbPort: 18460, env }), own, 'the second start finds the same password and keys');
    assert.match(roleSql(one, url.password), new RegExp(`CONNECTION LIMIT ${one.connections + 2}`));
    return url.password;
  });
  assert.equal(new Set(passwords).size, ROOMS.length);
  for (const file of fs.readdirSync(paths.rooms, { recursive: true })) {
    const stat = fs.statSync(path.join(paths.rooms, file));
    assert.equal(stat.mode & 0o077, 0, `${file} is this user's alone`);
  }
  assert.throws(() => settingsOf(ROOMS[0], 'DATABASE_URL=postgres://127.0.0.1/ledger'), /is not a setting of record/);
  assert.throws(() => settingsOf(ROOMS[0], 'TRADER_RECORD_VENUE_URL=http://127.0.0.1:1'), /is not a setting of record/);
  fs.writeFileSync(path.join(paths.rooms, 'record.env'), 'TRADER_RECORD_PUBLIC_URL=https://elsewhere.net\n');
  assert.throws(() => envOf(ROOMS[0], { paths, dbPort: 18460, env }), /names elsewhere\.net/);
});

// Catches: a room that could sign in anybody because it was given the whole key, one that a name from outside leads to, and one the door asks
// at another address than where it stands.
test("a room behind the app's front door can check who is asking and never say it, and has no name outside", () => {
  const paths = roomPaths(folder('behind'));
  const privateKey = mintLocalTestSecret('edgePrincipalPrivateKey');
  const all = roomsIn(everyService());
  const behind = all.filter((one) => one.edge);
  assert.deepEqual(behind.map((one) => one.name).sort(), [
    'firm-payouts',
    'follow',
    'get-paid',
    'lab',
    'money',
    'onchain',
    'people-pay',
    'savings',
  ]);
  const told = (one) => envOf(one, { paths, dbPort: 18460, env: {} });
  for (const one of behind)
    assert.equal(told(one).EDGE_PRINCIPAL_PUBLIC_KEY, undefined, 'without a key the service itself refuses to start');
  fs.mkdirSync(path.dirname(paths.stackSecrets), { recursive: true });
  fs.writeFileSync(paths.stackSecrets, JSON.stringify({ edgePrincipalPrivateKey: privateKey }));
  for (const one of all) {
    const own = told(one);
    assert.ok(!JSON.stringify(own).includes(privateKey), one.name);
    assert.equal(
      own.EDGE_PRINCIPAL_PUBLIC_KEY,
      one.edge || one.name === 'payouts' ? edgeTrust(privateKey).EDGE_PRINCIPAL_PUBLIC_KEY : undefined,
      one.name,
    );
    if (!one.edge) continue;
    assert.equal(one.host, undefined);
    assert.equal(edgeRooms('all')[one.edge], `http://${own.HTTP_HOST}:${own.HTTP_PORT}`);
  }
  assert.deepEqual(roomsIn(folder('none')), [], 'a service that is not here yet is no room');
});

// Catches: a room that moves money running on the beta, or only its tables there, before it has passed on a machine for a walk.
test('a room that waits is nowhere on the beta, and everywhere on a machine for a walk', async () => {
  const real = roomsIn(everyService());
  assert.deepEqual(
    real
      .filter((one) => one.waitsOnBeta)
      .map((one) => one.name)
      .sort(),
    [],
    'those whose first check is still to come',
  );
  // A room that moves money and doesn't wait stands on this machine's own practice network, with every address it is told on this machine.
  for (const [name, on] of [
    ['people-pay', 'PERSONAL_PAY_PRACTICE'],
    ['onchain', 'ONCHAIN_DESK_PRACTICE'],
    ['get-paid', 'GET_PAID_PRACTICE'],
    ['savings', 'SAVINGS_PRACTICE'],
    ['firm-payouts', 'PAYOUT_DESK_IN_APP'],
  ]) {
    const { settings, practice, walletNodes = {}, reaches } = real.find((one) => one.name === name);
    assert.equal(settings[on], 'on', name);
    assert.deepEqual(reaches, [], `${name} reaches nothing outside`);
    const told = [settings, walletNodes, practice?.settings ?? {}].flatMap(Object.values).filter((v) => /^\w+:\/\//.test(v));
    assert.ok(told.length > 0, name);
    for (const url of told) assert.equal(new URL(url).hostname, '127.0.0.1', `${name}: ${url}`);
  }
  // The one that would do the most harm stands for whichever waits next.
  const all = real.map((one) => (one.name === 'onchain' ? { ...one, waitsOnBeta: 'why' } : one));
  const waits = ['onchain'];
  const paths = roomPaths(folder('waits'));
  // Whatever stands on the box, its settings among it, changes nothing about that.
  fs.mkdirSync(paths.rooms, { recursive: true });
  for (const name of waits) fs.writeFileSync(path.join(paths.rooms, `${name}.env`), '');
  const begins = async (rooms, run) => {
    const seen = { prepared: [], started: [] };
    const kept = run(rooms, (one) => ({
      paths,
      ...quick(),
      migrate: async (_stand, url) => void seen.prepared.push(new URL(url).username),
      start: (env) => (
        seen.started.push(Number(env.HTTP_PORT)),
        Object.assign(child(), {
          kill() {
            this.emit('exit', 0, null);
          },
        })
      ),
      practise: () => {
        let end;
        const gone = new Promise((resolve) => (end = resolve));
        return {
          child: Object.assign(child(), { kill: () => end('SIGTERM') }),
          gone,
          tells: Promise.resolve({ epoch: '20261227000000000' }),
        };
      },
      sleep: () => noNextTry(),
      ...one,
    }));
    await until(() => seen.started.length >= kept.length);
    for (let i = 0; i < 20; i++) await turn();
    await Promise.all(kept.map((one) => one.stop()));
    return seen;
  };
  const edge = (one) => one.edge;
  const asBeta = (rooms, options) => keepOnBeta(options(), rooms);
  const asWalk = (rooms, options) => rooms.map((one) => keep(one, options()));
  const rooms = all.filter(edge);
  const beta = await begins(rooms, asBeta);
  assert.deepEqual(beta.started.sort(), [4037, 4038, 4061, 4062, 4064, 4067, 4068]);
  assert.deepEqual(
    beta.prepared.sort(),
    ['svc_follow', 'svc_get_paid', 'svc_money', 'svc_payout_desk_in_app', 'svc_personal_pay', 'svc_savings', 'svc_strategy_lab'],
    'no build, no role and no tables for one that waits',
  );
  assert.deepEqual((await begins(rooms, asWalk)).started.sort(), [4037, 4038, 4039, 4061, 4062, 4064, 4067, 4068]);
  assert.deepEqual(Object.keys(edgeRooms('on', rooms)).sort(), [
    'FOLLOW_URL',
    'GET_PAID_URL',
    'LAB_URL',
    'MONEY_URL',
    'PAYOUTS_URL',
    'PERSONAL_PAY_URL',
    'SAVINGS_URL',
  ]);
  assert.deepEqual(Object.keys(edgeRooms('on')).sort(), [
    'FOLLOW_URL',
    'GET_PAID_URL',
    'LAB_URL',
    'MONEY_URL',
    'ONCHAIN_DESK_URL',
    'PAYOUTS_URL',
    'PERSONAL_PAY_URL',
    'SAVINGS_URL',
  ]);
  assert.equal(Object.keys(edgeRooms('all')).length, 8);
  assert.deepEqual(edgeRooms(undefined), {}, 'an ordinary stack has none');
  // The word is all there is to it.
  const free = rooms.map((one) => ({ ...one, waitsOnBeta: undefined }));
  assert.deepEqual((await begins(free, asBeta)).started.sort(), [4037, 4038, 4039, 4061, 4062, 4064, 4067, 4068]);
  assert.equal(Object.keys(edgeRooms('on', free)).length, 8);
  assert.equal(onBeta(all).length, all.length - waits.length);
  const page = [{ name: 'x', host: 'x.intafaced.com', port: 1, waitsOnBeta: 'why' }];
  assert.equal(pagesBeside('https://beta.intafaced.com', 'on', page), '');
  assert.equal(pagesBeside('https://app.local-test.invalid', 'all', page), 'https://app.local-test.invalid,x=http://127.0.0.1:1');
});

// Catches: a test of an idea, a trader who is followed or a desk that counts another fee of ours than the exchange takes when it trades: it took
// 0.005% while all three said 0.025%. The number is the owner's, so it changes here too, and never by accident.
test('our fee is one number: what every room says a trade costs is what the exchange takes', () => {
  const { values } = JSON.parse(fs.readFileSync(new URL('../profiles/test-owner-values/trade.json', import.meta.url), 'utf8'));
  assert.equal(values.TRADE_USER_VENUE_BUILDER_FEE_BPS.value, '2.5');
  const said = Object.fromEntries(
    ROOMS.flatMap(({ settings }) => Object.entries(settings).filter(([name]) => /_APP_FEE_(BPS|TENTHS_BP)$/.test(name))),
  );
  assert.deepEqual(said, { PARTNER_DESK_APP_FEE_TENTHS_BP: '25', LAB_APP_FEE_BPS: '2.5', FOLLOW_APP_FEE_BPS: '2.5' });
});

// Catches: money behind two keys opening on the beta before it passed on a machine for a walk, and a part that never opens once its word is gone.
test('a part inside a service that waits is shut on the beta, and open on a machine for a walk', () => {
  assert.deepEqual(
    PARTS.map(({ name, service, waitsOnBeta }) => [name, service, !!waitsOnBeta]),
    [
      ['protected-money', 'svc-protocol', false],
      ['ideas-alone', 'svc-trade', false],
      ['copies-alone', 'svc-trade', false],
      ['payday', 'svc-bank', false],
      ['payday-wallet', 'svc-bank', false],
      ['dollars-at-home', 'svc-bank', false],
      ['monthly-bills', 'svc-bank', false],
      ['borrowing', 'test-venue', false],
    ],
  );
  const open = {
    LOCAL_STACK_PROTECTED_ACCOUNT: 'on',
    LOCAL_STACK_STRATEGY_RUNS: 'on',
    LOCAL_STACK_FOLLOW_RUNS: 'on',
    LOCAL_STACK_WEEKLY_PAYDAY: 'on',
    LOCAL_STACK_PAYDAY_TO_WALLET: 'on',
    LOCAL_STACK_DOLLARS_AT_HOME: 'on',
    LOCAL_STACK_MONTHLY_BILLS: 'on',
    PRACTICE_VENUE_LENDS: 'on',
  };
  assert.deepEqual(partSettings('on'), open, 'on the beta the ones whose repairs were checked');
  assert.deepEqual(partSettings(undefined), {}, 'nor on an ordinary stack');
  assert.deepEqual(partSettings('all'), open);
  const free = PARTS.map((part) => ({ ...part, waitsOnBeta: undefined }));
  assert.deepEqual(partSettings('on', free), open, 'the word is all there is to it');
});

// Catches: another room that can speak to the beta's services, and a room that doesn't start because that one word isn't there yet.
test('a room gets the one word it shares with whom it speaks to, and no other word', () => {
  const paths = roomPaths(folder('shares'));
  const all = () => ROOMS.map((one) => [one.name, envOf(one, { paths, dbPort: 18460, env: {} })]);
  for (const [, own] of all()) assert.equal(own.INTERNAL_SERVICE_SECRET, undefined);
  fs.mkdirSync(path.dirname(paths.stackSecrets), { recursive: true });
  fs.writeFileSync(
    paths.stackSecrets,
    JSON.stringify({ internalService: 'TEST-the-whole-beta', tradePartnerDesk: 'TEST-these-two', moneyRooms: 'TEST-who-pays' }),
  );
  for (const [name, own] of all()) {
    // `onchain` and `get-paid` ask svc-identity alone with it: whether somebody froze their account.
    const pays = 'TEST-who-pays';
    const word = {
      desks: 'TEST-these-two',
      'people-pay': pays,
      money: pays,
      savings: pays,
      onchain: pays,
      'get-paid': pays,
      'firm-payouts': pays,
    }[name];
    assert.equal(own.INTERNAL_SERVICE_SECRET, word, name);
    assert.equal(own.INTERNAL_SERVICE_BODY_BIND, word && 'require', 'without it the service refuses to start');
    assert.ok(!Object.values(own).includes('TEST-the-whole-beta'));
  }
});

// Catches: a room that asks one which isn't there, and so refuses everybody, and one that doesn't ask although the other runs beside it.
test('what a room asks of another one is blank where that one waits, and its address where it runs', () => {
  const real = roomsIn(everyService());
  const paths = roomPaths(folder('asks'));
  const asked = (rooms, name = 'people-pay', setting = 'PERSONAL_PAY_MONEY_URL') =>
    envOf(
      rooms.find((one) => one.name === name),
      { paths, dbPort: 18460, env: {} },
    )[setting];
  const waiting = real.map((one) => (one.name === 'money' ? { ...one, waitsOnBeta: 'why' } : one));
  assert.equal(asked(onBeta(waiting)), '');
  assert.equal(asked(onBeta(real.filter((one) => one.name !== 'money'))), '');
  const money = real.find((one) => one.name === 'money');
  for (const rooms of [real, onBeta(real.map((one) => ({ ...one, waitsOnBeta: undefined })))])
    for (const who of [[], ['get-paid', 'GET_PAID_MONEY_URL']]) assert.equal(asked(rooms, ...who), `http://127.0.0.1:${money.port}`);
  // Without savings beside it, or with nobody to keep the rest free, the wallet pays all of it.
  const parts = (rooms) => asked(rooms, 'people-pay', 'PERSONAL_PAY_SAVINGS_URL');
  const savings = real.find((one) => one.name === 'savings');
  assert.equal(parts(onBeta(real.map((one) => ({ ...one, waitsOnBeta: undefined })))), `http://127.0.0.1:${savings.port}`);
  assert.equal(parts(onBeta(real.filter((one) => one.name !== 'savings'))), '');
  assert.equal(parts(onBeta(waiting)), '');
});

// Catches: a room that moves money open on the beta while nobody counts what the other rooms have promised from the same wallets.
test('a room that can’t be without another one stays shut until that one opens, and the other one opens alone', () => {
  const real = roomsIn(everyService());
  const opened = (...names) =>
    onBeta(
      real.map((one) =>
        ['money', 'get-paid', 'savings'].includes(one.name) ? { ...one, waitsOnBeta: names.includes(one.name) ? undefined : 'yes' } : one,
      ),
    )
      .map((one) => one.name)
      .filter((name) => ['money', 'get-paid', 'savings'].includes(name))
      .sort();
  assert.deepEqual(opened('get-paid', 'savings'), []);
  assert.deepEqual(opened('money'), ['money']);
  assert.deepEqual(opened('money', 'get-paid'), ['get-paid', 'money']);
  assert.deepEqual(onBeta(real.filter((one) => one.name === 'get-paid').map((one) => ({ ...one, waitsOnBeta: undefined }))), []);
});

// Catches: everybody's payments refused because a part of the app that isn't running was expected to say first what it had promised.
test('the keeper of promises waits only for those that run beside it', () => {
  const real = roomsIn(everyService());
  const heard = (rooms) => rooms.find((one) => one.name === 'money').settings.MONEY_ROOMS;
  // Whichever of them is open by now, each stands here as waiting unless it is named.
  const each = ['money', 'get-paid', 'savings', 'firm-payouts'];
  const opened = (...names) =>
    onBeta(real.map((one) => (each.includes(one.name) ? { ...one, waitsOnBeta: names.includes(one.name) ? undefined : 'why' } : one)));
  assert.equal(heard(real), 'people-pay,get-paid,save,payouts');
  assert.equal(heard(opened('money', 'firm-payouts')), 'people-pay,payouts');
  assert.equal(heard(opened('money')), 'people-pay');
  assert.equal(heard(opened('money', 'savings')), 'people-pay,save');
  assert.equal(heard(opened('money', 'get-paid')), 'people-pay,get-paid');
});

// Catches: practice that reaches a real network, a room that practises without the word that makes it the beta, a pretend network that lives on
// without its room or the room without it, and tables that speak of a network that is gone.
test('a room that practises stands on a network of our own, on a database of its own, and both begin and end together', async () => {
  const paths = roomPaths(folder('practice'));
  const url = 'postgres://svc_x:p@127.0.0.1:1/intafaced_local_test';
  for (const one of ROOMS.filter((r) => r.practice)) {
    assert.equal(one.settings[one.practice.setting], 'on');
    const own = envOf(one, { paths, dbPort: 1, env: {} });
    // The word by which each service knows that it may practise here.
    assert.ok(own.APP_ENV === 'dev' || (own.APP_ENV === 'staging' && own.INTAFACED_BETA_POSTURE === 'test-networks'), one.name);
    for (const name of Object.keys(one.practice.files ?? {})) assert.ok(own[name].startsWith(paths.rooms), name);
    for (const [name, value] of Object.entries(one.practice.settings)) {
      assert.equal(own[name], value);
      if (/^https?:/.test(value)) assert.equal(new URL(value).hostname, '127.0.0.1');
    }
    assert.deepEqual(offIn(one, paths), {});
    assert.equal(new URL(practiceUrl(one, { epoch: '20261227010203004', url })).pathname, `/practice_${one.schema}_20261227010203004`);
    fs.writeFileSync(path.join(paths.rooms, `${one.name}.env`), `${one.practice.setting}=\n`);
    const real = envOf(one, { paths, dbPort: 1, env: {} });
    assert.deepEqual(
      [real.APP_ENV, real.INTAFACED_BETA_POSTURE],
      ['staging', undefined],
      'blank on the box brings the real test network back',
    );
    for (const name of Object.keys(one.practice.files ?? {})) assert.ok(!real[name], `${name} belongs to practice`);
    for (const [name, value] of Object.entries(one.practice.settings)) assert.notEqual(real[name], value);
  }
  assert.throws(() => practiceUrl(ROOMS[0], { epoch: '1; DROP', url }));

  const repo = folder('practice-repo');
  fs.mkdirSync(path.join(repo, 'services', ROOMS[0].service), { recursive: true });
  const program = (script) =>
    room('plays', {
      settings: { PLAYS: 'on' },
      practice: {
        setting: 'PLAYS',
        port: 1,
        run: ['-e', script],
        told: ({ keep: file }) => ({ KEPT: file }),
        settings: {},
        tells: ['contract'],
      },
    });
  const plays = program(
    'console.log("READY " + JSON.stringify({ epoch: "20261227000000000", contract: "0x1", DATABASE_URL: "other" })); setInterval(() => {}, 1000)',
  );
  const networks = [];
  const rooms = [];
  const one = keep(plays, {
    paths,
    ...quick(),
    practise: () => (networks.push(practiceOf(plays, { paths, repo })), networks.at(-1)),
    sleep: () => turn(),
    start: (env) => {
      const runs = Object.assign(child(), { env });
      runs.kill = () => setImmediate(() => runs.emit('exit', 0, null));
      rooms.push(runs);
      return runs;
    },
  });
  await until(() => rooms.length === 1);
  assert.match(rooms[0].env.DATABASE_URL, /\/practice_trader_record_20261227000000000$/, 'and no word of the network can name another one');
  assert.equal(rooms[0].env.contract, '0x1');
  assert.match(one.state.last, /in practice/);
  networks[0].child.kill('SIGKILL');
  await until(() => rooms.length === 2);
  await one.stop();
  assert.notEqual(networks[1].child.signalCode ?? networks[1].child.exitCode, null, 'none is left behind');

  // One that never gets ready is an ordinary failure of this room, and ends with it.
  const never = ['setInterval(() => {}, 1000)', 'process.exit(3)', 'console.log("READY nonsense"); setInterval(() => {}, 1000)'];
  const ends = async (script) => {
    const apart = roomPaths(folder('never'));
    const bad = program(script);
    let last;
    const lacks = keep(bad, {
      paths: apart,
      ...quick(),
      sleep: noNextTry,
      practise: () => (last = practiceOf(bad, { paths: apart, repo, withinMs: 300 })),
      start: () => assert.fail('started without its network'),
    });
    await until(() => lacks.state.last.startsWith('not started') && (last.child.exitCode ?? last.child.signalCode) !== null);
    await lacks.stop();
  };
  await Promise.all(never.map(ends));
});

// Catches: a room that keeps last month's figures beside an exchange that began anew, or that falls over whenever the exchange is silent for a moment.
test("a room on the app's own exchange begins anew with its books, and waits while nobody answers", async () => {
  const desks = ROOMS.find((one) => one.name === 'desks');
  assert.equal(desks.practice.withTheApp, true);
  assert.match(desks.practice.settings.HL_API_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
  const says = ['0000002a', new Error('away'), '0000002a', '0000002b'];
  const stands = exchangeOfTheApp(desks, {
    everyMs: 1,
    ask: async () => {
      const next = says.length > 1 ? says.shift() : says[0];
      if (next instanceof Error) throw next;
      return next;
    },
  });
  const told = await stands.tells;
  assert.deepEqual(told, { epoch: '0000000042' });
  assert.match(practiceUrl(desks, { epoch: told.epoch, url: 'postgres://a:b@127.0.0.1:1/x' }), /\/practice_partner_desk_0000000042$/);
  await stands.gone;
  assert.deepEqual(says, ['0000002b'], 'it looked on after the silence');
  await assert.rejects(exchangeOfTheApp(desks, { ask: async () => undefined }).tells, /isn't there yet: it does not say which books/);
  await assert.rejects(exchangeOfTheApp(desks, { ask: async () => "1'; DROP" }).tells, /which books/);
});

test("partner desks ask the exchange only while the beta's own desk trades elsewhere", async () => {
  const paths = roomPaths(folder('share'));
  const listed = ROOMS.find((one) => one.name === 'desks');
  const desks = { ...listed, settings: { ...listed.settings, PARTNER_DESK_PRACTICE: '' } };
  const share = () => envOf(desks, { paths, dbPort: 18460, env: {} }).VENUE_WEIGHT_PER_MINUTE;
  const trades = (wanted, runsOn) => {
    fs.writeFileSync(paths.userVenue, `${wanted}\n`);
    fs.writeFileSync(paths.stackSettings, `LOCAL_STACK_PROFILE=x LOCAL_STACK_USER_VENUE=${runsOn} LOCAL_STACK_Y=1\n`);
  };
  assert.equal(share(), '', 'nothing known is not practice');
  trades('practice', 'practice');
  assert.equal(share(), '700');
  const child_ = [];
  const one = keep(desks, {
    paths,
    ...quick(),
    sleep: noNextTry,
    start: (env) => {
      const runs = Object.assign(child(), { share: env.VENUE_WEIGHT_PER_MINUTE });
      runs.kill = () => setImmediate(() => runs.emit('exit', 0, null));
      child_.push(runs);
      return runs;
    },
  });
  await until(() => child_.length === 1);
  // Somebody asks for the test network. The stack still runs on practice, and the beta is taking a version: off at once.
  trades('hl-testnet', 'practice');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'updating' }));
  one.look();
  await until(() => child_.length === 2);
  assert.deepEqual([child_[0].share, child_[1].share], ['700', '']);
  assert.match(one.state.last, /VENUE_WEIGHT_PER_MINUTE is blank: the beta's own desk trades on the exchange's test network/);
  trades('hl-testnet', 'hl-testnet');
  fs.mkdirSync(paths.rooms, { recursive: true });
  fs.writeFileSync(path.join(paths.rooms, 'desks.env'), 'VENUE_WEIGHT_PER_MINUTE=700\n');
  assert.equal(share(), '', "the box's own file can't fill it either");
  trades('practice', 'practice');
  one.look();
  await until(() => child_.length === 3);
  assert.equal(child_[2].share, '700');
  await one.stop();
});

test("a room is built here with everything that its service's own build makes", () => {
  const repo = path.resolve(import.meta.dirname, '../..');
  for (const { service } of ROOMS) {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(repo, 'services', service, 'package.json'), 'utf8'));
    const page = pageOf(service, repo);
    const known = ['node ../../tooling/scripts/tsc.mjs -p tsconfig.json', ...(page === null ? [] : [`node ${page.join(' ')}`])];
    assert.equal(scripts.build, known.join(' && '), service);
  }
  assert.equal(pageOf('svc-partner-desk', repo)[0], 'page/make.mjs');
});

// Catches: the beta's wallet sending to a room's practice network before the room may run there, or losing the network it knows today.
test('the TEST wallet of the app finds the network of a room only where that room runs', () => {
  const all = roomsIn(everyService());
  const held = all.map((one) => ({ ...one, waitsOnBeta: 'why' }));
  const own = '{"421614":"https://sepolia-rollup.arbitrum.io/rpc"}';
  for (const known of ['', own]) {
    for (const which of ['on', undefined, ''])
      assert.equal(walletNodesWith(known, which, held), known, `${which}: as it is without the rooms`);
    assert.equal(walletNodesWith(known, 'all', []), known, 'nothing of a room whose service is not here');
  }
  assert.deepEqual(JSON.parse(walletNodesWith('', 'all', all)), { 11155111: 'http://127.0.0.1:6262' });
  assert.deepEqual(JSON.parse(walletNodesWith(own, 'all', all)), { 11155111: 'http://127.0.0.1:6262', ...JSON.parse(own) });
  assert.deepEqual(JSON.parse(walletNodesWith('', 'on', all)), { 11155111: 'http://127.0.0.1:6262' }, 'on the beta once it runs there');
  for (const which of [undefined, '']) assert.equal(walletNodesWith('', which, all), '', 'an ordinary stack has none');
});

// Catches: a room that left its practice network, while the app's wallet goes on sending to that network under the public one's number.
test('the TEST wallet forgets the network of a room that no longer practises', () => {
  const [one] = roomsIn(everyService()).filter((r) => r.walletNodes);
  const knows = (text) => walletNodesWith('', 'all', [one], () => text);
  const { setting } = one.practice;
  for (const text of ['', `${setting}=on`, `${setting}=off\n${setting}=on`, `# ${setting}=off`]) {
    assert.match(knows(text), /6262/, text);
    assert.equal(settingsOf(one, text)[setting], 'on', text);
  }
  for (const text of [`${setting}=off`, `  ${setting}= off `, `${setting}=`, `${setting}=on\n${setting}=off`]) {
    assert.equal(knows(text), '', text);
    assert.notEqual(settingsOf(one, text)[setting], 'on', text);
  }
  assert.match(knows('NOT_A_SETTING=1'), /6262/, 'a wrong line is for the room to refuse');
});

// Catches: the TEST address is read in another way than before, comes back blank without a word, and the room never starts.
test('a room that takes a fee has an address that it goes to', () => {
  const asked = ROOMS.flatMap((one) => Object.entries(one.settings ?? {})).filter(([name]) =>
    /_(BUILDER_ADDRESS|FEE_RECIPIENT)$/.test(name),
  );
  assert.ok(asked.length >= 2);
  for (const [name, value] of asked) assert.match(value, /^0x[0-9a-f]{40}$/i, name);
});

test('the names, ports and roles of the rooms are their own', () => {
  // Every one of them, also those whose service isn't here yet.
  const all = roomsIn(everyService());
  assert.ok(all.length >= 7);
  // Two rooms may run one service, each on a database and under a role of its own.
  for (const of of [(r) => r.database ?? r.schema, (r) => `${r.service} ${r.database ?? ''}`, (r) => r.name])
    assert.equal(new Set(all.map(of)).size, all.length);
  // A page under a name of its own, which other rooms may ask too, or without one: asked by the app's front door, by other rooms, or by both.
  const byRooms = (r) => all.some(({ asks = {} }) => Object.values(asks).includes(r.name));
  for (const r of all) {
    const page = [r.host, r.listen, r.door];
    assert.equal(page.some(Boolean), page.every(Boolean), `${r.name}: all of a page or nothing of one`);
    assert.equal(page.every(Boolean), !r.edge && (Boolean(r.host) || !byRooms(r)), r.name);
  }
  assert.equal(new Set(all.map((r) => r.host ?? r.edge ?? r.name)).size, all.length);
  const ports = [
    6210,
    6211,
    6220,
    6221,
    6290,
    6291,
    6295,
    ...all.flatMap((r) => [
      r.port,
      ...(r.listen ? [r.listen] : []),
      ...(r.practice ? [r.practice.port, ...(r.practice.beside ?? [])] : []),
    ]),
  ];
  assert.equal(new Set(ports).size, ports.length);
  // The database has 110 connections where rooms run, and the beta's own services and tools need up to 40 of them. Postgres keeps 3 for itself.
  assert.match(pgTuningFlags({ LOCAL_STACK_ROOMS: 'on', LOCAL_STACK_PG_DURABLE: '1' }), /max_connections=110/);
  for (const rooms of ['on', 'all']) assert.match(pgTuningFlags({ LOCAL_STACK_ROOMS: rooms }), /max_connections=110/);
  assert.ok(all.reduce((sum, r) => sum + r.connections + 2, 0) <= 67);
});

test('beta-host tells systemd once, waits for nothing, and a refusal is only a line in the log', () => {
  const paths = { ...betaPaths(folder('unit')), checkout: path.resolve(import.meta.dirname, '..', '..') };
  const told = [];
  let status = 1;
  const systemctl = (...args) => (told.push(args.join(' ')), { status });
  assert.equal(syncRooms(paths, systemctl), 'none', 'where the beta is no service, neither are its rooms');
  fs.mkdirSync(path.dirname(paths.unit), { recursive: true });
  fs.mkdirSync(paths.root, { recursive: true });
  fs.writeFileSync(paths.unit, '');
  assert.equal(syncRooms(paths, systemctl), 'failed');
  assert.equal(fs.existsSync(paths.roomsUnit), false, 'so the next round tries again');
  status = 0;
  told.length = 0;
  assert.equal(syncRooms(paths, systemctl), 'started');
  assert.deepEqual(told, ['daemon-reload', 'enable intafaced-beta-rooms.service', 'restart --no-block intafaced-beta-rooms.service']);
  assert.equal(syncRooms(paths, systemctl), 'keep');
  assert.equal(told.length, 3);
});

test("a room is open to the beta's guests alone, and says so when it is away", async () => {
  const dir = folder('front');
  const invitedFile = path.join(dir, 'invited.json');
  const tunnelFile = path.join(dir, 'tunnel.yml');
  revokeInvited(invitedFile, viewerToken('gone@example.com'));
  let told = 0;
  const seen = [];
  const service = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body });
      if (req.url === '/page')
        return res
          .writeHead(200, {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': "style-src 'self'; img-src data:; base-uri 'none'",
          })
          .end('<!doctype html><html lang="en"><head><script src="/page.js"></script></head><body>é</body></html>');
      res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': 's=1; HttpOnly' }).end('here');
    });
  });
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const [one] = ROOMS;
  const [login, stranger] = await keys;
  const certs = async () => [{ ...login.publicKey.export({ format: 'jwk' }), kid: 'one' }];
  const upstream = await listen(service);
  const front = frontRoom(one, { upstream, invitedFile, tunnelFile, cacheMs: 0, awayMs: 1_000, certs, onTold: () => told++ });
  const port = await listen(front);
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const guest = (email, { by = login, aud = 'a'.repeat(64), more = {} } = {}) => {
    const claims = { iss: 'https://team.cloudflareaccess.com', aud: [aud], exp: Math.floor(Date.now() / 1000) + 600, email, ...more };
    const signed = `${part({ alg: 'RS256', kid: 'one' })}.${part(claims)}`;
    return `${signed}.${sign('RSA-SHA256', Buffer.from(signed), by.privateKey).toString('base64url')}`;
  };
  const ask = (headers, { url = '/', body = '' } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: url, method: body ? 'POST' : 'GET', headers }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on('error', reject);
      req.end(body);
    });
  const alice = { host: one.host, 'cf-access-jwt-assertion': guest('alice@example.com') };
  try {
    assert.equal((await ask(alice)).status, 503, 'a name the tunnel ties to no login is open to nobody');
    fs.writeFileSync(
      tunnelFile,
      `ingress:\n  - hostname: ${one.host}\n    service: http://127.0.0.1:${one.listen}\n    originRequest:\n      access:\n        required: true\n        teamName: team\n        audTag:\n          - ${'a'.repeat(64)}\n  - service: http_status:404\n`,
    );
    assert.equal((await ask({ host: one.host })).status, 403);
    assert.equal((await ask({ ...alice, host: 'beta.intafaced.com' })).status, 403);
    assert.equal((await ask({ ...alice, host: `localhost:${one.listen}` })).status, 403);
    assert.equal((await ask({ ...alice, 'cf-access-jwt-assertion': guest('gone@example.com') })).status, 403);
    const planted = {
      'a name nobody signed': `h.${part({ email: 'alice@example.com' })}.s`,
      'signed by somebody else': guest('alice@example.com', { by: stranger }),
      'signed for another page': guest('alice@example.com', { aud: 'b'.repeat(64) }),
      'an old one': guest('alice@example.com', { more: { exp: 1 } }),
      'signed for nobody': guest(undefined),
    };
    for (const [what, jwt] of Object.entries(planted))
      assert.equal((await ask({ ...alice, 'cf-access-jwt-assertion': jwt })).status, 403, what);
    assert.equal(seen.length, 0, 'none of them reached the service');
    const sent = { ...alice, 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1', cookie: 'CF_Authorization=x; s=1' };
    sent['X-Intafaced-Service'] = 'svc-trade';
    const got = await ask({ ...sent, origin: `https://${one.host}` }, { url: '/v1/x?y=1', body: 'hello' });
    assert.deepEqual([got.status, got.text], [200, 'here']);
    assert.match(got.headers['set-cookie'][0], /; Secure$/);
    const [{ url, headers, body }] = seen;
    assert.deepEqual([url, body, headers.host, headers.origin], ['/v1/x?y=1', 'hello', one.host, `https://${one.host}`]);
    assert.equal(headers['x-forwarded-for'], '203.0.113.7', 'the caller as the tunnel names it, never as they name themselves');
    assert.equal(headers.cookie, 's=1');
    assert.equal(headers['cf-access-jwt-assertion'], undefined);
    assert.deepEqual(
      Object.keys(headers).filter((name) => name.startsWith('x-intafaced-')),
      [],
      'nobody outside speaks as one of our services',
    );
    const ours = guest(undefined, { more: { common_name: 'our-check' } });
    assert.equal((await ask({ ...alice, 'cf-access-jwt-assertion': ours })).status, 200, 'a check of ours that the login let in');

    // What somebody says on this page: under its name in the one inbox, from nobody but them, and never at the service.
    const page = await ask(alice, { url: '/page' });
    assert.match(page.text, /^<!doctype html><html data-feedback="" lang="en"><head><script src="\/__beta\/tell-\w+\.js" defer><\/script>/);
    assert.match(page.text, /é/);
    assert.equal(Number(page.headers['content-length']), Buffer.byteLength(page.text));
    assert.equal(page.headers['content-security-policy'], "style-src 'self'; img-src data: blob:; base-uri 'none'");
    assert.doesNotMatch((await ask({ ...alice, 'cf-access-jwt-assertion': ours }, { url: '/page' })).text, /data-feedback/);
    const before = seen.length;
    assert.equal((await ask(alice, { url: /\/__beta\/tell-\w+\.js/.exec(page.text)[0] })).status, 200);
    const words = {
      id: '0123456789abcdef',
      at: Date.now(),
      now: Date.now(),
      typed: 'The total is hidden',
      page: { where: '/r/Ab12cd34?x=1' },
      parts: [],
    };
    const says = (more) =>
      ask({ ...alice, origin: `https://${one.host}`, ...more }, { url: '/__beta/tell/send', body: JSON.stringify(words) });
    assert.equal((await says({ origin: 'https://elsewhere.example' })).status, 403);
    assert.equal((await says({ 'cf-access-jwt-assertion': ours })).status, 403);
    assert.equal((await says({ 'cf-access-jwt-assertion': guest('gone@example.com') })).status, 403);
    assert.equal(told, 0);
    assert.equal((await says()).status, 200);
    assert.equal(told, 1);
    const kept = fs.readdirSync(path.join(dir, 'inbox')).filter((name) => /^\d/.test(name));
    assert.equal(kept.length, 1);
    const message = JSON.parse(fs.readFileSync(path.join(dir, 'inbox', kept[0], 'message.json'), 'utf8'));
    assert.deepEqual(
      [message.who, message.says[0].where, message.says[0].typed],
      ['alice@example.com', `${one.host}/r/…`, 'The total is hidden'],
    );
    assert.equal(seen.length, before, 'the service saw none of it');
    service.closeAllConnections();
    await new Promise((resolve) => service.close(resolve));
    // Catches: "isn't up right now" for everybody who opens the page while its room takes a new version.
    const waits = ask(alice, { url: '/v1/held', body: 'hello' });
    await new Promise((resolve) => front.once('request', resolve));
    await turns(200);
    await new Promise((resolve) => service.listen(upstream, '127.0.0.1', resolve));
    assert.equal((await waits).status, 200);
    assert.deepEqual(
      seen.filter(({ url }) => url === '/v1/held').map(({ body }) => body),
      ['hello'],
      'it arrives once, and whole',
    );
    service.closeAllConnections();
    await new Promise((resolve) => service.close(resolve));
    const away = await ask(alice);
    assert.equal(away.status, 502);
    assert.match(away.text, /isn't up right now/);
  } finally {
    front.closeAllConnections();
    front.close();
  }
});
