// Somebody tries a thing on the beta, and on the real server it is refused because nobody there knew of a setting: that is what this
// holds off. Every setting the beta gives a service is made for a real server, asked of the owner, or left blank for a reason.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { betaPaths, stackSettings } from '../beta/beta-host.mjs';
import { draftFounderVault } from '../scripts/local-test-founders.mjs';
import { ONLY_ON_A_TEST_STACK, reasons } from './left-blank.mjs';
import { NEEDED, ROOMS, makeSettings, readOwnerFile } from './settings.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { parse } = createRequire(import.meta.url)('yaml');
const composeText = readFileSync(`${ROOT}/docker-compose.apps.yml`, 'utf8');
const { services } = parse(composeText, { merge: true, maxAliasCount: -1 });
const ownerText = readFileSync(new URL('owner.env.example', import.meta.url), 'utf8');

/** A file in which the owner has decided nothing but what nothing starts without. */
const silent = (more = {}) => {
  const owner = readOwnerFile(ownerText);
  for (const name of NEEDED) owner.env[name] = name === 'SITE' ? 'app.example.com' : 'x';
  Object.assign(owner.env, more);
  return owner;
};
const made = (owner = silent(), as = 'production') => makeSettings({ as, owner, compose: composeText });

/** What a service's container is given, as compose fills it in: what it names itself wins over the service's own file, blank too. */
function givenTo(service, { env, own }) {
  const filled = (value) =>
    String(value ?? '').replace(
      /\$\{([A-Z0-9_]+)(?::?([-?])([^}]*))?\}/g,
      (_, name, kind, other) => env[name] || (kind === '-' ? other : ''),
    );
  const named = Object.entries(services[service].environment ?? {}).map(([name, value]) => [name, filled(value)]);
  return { ...own[service], ...Object.fromEntries(named) };
}

/** Under `[svc-…]` only that service gets it, above the first one compose passes it on: `{ name: 'svc-trade' | null }`. */
function askedFor() {
  const asked = new Map();
  let under = null;
  for (const line of ownerText.split('\n')) {
    under = /^\[(svc-[a-z-]+)\]$/.exec(line)?.[1] ?? under;
    const name = /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1];
    if (name) asked.set(name, under);
  }
  return asked;
}

/** Every name of a setting that stands in the code there, tests aside. */
const code = (folder) =>
  execFileSync('git', ['grep', '-ohwE', '[A-Z][A-Z0-9]*(_[A-Z0-9]+)+', '--', `:(glob)${folder}/src/**`, ':!*.test.*'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  }).split('\n');
const shared = [...code('packages/*'), ...code('crates/service-kit')];
const readBy = (service) => new Set([...shared, ...code(`*/${service}`)]);

/** The beta as it runs: its two founders are there, and what follows from them is set. It never depends on this machine's own stack. */
async function theBeta() {
  const before = { ...process.env };
  const state = mkdtempSync(join(tmpdir(), 'the-beta-'));
  const vault = draftFounderVault();
  for (const [i, founder] of vault.founders.entries())
    Object.assign(founder, { userId: `00000000-0000-4000-8000-00000000000${i + 1}`, totpConfirmed: true });
  writeFileSync(join(state, 'founders.json'), JSON.stringify(vault), { mode: 0o600 });
  Object.assign(process.env, stackSettings(betaPaths(homedir()), null), { LOCAL_STACK_STATE: state });
  try {
    const { PLAN_SECRETS, localTestServiceEnvs } = await import('../scripts/local-test-stack.mjs');
    return localTestServiceEnvs(PLAN_SECRETS).map(({ name, env }) => ({ service: `svc-${name}`, env }));
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
    rmSync(state, { recursive: true, force: true });
  }
}
const isOff = (value) => ['', 'false', 'off', 'no', '0'].includes(String(value ?? '').toLowerCase());

