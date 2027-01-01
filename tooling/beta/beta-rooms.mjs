#!/usr/bin/env node
/**
 * Keeps the beta's other pages running (beta-rooms-list.mjs): their tables, their settings, their processes.
 *
 * It is a systemd unit of its own beside the beta's, which beta-host.mjs writes. The beta never waits for it and never asks it anything, so a
 * room that crashes, hangs or lacks a setting costs the beta nothing: that room alone is tried again, later each time. What they may take of
 * the box and of the database has a limit too.
 *
 *   beta-rooms.mjs            runs them until it is stopped
 *   beta-rooms.mjs status     what each one says about itself
 *   beta-rooms.mjs step       one step of a start, told on its input (`apart`)
 */
import { execFile, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fastEmitProjects } from '../scripts/fast-emit-ts.mjs';
import { edgeTrust } from '../scripts/edge-public-key.mjs';
import { slotPorts } from '../scripts/local-test-facts.mjs';
import { BETA_SLOT } from '../scripts/stack-rule.mjs';
import { ANVIL_IMAGE, betaUserVenue, outsideAddresses } from './beta-host.mjs';
import { PARTS, ROOMS, onBeta, roomsIn } from './beta-rooms-list.mjs';
import { partsOf, roomsOnly } from './beta-rooms-parts.mjs';

const SELF = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(SELF), '..', '..');
const LOOPBACK = '127.0.0.1';
const DATABASE = 'intafaced_local_test';
const LOG_MAX_BYTES = 20 * 1024 * 1024;

export const roomPaths = (root = path.join(os.homedir(), '.intafaced', 'beta')) => ({
  root,
  rooms: path.join(root, 'rooms'),
  status: path.join(root, 'status.json'),
  stackSecrets: path.join(root, 'state', 'secrets.json'),
  userVenue: path.join(root, 'user-venue'),
  stackSettings: path.join(root, 'stack-settings'),
});

/** The commit the beta serves. Null while it takes another one, when its files are half old and half new. */
const servedBy = (paths) => {
  const { state, sha } = readJson(paths.status) ?? {};
  return state === 'up' ? String(sha) : null;
};

const readText = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};
const readJson = (file) => {
  try {
    return JSON.parse(readText(file));
  } catch {
    return null;
  }
};

/** A secret of one room, made here the first time and never overwritten. It leaves neither this machine nor its own folder. */
function kept(file, make) {
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    // Whole or not at all: a half-written key would stay for good.
    const next = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(next, make(), { mode: 0o600 });
    fs.renameSync(next, file);
  }
  return file;
}

/**
 * Where the beta's own desk trades. Both files have to say so: the one that says what is wanted, which counts from the next round on, and the
 * one the stack was started with, which counts until then.
 */
function venueOf(paths) {
  const [, runsOn = ''] = /(?:^|\s)LOCAL_STACK_USER_VENUE=(\S+)/.exec(readText(paths.stackSettings) ?? '') ?? [];
  const wanted = betaUserVenue(paths);
  return runsOn === wanted ? wanted : 'unsettled';
}
/** What of a room has to stay blank now, by name and with the reason. One that practises asks no real network anything. */
export const offIn = (room, paths) => (practises(room, paths) ? {} : (room.off?.({ venue: venueOf(paths) }) ?? {}));

const MAKES = {
  serverSecret: () => `${JSON.stringify({ serverSecret: crypto.randomBytes(32).toString('hex') })}\n`,
  password: () => crypto.randomBytes(24).toString('hex'),
  /** Pays the fees on a practice network, where the service gives it what it needs. Nothing else ever knows it. */
  practiceRelayer: () => `${JSON.stringify({ payout_relayer: `0x${crypto.randomBytes(32).toString('hex')}` })}\n`,
  testSigningKey: () => {
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    return `${JSON.stringify({ label: 'INTAFACED', test: true, privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) })}\n`;
  },
};

