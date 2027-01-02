#!/usr/bin/env node
// Plays launch day on an empty machine that is thrown away afterwards: node tooling/launch/rehearse.mjs <prod|stranger|bad-day|alarms|load|limits|day>
// It launches nothing, reaches no exchange and no customer, and reads no secret of ours.
import { appendFileSync, writeFileSync } from 'node:fs';
import { setDefaultCACertificates, getCACertificates } from 'node:tls';
import { logsKeepQuiet } from './logs.mjs';
import { roomsSettings } from './rooms-settings.mjs';
import { OUTSIDE, outsideCa, ownerFile, worldOutside } from './settings.mjs';
import { ROOT, compose, containers, onHost, pause, run, said, services, weight } from './stack.mjs';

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

/** An empty machine and its one command, as on the day itself (tooling/host/host.mjs). */
async function make(posture, change, also = []) {
  worldOutside();
  setDefaultCACertificates([...getCACertificates(), outsideCa()]);
  const { path, undecided } = ownerFile(ROOT, posture, change);
  const at = (name) => `${OUTSIDE}/${name}`;
  const from = Date.now();
  const made = onHost(
    'first',
    path,
    '--as',
    posture === 'prod' ? 'production' : 'rehearsal',
    '--also',
    ['tooling/launch/stand-in.yml', ...also].join(),
    '--certificate',
    `${at('site.pem')},${at('site.key')}`,
    '--store-ca',
    at('ca.pem'),
    '--outside-ca',
    at('ca.pem'),
  );
  if (!made.ok) throw new Error('the one command did not make the machine');
  note(
    `one command made the whole platform out of an empty machine in ${Math.round((Date.now() - from) / 1000)} s, its first backup included; it holds ${weight()}`,
  );
  return undecided;
}

/** The whole platform with its public address open. It can't be `prod`: there nobody gets in without the owner's sanctions list. */
async function open(change, also, symbols = ['BTC-PERP', 'ETH-PERP', 'BTC-USDC']) {
  const { foundersOpen } = await import('./founders.mjs');
  const undecided = await make('test', change, also);
  if (!onHost('open').ok) throw new Error('the public door did not open');
  countriesAreKnown();
  note(`${containers().length} containers; ${undecided} settings are made up, because the owner has not decided them`);
  return foundersOpen({ symbols, note });
}

/** As the front asks for somebody from there; who calls from outside can't say where they are, because the front says it anew. */
function countriesAreKnown() {
  const from = (address) =>
    compose(
      [
        'exec',
        '-T',
        'front',
        'wget',
        '-qO-',
        '--header',
        `X-Forwarded-For: ${address}`,
        'http://172.30.0.10/api/v1/venue/public-book?symbol=BTC-PERP',
      ],
      { quiet: true, allow: true },
    );
  // No market is offered yet, so whoever gets in hears that, and whoever doesn't hears 403.
  const [tehran, jakarta, nowhere] = ['2.144.0.1', '110.139.0.1', '203.0.113.5'].map((address) => from(address).text.trim());
  const refused = (text) => /\b403\b/.test(text);
  if (refused(tehran) && refused(nowhere) && !refused(jakarta) && /\b422\b/.test(jakarta))
    note('the door knows the country of a caller: a refused one and an unknown one stay out, another gets in');
  else fail(`the door does not know where somebody comes from: ${[tehran, nowhere, jakarta].join(' / ').slice(0, 600)}`);
}

async function badDay() {
  const { badDay: play } = await import('./bad-day.mjs');
  // Our books are compared with the exchange every half minute, and not every five as by default, so that the rehearsal needn't wait.
  await open(({ own }) => ((own['svc-trade'] ??= {}).TRADE_BUILDER_FEE_RECON_INTERVAL_MS = '30000'));
  await play({ note, fail, ca: outsideCa() });
}

async function ring() {
  const { alarms: play } = await import('./alarms.mjs');
  await play({ note, fail, founders: await open() });
}

/** A whole crowd comes from one address here, so what one address may do is lifted; on the launch day it isn't. */
function oneAddress({ env, own }) {
  env.EDGE_RATE_LIMIT_MAX = '10000000';
  for (const name of ['WS_MAX_CONNECTIONS', 'WS_PER_IP_MAX_CONNECTIONS', 'WS_MUX_MAX_SEATS']) env[name] = '20000';
  (own['svc-identity'] ??= {}).IDENTITY_LOGIN_CODE_SOURCE_REQUEST_MAX = '10000';
}

/** Everything above as one day, with the people, the crash and the same questions at its end: WHICH_DAY, PEOPLE and MINUTES say which. */
async function whole() {
  const { day, daySettings, seedOf } = await import('./day.mjs');
  const seed = seedOf(process.env.WHICH_DAY);
  const people = Number(process.env.PEOPLE || 100);
  const minutes = Number(process.env.MINUTES || 30);
  note(`seed ${seed}: ${people} people come within ${minutes} minutes`);
  const change = (owner) => (oneAddress(owner), daySettings(owner));
  const founders = await open(change, ['tooling/launch/day.yml']);
  await day({ note, fail, founders, ca: outsideCa(), seed, people, minutes, report });
}

