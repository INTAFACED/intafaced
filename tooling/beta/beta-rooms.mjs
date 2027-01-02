#!/usr/bin/env node
/**
 * Keeps the beta's other pages running (beta-rooms-list.mjs): their tables, their settings, their processes.
 *
 * It is a systemd unit of its own beside the beta's, which beta-host.mjs writes. The beta never waits for it and never asks it anything, so a
 * room that crashes, hangs or lacks a setting costs the beta nothing: that room alone is tried again, later each time. What they may take of
 * the box and of the database has a limit too.
 *
 * When the beta takes a new version, everything for it is made ready in a folder of its own (beta-rooms-stand.mjs) while the old one goes on
 * serving. Then the rooms change over one after the other, each away only for its own stop and start. A practice network that comes out the same
 * goes on beside the new service, and so does everything when only this program changed: the new copy takes the running rooms over (`serve`).
 *
 *   beta-rooms.mjs            runs them until it is stopped
 *   beta-rooms.mjs status     what each one says about itself
 *   beta-rooms.mjs step       one step of a start, told on its input (`apart`)
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { edgeTrust } from '../scripts/edge-public-key.mjs';
import { chainGapPath, readGap } from '../scripts/local-test-chain-missing.mjs';
import { slotPorts } from '../scripts/local-test-facts.mjs';
import { BETA_SLOT } from '../scripts/stack-rule.mjs';
import { ANVIL_IMAGE, betaUserVenue, outsideAddresses } from './beta-host.mjs';
import { PARTS, ROOMS, onBeta, readsOurChain } from './beta-rooms-list.mjs';
import { build, clearStands, headOf, makeStand, modulesOf, newestStand, standAt } from './beta-rooms-stand.mjs';

const SELF = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(SELF), '..', '..');
const LOOPBACK = '127.0.0.1';
const DATABASE = 'intafaced_local_test';
const LOG_MAX_BYTES = 20 * 1024 * 1024;

export const roomPaths = (root = path.join(os.homedir(), '.intafaced', 'beta')) => ({
  root,
  rooms: path.join(root, 'rooms'),
  stands: path.join(root, 'rooms-stands'),
  status: path.join(root, 'status.json'),
  stackSecrets: path.join(root, 'state', 'secrets.json'),
  chainGap: chainGapPath(path.join(root, 'state')),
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

/** A second room on the same service has a database and a role of its own, both by the one word in `database`. */
const roleOf = ({ schema, database }) => `svc_${database ?? schema}`;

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
    DATABASE_URL: `postgres://${roleOf(room)}:${password}@${LOOPBACK}:${dbPort}/${room.database ?? DATABASE}`,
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
  if ((room.edge || room.knowsAccounts) && shared?.edgePrincipalPrivateKey) Object.assign(out, edgeTrust(shared.edgePrincipalPrivateKey));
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
export const roleSql = ({ schema, connections, database }, password) => {
  const role = roleOf({ schema, database });
  if (!/^[a-z_]+$/.test(schema) || !/^[a-z_]+$/.test(role) || !/^[0-9a-f]{48}$/.test(password))
    throw new Error('not a schema and password of ours');
  return `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role}; END IF;
END $$;
ALTER ROLE ${role} LOGIN PASSWORD '${password}' CONNECTION LIMIT ${connections + 2};
CREATE SCHEMA IF NOT EXISTS ${schema} AUTHORIZATION ${role};
ALTER ROLE ${role} SET search_path TO ${schema}, public;
GRANT USAGE ON SCHEMA public TO ${role};`;
};

/**
 * The database for what people do in practice. It has the name of the pretend network's own beginning, so a network that had to begin anew never
 * meets tables that speak of the one before, and none is ever emptied.
 */
export function practiceUrl(room, { epoch, url }) {
  if (!/^\d{8,20}$/.test(epoch)) throw new Error('the practice network does not say since when it stands');
  return Object.assign(new URL(url), { pathname: `/practice_${room.schema}_${epoch}` }).href;
}

/** One step of a room's start, in a program of its own and by the code of the version that starts: it finds the libraries of that one. */
function apart(stand, step, told) {
  return new Promise((resolve, reject) => {
    const program = path.join(stand.dir, 'tooling', 'beta', 'beta-rooms.mjs');
    const runs = spawn(process.execPath, ['--no-warnings', program, 'step'], { stdio: ['pipe', 'inherit', 'pipe'] });
    let why = '';
    runs.stderr.setEncoding('utf8').on('data', (more) => (why = (why + more).slice(-4_000)));
    // One that ended before it read this says why itself.
    runs.stdin.on('error', () => undefined);
    runs.stdin.end(JSON.stringify({ step, ...told }));
    runs.once('error', reject);
    runs.once('close', (code, signal) => (code === 0 ? resolve() : reject(new Error(why.trim() || `${step} ended (${signal ?? code})`))));
  });
}