/** What the box says otherwise. Only a setting the list already names: nobody points a room at another database or exchange from here. */
export function settingsOf(room, text) {
  const out = { ...room.settings };
  for (const line of String(text ?? '').split('\n')) {
    const [, name, value] = /^\s*([A-Z][A-Z0-9_]*)=(.*)$/.exec(line) ?? [];
    if (name === undefined) continue;
    if (!Object.hasOwn(room.settings, name)) throw new Error(`${name} is not a setting of ${room.name}`);
    out[name] = value.trim();
  }
  return out;
}

const boxSettings = (room, paths) => readText(path.join(paths.rooms, `${room.name}.env`)) ?? '';
const practises = (room, paths) =>
  room.practice !== undefined && settingsOf(room, boxSettings(room, paths))[room.practice.setting] === 'on';

/** What every program here is told of this machine, and nothing of the beta's own environment. */
const plain = (env) => Object.fromEntries(['PATH', 'HOME', 'TZ'].flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]])));

/** All a room is told. Nothing of the beta's own environment is passed on: no other secret, no other address. */
export function envOf(room, { paths, dbPort, env = process.env }) {
  const own = path.join(paths.rooms, room.name);
  const password = readText(kept(path.join(own, 'db-password'), MAKES.password)).trim();
  const out = {
    ...plain(env),
    NODE_ENV: 'production',
    // Not `dev`: there a room would take its made-up wallets and stop points.
    APP_ENV: 'staging',
    NODE_OPTIONS: `--max-old-space-size=${room.heapMb}`,
    LOG_LEVEL: 'info',
    OTEL_ENABLED: 'false',
    SERVICE_NAME: room.service,
    HTTP_HOST: LOOPBACK,
    HTTP_PORT: String(room.port),
    DATABASE_URL: `postgres://svc_${room.schema}:${password}@${LOOPBACK}:${dbPort}/${DATABASE}`,
    DATABASE_POOL_MAX: String(room.connections),
    DATABASE_SSL: 'false',
    ...(room.door ? { [room.door]: LOOPBACK } : {}),
    ...settingsOf(room, boxSettings(room, paths)),
    ...Object.fromEntries(Object.keys(offIn(room, paths)).map((name) => [name, ''])),
    ...(practises(room, paths) ? room.practice.settings : {}),
    ...Object.fromEntries(
      Object.entries({ ...room.files, ...(practises(room, paths) ? room.practice.files : {}) }).map(([name, what]) => [
        name,
        kept(path.join(own, `${what}.json`), MAKES[what]),
      ]),
    ),
  };
  const shared = readJson(paths.stackSecrets);
  // Who asks, as the app's front door has signed it. A room gets the half of its key that can't sign, never the other one.
  if (room.edge && shared?.edgePrincipalPrivateKey) Object.assign(out, edgeTrust(shared.edgePrincipalPrivateKey));
  // What a service of the beta and this room say to each other. One not made yet leaves that call off, never the room.
  for (const [name, slot] of Object.entries(room.shares ?? {})) if (shared?.[slot]) out[name] = shared[slot];
  // Whoever holds that word has to take only calls signed for their own content, or it doesn't start (`packages/config/src/production-posture.ts`).
  if (out.INTERNAL_SERVICE_SECRET) out.INTERNAL_SERVICE_BODY_BIND = 'require';
  const outside = outsideAddresses(Object.entries(out), new Set(room.reaches));
  if (outside.length > 0)
    throw new Error(`${outside.map((o) => `${o.key} names ${o.host}`).join(', ')}, where ${room.name} has no business`);
  return out;
}

