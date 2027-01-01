import assert from 'node:assert/strict';
import { generateKeyPair, sign } from 'node:crypto';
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
  keep,
  keepOnBeta,
  nextWait,
  offIn,
  pageOf,
  exchangeOfTheApp,
  practiceOf,
  practiceUrl,
  roleSql,
  roomPaths,
  settingsOf,
} from './beta-rooms.mjs';
import { PARTS, ROOMS, edgeRooms, onBeta, pagesBeside, partSettings, roomsIn, walletNodesWith } from './beta-rooms-list.mjs';
import { pgTuningFlags } from '../scripts/local-test-db-state.mjs';
import { ownTemp } from '../scripts/own-temp.test-util.mjs';

process.env.TMPDIR = ownTemp();

/** Two people's keys, made beside the first tests: finding their primes takes a while. */
const keys = Promise.all([1, 2].map(() => promisify(generateKeyPair)('rsa', { modulusLength: 2048 })));
const folder = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `beta-rooms-${name}-`));
/** Lets everything else that is ready run first. */
const turn = () => new Promise((resolve) => setImmediate(resolve));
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

test('a room that crashes, hangs or lacks a setting is tried again by itself, and the ones beside it run on', async () => {
  const paths = roomPaths(folder('planted'));
  const started = { good: 0, crashes: 0 };
  const waits = { crashes: [], lacks: [] };
  const beside = (one, more) =>
    keep(one, { paths, say: () => undefined, version: () => 'v1', prepare: async () => undefined, sleep: () => turn(), ...more });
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
    prepare: async () => {
      throw new Error('payout_desk.node_unset');
    },
    sleep: (ms) => (waits.lacks.push(ms), turn()),
  });
  const hangs = beside(room('hangs'), { prepare: () => new Promise(() => undefined) });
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
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: 'a' }));
  let version = 'v1';
  let started = 0;
  const one = keep(room('one', { settings: { SHARE: '150' } }), {
    paths,
    say: () => undefined,
    sleep: noNextTry,
    version: () => version,
    prepare: async () => undefined,
    start: (env) => {
      started += 1;
      const runs = Object.assign(child(), { share: env.SHARE });
      runs.kill = () => setImmediate(() => runs.emit('exit', 0, null));
      last = runs;
      return runs;
    },
  });
  let last;
  await until(() => started === 1);
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: 'b' }));
  one.look();
  await turn();
  assert.equal(started, 1, "another version of the beta that doesn't change this room leaves it running");
  version = 'v2';
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'updating', sha: 'c' }));
  one.look();
  await turn();
  assert.equal(started, 1, 'nothing starts on files that are half old and half new');
  fs.writeFileSync(paths.status, JSON.stringify({ state: 'up', sha: 'c' }));
  one.look();
  await until(() => started === 2);
  fs.writeFileSync(path.join(paths.rooms, 'one.env'), 'SHARE=\n');
  one.look();
  await until(() => started === 3);
  assert.equal(last.share, '', 'blank on the box turns it off');
  await one.stop();
});

// Catches: the partner desks that answered 500 from 02:01 on 27 December, because an update had taken their page away under them.
test('a room whose built files are gone starts again by itself, once, and not while the beta takes a new version', async () => {
  const paths = roomPaths(folder('gone'));
  const repo = folder('gone-repo');
  const own = room('gone');
  const file = path.join(repo, 'services', own.service, 'dist', 'page', 'index.html');
  const stands = (state) => fs.writeFileSync(paths.status, JSON.stringify({ state, sha: 'a' }));
  stands('up');
  let started = 0;
  const one = keep(own, {
    paths,
    repo,
    say: () => undefined,
    sleep: noNextTry,
    version: () => 'v1',
    prepare: async () => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'page');
    },
    start: () => {
      started += 1;
      const runs = child();
      runs.kill = () => setImmediate(() => runs.emit('exit', 0, null));
      return runs;
    },
  });
  const looks = async () => {
    for (let n = 0; n < 5; n += 1) {
      one.look();
      await turn();
    }
  };
  await until(() => started === 1);
  await looks();
  assert.equal(started, 1);
  fs.rmSync(file);
  stands('updating');
  await looks();
  assert.equal(started, 1, 'nothing starts on files that are half old and half new');
  stands('up');
  await looks();
  await until(() => started === 2);
  assert.ok(fs.existsSync(file));
  await looks();
  assert.equal(started, 2);
  await one.stop();
});

