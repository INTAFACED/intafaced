#!/usr/bin/env node
// Plays launch day on an empty machine that is thrown away afterwards: node tooling/launch/rehearse.mjs <prod|stranger|bad-day|load>
// It launches nothing, reaches no exchange and no customer, and reads no secret of ours.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { setDefaultCACertificates, getCACertificates } from 'node:tls';
import { writeCertificate, writeSettings } from './settings.mjs';
import { ROOT, alsoUse, compose, containers, healthy, pause, run, said, services, start } from './stack.mjs';

const part = process.argv[2];
const began = Date.now();
const report = { part, lines: [], failures: [] };
export const note = (line) => {
  report.lines.push(line);
  console.log(`\n■ ${Math.round((Date.now() - began) / 1000)} s  ${line}`);
};
const fail = (line) => {
  report.failures.push(line);
  console.log(`\n✖ ${line}`);
};

async function build() {
  const from = Date.now();
  const made = compose(['--progress', 'plain', 'build'], { quiet: true, allow: true });
  if (!made.ok)
    throw new Error(
      `an image does not build:\n${made.text
        .split('\n')
        .filter((line) => /error|ERR|cannot|failed/i.test(line))
        .slice(-40)
        .join('\n')}`,
    );
  note(`every image built in ${Math.round((Date.now() - from) / 1000)} s`);
}

/** The database first, with every role off its published password before anything connects. */
async function database(sql) {
  const broken = await start(['postgres']);
  if (broken.length) throw new Error(`the database did not start: ${JSON.stringify(broken)}`);
  compose(['exec', '-T', 'postgres', 'psql', '-q', '-U', 'intafaced', '-d', 'intafaced', '-v', 'ON_ERROR_STOP=1'], { input: sql });
}

const DOOR = ['svc-edge', 'vendor-shell'];
const saysWhy = (broken) => {
  for (const one of broken) {
    fail(`${one.name} does not start: ${JSON.stringify(one)}`);
    console.log(said(one.name));
  }
  return broken.length > 0;
};

/** The whole platform with its public address open. It can't be `prod`: there nobody gets in without the owner's sanctions list. */
async function open(change) {
  const { invited, foundersOpen } = await import('./founders.mjs');
  let codes;
  const { sql, undecided } = writeSettings(ROOT, 'test', (settings) => ((codes = invited(settings)), change?.(settings)));
  setDefaultCACertificates([...getCACertificates(), writeCertificate(ROOT)]);
  alsoUse('tooling/launch/stand-in.yml');
  await build();
  run('docker', ['tag', 'intafaced/app:dev', 'intafaced/app:outside']);
  const from = Date.now();
  await database(sql);
  const all = services();
  if (saysWhy(await start(all))) throw new Error('the platform did not start');
  // What the runbook makes an operator do once on a new host: until then the door keeps every module shut.
  compose(['exec', '-T', 'svc-edge', 'sh', '-c', 'printf %s "{\\"killed\\":[]}" > "$EDGE_KILL_STATE_PATH"']);
  compose(['restart', 'svc-edge'], { quiet: true });
  if (saysWhy(await healthy(all))) throw new Error('the public door did not open');
  note(
    `${all.length} containers healthy ${Math.round((Date.now() - from) / 1000)} s after the images were there; ${undecided.length} settings are made up, because the owner has not decided them`,
  );
  await foundersOpen({ codes, symbols: ['BTC-PERP', 'ETH-PERP', 'BTC-USDC'], note });
}

async function badDay() {
  const { badDay: play } = await import('./bad-day.mjs');
  await open();
  await play({ note, fail, ca: readFileSync(`${ROOT}/.env.d/ca.pem`, 'utf8') });
}

async function load() {
  const { load: play } = await import('./load.mjs');
  // The whole crowd comes from one address here, so what one address may do is lifted; on the launch day it isn't.
  await open(({ env, own }) => {
    env.EDGE_RATE_LIMIT_MAX = '10000000';
    for (const name of ['WS_MAX_CONNECTIONS', 'WS_PER_IP_MAX_CONNECTIONS', 'WS_MUX_MAX_SEATS']) env[name] = '20000';
    own['svc-identity'].IDENTITY_LOGIN_CODE_SOURCE_REQUEST_MAX = '10000';
  });
  await play({ note, fail, ca: readFileSync(`${ROOT}/.env.d/ca.pem`, 'utf8') });
}

async function walk() {
  const { stranger } = await import('./stranger.mjs');
  await open();
  await stranger({ note, fail });
}

/** Production's own rules, with what the owner hasn't decided left blank. */
async function prod() {
  const { sql } = writeSettings(ROOT, 'prod');
  await build();
  await database(sql);
  const behind = services().filter((name) => !DOOR.includes(name));
  const from = Date.now();
  const broken = await start(behind);
  if (!saysWhy(broken)) note(`${behind.length} containers healthy with APP_ENV=prod after ${Math.round((Date.now() - from) / 1000)} s`);
  for (const one of containers()) console.log(one.name.padEnd(20), one.state, one.health ?? '-', `restarts=${one.restarts}`);

  await refuses('svc-edge', 'denied.screening_unconfigured', 'the public door stays shut: no signed sanctions list');
  // Planted: a setting that only a test stack may have. Each of the four languages of start-up has to catch it.
  for (const [service, name, value, code] of [
    ['svc-bank', 'INTAFACED_BETA_SHORTCUT_CONFIRM', 'skip', 'config.beta_shortcut_refused'],
    ['svc-trade', 'INTAFACED_BETA_SHORTCUT_LEVEL', 'full', 'config.beta_shortcut_refused'],
    [
      'svc-identity',
      'JWT_ACCESS_SECRET',
      'dev-only-signing-secret-replace-me-before-anything-real',
      'config.dev_material_in_production_posture',
    ],
    ['svc-ledger', 'INTAFACED_SCREENING_FAIL_CLOSED', 'false', 'config.local_test_fixture_outside_dev_test'],
  ]) {
    writeFileSync(`${ROOT}/planted.yml`, `services:\n  ${service}:\n    environment:\n      ${name}: '${value}'\n`);
    await refuses(service, code, `planted ${name} in ${service} is caught`, ['-f', 'planted.yml']);
  }
}

async function refuses(service, code, words, more = []) {
  run('docker', ['compose', '-f', 'docker-compose.apps.yml', ...more, 'up', '-d', '--no-build', '--no-deps', '--force-recreate', service], {
    quiet: true,
    allow: true,
  });
  for (let i = 0; i < 40; i += 1) {
    const logs = said(service, 80);
    if (logs.includes(code)) return note(`${words} (${service}: ${code})`);
    if (containers().some((one) => one.name === service && one.health === 'healthy'))
      return fail(`${service} started although it must refuse with ${code}`);
    await pause(1500);
  }
  fail(`${service} neither refused with ${code} nor started`);
  console.log(said(service));
}

const PARTS = { prod, stranger: walk, 'bad-day': badDay, load };
if (!PARTS[part]) {
  console.error(`usage: rehearse.mjs <${Object.keys(PARTS).join('|')}>`);
  process.exit(2);
}
try {
  await PARTS[part]();
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
writeFileSync(`${ROOT}/launch-report-${part}.json`, `${JSON.stringify(report, null, 2)}\n`);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [`## ${part}`, ...report.lines.map((l) => `- ${l}`), ...report.failures.map((l) => `- ❌ ${l}`), ''].join('\n'),
  );
process.exit(report.failures.length ? 1 : 0);
