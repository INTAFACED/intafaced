#!/usr/bin/env node
// One machine, from nothing to the whole platform, and everything somebody has to do on it afterwards:
//   node tooling/host/host.mjs first <owner's file> [--as copy]   makes it: production, or with `copy` its twin for testing
//   node tooling/host/host.mjs open | shut                        lets people in, or shows everybody a closed door
//   node tooling/host/host.mjs founders                           names the two founders, once both have opened their accounts
//   node tooling/host/host.mjs second-person <their e-mail>       whom the alarm asks when neither founder answers for ten minutes
//   node tooling/host/host.mjs stop-orders "<why>" | allow-orders new orders stop; closing, cancelling and taking money out go on
//   node tooling/host/host.mjs version <commit>                   a new version, one service after the other: one of main that passed everything
//   node tooling/host/host.mjs look                               what runs, since when, and how old the backup is
//   node tooling/host/host.mjs back <recovery sheet> [--to "2027-01-01 12:30"]   on an empty machine: the lost one comes back
// It needs docker, git, curl, openssl and node. What it makes lies in .env and .env.d, and sealed at the other place.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { everybody, lastKept, nginx, usual } from './countries.mjs';
import { judged, mustHavePassed, newestPassed } from './passed.mjs';
import { makeSettings, readOwnerFile, writeSettings } from './settings.mjs';
import { ROOT, WRITTEN, compose, containers, healthy, host, pause, read, run, said, services, start } from './stack.mjs';
import { get, keptAs, pack, put, recoveryCode, seal, settingsAt, unpack, unseal } from './store.mjs';

const began = Date.now();
const say = (line) => console.log(`■ ${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s  ${line}`);
const SHEET = join(ROOT, '.env.d', 'recovery-sheet.txt');
const LATEST = 'settings/latest';
const DOOR = ['svc-edge', 'vendor-shell', 'front'];
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

const onMain = (sha) => run('git', ['-C', ROOT, 'merge-base', '--is-ancestor', sha, 'origin/main'], { quiet: true, allow: true }).ok;
/** What was judged is what gets built, so nothing in the checkout may differ from it. */
function untouched() {
  const changed = git('status', '--porcelain', '--untracked-files=no');
  if (changed) throw new Error(`files of this checkout were changed by hand, and no check has seen that:\n${changed}`);
}

/** A machine that was begun before, or comes back, may find the checkout at another version, or a file in it changed since. */
function asItWasJudged(commit) {
  const { as, files } = host();
  if (!judged(as, files)) return;
  const here = git('rev-parse', 'HEAD');
  if (here !== commit)
    throw new Error(`this checkout stands at ${here.slice(0, 12)}, and ${commit.slice(0, 12)} is what was judged: git checkout ${commit}`);
  untouched();
}

const [command, ...given] = process.argv.slice(2);
const option = (name) => {
  const at = given.indexOf(`--${name}`);
  return at < 0 ? undefined : given.splice(at, 2)[1];
};
const need = (value, words) => {
  if (!value?.trim()) throw new Error(words);
  return value.trim();
};
const made = () => {
  const one = host();
  if (!one) throw new Error('nothing was made on this machine yet: first `first` or `back`');
  return one;
};

async function emptyMachine(as) {
  if (existsSync(WRITTEN) || existsSync(join(ROOT, '.env')) || existsSync(join(ROOT, '.env.d')))
    throw new Error('this machine already has settings (.env, .env.d); making new ones would lock everybody out of what is here');
  const volumes = run('docker', ['volume', 'ls', '-q', '--filter', 'name=intafaced_pgdata'], { quiet: true }).stdout.trim();
  if (volumes) throw new Error('a database of ours lies on this machine already (docker volume intafaced_pgdata)');
  const [cpus, memory] = run('docker', ['info', '--format', '{{.NCPU}} {{.MemTotal}}'], { quiet: true }).stdout.split(' ').map(Number);
  const { bavail, bsize } = statfsSync(ROOT);
  const gb = (bytes) => Math.round(bytes / 2 ** 30);
  say(`this machine: ${cpus} processors, ${gb(memory)} GB memory, ${gb(bavail * bsize)} GB free`);
  if (gb(memory) < 7 || gb(bavail * bsize) < 25) throw new Error('too small: it takes 8 GB of memory and 25 GB of free disk');
  // A rehearsal shares its machine with GitHub's own programs.
  for (const port of as === 'rehearsal' ? [] : [80, 443]) {
    const taken = await new Promise((done) => {
      const one = createServer()
        .once('error', (err) => done(err.code === 'EADDRINUSE'))
        .listen(port, '0.0.0.0', () => one.close(() => done(false)));
    });
    if (taken) throw new Error(`something else listens on port ${port} already`);
  }
}