test('a room starts again by itself after an update that moves a library its start needs', async () => {
  const paths = roomPaths(folder('moved'));
  const repo = folder('moved-repo');
  const { service } = ROOMS[0];
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  };
  const used = () => fs.readFileSync(path.join(repo, 'used'), 'utf8').trim().split('\n').sort();
  const note = (what) => `require('node:fs').appendFileSync(${JSON.stringify(path.join(repo, 'used'))}, ${JSON.stringify(`${what}\n`)});`;
  /** As pnpm does it: each version in a folder of its own, a link to the one that counts, and the old folder gone. */
  const install = (version, before) => {
    const libraries = {
      postgres: [
        'packages/db',
        `module.exports = () => { ${note(`postgres ${version}`)} return Object.assign(async () => [], { unsafe: async () => [], end: async () => {} }); };`,
      ],
      esbuild: ['.', `exports.build = async () => { ${note(`esbuild ${version}`)} };`],
    };
    for (const [name, [dir, text]] of Object.entries(libraries)) {
      const at = (v) => path.join('node_modules/.pnpm', `${name}@${v}`, 'node_modules', name);
      write(path.join(at(version), `index-${version}.js`), text);
      write(path.join(at(version), 'package.json'), JSON.stringify({ name, main: `index-${version}.js` }));
      const link = path.join(repo, dir, 'node_modules', name);
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.rmSync(link, { force: true });
      fs.symlinkSync(path.join(repo, at(version)), link);
      if (before) fs.rmSync(path.join(repo, 'node_modules/.pnpm', `${name}@${before}`), { recursive: true });
    }
    fs.rmSync(path.join(repo, 'used'), { force: true });
  };
  const needsDb = { type: 'module', scripts: { build: 'tsc' }, dependencies: { '@intafaced/db': 'workspace:*' } };
  write('package.json', '{}');
  write('apps/one/package.json', JSON.stringify(needsDb));
  write(`services/${service}/package.json`, JSON.stringify(needsDb));
  write(`services/${service}/src/index.ts`, '');
  write('packages/db/package.json', JSON.stringify({ type: 'module' }));
  write('packages/db/dist/index.js', "import postgres from 'postgres';\nexport const applyMigrations = async () => void postgres();\n");
  fs.mkdirSync(path.dirname(paths.stackSecrets), { recursive: true });
  fs.writeFileSync(paths.stackSecrets, JSON.stringify({ pgAdmin: 'x' }));

  let version = 'v1';
  let started = 0;
  install('v1');
  const one = keep(room('moved'), {
    paths,
    repo,
    dbPort: 1,
    say: () => undefined,
    sleep: noNextTry,
    version: () => version,
    served: () => version,
    start: () => {
      const runs = child();
      runs.kill = () => setImmediate(() => runs.emit('exit', 0, null));
      started += 1;
      return runs;
    },
  });
  const stands = (times) => until(() => started === times || one.state.last.startsWith('not started:'));
  await stands(1);
  assert.match(one.state.last, /^runs on/);
  assert.deepEqual([...new Set(used())], ['esbuild v1', 'postgres v1']);

  install('v2', 'v1');
  version = 'v2';
  one.look();
  await stands(2);
  assert.match(one.state.last, /^runs on/);
  assert.deepEqual([...new Set(used())], ['esbuild v2', 'postgres v2']);

  // What stops a step is what the room says, in the step's own words.
  fs.writeFileSync(paths.stackSecrets, '{}');
  version = 'v3';
  one.look();
  await until(() => one.state.last.startsWith('not started:'));
  assert.equal(one.state.last, 'not started: the beta has no database yet');
  await one.stop();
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
    assert.equal(url.username, `svc_${one.schema}`);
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
  assert.deepEqual(behind.map((one) => one.name).sort(), ['follow', 'get-paid', 'lab', 'money', 'onchain', 'people-pay', 'savings']);
  const told = (one) => envOf(one, { paths, dbPort: 18460, env: {} });
  for (const one of behind)
    assert.equal(told(one).EDGE_PRINCIPAL_PUBLIC_KEY, undefined, 'without a key the service itself refuses to start');
  fs.mkdirSync(path.dirname(paths.stackSecrets), { recursive: true });
  fs.writeFileSync(paths.stackSecrets, JSON.stringify({ edgePrincipalPrivateKey: privateKey }));
  for (const one of all) {
    const own = told(one);
    assert.ok(!JSON.stringify(own).includes(privateKey), one.name);
    assert.equal(own.EDGE_PRINCIPAL_PUBLIC_KEY, one.edge ? edgeTrust(privateKey).EDGE_PRINCIPAL_PUBLIC_KEY : undefined, one.name);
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
      say: () => undefined,
      version: () => 'v1',
      served: () => 'v1',
      prepare: async (env) => void seen.prepared.push(new URL(env.DATABASE_URL).username),
      start: (env) => (
        seen.started.push(Number(env.HTTP_PORT)),
        Object.assign(child(), {
          kill() {
            this.emit('exit', 0, null);
          },
        })
      ),
      practise: () => ({ child: child(), gone: noNextTry(), tells: Promise.resolve({ epoch: 'e1' }) }),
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
  assert.deepEqual(beta.started.sort(), [4037, 4038, 4061, 4062, 4064, 4067]);
  assert.deepEqual(
    beta.prepared.sort(),
    ['svc_follow', 'svc_get_paid', 'svc_money', 'svc_personal_pay', 'svc_savings', 'svc_strategy_lab'],
    'no build, no role and no tables for one that waits',
  );
  assert.deepEqual((await begins(rooms, asWalk)).started.sort(), [4037, 4038, 4039, 4061, 4062, 4064, 4067]);
  assert.deepEqual(Object.keys(edgeRooms('on', rooms)).sort(), [
    'FOLLOW_URL',
    'GET_PAID_URL',
    'LAB_URL',
    'MONEY_URL',
    'PERSONAL_PAY_URL',
    'SAVINGS_URL',
  ]);
  assert.deepEqual(Object.keys(edgeRooms('on')).sort(), [
    'FOLLOW_URL',
    'GET_PAID_URL',
    'LAB_URL',
    'MONEY_URL',
    'ONCHAIN_DESK_URL',
    'PERSONAL_PAY_URL',
    'SAVINGS_URL',
  ]);
  assert.equal(Object.keys(edgeRooms('all')).length, 7);
  assert.deepEqual(edgeRooms(undefined), {}, 'an ordinary stack has none');
  // The word is all there is to it.
  const free = rooms.map((one) => ({ ...one, waitsOnBeta: undefined }));
  assert.deepEqual((await begins(free, asBeta)).started.sort(), [4037, 4038, 4039, 4061, 4062, 4064, 4067]);
  assert.equal(Object.keys(edgeRooms('on', free)).length, 7);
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
      ['payday', 'svc-bank', false],
      ['monthly-bills', 'svc-bank', false],
      ['borrowing', 'test-venue', false],
    ],
  );
  const open = {
    LOCAL_STACK_PROTECTED_ACCOUNT: 'on',
    LOCAL_STACK_STRATEGY_RUNS: 'on',
    LOCAL_STACK_WEEKLY_PAYDAY: 'on',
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
    const word = { desks: 'TEST-these-two', 'people-pay': pays, money: pays, savings: pays, onchain: pays, 'get-paid': pays }[name];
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
  const each = ['money', 'get-paid', 'savings'];
  const opened = (...names) =>
    onBeta(real.map((one) => (each.includes(one.name) ? { ...one, waitsOnBeta: names.includes(one.name) ? undefined : 'why' } : one)));
  assert.equal(heard(real), 'people-pay,get-paid,save');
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
    say: () => undefined,
    version: () => 'v1',
    practise: () => (networks.push(practiceOf(plays, { paths, repo })), networks.at(-1)),
    prepare: (_env, practice) => practice(),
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
      say: () => undefined,
      sleep: noNextTry,
      version: () => 'v1',
      practise: () => (last = practiceOf(bad, { paths: apart, repo, withinMs: 300 })),
      prepare: (_env, practice) => practice(),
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
  assert.deepEqual([desks.practice.withTheApp, desks.practice.tells], [true, ['HL_API_URL']]);
  const says = ['0000002a', new Error('away'), '0000002a', '0000002b'];
  const stands = exchangeOfTheApp({
    url: 'http://127.0.0.1:1',
    everyMs: 1,
    ask: async () => {
      const next = says.length > 1 ? says.shift() : says[0];
      if (next instanceof Error) throw next;
      return next;
    },
  });
  const told = await stands.tells;
  assert.deepEqual(told, { epoch: '0000000042', HL_API_URL: 'http://127.0.0.1:1' });
  assert.match(practiceUrl(desks, { epoch: told.epoch, url: 'postgres://a:b@127.0.0.1:1/x' }), /\/practice_partner_desk_0000000042$/);
  await stands.gone;
  assert.deepEqual(says, ['0000002b'], 'it looked on after the silence');
  await assert.rejects(exchangeOfTheApp({ ask: async () => undefined }).tells, /isn't there yet: it does not say which books/);
  await assert.rejects(exchangeOfTheApp({ ask: async () => "1'; DROP" }).tells, /which books/);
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
    say: () => undefined,
    sleep: noNextTry,
    version: () => 'v1',
    prepare: async () => undefined,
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
    const page = pageOf(service);
    const known = ['node ../../tooling/scripts/tsc.mjs -p tsconfig.json', ...(page === null ? [] : [`node ${page.join(' ')}`])];
    assert.equal(scripts.build, known.join(' && '), service);
  }
  assert.equal(pageOf('svc-partner-desk')[0], 'page/make.mjs');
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
  for (const of of [(r) => r.schema, (r) => r.service, (r) => r.name]) assert.equal(new Set(all.map(of)).size, all.length);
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
  // The database has 100 connections where rooms run, and the beta's own services and tools need up to 40 of them. Postgres keeps 3 for itself.
  assert.match(pgTuningFlags({ LOCAL_STACK_ROOMS: 'on', LOCAL_STACK_PG_DURABLE: '1' }), /max_connections=100/);
  for (const rooms of ['on', 'all']) assert.match(pgTuningFlags({ LOCAL_STACK_ROOMS: rooms }), /max_connections=100/);
  assert.ok(all.reduce((sum, r) => sum + r.connections + 2, 0) <= 57);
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
  const seen = [];
  const service = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': 's=1; HttpOnly' }).end('here');
    });
  });
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const [one] = ROOMS;
  const [login, stranger] = await keys;
  const certs = async () => [{ ...login.publicKey.export({ format: 'jwk' }), kid: 'one' }];
  const front = frontRoom(one, { upstream: await listen(service), invitedFile, tunnelFile, cacheMs: 0, certs });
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