/** A role that sees its own tables only, and takes a few connections of the beta's 60. */
export const roleSql = ({ schema, connections }, password) => {
  if (!/^[a-z_]+$/.test(schema) || !/^[0-9a-f]{48}$/.test(password)) throw new Error('not a schema and password of ours');
  return `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'svc_${schema}') THEN CREATE ROLE svc_${schema}; END IF;
END $$;
ALTER ROLE svc_${schema} LOGIN PASSWORD '${password}' CONNECTION LIMIT ${connections + 2};
CREATE SCHEMA IF NOT EXISTS ${schema} AUTHORIZATION svc_${schema};
ALTER ROLE svc_${schema} SET search_path TO ${schema}, public;
GRANT USAGE ON SCHEMA public TO svc_${schema};`;
};

/**
 * The database for what people do in practice. It has the name of the pretend network's own beginning, so a network that had to begin anew never
 * meets tables that speak of the one before, and none is ever emptied.
 */
export function practiceUrl(room, { epoch, url }) {
  if (!/^\d{8,20}$/.test(epoch)) throw new Error('the practice network does not say since when it stands');
  return Object.assign(new URL(url), { pathname: `/practice_${room.schema}_${epoch}` }).href;
}

/**
 * One step of a room's start, in a program of its own. Node keeps where it once found a library for as long as a program runs, and this one runs
 * on while the beta takes another version of that library: a new program finds the one that is there now.
 */
function apart(step, told) {
  return new Promise((resolve, reject) => {
    const runs = spawn(process.execPath, ['--no-warnings', SELF, 'step'], { stdio: ['pipe', 'inherit', 'pipe'] });
    let why = '';
    runs.stderr.setEncoding('utf8').on('data', (more) => (why = (why + more).slice(-4_000)));
    // One that ended before it read this says why itself.
    runs.stdin.on('error', () => undefined);
    runs.stdin.end(JSON.stringify({ step, ...told }));
    runs.once('error', reject);
    runs.once('close', (code, signal) => (code === 0 ? resolve() : reject(new Error(why.trim() || `${step} ended (${signal ?? code})`))));
  });
}

/** Its role and its tables. The steps are the service's own `drizzle`, run as every service of the stack runs them. */
async function migrate({ room, stackSecrets, dbPort, roomUrl, repo }) {
  const admin = readJson(stackSecrets)?.pgAdmin;
  if (!admin) throw new Error('the beta has no database yet');
  const db = path.join(repo, 'packages', 'db');
  const { applyMigrations } = await import(pathToFileURL(path.join(db, 'dist', 'index.js')).href);
  const { default: postgres } = await import(pathToFileURL(createRequire(path.join(db, 'package.json')).resolve('postgres')).href);
  const as = async (url, run) => {
    const sql = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => undefined, connection: { statement_timeout: 60_000 } });
    try {
      await run(sql);
    } finally {
      await sql.end({ timeout: 5 });
    }
  };
  const { password, pathname } = new URL(roomUrl);
  const adminOf = (database) => `postgres://local_test_admin:${admin}@${LOOPBACK}:${dbPort}/${database}`;
  const own = pathname.slice(1);
  if (own !== DATABASE)
    await as(adminOf(DATABASE), async (sql) => {
      if ((await sql`SELECT 1 FROM pg_database WHERE datname = ${own}`).length === 0) await sql.unsafe(`CREATE DATABASE ${own}`);
    });
  await as(adminOf(own), (sql) => sql.unsafe(roleSql(room, password)));
  const dir = path.join(repo, 'services', room.service, 'drizzle');
  await as(roomUrl, (sql) => applyMigrations(sql, { schema: room.schema, dir, log: () => undefined }));
}

const newest = (dir) =>
  Math.max(
    0,
    ...fs.readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap((entry) => {
      const at = entry.isFile() ? fs.statSync(path.join(entry.parentPath, entry.name), { throwIfNoEntry: false })?.mtimeMs : undefined;
      return at === undefined ? [] : [at];
    }),
  );

/**
 * What of a room has to be built here: its own files, and the packages that only rooms stand on, when they are missing or older than their
 * source. A package the beta stands on too comes with the beta's own build. It is never written from here, because the beta may be reading it.
 */