/** Written once the settings are there: from then on every command here uses the same files. */
function writeDown(as, also) {
  const site = /^SITE=(.+)$/m.exec(readFileSync(join(ROOT, '.env'), 'utf8'))[1];
  const files = ['tooling/host/host.yml', ...also, '.env.d/line.json'];
  remember({ as, site, commit: git('rev-parse', 'HEAD'), made: new Date().toISOString(), files, unfinished: true });
  fitToVersion();
}
function remember(more) {
  writeFileSync(WRITTEN, `${JSON.stringify({ ...host(), ...more }, null, 2)}\n`, { mode: 0o600 });
}
/** What follows from the code of this version: who may say what on the bus, who may check the database's certificate, and whom the probes ask. */
function fitToVersion() {
  // Read anew, because a new version comes with another bus.mjs than the one this program began with.
  const bus = "import('./tooling/host/settings.mjs').then((it) => it.busSettings(process.argv[1]))";
  execFileSync(process.execPath, ['-e', bus, ROOT], { cwd: ROOT });
  writeFileSync(join(ROOT, '.env.d', 'line.json'), '{"services":{}}\n');
  const all = JSON.parse(read('config', '--format', 'json')).services;
  const line = {
    environment: { NODE_EXTRA_CA_CERTS: '/settings/ca.pem', DATABASE_CA_FILE: '/settings/ca.pem' },
    volumes: ['./.env.d/ca.pem:/settings/ca.pem:ro'],
  };
  const talks = Object.keys(all).filter(
    (name) => 'DATABASE_LINE' in (all[name].environment ?? {}) || 'DATABASE_URL' in (all[name].environment ?? {}),
  );
  writeFileSync(
    join(ROOT, '.env.d', 'line.json'),
    `${JSON.stringify({ services: Object.fromEntries(talks.map((name) => [name, line])) })}\n`,
  );
  const here = new Set(services());
  const targets = JSON.parse(readFileSync(join(ROOT, 'tooling/infra/probe-targets.json'), 'utf8')).filter((one) =>
    here.has(one.labels.service),
  );
  // What a switch of the owner's turns on isn't on the list of what always runs, and somebody has to hear when it stops too.
  for (const name of here) {
    const port = all[name]?.environment?.HTTP_PORT;
    if (name.startsWith('svc-') && port && !targets.some((one) => one.labels.service === name))
      targets.push({ targets: [`http://${name}:${port}/health`], labels: { service: name, __param_module: 'http_2xx' } });
  }
  writeFileSync(join(ROOT, '.env.d', 'probe-targets.json'), JSON.stringify(targets), { mode: 0o644 });
}

/**
 * Who comes from where. Without the list of today the one of last time stays, and a new machine takes the last one we kept.
 * Without any the public door lets nobody in.
 */
async function whereFrom() {
  const dir = join(ROOT, '.env.d', 'countries');
  const file = join(dir, 'caller-country.conf');
  mkdirSync(dir, { recursive: true });
  let all = null;
  for (let tries = 1; !all && tries <= 3; tries += 1)
    all = await everybody()
      .then(usual)
      .catch((err) => {
        say(`the list of countries did not come (${err.message})`);
        return null;
      });
  if (!all && !existsSync(file)) {
    const kept = await lastKept()
      .then((one) => ({ ...one, all: usual(one.all) }))
      .catch((err) => say(`no kept list of countries came (${err.message})`));
    if (kept) say(`the list of countries is the one of ${kept.day}, the last that fitted its checksum`);
    all = kept?.all;
  }
  if (!all && !existsSync(file)) throw new Error('no list of countries came, and without one the public door lets nobody in: run it again');
  // The people of a rehearsal call from the machine itself.
  const here = host().as === 'rehearsal' ? [['172.16.0.0/12', 'DE']] : [];
  if (all) writeFileSync(file, nginx([...all, ...here], '172.30.0.11'), { mode: 0o644 });
  if (all) say(`the front knows the country of ${all.length} blocks of addresses`);
}