test('what the beta gives a service, a real server makes, asks for, or leaves blank for a reason', async (t) => {
  // Everything switched on at once, so that what follows from a switch counts as made.
  const all = silent({ ROOMS: Object.keys(ROOMS).join(','), GET_PAID: 'on' });
  all.own['svc-get-paid'] = { GET_PAID_CHAIN_ID: 'x', GET_PAID_RPC_URL: 'x', GET_PAID_TOKEN: 'x', GET_PAID_TRADING_PAYS_FROM: 'x' };
  const production = made(all);
  const asked = askedFor();
  const forgotten = [];
  const used = new Set();
  const stacks = await theBeta();
  assert.ok(stacks.length > 10, 'the beta is read');
  assert.ok(stacks.find(({ service }) => service === 'svc-ops')?.env.OPS_OUTREACH_CONFIG, 'the beta is read with its founders');
  for (const { service, env } of stacks) {
    const given = givenTo(service, production);
    const reads = readBy(service);
    for (const [name, value] of Object.entries(env)) {
      if (isOff(value) || !isOff(given[name]) || !reads.has(name)) continue;
      if (ONLY_ON_A_TEST_STACK.some((one) => one.test(name))) continue;
      if (reasons.has(name)) used.add(name);
      else if (!asked.has(name)) forgotten.push(`${service} ${name}`);
    }
  }
  assert.deepEqual(forgotten, [], 'make it in settings.mjs, ask for it in owner.env.example, or say in left-blank.mjs why it stays blank');
  // A line too many hurts nobody, so it stops nobody who takes a setting away.
  const spare = [...reasons.keys()].filter((name) => !used.has(name));
  if (spare.length) t.diagnostic(`left-blank.mjs can lose: ${spare.join(', ')}`);
});

test('no service is given a word that all of them know', () => {
  const production = made(silent({ ROOMS: Object.keys(ROOMS).join(',') }));
  for (const service of Object.keys(services)) assert.ok(!givenTo(service, production).INTERNAL_SERVICE_SECRET, service);
});