export function toBuild(service, { repo = REPO, rooms = ROOMS } = {}) {
  const ours = roomsOnly(repo, rooms);
  const built = (dir) => fs.statSync(path.join(repo, dir, 'dist', 'index.js'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const parts = partsOf(service, repo);
  const waits = parts.filter((dir) => !ours.has(dir) && built(dir) === 0);
  if (waits.length > 0) throw new Error(`waits for the beta's own build of ${waits.join(', ')}`);
  return parts.filter((dir) => ours.has(dir) && (dir.startsWith('services/') || built(dir) < newest(path.join(repo, dir, 'src'))));
}

/** What was built here for a room. It reads some of it only when somebody asks for a page, so each file has to stay for as long as it runs. */
function builtFor(service, repo) {
  const ours = roomsOnly(repo);
  return partsOf(service, repo).flatMap((dir) => {
    if (!ours.has(dir)) return [];
    const dist = path.join(repo, dir, 'dist');
    if (!fs.existsSync(dist)) return [];
    const files = fs.readdirSync(dist, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    return files.map((entry) => path.join(entry.parentPath, entry.name));
  });
}

/** How a service with a page of its own makes it, after its own code: the second half of its package's `build`, without `node`. Null: it has none. */
export function pageOf(service, repo = REPO) {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(repo, 'services', service, 'package.json'), 'utf8'));
  const [, page = null] = scripts.build.split(' && node ');
  return page === null ? null : page.split(' ');
}
const PAGE_WITHIN_MS = 60_000;
/** In a program of its own, so that nothing it does or loads touches the rooms that run. */
function makePage(words, cwd) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, words, { cwd, timeout: PAGE_WITHIN_MS }, (error, _, stderr) =>
      error
        ? reject(new Error(`its page can't be made: ${stderr.split('\n').find((line) => line.includes('Error')) ?? error.message}`))
        : resolve(),
    );
  });
}

async function emit({ dirs, repo }) {
  if (!(await fastEmitProjects(repo, dirs))) throw new Error('nothing here can build it');
}

let lastBuild = Promise.resolve();
/** One after the other: two rooms share a package, and nobody may read it while it is written. */
function build(room, repo) {
  const mine = lastBuild.then(async () => {
    await apart('emit', { dirs: toBuild(room.service, { repo }), repo });
    const page = pageOf(room.service, repo);
    if (page !== null) await makePage(page, path.join(repo, 'services', room.service));
  });
  lastBuild = mine.catch(() => undefined);
  return mine;
}

/** What it runs on: another answer means another version of its own code. A change elsewhere in the repository leaves it running. */
export function versionOf(
  room,
  repo = REPO,
  git = (...args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 10_000 }),
) {
  const seen = git('ls-tree', 'HEAD', ...partsOf(room.service, repo), 'pnpm-lock.yaml');
  return seen.status === 0 ? seen.stdout : null;
}

const FIRST_WAIT_MS = 2_000;
const LONGEST_WAIT_MS = 5 * 60_000;
const SETTLED_MS = 5 * 60_000;
/** Twice as long after each failure. One that stood for a while begins again. */
export const nextWait = (wait, livedMs) => (livedMs >= SETTLED_MS ? FIRST_WAIT_MS : Math.min(wait * 2, LONGEST_WAIT_MS));

/** Its lines go to a file of its own, which begins again when it is full. */
function logOf(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_MAX_BYTES) fs.renameSync(file, `${file}.1`);
  return fs.openSync(file, 'a', 0o600);
}

function startOf(room, { paths, repo, env }) {
  const log = logOf(path.join(paths.rooms, room.name, 'service.log'));
  try {
    return spawn(process.execPath, [path.join(repo, 'services', room.service, 'dist', 'index.js')], {
      cwd: path.join(repo, 'services', room.service),
      env,
      stdio: ['ignore', log, log],
    });
  } finally {
    fs.closeSync(log);
  }
}