/** What the program that makes a room's tables is told of it. Without `database` a second room on one service would be given the role of the first. */
export const tablesOf = ({ schema, service, connections, database }) => ({ schema, service, connections, database });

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
export function practiceOf(room, { paths, repo = REPO, anvil = ANVIL_IMAGE, env = process.env, withinMs = PRACTICE_WITHIN_MS }) {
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
        ...told({ port, keep: path.join(own, 'practice-kept'), anvil }),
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
export function exchangeOfTheApp(room, { everyMs = SAME_BOOKS_MS, ask } = {}) {
  const url = room.practice.settings.HL_API_URL;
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
        again = setInterval(
          () =>
            void books().then(
              (now) => now === epoch || child.kill('SIGTERM'),
              () => undefined,
            ),
          everyMs,
        );
      }
      return { epoch: String(parseInt(epoch, 16)).padStart(10, '0') };
    },
    (err) => {
      child.kill('SIGTERM');
      throw new Error(`the app's exchange isn't there yet: ${err.message}`);
    },
  );
  tells.catch(() => undefined);
  return { child, gone, tells };
}

/** Which whole version there is to stand on. Here the one that the beta serves as this begins: on a machine for a walk there is no other. */
const firstStands = new Map();
function standsOf(paths, repo) {
  if (!firstStands.has(paths.stands)) {
    let now = null;
    let making = null;
    const first = () =>
      (making ??= makeStand({ repo, sha: servedBy(paths) ?? headOf(repo), stands: paths.stands }).then(
        (stand) => (now = stand),
        (err) => {
          making = null;
          throw err;
        },
      ));
    firstStands.set(paths.stands, { now: () => now, first });
  }
  return firstStands.get(paths.stands);
}

/** One after the other, so that each gets the whole of what the rooms may take of the box and is back soonest. */
export function inTurn() {
  let last = Promise.resolve();
  return (work) => {
    const mine = last.then(work);
    last = mine.catch(() => undefined);
    return mine;
  };
}