function build(commit = host().commit) {
  asItWasJudged(commit);
  // Only production knows the commit it was built from, and without that nothing in it can move real money (packages/real-money-lock).
  process.env.BUILT_FROM = host().as === 'production' ? git('rev-parse', 'HEAD') : '';
  const out = compose(['--progress', 'plain', 'build'], { quiet: true, allow: true });
  if (!out.ok) {
    const why = out.text.split('\n').filter((line) => /error|ERR|cannot|failed/i.test(line));
    throw new Error(`an image does not build:\n${why.slice(-40).join('\n')}`);
  }
  say(`every image is built from ${git('rev-parse', '--short=12', 'HEAD')}`);
}

const broke = (broken) => {
  for (const one of broken) console.log(`✖ ${one.name} does not start: ${JSON.stringify(one)}\n${said(one.name)}`);
  return broken.length > 0;
};
async function database(seconds = 900) {
  const tell = setInterval(() => say('the database is not there yet: it plays back what came after its last backup'), 60_000);
  const broken = await start(['postgres'], seconds).finally(() => clearInterval(tell));
  if (broke(broken)) throw new Error('the database did not start');
}
const psql = (sql, ...more) =>
  compose(['exec', '-T', 'postgres', 'psql', '-XAtq', '-F', ' ', '-v', 'ON_ERROR_STOP=1', ...more, '-U', 'intafaced', '-d', 'intafaced'], {
    input: sql,
  }).stdout.trim();
/** The alarm reads a few columns, and a new version may have made their tables anew. */
const mayLook = () =>
  psql(readFileSync(join(ROOT, 'tooling/alarm/role.sql'), 'utf8'), '-v', `password=${valuesIn(join(ROOT, '.env')).WATCH_DB_PASSWORD}`);
async function everything() {
  const all = services();
  const broken = await start(all, 400);
  mayLook();
  // Production's public door stays shut by itself until the owner's list of countries is signed. Everything behind it runs.
  const door = broken.filter((one) => DOOR.includes(one.name));
  if (broke(broken.filter((one) => !door.includes(one)))) throw new Error('not everything started');
  if (door.length === 0) return say(`${all.length} containers are healthy`);
  const why = /(denied|config|edge)\.[a-z_]+/.exec(said('svc-edge', 200))?.[0];
  say(
    `${all.length - DOOR.length} containers are healthy; the public door stays shut by itself: ${why ?? 'see docker compose logs svc-edge'}`,
  );
}