async function load() {
  const { load: play } = await import('./load.mjs');
  await open(oneAddress);
  await play({ note, fail, ca: outsideCa() });
}

/** How many people one address at the exchange carries, when the exchange counts what it is asked as the real one does. */
async function limits() {
  process.env.EXCHANGE_TEST_DOOR = '7562';
  const { limits: play } = await import('./limits.mjs');
  await open(oneAddress, ['tooling/launch/limits.yml'], ['BTC-PERP', 'ETH-PERP']);
  await play({ note, fail, ca: outsideCa(), report });
}

async function walk() {
  const { stranger } = await import('./stranger.mjs');
  const { rooms } = await import('./rooms.mjs');
  await open(roomsSettings, ['tooling/launch/rooms.yml']);
  await stranger({ note, fail });
  await rooms({ note, fail });
  logsKeepQuiet({ note, fail });
}

/** Production's own rules, with what the owner hasn't decided left blank. */
async function prod() {
  await make('prod');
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
    // One secret that every service knows, in place of a key of its own.
    ['svc-trade', 'S2S_AUTH_MODE', 'off', 'config.s2s_body_bind_not_required'],
    ['svc-bank', 'S2S_AUTH_MODE', 'dual', 'config.s2s_body_bind_not_required'],
  ]) {
    writeFileSync(`${ROOT}/planted.yml`, `services:\n  ${service}:\n    environment:\n      ${name}: '${value}'\n`);
    await refuses(service, code, `planted ${name} in ${service} is caught`, ['-f', 'planted.yml']);
  }
  databaseIsShut();
  busIsShut();
  // The owner's file here is silent about it, as it is until somebody decides.
  if (services().includes('push')) fail('production pushes to phones although nobody said so');
  else note("production pushes to nobody's phone until the owner says so");
}

/** Who stands inside our own network without our certificate, or comes with a password that everybody can read. */
function databaseIsShut() {
  const ask = (address) =>
    run('docker', ['run', '--rm', '--network', 'intafaced_default', 'postgres:16-alpine', 'psql', address, '-c', 'SELECT 1'], {
      quiet: true,
      allow: true,
    });
  for (const [address, sign, words] of [
    ['postgres://svc_trade:x@postgres/intafaced?sslmode=disable', 'no encryption', 'the database answers nobody without encryption'],
    ['postgres://svc_trade:svc_trade@postgres/intafaced?sslmode=require', 'authentication failed', 'the published password opens nothing'],
    [
      'postgres://svc_trade_ideas:svc_trade_ideas@postgres/intafaced?sslmode=require',
      'authentication failed',
      'nor what an idea trades with',
    ],
    ['postgres://svc_launch:svc_launch@postgres/intafaced?sslmode=require', 'authentication failed', 'a role nobody uses signs in nowhere'],
  ]) {
    const { ok, text } = ask(address);
    if (!ok && text.includes(sign)) note(words);
    else fail(`${words}: it said ${text.slice(0, 300)}`);
  }
}

/** Who stands inside our own network and speaks to the message bus without a key. */
function busIsShut() {
  const ask =
    "const s=require('net').connect(4222,'nats');s.on('data',(d)=>process.stdout.write(d));s.on('close',()=>process.exit());s.write('CONNECT {\"verbose\":true}\\r\\nPING\\r\\n');setTimeout(()=>process.exit(),4000)";
  const { text } = run('docker', ['run', '--rm', '--network', 'intafaced_default', 'intafaced/app:dev', 'node', '-e', ask], {
    quiet: true,
    allow: true,
  });
  if (text.includes('Authorization Violation') && !text.includes('PONG')) note('the message bus answers nobody without a key');
  else fail(`the message bus took somebody without a key: it said ${text.slice(0, 300)}`);
}

async function refuses(service, code, words, more = []) {
  compose([...more, 'up', '-d', '--no-build', '--no-deps', '--force-recreate', service], { quiet: true, allow: true });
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

const PARTS = { prod, stranger: walk, 'bad-day': badDay, alarms: ring, load, limits, day: whole };
if (!PARTS[part]) {
  console.error(`usage: rehearse.mjs <${Object.keys(PARTS).join('|')}>`);
  process.exit(2);
}
try {
  await PARTS[part]();
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
  console.log(err instanceof Error ? err.stack : '');
}
writeFileSync(`${ROOT}/launch-report-${part}.json`, `${JSON.stringify(report, null, 2)}\n`);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [`## ${part}`, ...report.lines.map((l) => `- ${l}`), ...report.failures.map((l) => `- ❌ ${l}`), ''].join('\n'),
  );
process.exit(report.failures.length ? 1 : 0);