/** Waits until something answers on its port, or until it has ended. */
async function answersAt(port, gone, withinMs = 30_000) {
  let ended = false;
  void gone.then(() => (ended = true));
  const ask = () =>
    new Promise((resolve) => {
      const asks = http.get({ host: LOOPBACK, port, path: '/ready', agent: false, timeout: 2_000 }, (res) => {
        res.resume();
        resolve(true);
      });
      asks.once('timeout', () => asks.destroy());
      asks.once('error', () => resolve(false));
    });
  for (const until = Date.now() + withinMs; !ended && Date.now() < until;) {
    if (await ask()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

/**
 * One room, for as long as this program runs. Nothing it does reaches the others: every failure ends here, in one line, and is tried again.
 * `migrate`, `practise`, `start` and `answers` are given by the test. `had` is a room that already runs, from the copy of this program before.
 */
export function keep(
  room,
  {
    paths = roomPaths(),
    repo = REPO,
    dbPort = slotPorts(BETA_SLOT).stack.postgres,
    say = (line) => console.log(`${room.name}: ${line}`),
    stands = standsOf(paths, repo),
    turn = inTurn(),
    had = null,
    practise = (stand) =>
      room.practice.withTheApp ? exchangeOfTheApp(room) : practiceOf(room, { paths, repo: stand.dir, anvil: stand.anvil }),
    migrate = (stand, roomUrl) => {
      const { stackSecrets } = paths;
      return apart(stand, 'migrate', { room: tablesOf(room), stackSecrets, dbPort, roomUrl, repo: stand.dir });
    },
    start = (env, stand) => startOf(room, { paths, repo: stand.dir, env }),
    answers = (gone) => answersAt(room.port, gone),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    clock = Date.now,
    killAfterMs = 15_000,
    // A practice network makes one more block when it is stopped and writes it down, and on a busy machine that takes a while.
    killNetworkAfterMs = 25_000,
  } = {},
) {
  /** What runs now: its process, when that is `gone`, and what it was started on. */
  let runs = had?.runs ?? null;
  /** The pretend network that this room stands on now, if it practises. */
  let network = had?.network ?? null;
  /** The tables that were brought to their newest step. Forgotten when the room ends by itself: then its database may be another one. */
  let tables = had?.tables ?? null;
  let [stopping, leaving, asked] = [false, false, false];
  let wake = () => undefined;
  let seen = null;
  const state = { tries: 0, last: had?.last ?? 'not started yet' };
  const said = (line) => {
    if (line !== state.last) say(line);
    state.last = line;
  };
  const off = () => JSON.stringify(offIn(room, paths));
  /**
   * Another word each time the TEST chain went on from a copy and lost more than a moment. A room remembers the last block it held for final and refuses
   * every other one, as it has to on a real network, so it begins again once the stack has put its tables right (#23600).
   */
  const chainWord = () => (readsOurChain(room) ? (readGap(paths.chainGap)?.anew ?? null) : null);
  /** All it would be started on now. */
  const aim = (stand) => {
    const about = stand.rooms[room.name];
    if (about === undefined) throw new Error('this version has no such room');
    if (about.why) throw new Error(about.why);
    const env = envOf(room, { paths, dbPort });
    const anew = chainWord();
    return { stand, about, env, off: off(), key: JSON.stringify([about.version, about.network, env, ...(anew === null ? [] : [anew])]) };
  };
  /** Told once: a second word would cut off what it is still finishing. */
  const end = (one, afterMs) =>
    (one.ending ??= (() => {
      one.child.kill('SIGTERM');
      const hard = setTimeout(() => one.child.kill('SIGKILL'), afterMs);
      hard.unref();
      return one.gone.then(() => clearTimeout(hard));
    })());
  const endRoom = async () => {
    const was = runs;
    if (was === null) return;
    await end(was, killAfterMs);
    if (runs === was) runs = null;
  };
  /** It ends after the room, so that nothing the room still does is lost, and before the next one wants its port. */
  const endPractice = async () => {
    const was = network;
    network = null;
    if (was !== null) await end(was, killNetworkAfterMs);
  };
  /** When its network ends by itself, the room ends too, and both begin again. */
  const watch = (mine) =>
    void mine.gone.then(() => {
      if (network !== mine || leaving) return;
      network = null;
      void endRoom();
    });
  if (network !== null) watch(network);
  /** Starts it, and its network where that one isn't there yet or is another program now. The room is not running. */
  const begin = async ({ stand, about, env, off: offNow, key }) => {
    const on = { ...env };
    if (network !== null && (!practises(room, paths) || network.is !== about.network)) await endPractice();
    if (practises(room, paths)) {
      if (network === null) {
        network = { ...practise(stand), is: about.network, dir: stand.dir };
        watch(network);
      }
      const mine = network;
      try {
        const { epoch, ...more } = await mine.tells;
        on.DATABASE_URL = practiceUrl(room, { epoch, url: env.DATABASE_URL });
        for (const [name, value] of Object.entries(more)) if (room.practice.tells?.includes(name)) on[name] = String(value);
      } catch (err) {
        if (network === mine) await endPractice();
        throw err;
      }
    }
    const wanted = JSON.stringify([about.tables, room.connections, on.DATABASE_URL]);
    if (wanted !== tables) {
      await migrate(stand, on.DATABASE_URL);
      tables = wanted;
    }
    if (stopping) return;
    if (practises(room, paths) && network === null)
      throw new Error(`the practice network ended${room.practice.withTheApp ? '' : ' (see practice.log)'}`);
    const child = start(on, stand);
    const gone = new Promise((resolve) => {
      child.once('error', (err) => resolve(err.message));
      child.once('exit', (code, signal) => resolve(signal ?? `exit ${code}`));
    });
    runs = { child, gone, dir: stand.dir, key, off: offNow };
    const without = Object.entries(JSON.parse(offNow)).map(([name, why]) => `. ${name} is blank: ${why}`);
    said(`runs on ${LOOPBACK}:${room.port}${network === null ? '' : ', in practice'}${without.join('')}`);
  };
  /** From one version to the next. Everything that can be ready beforehand is, so it is away from here to its first answer. */
  const change = async () => {
    if (stopping || runs === null) return;
    const next = aim(stands.now() ?? (await stands.first()));
    if (next.key === runs.key) return;
    const from = clock();
    await endRoom();
    said('starts again on what is there now');
    await begin(next);
    if (runs !== null && (await answers(runs.gone))) say(`answers again, ${((clock() - from) / 1000).toFixed(1)} s away`);
  };
  const done = (async () => {
    let wait = FIRST_WAIT_MS;
    let began = clock();
    while (!stopping) {
      try {
        if (runs === null) {
          began = clock();
          state.tries += 1;
          asked = false;
          await begin(aim(stands.now() ?? (await stands.first())));
        } else if (asked) {
          asked = false;
          // Each waits for the one before it to be back.
          await turn(change);
          wait = FIRST_WAIT_MS;
        }
        if (stopping) break;
        if (runs !== null) {
          // Handed on as it runs, to whoever keeps it from here.
          if (leaving) return;
          const mine = runs;
          const how = await Promise.race([mine.gone, new Promise((resolve) => (wake = () => resolve(null))), ...(asked ? [null] : [])]);
          if (how === null) continue;
          runs = null;
          if (stopping) break;
          if (mine.ending && asked) {
            said('starts again on what is there now');
            continue;
          }
          tables = null;
          said(`ended by itself (${how})`);
        }
      } catch (err) {
        if (runs !== null) {
          // What it was asked to change to can't be had, so the old one goes on.
          say(`goes on as it was: ${String(err?.message ?? err).slice(0, 300)}`);
          continue;
        }
        tables = null;
        said(`not started: ${String(err?.message ?? err).slice(0, 300)}`);
      }
      if (stopping || leaving) break;
      wait = nextWait(wait, clock() - began);
      if (!asked) await Promise.race([sleep(wait), new Promise((resolve) => (wake = resolve))]);
    }
    if (leaving && !stopping) return;
    await endRoom();
    await endPractice();
  })();
  return {
    state,
    done,
    /** After a new version of the beta stands, when the box's settings changed, or when the TEST chain went back. */
    look: () => {
      const stand = stands.now();
      if (stand === null || leaving) return;
      const glance = `${boxSettings(room, paths)}\0${off()}\0${stand.dir}\0${chainWord()}`;
      if (glance === seen) return;
      seen = glance;
      asked = true;
      // What has to be off is off at once, whoever's turn it is.
      if (runs !== null && runs.off !== off()) void endRoom();
      wake();
    },
    /** The folders it runs in, which have to stay. */
    uses: () => [runs?.dir, network?.dir].filter(Boolean),
    /** Keeps it no longer and ends nothing: the answer is what runs, for another `keep`. */
    letGo: async () => {
      leaving = true;
      wake();
      await done;
      return { runs, network, tables, last: state.last };
    },
    stop: () => {
      stopping = true;
      wake();
      // Not started yet: then it waits for its network at most.
      if (runs !== null) void endRoom();
      else if (network !== null) void end(network, killNetworkAfterMs);
      return done;
    },
  };
}

/** What the beta runs. One that waits (`waitsOnBeta`) is never begun: no build, no role, no tables, no process. */
export const keepOnBeta = (options, rooms = ROOMS, had = {}) =>
  onBeta(rooms).map((room) => keep(room, { ...options, had: had[room.name] ?? null }));

const LOOK_EVERY_MS = 2_000;
/** What one copy of this program hands to the next (`letGo`). Another number: the next one couldn't read it, so everything ends and begins again. */
export const HANDS = 1;
/** What decides how the rooms are kept. The same in the next version: this copy goes on. */
const MINE = [
  ...['beta-rooms.mjs', 'beta-rooms-list.mjs', 'beta-rooms-parts.mjs', 'beta-rooms-stand.mjs'].map((name) => `beta/${name}`),
  ...[
    'scripts/local-test-facts.mjs',
    'scripts/stack-rule.mjs',
    'scripts/stack-slots.json',
    'scripts/edge-public-key.mjs',
    'scripts/local-test-chain-missing.mjs',
  ],
  'profiles/test-owner-values/trade.json',
  'profiles/test-owner-values/lab.json',
];
const mineIn = (repo) => MINE.map((name) => readText(path.join(repo, 'tooling', name))).join('\0');

/**
 * Keeps all of them, and takes each new version of the beta. `post.is` is whoever keeps them now: a version that changes this program brings its
 * own copy, which takes over the rooms as they run.
 */
export function serve({
  paths,
  repo,
  stand,
  had = {},
  post,
  say = (line) => console.log(line),
  options = {},
  lookEveryMs = LOOK_EVERY_MS,
}) {
  const began = mineIn(stand.dir);
  let now = stand;
  let [making, moving, stopping] = [null, null, null];
  let refused = null;
  const kept = keepOnBeta({ paths, repo, turn: inTurn(), ...options, stands: { now: () => now, first: async () => now } }, ROOMS, had);
  const names = onBeta(ROOMS).map((room) => room.name);
  // One that this version no longer runs.
  for (const [name, { runs, network }] of Object.entries(had)) {
    if (names.includes(name)) continue;
    runs?.child.kill('SIGTERM');
    void Promise.resolve(runs?.gone).then(() => network?.child.kill('SIGTERM'));
  }
  const handOver = async (next) => {
    const { serve: nextServe, HANDS: hands } = await modulesOf(next);
    if (hands !== HANDS) {
      say('the next copy of this program takes the rooms another way, so all of them start again');
      moving = null;
      await stop();
      process.exit(0);
    }
    clearInterval(looks);
    const rooms = Object.fromEntries(await Promise.all(kept.map(async (one, i) => [names[i], await one.letGo()])));
    try {
      post.is = nextServe({ paths, repo, stand: next, had: rooms, post, say, options, lookEveryMs });
      say(`this program goes on as it is in ${next.sha.slice(0, 9)}, and nothing stopped for it`);
    } catch (err) {
      // Somebody has to keep what runs: then it is this copy again.
      post.is = serve({ paths, repo, stand: now, had: rooms, post, say, options, lookEveryMs });
      say(`the next copy of this program can't take over: ${String(err?.message ?? err).slice(0, 300)}`);
    }
  };
  const look = () => {
    if (stopping || moving) return;
    const sha = servedBy(paths);
    if (sha !== null && sha !== now.sha && making === null && (refused?.sha !== sha || Date.now() > refused.until)) {
      making = makeStand({ repo, sha, stands: paths.stands })
        .then((next) => {
          if (stopping) return undefined;
          if (mineIn(next.dir) !== began) return (moving = handOver(next));
          now = next;
          return undefined;
        })
        .catch((err) => {
          say(`${sha.slice(0, 9)} isn't ready, the rooms stay on the version before: ${String(err?.message ?? err).slice(0, 300)}`);
          refused = { sha, until: Date.now() + 15_000 };
          moving = null;
        })
        .finally(() => (making = null));
      return;
    }
    for (const one of kept) one.look();
    if (making === null) clearStands(paths.stands, [now.dir, REPO, ...kept.flatMap((one) => one.uses())]);
  };
  const looks = setInterval(look, lookEveryMs);
  const stop = () =>
    (stopping ??= (async () => {
      clearInterval(looks);
      if (moving) {
        await moving;
        return void (await post.is.stop());
      }
      await Promise.all(kept.map((one) => one.stop()));
    })());
  return { kept, stop };
}

/** From the beta's checkout, whose files change under it, straight to the copy in a stand. */
async function main() {
  const [paths, repo] = [roomPaths(), REPO];
  const post = { is: { stop: async () => undefined } };
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void post.is.stop().then(() => process.exit(0)));
  for (;;) {
    try {
      const sha = servedBy(paths);
      const stand =
        (sha && standAt(path.join(paths.stands, sha))) ??
        newestStand(paths.stands) ??
        (await makeStand({ repo, sha: sha ?? headOf(repo), stands: paths.stands }));
      const { serve: begins } = await modulesOf(stand);
      post.is = begins({ paths, repo, stand, post });
      return;
    } catch (err) {
      console.log(`no version of the rooms is ready yet: ${String(err?.message ?? err).slice(0, 300)}`);
      await new Promise((resolve) => setTimeout(resolve, FIRST_WAIT_MS));
    }
  }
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
    if (!said.startsWith('200 ')) console.log(`  why: ${path.join(roomPaths().rooms, room.name, 'service.log')}`);
    for (const [name, why] of Object.entries(offIn(room, roomPaths()))) console.log(`  ${name} is blank: ${why}.`);
  }
}

/** What `apart` starts. It ends its step when the rooms are told to stop, as they do: they wait for it. */
async function step() {
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => undefined);
  try {
    const { step: name, ...told } = JSON.parse(await text(process.stdin));
    await { build: () => build({ ...told, rooms: ROOMS, anvil: ANVIL_IMAGE }), migrate: () => migrate(told) }[name]();
    process.exit(0);
  } catch (err) {
    fs.writeSync(2, String(err?.message ?? err));
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  if (process.argv[2] === 'status') await status();
  else if (process.argv[2] === 'step') await step();
  else if (process.argv[2] === undefined) await main();
  else {
    console.error('usage: beta-rooms.mjs [status]');
    process.exit(2);
  }
}