/** A chain that begins for the first time needs most of a minute for its first final block. */
const PRACTICE_WITHIN_MS = 180_000;
/**
 * The pretend network of a room, as a program of its own. It keeps what happened in the room's folder, says READY with the moment it began, and
 * ends with the room. `tells` is what it said.
 */
export function practiceOf(room, { paths, repo = REPO, env = process.env, withinMs = PRACTICE_WITHIN_MS }) {
  const { port, run, told } = room.practice;
  const own = path.join(paths.rooms, room.name);
  const log = logOf(path.join(own, 'practice.log'));
  let child;
  try {
    child = spawn(process.execPath, run, {
      cwd: path.join(repo, 'services', room.service),
      env: {
        ...plain(env),
        NODE_OPTIONS: '--max-old-space-size=256',
        ...told({ port, keep: path.join(own, 'practice-kept'), anvil: ANVIL_IMAGE }),
      },
      stdio: ['ignore', 'pipe', log],
    });
  } finally {
    fs.closeSync(log);
  }
  const gone = new Promise((resolve) => {
    child.once('error', resolve);
    child.once('exit', resolve);
  });
  const tells = new Promise((resolve, reject) => {
    let said = '';
    const late = setTimeout(() => reject(new Error('the practice network did not start in time')), withinMs);
    void gone.then(() => reject(new Error(`the practice network ended (see practice.log)`)));
    child.stdout?.setEncoding('utf8').on('data', (text) => {
      if (said === null) return;
      said += text;
      const [, words] = /^READY (.+)\n/m.exec(said) ?? [];
      if (words === undefined) return;
      said = null;
      clearTimeout(late);
      try {
        resolve(JSON.parse(words));
      } catch (err) {
        reject(err);
      }
    });
    void gone.then(() => clearTimeout(late));
  });
  tells.catch(() => undefined);
  return { child, gone, tells };
}

/** How often a room looks whether the app's exchange still has the books it began on. */
const SAME_BOOKS_MS = 30_000;
/**
 * The app's own practice exchange, for a room that stands on it, told like a network of its own. The room keeps its figures in a database named after
 * those books. When they are others one day, `gone` tells, and the room begins again beside the new ones. An exchange that is silent for a moment changes nothing.
 */
export function exchangeOfTheApp({ url = `http://${LOOPBACK}:${slotPorts(BETA_SLOT).stack['test-venue']}`, everyMs = SAME_BOOKS_MS, ask } = {}) {
  const asks =
    ask ??
    (async () => {
      const res = await fetch(`${url}/info`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'practiceBooks' }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`it answered ${res.status}`);
      return (await res.json()).epoch;
    });
  const books = async () => {
    const epoch = await asks();
    if (!/^[0-9a-f]{8}$/.test(epoch ?? '')) throw new Error('it does not say which books it has');
    return epoch;
  };
  const child = { exitCode: null, signalCode: null };
  let over;
  const gone = new Promise((resolve) => (over = resolve));
  let again = null;
  child.kill = (signal) => {
    clearInterval(again);
    child.signalCode ??= signal;
    over();
  };
  const tells = books().then(
    (epoch) => {
      if (child.signalCode === null) {
        again = setInterval(() => void books().then((now) => now === epoch || child.kill('SIGTERM'), () => undefined), everyMs);
      }
      return { epoch: String(parseInt(epoch, 16)).padStart(10, '0'), HL_API_URL: url };
    },
    (err) => {
      child.kill('SIGTERM');
      throw new Error(`the app's exchange isn't there yet: ${err.message}`);
    },
  );
  tells.catch(() => undefined);
  return { child, gone, tells };
}

/**
 * One room, for as long as this program runs. Nothing it does reaches the others: every failure ends here, in one line, and is tried again.
 * `prepare` and `start` are given by the test.
 */
