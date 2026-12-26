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
 */
import { execFile, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fastEmitProjects } from '../scripts/fast-emit-ts.mjs';
import { slotPorts } from '../scripts/local-test-facts.mjs';
import { BETA_SLOT } from '../scripts/stack-rule.mjs';
import { betaUserVenue, outsideAddresses } from './beta-host.mjs';
import { ROOMS } from './beta-rooms-list.mjs';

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
/** What of a room has to stay blank now, by name and with the reason. */
export const offIn = (room, paths) => room.off?.({ venue: venueOf(paths) }) ?? {};

const MAKES = {
  serverSecret: () => `${JSON.stringify({ serverSecret: crypto.randomBytes(32).toString('hex') })}\n`,
  password: () => crypto.randomBytes(24).toString('hex'),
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

/** All a room is told. Nothing of the beta's own environment is passed on: no other secret, no other address. */
export function envOf(room, { paths, dbPort, env = process.env }) {
  const own = path.join(paths.rooms, room.name);
  const password = readText(kept(path.join(own, 'db-password'), MAKES.password)).trim();
  const out = {
    ...Object.fromEntries(['PATH', 'HOME', 'TZ'].flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]]))),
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
    [room.door]: LOOPBACK,
    ...settingsOf(room, boxSettings(room, paths)),
    ...Object.fromEntries(Object.keys(offIn(room, paths)).map((name) => [name, ''])),
    ...Object.fromEntries(
      Object.entries(room.files ?? {}).map(([name, what]) => [name, kept(path.join(own, `${what}.json`), MAKES[what])]),
    ),
  };
  // What a service of the beta and this room say to each other. One not made yet leaves that call off, never the room.
  const shared = readJson(paths.stackSecrets);
  for (const [name, slot] of Object.entries(room.shares ?? {})) if (shared?.[slot]) out[name] = shared[slot];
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

/** Its role and its tables. The steps are the service's own `drizzle`, run as every service of the stack runs them. */
async function migrate(room, { paths, dbPort, env, repo }) {
  const admin = readJson(paths.stackSecrets)?.pgAdmin;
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
  const password = new URL(env.DATABASE_URL).password;
  await as(`postgres://local_test_admin:${admin}@${LOOPBACK}:${dbPort}/${DATABASE}`, (sql) => sql.unsafe(roleSql(room, password)));
  const dir = path.join(repo, 'services', room.service, 'drizzle');
  await as(env.DATABASE_URL, (sql) => applyMigrations(sql, { schema: room.schema, dir, log: () => undefined }));
}

/** The service's own folder and every workspace package it stands on. */
export function partsOf(name, repo = REPO, group = 'services') {
  const seen = new Set();
  const visit = (dir) => {
    if (seen.has(dir)) return;
    seen.add(dir);
    const { dependencies = {} } = readJson(path.join(repo, dir, 'package.json')) ?? {};
    for (const [name, version] of Object.entries(dependencies))
      if (String(version).startsWith('workspace:')) visit(`packages/${name.split('/').at(-1)}`);
  };
  visit(`${group}/${name}`);
  return [...seen].sort();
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
  const ours = new Set(rooms.map((room) => room.service));
  const theirs = ['services', 'apps'].flatMap((group) =>
    fs.existsSync(path.join(repo, group))
      ? fs.readdirSync(path.join(repo, group)).flatMap((name) => (ours.has(name) ? [] : partsOf(name, repo, group)))
      : [],
  );
  const built = (dir) => fs.statSync(path.join(repo, dir, 'dist', 'index.js'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const parts = partsOf(service, repo);
  const waits = parts.filter((dir) => theirs.includes(dir) && built(dir) === 0);
  if (waits.length > 0) throw new Error(`waits for the beta's own build of ${waits.join(', ')}`);
  return parts.filter((dir) => !theirs.includes(dir) && (dir.startsWith('services/') || built(dir) < newest(path.join(repo, dir, 'src'))));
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

let lastBuild = Promise.resolve();
/** One after the other: two rooms share a package, and nobody may read it while it is written. */
function build(room, repo) {
  const mine = lastBuild.then(async () => {
    if (!(await fastEmitProjects(repo, toBuild(room.service, { repo })))) throw new Error('nothing here can build it');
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
    prepare = async (env) => {
      await build(room, repo);
      await migrate(room, { paths, dbPort, env, repo });
    },
    start = (env) => startOf(room, { paths, repo, env }),
    version = () => versionOf(room, repo),
    served = () => servedBy(paths),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    clock = Date.now,
    killAfterMs = 15_000,
  } = {},
) {
  let child = null;
  let stopping = false;
  let asked = false;
  let wake = () => undefined;
  let runsOn = null;
  let offNow = null;
  let seen = null;
  const state = { tries: 0, last: 'not started yet' };
  const said = (line) => {
    if (line !== state.last) say(line);
    state.last = line;
  };
  const end = () => {
    const was = child;
    if (was === null) return;
    was.kill('SIGTERM');
    setTimeout(() => was.exitCode === null && was.signalCode === null && was.kill('SIGKILL'), killAfterMs).unref();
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
        await prepare(env);
        if (stopping) return;
        if (asked) continue;
        child = start(env);
        const how = await new Promise((resolve) => {
          child.once('error', (err) => resolve(err.message));
          child.once('exit', (code, signal) => resolve(signal ?? `exit ${code}`));
          const without = Object.entries(offIn(room, paths)).map(([name, why]) => `. ${name} is blank: ${why}`);
          said(`runs on ${LOOPBACK}:${room.port}${without.join('')}`);
        });
        child = null;
        if (!stopping) said(asked ? 'starts again on what is new' : `ended by itself (${how})`);
      } catch (err) {
        child = null;
        said(`not started: ${String(err?.message ?? err).slice(0, 300)}`);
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
    /** After a new version of the beta stands, or when the box's settings changed. */
    look: () => {
      if (runsOn === null) return;
      // What has to be off is off at once, also while the beta takes a new version.
      if (offNow === off()) {
        const glance = `${boxSettings(room, paths)}\0${served()}`;
        if (glance === seen || served() === null) return;
        seen = glance;
        if (now() === runsOn) return;
      }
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

const LOOK_EVERY_MS = 5_000;

function serve() {
  const paths = roomPaths();
  const mine = () => ['beta-rooms.mjs', 'beta-rooms-list.mjs'].map((name) => readText(path.join(path.dirname(SELF), name))).join('\0');
  const began = mine();
  const kept = ROOMS.map((room) => keep(room, { paths }));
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
  for (const room of ROOMS) {
    const said = await fetch(`http://${LOOPBACK}:${room.port}/ready`, { signal: AbortSignal.timeout(5_000) }).then(
      async (res) => `${res.status} ${(await res.text()).slice(0, 600)}`,
      (err) => `no answer (${err.cause?.code ?? err.message})`,
    );
    console.log(`https://${room.host}  ${room.is}: ${said}`);
    for (const [name, why] of Object.entries(offIn(room, roomPaths()))) console.log(`  ${name} is blank: ${why}.`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  if (process.argv[2] === 'status') await status();
  else if (process.argv[2] === undefined) serve();
  else {
    console.error('usage: beta-rooms.mjs [status]');
    process.exit(2);
  }
}