const storeOf = (values) => ({
  endpoint: values.ENDPOINT ?? values.PGBACKREST_REPO1_S3_ENDPOINT,
  region: values.REGION ?? values.PGBACKREST_REPO1_S3_REGION,
  bucket: values.BUCKET ?? values.PGBACKREST_REPO1_S3_BUCKET,
  id: values.KEY_ID ?? values.PGBACKREST_REPO1_S3_KEY,
  secret: values.KEY_SECRET ?? values.PGBACKREST_REPO1_S3_KEY_SECRET,
});
const valuesIn = (path) =>
  Object.fromEntries([...readFileSync(path, 'utf8').matchAll(/^([A-Z0-9_]+)=(['"]?)(.*)\2$/gm)].map(([, name, , value]) => [name, value]));
/** The settings as they are now go to the other place, sealed. Every change of them does this. */
function keepSettings() {
  const sheet = valuesIn(join(ROOT, '.env.d', 'sheet.env'));
  const store = { ...storeOf(sheet), ca: join(ROOT, '.env.d', 'store.pem') };
  const name = keptAs(ROOT);
  const sealed = seal(pack(ROOT), sheet.RECOVERY_CODE);
  put(store, `${host().as}/settings/${name}`, sealed);
  put(store, `${host().as}/${LATEST}`, sealed);
}

/** `COMMIT` names the version, else it is main's newest that may run here. True: that one has made the machine instead of this one. */
async function otherVersion(as) {
  untouched();
  git('fetch', '-q', 'origin');
  const here = git('rev-parse', 'HEAD');
  if (process.env.COMMIT) {
    say(await mustHavePassed(here, { as, onMain }));
    return false;
  }
  const sha = await newestPassed({ as, onMain });
  say(`main's newest version that may run here is ${sha.slice(0, 9)}`);
  if (sha === here) return false;
  git('checkout', '-q', '--detach', sha);
  execFileSync(process.execPath, process.argv.slice(1), { env: { ...process.env, COMMIT: sha }, stdio: 'inherit' });
  return true;
}

async function first() {
  const as = option('as') ?? 'production';
  const also = option('also')?.split(',') ?? [];
  const text = (path) => (path ? readFileSync(path, 'utf8') : undefined);
  const more = {
    storeCa: text(option('store-ca')),
    outsideCa: text(option('outside-ca')),
    certificate: option('certificate')?.split(',').map(text),
  };
  // What broke off half way goes on where it was: the secrets that are made stay the ones that are used.
  if (host()?.unfinished) {
    say('this machine was begun before: its settings stay, and the rest goes on');
    return finish();
  }
  if (judged(as, also) && (await otherVersion(as))) return;
  const owner = readOwnerFile(readFileSync(need(given[0], 'which file holds what the owner decided?'), 'utf8'));
  await emptyMachine(as);
  const settings = makeSettings({ as, owner, compose: readFileSync(join(ROOT, 'docker-compose.apps.yml'), 'utf8') });
  if (process.env.GITHUB_ACTIONS === 'true') for (const value of settings.secrets) console.log(`::add-mask::${value}`);
  writeSettings(ROOT, settings, more);
  const code = recoveryCode();
  const { endpoint, region, bucket, id, secret } = storeOf(settings.store);
  const sheet = `AS=${as}\nENDPOINT=${endpoint}\nREGION=${region}\nBUCKET=${bucket}\nKEY_ID=${id}\nKEY_SECRET=${secret}\nRECOVERY_CODE=${code}\n`;
  writeFileSync(join(ROOT, '.env.d', 'sheet.env'), sheet, { mode: 0o600 });
  writeFileSync(
    SHEET,
    `INTAFACED, ${as}, made ${new Date().toISOString().slice(0, 10)}\n\n` +
      `1. Each founder keeps this block in their password manager. With it a new machine becomes this one:\n\n${sheet}\n` +
      `2. Each founder opens their account at https://${owner.env.SITE} with one of these, within a day:\n\n${settings.invites.join('\n')}\n\n` +
      `   Then, on this machine: node tooling/host/host.mjs founders\n\n` +
      (as === 'production'
        ? `3. So that the copy for testing watches this machine, these two lines go into the copy's owner file:\n\nWATCH_OTHER_SITE=${owner.env.SITE}\nWATCH_OTHER_KEY=${settings.env.WATCH_KEY}\n\n`
        : '') +
      `Then delete this file: rm ${SHEET}\n`,
    { mode: 0o600 },
  );
  writeDown(as, also);
  say('the settings are made: every secret is random and every service has a key of its own');
  await finish();
}

async function finish() {
  asItWasJudged(host().commit);
  await whereFrom();
  build();
  await database();
  compose(['run', '--rm', '-T', '--no-deps', 'backup', 'now', 'full'], { quiet: true });
  await everything();
  remember({ unfinished: undefined });
  keepSettings();
  say('the first backup and the sealed settings lie at the other place');
  say(`what the founders keep, and their two invitations: ${SHEET}`);
  say('the door is shut until somebody opens it: node tooling/host/host.mjs open');
}

/** The ids of the two accounts that were opened with our invitations go into the settings: only these two can approve anything. */
async function founders() {
  made();
  const hashes = valuesIn(join(ROOT, '.env')).IDENTITY_FOUNDER_INVITE_HASHES.split(',');
  const found = new Map(
    psql('SELECT hash, user_id FROM identity.founder_invites_used;')
      .split('\n')
      .map((line) => line.split(' ')),
  );
  const ids = hashes.map((hash) => found.get(hash)).filter(Boolean);
  if (ids.length !== 2) throw new Error(`${ids.length} of the two invitations were used so far`);
  await decide({ IDENTITY_FOUNDER_NITRO_USER_ID: ids[0], IDENTITY_FOUNDER_PHANTOM_USER_ID: ids[1] }, ['svc-identity', 'watch']);
  say(
    valuesIn(join(ROOT, '.env')).WATCH_PUSHES === 'on'
      ? 'the two founders are named, and the alarm rings their phones as soon as they turn on notifications in the app'
      : 'the two founders are named. This machine pushes to no phone: the copy rings them for it, once they are named there and turn on notifications',
  );
}

/** Puts something new into the settings, gives it to whom it concerns, and keeps it at the other place. */
async function decide(values, whom) {
  const names = Object.keys(values).join('|');
  const rest = readFileSync(join(ROOT, '.env'), 'utf8').replace(new RegExp(`^(${names})=.*\\n`, 'gm'), '');
  const added = Object.entries(values).map(([name, value]) => `${name}=${value}\n`);
  writeFileSync(join(ROOT, '.env'), `${rest}${added.join('')}`, { mode: 0o600 });
  compose(['up', '-d', '--no-build', '--no-deps', ...whom], { quiet: true });
  if (broke(await healthy(whom))) throw new Error(`${whom.join(' and ')} did not start with the new settings`);
  keepSettings();
}

async function secondPerson() {
  made();
  const email = need(given[0], 'whose e-mail? They need an account in the app, with notifications on');
  if (!/^[^\s'"\\]+@[^\s'"\\]+$/.test(email)) throw new Error('that is no e-mail address');
  const id = psql(`SELECT id FROM identity.users WHERE lower(email) = lower('${email}');`);
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error(`nobody signed up with ${email} here`);
  await decide({ WATCH_SECOND_PERSON: id }, ['watch']);
  say('the alarm asks them when neither founder answers for ten minutes');
}

async function back() {
  const to = option('to');
  const sheet = valuesIn(need(given[0], 'where is the recovery sheet?'));
  const ca = option('store-ca');
  if (to && Number.isNaN(Date.parse(`${to.replace(' ', 'T')}Z`))) throw new Error('--to is a time in UTC, such as "2027-01-01 12:30"');
  const { AS: as } = sheet;
  if (judged(as, [])) untouched();
  await emptyMachine(as);
  const kept = (name) => unseal(get({ ...storeOf(sheet), ca }, `${as}/${name}`), sheet.RECOVERY_CODE);
  const latest = kept(LATEST);
  const { text, name, since } = to ? settingsAt(latest, to, (one) => kept(`settings/${one}`)) : { text: latest, since: [] };
  unpack(ROOT, text);
  if (name) say(`the settings are the ones of ${name}, as the database of that minute knows them`);
  if (since.length > 0) say(`decided since, and to be decided again if it still holds: ${since.join(', ')}`);
  const { commit } = host();
  // The last orders before the loss are at the exchange, and the database that comes back doesn't know them.
  const trade = join(ROOT, '.env.d', 'svc-trade.env');
  const asItWas = readFileSync(trade, 'utf8').replace(/^TRADE_CAME_BACK_AT=.*\n?/gm, '');
  writeFileSync(trade, `${asItWas.trimEnd()}\nTRADE_CAME_BACK_AT=${new Date().toISOString()}\n`, { mode: 0o600 });
  say(`the settings of the lost machine are here again; it ran ${commit.slice(0, 12)}`);
  if (git('rev-parse', 'HEAD') !== commit) {
    git('fetch', '-q', 'origin', commit);
    git('checkout', '-q', '--detach', commit);
  }
  await whereFrom();
  build();
  compose(['run', '--rm', '-T', '--no-deps', 'backup', 'back', ...(to ? [`${to}${/:\d\d:\d\d/.test(to) ? '' : ':00'}+00`] : [])], {
    quiet: true,
  });
  // It answers only once every change is played back, however many came since the last backup.
  await database(86_400);
  for (;;) {
    const [[recovering, now]] = [
      read(
        'exec',
        '-T',
        'postgres',
        'psql',
        '-XAtq',
        '-U',
        'intafaced',
        '-c',
        `SELECT pg_is_in_recovery(), pg_last_xact_replay_timestamp()`,
      )
        .trim()
        .split('|'),
    ];
    if (recovering === 'f') break;
    say(`the database plays back, at ${now}`);
    await pause(2_000);
  }
  say(`the database is back${to ? ` as it was at ${to} UTC` : ', up to the last change that reached the other place'}`);
  await everything();
  compose(['run', '--rm', '-T', '--no-deps', 'backup', 'now', 'full'], { quiet: true });
  keepSettings();
  say('a fresh backup and the settings of this machine lie at the other place');
  say('the door is shut until somebody opens it. The lost machine must stay off: two of them would trade side by side');
}

/** The kill-switch file of the public door. Without one it keeps everything shut, apart from the ways out (docs/runbooks/OPS-KILL-SWITCH-RUNBOOK.md). */
async function door(line) {
  compose(['exec', '-T', 'svc-edge', 'sh', '-c', line], { quiet: true });
  compose(['restart', 'svc-edge'], { quiet: true });
  if (broke(await healthy(['svc-edge', 'vendor-shell', 'front']))) throw new Error('the public door does not answer');
}

/** Straight into svc-trade's own table, so it holds when the public door, sign-in or the console are gone. */
function newOrders(...words) {
  const args = ['node', 'services/svc-trade/dist/new-orders.js', ...words];
  const at = compose(['exec', '-T', 'svc-trade', ...args], { quiet: true, allow: true });
  const out = at.ok ? at : compose(['run', '--rm', '-T', '--no-deps', 'svc-trade', ...args], { quiet: true });
  say(out.stdout.trim());
}

/** What lies beneath our services. Compose makes one anew only if its image or its settings are others now. */
const BENEATH = ['nats', 'postgres', 'backup', 'front'];
async function beneath(doorReads) {
  // The bus reads its file again and goes on. Nobody is cut off but a service whose rights are others now, and that one comes back by itself.
  compose(['kill', '-s', 'HUP', 'nats'], { quiet: true, allow: true });
  for (const name of BENEATH) {
    // Caddy reads its file once, and a changed file under the same name is none to compose.
    const anew = name === 'front' && doorReads ? ['--force-recreate'] : [];
    compose(['up', '-d', '--no-build', '--no-deps', ...anew, name], { quiet: true, allow: true });
    if (broke(await healthy([name]))) return false;
  }
  // Whoever lost the database or the bus for a moment finds it again.
  return !broke(await healthy(services(), 180, { patient: true }));
}

async function version() {
  const wanted = need(given[0], 'which commit?');
  const { as, files: fixed, commit: before } = made();
  untouched();
  git('fetch', '-q', 'origin');
  const commit = git('rev-parse', '--verify', `${wanted}^{commit}`);
  if (judged(as, fixed)) say(await mustHavePassed(commit, { as, onMain }));
  const doorReads = git('diff', '--name-only', before, commit, '--', 'tooling/host/Caddyfile') !== '';
  const old = Object.fromEntries(
    ['postgres', 'front'].map((name) => [
      name,
      run('docker', ['inspect', '-f', '{{.Image}} {{.Config.Image}}', read('ps', '-aq', name).trim()], { quiet: true }).stdout.trim(),
    ]),
  );
  git('checkout', '-q', '--detach', commit);
  fitToVersion();
  await whereFrom();
  build(commit);
  const files = ['docker-compose.apps.yml', ...host().files].flatMap((file) => ['-f', file]);
  const went = (await beneath(doorReads)) && run('node', ['tooling/host/new-version.mjs', ...files], { allow: true }).ok;
  if (!went) {
    git('checkout', '-q', '--detach', before);
    fitToVersion();
    for (const one of Object.values(old)) run('docker', ['tag', ...one.split(' ')], { quiet: true });
    await beneath(doorReads);
    throw new Error(`the new version did not go in, and ${before.slice(0, 12)} is what the settings name again`);
  }
  compose(['exec', '-T', 'vendor-shell', 'nginx', '-s', 'reload'], { quiet: true });
  mayLook();
  remember({ commit: git('rev-parse', 'HEAD') });
  keepSettings();
  say(`${commit} runs`);
}

function look() {
  const { as, site, commit } = made();
  console.log(`${as} at https://${site}, ${commit.slice(0, 12)}`);
  for (const one of containers()) console.log(one.name.padEnd(20), one.state, one.health ?? '-', `restarts=${one.restarts}`);
  console.log(compose(['exec', '-T', '-u', 'postgres', 'backup', 'pgbackrest', 'info'], { quiet: true, allow: true }).text.trim());
  newOrders('show');
}

const COMMANDS = {
  first,
  back,
  version,
  look,
  founders,
  'second-person': secondPerson,
  open: async () => {
    const { site } = made();
    await door(`printf %s '{"killed":[]}' > "$EDGE_KILL_STATE_PATH"`);
    say(`https://${site} is open`);
  },
  shut: async () => {
    made();
    await door('rm -f "$EDGE_KILL_STATE_PATH"');
    say('everything that starts something new is shut; reading, closing and taking money out go on');
  },
  'stop-orders': () => (made(), newOrders('stop', need(given[0], 'why? It is kept beside the switch'))),
  'allow-orders': () => (made(), newOrders('allow')),
  backup: () => (
    made(),
    compose(['run', '--rm', '-T', '--no-deps', 'backup', 'now'], { quiet: true }),
    say('a backup lies at the other place')
  ),
  settings: () => (made(), fitToVersion(), keepSettings(), say('the settings as they are now lie sealed at the other place')),
};
if (!COMMANDS[command]) {
  console.error(
    readFileSync(new URL(import.meta.url), 'utf8')
      .split('\n')
      .slice(1, 12)
      .map((line) => line.slice(3))
      .join('\n'),
  );
  process.exit(2);
}
try {
  await COMMANDS[command]();
} catch (err) {
  console.error(`✖ ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