export function keep(
  room,
  {
    paths = roomPaths(),
    repo = REPO,
    dbPort = slotPorts(BETA_SLOT).stack.postgres,
    say = (line) => console.log(`${room.name}: ${line}`),
    practise = () => (room.practice.withTheApp ? exchangeOfTheApp() : practiceOf(room, { paths, repo })),
    prepare = async (env, practice) => {
      await build(room, repo);
      await practice?.();
      const { schema, service, connections } = room;
      const { stackSecrets } = paths;
      await apart('migrate', { room: { schema, service, connections }, stackSecrets, dbPort, roomUrl: env.DATABASE_URL, repo });
    },
    start = (env) => startOf(room, { paths, repo, env }),
    version = () => versionOf(room, repo),
    served = () => servedBy(paths),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    clock = Date.now,
    killAfterMs = 15_000,
    // A practice network makes one more block when it is stopped and writes it down, and on a busy machine that takes a while.
    killNetworkAfterMs = 25_000,
  } = {},
) {
  let child = null;
  /** The pretend network that this room stands on now, if it practises. */
  let network = null;
  let stopping = false;
  let asked = false;
  let wake = () => undefined;
  let runsOn = null;
  let offNow = null;
  let seen = null;
  /** The files built here that it was started on. */
  let standsOn = [];
  const state = { tries: 0, last: 'not started yet' };
  const said = (line) => {
    if (line !== state.last) say(line);
    state.last = line;
  };
  const end = () => {
    const was = child;
    // Not started yet: then it waits for its network at most.
    if (was === null) return void network?.child.kill('SIGTERM');
    was.kill('SIGTERM');
    setTimeout(() => was.exitCode === null && was.signalCode === null && was.kill('SIGKILL'), killAfterMs).unref();
  };
  /** Starts it and points the room's tables at its own beginning. When it ends, the room ends too, and both begin again. */
  const withPractice = (env) => async () => {
    const mine = practise();
    network = mine;
    void mine.gone.then(() => network === mine && end());
    const { epoch, ...more } = await mine.tells;
    env.DATABASE_URL = practiceUrl(room, { epoch, url: env.DATABASE_URL });
    for (const [name, value] of Object.entries(more)) if (room.practice.tells?.includes(name)) env[name] = String(value);
  };
  /** It ends after the room, so that nothing the room still does is lost, and before the next one wants its port. */
  const endPractice = async () => {
    const was = network;
    network = null;
    if (was === null) return;
    was.child.kill('SIGTERM');
    const hard = setTimeout(() => was.child.kill('SIGKILL'), killNetworkAfterMs);
    await was.gone;
    clearTimeout(hard);
  };
  const off = () => JSON.stringify(offIn(room, paths));
  const now = () => `${boxSettings(room, paths)}\0${off()}\0${version() ?? ''}`;
  const done = (async () => {
    let wait = FIRST_WAIT_MS;
    while (!stopping) {
      const began = clock();
      asked = false;
      state.tries += 1;
      try {
        // Begun while the beta takes a new version, it may stand on files of two versions: then it starts again once that is over.
        runsOn = served() === null ? '' : now();
        const env = envOf(room, { paths, dbPort });
        offNow = off();
        await prepare(env, practises(room, paths) ? withPractice(env) : undefined);
        if (stopping) return;
        if (asked) continue;
        if (network !== null && network.child.exitCode !== null) throw new Error('the practice network ended (see practice.log)');
        standsOn = builtFor(room.service, repo);
        child = start(env);
        const how = await new Promise((resolve) => {
          child.once('error', (err) => resolve(err.message));
          child.once('exit', (code, signal) => resolve(signal ?? `exit ${code}`));
          const without = Object.entries(offIn(room, paths)).map(([name, why]) => `. ${name} is blank: ${why}`);
          said(`runs on ${LOOPBACK}:${room.port}${network === null ? '' : ', in practice'}${without.join('')}`);
        });
        child = null;
        standsOn = [];
        if (!stopping) said(asked ? 'starts again on what is there now' : `ended by itself (${how})`);
      } catch (err) {
        child = null;
        said(`not started: ${String(err?.message ?? err).slice(0, 300)}`);
      } finally {
        await endPractice();
      }
      if (stopping) return;
      if (asked) {
        wait = FIRST_WAIT_MS;
        continue;
      }
      wait = nextWait(wait, clock() - began);
      await Promise.race([sleep(wait), new Promise((resolve) => (wake = resolve))]);
    }
  })();
  return {
    state,
    done,
    /** After a new version of the beta stands, when the box's settings changed, or when files it stands on are gone. */
    look: () => {
      if (runsOn === null) return;
      const lost = served() !== null && standsOn.some((file) => !fs.existsSync(file));
      // What has to be off is off at once, also while the beta takes a new version.
      if (offNow === off() && !lost) {
        const glance = `${boxSettings(room, paths)}\0${served()}`;
        if (glance === seen || served() === null) return;
        seen = glance;
        if (now() === runsOn) return;
      }
      standsOn = [];
      asked = true;
      wake();
      end();
    },
    stop: () => {
      stopping = true;
      wake();
      end();
      return done;
    },
  };
}

