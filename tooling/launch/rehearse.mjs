#!/usr/bin/env node
// Plays launch day on an empty machine that is thrown away afterwards: node tooling/launch/rehearse.mjs <prod|stranger|bad-day|load>
// It launches nothing, reaches no exchange and no customer, and reads no secret of ours.
import { appendFileSync, writeFileSync } from 'node:fs';
import { writeSettings } from './settings.mjs';
import { ROOT, compose, containers, pause, run, said, services, start } from './stack.mjs';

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
  compose(['build', '--quiet']);
  note(`every image built in ${Math.round((Date.now() - from) / 1000)} s`);
}

/** The database first, with every role off its published password before anything connects. */
async function database(sql) {
  const broken = await start(['postgres']);
  if (broken.length) throw new Error(`the database did not start: ${JSON.stringify(broken)}`);
  compose(['exec', '-T', 'postgres', 'psql', '-q', '-U', 'intafaced', '-d', 'intafaced', '-v', 'ON_ERROR_STOP=1'], { input: sql });
}

const DOOR = ['svc-edge', 'vendor-shell'];

/** Production's own rules, with what the owner hasn't decided left blank. */
async function prod() {
  const { sql } = writeSettings(ROOT, 'prod');
  await build();
  await database(sql);
  const behind = services().filter((name) => !DOOR.includes(name));
  const from = Date.now();
  const broken = await start(behind);
  for (const one of broken) {
    fail(`${one.name} does not start in production: ${JSON.stringify(one)}`);
    console.log(said(one.name));
  }
  if (!broken.length) note(`${behind.length} containers healthy with APP_ENV=prod after ${Math.round((Date.now() - from) / 1000)} s`);
  for (const one of containers()) console.log(one.name.padEnd(20), one.state, one.health ?? '-', `restarts=${one.restarts}`);

  await refuses('svc-edge', 'denied.screening_unconfigured', 'the public door stays shut: no signed sanctions list');
  // Planted: a setting that only a test stack may have. Each of the four languages of start-up has to catch it.
  for (const [service, name, value, code] of [
    ['svc-bank', 'INTAFACED_BETA_SHORTCUT_CONFIRM', 'skip', 'config.beta_shortcut_refused'],
    ['svc-trade', 'INTAFACED_BETA_SHORTCUT_LEVEL', 'full', 'config.beta_shortcut_refused'],
    ['svc-identity', 'JWT_ACCESS_SECRET', 'dev-only-signing-secret-replace-me-before-anything-real', 'config.dev_material_in_production_posture'],
    ['svc-ledger', 'INTAFACED_SCREENING_FAIL_CLOSED', 'false', 'config.local_test_fixture_outside_dev_test'],
  ]) {
    writeFileSync(`${ROOT}/planted.yml`, `services:\n  ${service}:\n    environment:\n      ${name}: '${value}'\n`);
    await refuses(service, code, `planted ${name} in ${service} is caught`, ['-f', 'planted.yml']);
  }
}

async function refuses(service, code, words, more = []) {
  run('docker', ['compose', '-f', 'docker-compose.apps.yml', ...more, 'up', '-d', '--no-build', '--no-deps', '--force-recreate', service], { quiet: true, allow: true });
  for (let i = 0; i < 40; i += 1) {
    const logs = said(service, 80);
    if (logs.includes(code)) return note(`${words} (${service}: ${code})`);
    if (containers().some((one) => one.name === service && one.health === 'healthy')) return fail(`${service} started although it must refuse with ${code}`);
    await pause(1500);
  }
  fail(`${service} neither refused with ${code} nor started`);
  console.log(said(service));
}

const PARTS = { prod };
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
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [`## ${part}`, ...report.lines.map((l) => `- ${l}`), ...report.failures.map((l) => `- ❌ ${l}`), ''].join('\n'));
process.exit(report.failures.length ? 1 : 0);
