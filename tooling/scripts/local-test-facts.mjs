import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function localStackState(home = os.homedir(), env = process.env) {
  if (env.LOCAL_STACK_STATE === undefined) {
    const slot = localStackSlot(env, home);
    return path.join(home, '.intafaced', slot ? `local-test-stack-${slot}` : 'local-test-stack');
  }
  const state = env.LOCAL_STACK_STATE;
  if (!state.trim() || !path.isAbsolute(state)) throw new Error('LOCAL_STACK_STATE must be an absolute folder path');
  return path.resolve(state);
}

export const CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const STACK_RULE = JSON.parse(fs.readFileSync(new URL('./stack-slots.json', import.meta.url), 'utf8'));
export const SHARED_SLOTS = Object.freeze([...STACK_RULE.shared]);
if (![...SHARED_SLOTS, STACK_RULE.beta].every((s) => SLOTS.includes(s))) throw new Error('stack-slots.json names a slot with no ports');
const slotFile = (slot, home = os.homedir()) => path.join(home, '.intafaced', 'slots', `${slot}.json`);
const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};
const readJsonOr = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
export const stackRecordsFile = (state) => path.join(state, 'run', 'processes.json');
export const STACK_START_SETTINGS = new Set(['LOCAL_STACK_TEST_MARKETS', 'LOCAL_STACK_VENUE_SIM_STRICT']);

export const stackRecords = (state) => readJsonOr(stackRecordsFile(state), {}) ?? {};

export function writeStackRecord(state, name, rec) {
  const records = stackRecords(state);
  if (rec) records[name] = rec;
  else delete records[name];
  writeStackRecords(state, records);
  return records;
}