/** What the beta runs. One that waits (`waitsOnBeta`) is never begun: no build, no role, no tables, no process. */
export const keepOnBeta = (options, rooms = ROOMS) => onBeta(rooms).map((room) => keep(room, options));

const LOOK_EVERY_MS = 5_000;

function serve() {
  const paths = roomPaths();
  const mine = () =>
    [
      ...['beta-rooms.mjs', 'beta-rooms-list.mjs', 'beta-rooms-parts.mjs'].map((name) => readText(path.join(path.dirname(SELF), name))),
      // A service that came or went makes another list of the same file.
      ...roomsIn().map((room) => room.name),
    ].join('\0');
  const began = mine();
  const kept = keepOnBeta({ paths });
  let stopping = null;
  const stop = () => (stopping ??= Promise.all(kept.map((one) => one.stop())).then(() => process.exit(0)));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, stop);
  setInterval(() => {
    if (stopping) return;
    // systemd starts the new copy.
    if (servedBy(paths) !== null && mine() !== began) return void stop();
    for (const one of kept) one.look();
  }, LOOK_EVERY_MS);
}

async function status() {
  for (const part of PARTS)
    console.log(
      `${part.is}: ${part.waitsOnBeta ? `not on the beta yet: ${part.waitsOnBeta}` : `part of ${part.service}, with practice money`}`,
    );
  for (const room of ROOMS) {
    if (room.waitsOnBeta) {
      console.log(`${room.is}: not on the beta yet: ${room.waitsOnBeta}`);
      continue;
    }
    const said = await fetch(`http://${LOOPBACK}:${room.port}/ready`, { signal: AbortSignal.timeout(5_000) }).then(
      async (res) => `${res.status} ${(await res.text()).slice(0, 600)}`,
      (err) => `no answer (${err.cause?.code ?? err.message})`,
    );
    console.log(`${room.host ? `https://${room.host}` : `${LOOPBACK}:${room.port}`}  ${room.is}: ${said}`);
    for (const [name, why] of Object.entries(offIn(room, roomPaths()))) console.log(`  ${name} is blank: ${why}.`);
  }
}

/** What `apart` starts. It ends its step when the rooms are told to stop, as they do: they wait for it. */
async function step() {
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => undefined);
  try {
    const { step: name, ...told } = JSON.parse(await text(process.stdin));
    await { emit, migrate }[name](told);
    process.exit(0);
  } catch (err) {
    fs.writeSync(2, String(err?.message ?? err));
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  if (process.argv[2] === 'status') await status();
  else if (process.argv[2] === 'step') await step();
  else if (process.argv[2] === undefined) serve();
  else {
    console.error('usage: beta-rooms.mjs [status]');
    process.exit(2);
  }
}