test('every service whose code signs its calls is given a key of its own to do it with', () => {
  const { own } = made(silent({ ROOMS: Object.keys(ROOMS).join(',') }));
  const signs = Object.keys(services).filter((service) => {
    const src = `${ROOT}/services/${service}/src`;
    return (
      existsSync(src) &&
      readdirSync(src, { recursive: true }).some(
        (file) => /(?<!\.test)\.ts$/.test(file) && /\b(?:callerKey|s2sFromEnv)\(/.test(readFileSync(join(src, file), 'utf8')),
      )
    );
  });
  assert.ok(signs.length > 10, `${signs.length} services were seen to sign`);
  assert.deepEqual(
    signs.filter((service) => own[service]?.S2S_AUTH_MODE !== 'keypair' || !own[service].S2S_SIGNING_KEY),
    [],
  );
});

test('what the owner writes arrives: compose passes on what stands above the first service, and nothing it names stands below', () => {
  for (const [name, service] of askedFor()) {
    const passedOn = new RegExp(`\\$\\{${name}[:}?-]`).test(composeText + readFileSync(new URL('host.yml', import.meta.url), 'utf8'));
    const isOurs = NEEDED.includes(name) || ['PUSH', 'ROOMS', 'GET_PAID'].includes(name);
    if (service)
      assert.ok(!(name in (services[service].environment ?? {})), `${name} stands under [${service}], and compose overrides it there`);
    else assert.ok(passedOn || isOurs, `${name} stands above the first service, and compose passes it to nobody`);
  }
});

test('every service in the code stands in compose, or a real server could never run it', () => {
  const here = Object.values(services).map((one) => one.environment?.SERVICE_NAME);
  const made = ['services', 'crates'].flatMap((folder) =>
    readdirSync(`${ROOT}/${folder}`)
      .filter((name) => name.startsWith('svc-'))
      .filter((name) => ['package.json', 'Cargo.toml'].some((file) => existsSync(`${ROOT}/${folder}/${name}/${file}`))),
  );
  assert.deepEqual(
    made.filter((name) => !here.includes(name)),
    [],
  );
});

test('with payment links on, what counts the promises of a wallet starts too, and both look at the same dollars', () => {
  const owner = silent({ GET_PAID: 'on' });
  owner.own['svc-get-paid'] = {
    GET_PAID_CHAIN_ID: '84532',
    GET_PAID_RPC_URL: 'http://node',
    GET_PAID_TOKEN: '0xd0',
    GET_PAID_TRADING_PAYS_FROM: 'none',
  };
  const { env, own } = made(owner);
  assert.equal(env.COMPOSE_PROFILES, 'get-paid,money');
  assert.equal(own['svc-get-paid'].GET_PAID_MONEY_URL, 'http://svc-money:4062');
  const { MONEY_ROOMS, MONEY_CHAIN_ID, MONEY_RPC_URL, MONEY_TOKEN } = own['svc-money'];
  assert.deepEqual([MONEY_ROOMS, MONEY_CHAIN_ID, MONEY_RPC_URL, MONEY_TOKEN], ['get-paid', '84532', 'http://node', '0xd0']);
  owner.env.ROOMS = 'personal-pay';
  const both = made(owner).own;
  assert.equal(both['svc-money'].MONEY_ROOMS, 'get-paid,people-pay', 'whoever pays from the wallet is asked what it had promised');
  assert.equal(both['svc-personal-pay'].PERSONAL_PAY_MONEY_URL, 'http://svc-money:4062');
});

// Catches: a real server that never comes up, because what refuses real dollars is started with the links.
test('links with real dollars start without svc-money, which refuses them, and still name where it would stand', () => {
  const owner = silent({ GET_PAID: 'on' });
  owner.own['svc-get-paid'] = {
    GET_PAID_CHAIN_ID: '8453',
    GET_PAID_RPC_URL: 'https://node',
    GET_PAID_TOKEN: '0xd0',
    GET_PAID_TRADING_PAYS_FROM: 'none',
  };
  const { env, own } = made(owner);
  assert.equal(env.COMPOSE_PROFILES, 'get-paid');
  assert.equal(own['svc-get-paid'].GET_PAID_MONEY_URL, 'http://svc-money:4062');
  assert.equal(own['svc-money']?.MONEY_CHAIN_ID, undefined);
  assert.equal(own['svc-get-paid'].S2S_AUTH_MODE, 'keypair');
  assert.equal(env.INTERNAL_SERVICE_SECRET, undefined, 'the service refuses to start in production with a word that all services know');
  owner.env.ROOMS = 'money';
  assert.throws(() => made(owner), /svc-money takes no real dollars/);
});

// Catches: the founders filled in where the file asks for them, and a payment link whose lock knows no founder, so that it never opens.
test('the founders named once are the founders of the payment links too', () => {
  const owner = silent({ GET_PAID: 'on' });
  owner.own['svc-get-paid'] = {
    GET_PAID_CHAIN_ID: '8453',
    GET_PAID_RPC_URL: 'https://node',
    GET_PAID_TOKEN: '0xd0',
    GET_PAID_TRADING_PAYS_FROM: 'none',
  };
  assert.equal(made(owner).env.REAL_MONEY_FOUNDERS, undefined, 'nobody named, and the lock stays shut');
  owner.own['svc-trade'] = { REAL_MONEY_FOUNDERS: '0xa1,0xb2' };
  const { env, own } = made(owner);
  assert.equal(env.REAL_MONEY_FOUNDERS, '0xa1,0xb2');
  assert.equal(own['svc-trade'].REAL_MONEY_FOUNDERS, '0xa1,0xb2');
  assert.match(services['svc-get-paid'].environment.REAL_MONEY_FOUNDERS, /\$\{REAL_MONEY_FOUNDERS:-\}/);
});

test("the owner's word wins over what we would take, and a room is told to those who ask it", () => {
  const owner = silent({ ROOMS: 'personal-pay, partner-desk', PUSH: 'on' });
  owner.own['svc-identity'] = { IDENTITY_EMAIL_CONFIRM_TTL_SECONDS: '300' };
  owner.own['svc-partner-desk'] = { VENUE_WEIGHT_PER_MINUTE: '200' };
  const { env, own } = made(owner, 'copy');
  assert.equal(own['svc-identity'].IDENTITY_EMAIL_CONFIRM_TTL_SECONDS, '300');
  assert.equal(made().own['svc-identity'].IDENTITY_EMAIL_CONFIRM_TTL_SECONDS, '600');
  assert.equal(env.COMPOSE_PROFILES, 'push,personal-pay,partner-desk');
  assert.equal(env.PERSONAL_PAY_URL, 'http://svc-personal-pay:4038');
  assert.equal(own['svc-trade'].TRADE_PERSONAL_PAY_URL, env.PERSONAL_PAY_URL);
  assert.equal(own['svc-identity'].IDENTITY_PAY_URL, env.PERSONAL_PAY_URL);
  // Without it a leader's link leads nowhere, although the desks run.
  assert.equal(own['svc-trade'].TRADE_PARTNER_DESK_URL, 'http://svc-partner-desk:4030');
  assert.ok(own['svc-personal-pay'].S2S_SIGNING_KEY, 'it shows the others who it is');
  // The desks and the app share one address at the exchange, so what one takes the other leaves.
  assert.deepEqual([own['svc-partner-desk'].VENUE_WEIGHT_PER_MINUTE, env.HL_OTHERS_WEIGHT_PER_MINUTE], ['200', '200']);
  assert.equal(made().env.COMPOSE_PROFILES, undefined, 'nothing extra starts unasked');
  assert.throws(() => made(silent({ ROOMS: 'savings' })), /ROOMS: "savings" is none of/);
});