export function writeStackRecords(state, records) {
  const file = stackRecordsFile(state);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(records, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function stackPids(state) {
  const procs = Object.values(stackRecords(state)).map((r) => r?.pid);
  let pg = null;
  try {
    pg = Number(fs.readFileSync(path.join(state, 'data', 'postgres', 'postmaster.pid'), 'utf8').split('\n')[0]);
  } catch {}
  return [...new Set([...procs, pg].filter((pid) => Number.isInteger(pid) && pid > 0))];
}

export function slotClaims(home = os.homedir()) {
  return SLOTS.map((slot) => {
    const claim = readJsonOr(slotFile(slot, home), null);
    return { slot, claim, live: Boolean(claim) && [claim.pid, ...stackPids(claim.state ?? '')].some(alive) };
  });
}

export function claimSlot(slot, { state, pid = process.pid, owner = null, home = os.homedir() }) {
  const now = slotClaims(home).find((c) => c.slot === slot);
  if (!now) return false;
  const file = slotFile(slot, home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const mine = JSON.stringify({ repo: CHECKOUT, pid, state, takenAt: new Date().toISOString(), ...(owner ? { owner } : {}) });
  if (now.claim?.repo === CHECKOUT) {
    fs.writeFileSync(file, mine, { mode: 0o600 });
    return true;
  }
  if (now.claim && now.live) return false;
  if (now.claim)
    try {
      fs.renameSync(file, `${file}.${pid}.dead`);
      fs.rmSync(`${file}.${pid}.dead`, { force: true });
    } catch {
      return false;
    }
  try {
    fs.writeFileSync(file, mine, { flag: 'wx', mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

export function dropClaim(slot, claim, home = os.homedir()) {
  const now = slotClaims(home).find((c) => c.slot === slot);
  if (!now || now.live || !now.claim || now.claim.repo !== claim.repo || now.claim.pid !== claim.pid) return false;
  fs.rmSync(slotFile(slot, home), { force: true });
  return true;
}

export function releaseSlot(home = os.homedir()) {
  for (const { slot, claim } of slotClaims(home)) if (claim?.repo === CHECKOUT) fs.rmSync(slotFile(slot, home), { force: true });
}

export function localStackSlot(env = process.env, home = os.homedir()) {
  if (env.LOCAL_STACK_SLOT !== undefined) {
    if (!/^([0-9]|1[0-5])$/.test(env.LOCAL_STACK_SLOT)) throw new Error('LOCAL_STACK_SLOT must be an integer from 0 to 15');
    return Number(env.LOCAL_STACK_SLOT);
  }
  return slotClaims(home).find((c) => c.claim?.repo === CHECKOUT)?.slot ?? 0;
}
export function anotherCheckoutsStack(env = process.env, home = os.homedir()) {
  if (env.LOCAL_STACK_SLOT !== undefined || env.LOCAL_STACK_STATE !== undefined) return null;
  const claims = slotClaims(home);
  if (claims.some((c) => c.claim?.repo === CHECKOUT)) return null;
  const zero = claims.find((c) => c.slot === 0);
  if (!zero?.claim || !zero.live || zero.claim.repo === CHECKOUT) return null;
  const free = claims.filter((c) => SHARED_SLOTS.includes(c.slot) && !(c.claim && c.live)).map((c) => c.slot);
  return (
    `refusing: this checkout has no stack of its own, and slot 0 is ${zero.claim.repo}'s (pid ${zero.claim.pid}). ` +
    (free.length
      ? `Start yours first: pnpm local:stack takes a free slot (${free.join(', ')} free now).`
      : 'Every slot is held now. Push instead: CI runs the journeys your change touches.')
  );
}
const BASE_PORTS = {
  postgres: 15460,
  nats: 14232,
  natsMonitor: 18232,
  edge: 14500,
  ledger: 14501,
  identity: 14502,
  trade: 14504,
  bank: 14509,
  notify: 14510,
  support: 14512,
  // Nobody listens here since svc-tax left. Its place keeps the distances of a block, which svc-bank knows (automations/bank/wire.rs).
  tax: 14517,
  ops: 14519,
  protocol: 14520,
  indexer: 14524,
  ws: 14523,
  // LOCAL TEST statements of each rail stand-in's own records, read by svc-ledger's per-rail outside controls
  // (local-test-rail-statements.mjs).
  'rail-statements': 14525,
  'test-card-issuer': 14526,
  'test-venue': 14560,
  'test-venue-b': 14562,
  'test-wallet-provider': 14561,
  customer: 3210,
  invitation: 3220,
  // LOCAL TEST stand-in for the apex host (the host check); the real apex site is not in this repo.
  apex: 3260,
  admin: 3100,
  // LOCAL TEST HTTPS front for the founder console (local-test-team-tls.mjs): the Customer build's Team link.
  'team-tls': 3143,
  'test-transfer-bank': 14527,
};
const BASE_HOOK_PORTS = { alert: 14590, developer: 14591 };
const BASE_CHAIN_PORTS = { gate: 14530, anvil: 14531, control: 14532, secondGate: 14533, secondAnvil: 14534, relay: 14535 };

const BLOCK_BASE = 22000;
const BLOCK_STRIDE = 500;
const BLOCK_STACK_OFFSETS = (() => {
  const offsets = { edge: 0 };
  let next = 1;
  for (const name of Object.keys(BASE_PORTS)) {
    if (name === 'edge') continue;
    offsets[name] = next++;
  }
  if (next > 40) throw new Error(`BASE_PORTS exceeds 40 entries (${next}) for compact slot blocks`);
  return offsets;
})();
const BLOCK_HOOK_OFFSETS = Object.fromEntries(Object.keys(BASE_HOOK_PORTS).map((name, i) => [name, 40 + i]));
if (Object.keys(BASE_HOOK_PORTS).length > 10) throw new Error('BASE_HOOK_PORTS exceeds 10 entries for compact slot blocks');
const BLOCK_CHAIN_OFFSETS = Object.fromEntries(Object.keys(BASE_CHAIN_PORTS).map((name, i) => [name, 50 + i]));
if (Object.keys(BASE_CHAIN_PORTS).length > 350) throw new Error('BASE_CHAIN_PORTS exceeds 350 entries for compact slot blocks');

export function slotPorts(slot) {
  if (!SLOTS.includes(slot)) throw new Error(`slot must be an integer from 0 to 15, got ${slot}`);
  if (slot <= 3) {
    const shift = (ports) => Object.fromEntries(Object.entries(ports).map(([name, port]) => [name, port + 1000 * slot]));
    return {
      stack: shift(BASE_PORTS),
      hooks: shift(BASE_HOOK_PORTS),
      chain: shift(BASE_CHAIN_PORTS),
    };
  }
  const base = BLOCK_BASE + (slot - 4) * BLOCK_STRIDE;
  const fromOffsets = (offsets) => Object.fromEntries(Object.entries(offsets).map(([name, offset]) => [name, base + offset]));
  return {
    stack: fromOffsets(BLOCK_STACK_OFFSETS),
    hooks: fromOffsets(BLOCK_HOOK_OFFSETS),
    chain: fromOffsets(BLOCK_CHAIN_OFFSETS),
  };
}
const SLOT = localStackSlot();
const PORTS_NOW = slotPorts(SLOT);
export const STACK_PORTS = PORTS_NOW.stack;
export const HOOK_PORTS = PORTS_NOW.hooks;
export const CHAIN_PORTS = PORTS_NOW.chain;
export const slotEnv = () => (process.env.LOCAL_STACK_SLOT === undefined ? {} : { LOCAL_STACK_SLOT: process.env.LOCAL_STACK_SLOT });
/** `http://127.0.0.1:<port>` of one stack part, by its name in STACK_PORTS. */
export const stackUrl = (name, host = '127.0.0.1') => `http://${host}:${STACK_PORTS[name]}`;
export const JOURNEY_TMP = SLOT ? `/tmp/intafaced-real-app-${SLOT}` : '/tmp/intafaced-real-app';

export const LOCAL_TEST_DEVICE_KEY = 'LOCAL-TEST-journey-browser-device-key';

export function localTestDeviceState(hosts = ['127.0.0.1', 'localhost']) {
  return {
    cookies: hosts.map((domain) => ({
      name: 'ifc_dk',
      value: LOCAL_TEST_DEVICE_KEY,
      domain,
      path: '/api/identity/trpc',
      expires: -1,
      httpOnly: true,
      secure: false,
      sameSite: 'Strict',
    })),
    origins: [],
  };
}

export function localTestAdminDeviceCookie(adminUrl) {
  return {
    name: '__Host-intafaced-admin-device',
    value: LOCAL_TEST_DEVICE_KEY,
    domain: new URL(adminUrl).hostname,
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'Strict',
  };
}

export const FOUNDER_VAULT_NAME = 'founders.json';
export const OUTBOX_NAME = 'email-outbox.log';

export const CHAIN_HOST = '127.0.0.1';
/** Where the app stands in a walk (`PUBLIC` in tooling/walk/kit.mjs). The name leads nowhere: `.invalid` is never given out. */
export const WALK_ORIGIN = 'https://app.local-test.invalid';
export const TEST_CHAIN_ID = 84532;
export const GATE_URL = `http://${CHAIN_HOST}:${CHAIN_PORTS.gate}`;
export const chainRecordPath = (state = localStackState()) => path.join(state, 'test-chain.json');

/** Where the TEST exchange takes dollars in, and what it pays them out from. */
export const TEST_VENUE_DEPOSIT_ADDRESS = '0x00000000000000000000000000000000de905170';

export const HOME_PARTNER_ASSET = 'USDT';
export const HOME_PARTNER_AMOUNT = '50';
export const HOME_SENDER_AMOUNT = '20';
export const HOME_TRANSFER_AMOUNT = '5';
export const HOME_VENUE_ASSET = 'USDC';
export const HOME_VENUE_AMOUNT = '500';
export const HOME_NOTICE_TITLE = 'Practice build';
export const HOME_NOTICE_BODY = 'A notice from the build seed. Balances here are practice funds, not real money.';
export const HOME_NOTICE_DAYS = 30;

/** LOCAL TEST sanctioned destination, not a real list (J-wallet-05 #2; local-stack-services/bank.mjs). */
export const LOCAL_TEST_SANCTIONED_ADDRESS = '0x5a7c7100000000000000000000000000000ba5ed';
