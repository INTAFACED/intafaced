// One machine on which a whole life with money is lived: the app and its services as they run, beside them the card issuer and the bank that our
// tests pretend, and a sum over everything after each step. Only for a walk's machine (tooling/walk), with TEST money.
import { execFileSync, fork, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, openSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { cents, said } from './adds.mjs';
import { askBank, moveClock, whichBank } from './bank.mjs';
import { partnerRecord } from '../scripts/local-test-partner-record.mjs';
import { onlyHere, onlyOurs } from './only.mjs';

onlyHere(process.env);

const REPO = process.cwd();
const load = (file) => import(pathToFileURL(path.join(REPO, file)).href);
const facts = await load('tooling/scripts/local-test-facts.mjs');
const { serviceAuthHeadersForBody } = await load('packages/contracts/dist/service-auth.js');
const STATE = facts.localStackState();
const PORTS = facts.STACK_PORTS;
const RAILS = { issuer: PORTS['test-card-issuer'], bank: 17_990 };
const at = (port) => `http://127.0.0.1:${port}`;
export const DOLLAR = '0x000000000000000000000000000000000000d011';
const NODE = at(facts.CHAIN_PORTS.anvil);

export const until = async (what, ask, { seconds = 60, every = 300 } = {}) => {
  let last;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(every)) {
    last = await ask().catch((e) => ((last = e), null));
    if (last) return last;
  }
  throw new Error(`${what} didn't happen within ${seconds} s`);
};
async function answered(url, options = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000), ...options });
  const text = await r.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: r.status, body, text };
}
const asked = async (url, options) => {
  const r = await answered(url, options);
  if (r.status !== 200) throw new Error(`${url.replace(/\?.*/, '')} ${r.status}: ${r.text.slice(0, 200)}`);
  return r.body;
};
const json = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/* ---- the two pretend firms beside the bank, and the bank with them ---- */
// The firms and the bank outlive the step that started them.
const runs = (globalThis.lifeRuns ??= { bank: null });
const rails = (runs.rails ??= {});
const answers = (runs.answers ??= { issuer: [], bank: [] });
const keyFile = (name) => {
  const file = path.join(STATE, 'data', `life-${name}.key`);
  if (!existsSync(file)) writeFileSync(file, randomBytes(32), { mode: 0o600 });
  return file;
};
async function rail(name, file, port, env) {
  // A second bank beside the one that the service pays through would know of no transfer.
  if (name === 'bank' && bankHere().is !== 'own') return;
  const log = openSync(path.join(STATE, 'logs', `life-${name}.log`), 'a');
  const child = fork(path.join(REPO, 'packages/pretend-rails/src', file), {
    env: { PATH: process.env.PATH, APP_ENV: 'test', ...env },
    stdio: ['ignore', log, log, 'ipc'],
  });
  rails[name] = child;
  // The bank says once that it is ready. Unheard, that would be taken for the answer to the first thing it is told.
  child.on('message', (m) => m?.ready || answers[name].shift()?.(m));
  await until(`the pretend ${name}`, async () => (await answered(`${at(port)}/health`)).status === 200, { seconds: 15 });
}
export const railEnv = () => ({
  RAIL_ISSUER: 'stand-in',
  RAIL_MAKER: 'stand-in',
  RAIL_ISSUER_URL: at(RAILS.issuer),
  RAIL_ISSUER_SECRET_FILE: keyFile('issuer'),
  RAIL_BANK: 'stand-in',
  RAIL_BANK_URL: at(RAILS.bank),
  RAIL_BANK_SECRET_FILE: keyFile('bank'),
  BANK_SHOP_RATE_SOURCE: 'fixed:18522',
  BANK_SHOP_RATE_OLD_SECONDS: '60',
  BANK_SHOP_RATE_APART_BP: '50',
  BANK_SHOP_RATE_JUMP_BP: '200',
  // The weekly payday and the bills with a date. Nothing in the stack turns it on yet.
  BANK_WEEKLY_PAYDAY: 'on',
});
export async function startRails() {
  const env = railEnv();
  await Promise.all([
    rail('issuer', 'issuer.mjs', RAILS.issuer, {
      ...Object.fromEntries(Object.entries(env).filter(([k]) => /ISSUER|MAKER/.test(k))),
      TEST_CARD_BANK_URL: at(PORTS.bank),
      TEST_ISSUER_FILE: path.join(STATE, 'data', 'life-issuer.sqlite'),
    }),
    rail('bank', 'bank.mjs', RAILS.bank, {
      ...Object.fromEntries(Object.entries(env).filter(([k]) => /BANK/.test(k))),
      TEST_BANK_FILE: path.join(STATE, 'data', 'life-bank.sqlite'),
    }),
  ]);
}
/** What only the one that started a firm may do: move its clock, lose an answer, let a stranger pay in. */
export const tell = (name, words) =>
  new Promise((ok) => {
    answers[name].push(ok);
    rails[name].send(words);
  });

/** The bank process as the stack started it, and the pretend bank that it pays through: the stack's where it has one, and only otherwise ours. */
function bankHere() {
  if (runs.bank) return runs.other;
  // Whoever started it: the stack, or this world a step ago.
  const pid = Number(execFileSync('pgrep', ['-f', 'crates/svc-bank/dist/svc-bank'], { encoding: 'utf8' }).trim().split('\n').at(-1));
  onlyOurs(process.env, { cwd: readlinkSync(`/proc/${pid}/cwd`), repo: REPO });
  const env = Object.fromEntries(
    readFileSync(`/proc/${pid}/environ`, 'utf8')
      .split('\0')
      .filter(Boolean)
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  runs.other = whichBank(env, { url: at(PORTS['test-transfer-bank']), data: path.join(STATE, 'data') });
  const more = railEnv();
  // The settings that the stack gave it for its bank stay as they are.
  if (runs.other.is !== 'own') for (const k of Object.keys(more)) if (k.startsWith('RAIL_BANK')) delete more[k];
  runs.bank = { pid, env: { ...env, ...more }, command: readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')[0] };
  return runs.other;
}
/** Does the bank send transfers to other banks here? */
export const transfersRun = () => bankHere().is !== 'closed';
/** Can a stranger pay in by bank here? Only a pretend bank that we started ourselves hears of one. */
export const strangersPayIn = () => bankHere().is === 'own';
/** So many milliseconds pass at the other bank. */
export const passAtBank = (ms) => (bankHere().is === 'stack' ? moveClock(runs.other, ms) : tell('bank', { advance: ms }));
/** The bank stops where it stands and starts again with what it wrote down. */
let dying = Promise.resolve();
export const restartBank = (o) => (dying = dying.catch(() => {}).then(() => again(o)));
async function again({ how = 'SIGKILL' } = {}) {
  bankHere();
  const { bank } = runs;
  const began = Date.now();
  try {
    process.kill(bank.pid, how);
  } catch {}
  await until(
    'the bank stopped',
    async () => !existsSync(`/proc/${bank.pid}`) || / Z /.test(readFileSync(`/proc/${bank.pid}/stat`, 'utf8')),
    {
      seconds: 15,
      every: 50,
    },
  );
  const log = openSync(path.join(STATE, 'logs', 'life-svc-bank.log'), 'a');
  const child = spawn(bank.command, { cwd: path.join(REPO, 'crates/svc-bank'), env: bank.env, stdio: ['ignore', log, log] });
  bank.pid = child.pid;
  await until('the bank answered again', async () => (await answered(`${at(PORTS.bank)}/health`)).status === 200, {
    seconds: 30,
    every: 100,
  }).catch((e) => {
    throw new Error(`${e.message}: ${readFileSync(path.join(STATE, 'logs', 'life-svc-bank.log'), 'utf8').slice(-600)}`);
  });
  return Date.now() - began;
}

/* ---- the outside books, each from whoever keeps it ---- */
const secret = JSON.parse(readFileSync(path.join(STATE, 'secrets.json'), 'utf8')).internal;
/** The bank as our own tools ask it. */
export const tool = async (route, body) => {
  const raw = JSON.stringify(body);
  return answered(`${at(PORTS.bank)}/test-partner${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('local-test-stack', secret, raw) },
    body: raw,
  });
};
const partner = async (owner, route) => (await partnerRecord(route, { venueId: 'test-partner-bank', owner, subAccount: null })).value;
let venue = null;
export const exchange = async (owner, route, more = {}) => {
  venue ??= (await asked(`${at(PORTS['test-venue'])}/venue`)).venue.id;
  return (await asked(at(PORTS['test-venue']) + route, json({ account: { venueId: venue, owner, subAccount: null }, ...more }))).value;
};
let count = 0;
export const node = async (method, params = []) => {
  const { result, error } = await asked(NODE, json({ jsonrpc: '2.0', id: ++count, method, params }));
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
};
export const onChain = async (address) =>
  BigInt(await node('eth_call', [{ to: DOLLAR, data: `0x70a08231${address.slice(2).toLowerCase().padStart(64, '0')}` }, 'latest']));
/** What somebody's part of the pool is worth, asked of the pool itself: of the addresses that savings use, the one that has shares of theirs. */
export const inPool = async (places, address) => {
  const ask = async (to, data) => BigInt((await node('eth_call', [{ to, data }, 'latest'])).replace(/^0x$/, '0x0'));
  const word = (x) => x.toString(16).replace(/^0x/, '').toLowerCase().padStart(64, '0');
  let all = 0n;
  for (const place of places) {
    const shares = await ask(place, `0x70a08231${word(address)}`).catch(() => 0n);
    if (shares) all += await ask(place, `0x07a2d13a${word(shares)}`);
  }
  return all;
};
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** Every dollar that ever moved on the network to or from this address. */
export const transfers = async (address) => {
  const topic = `0x${address.slice(2).toLowerCase().padStart(64, '0')}`;
  const logs = await Promise.all(
    [
      [TRANSFER, topic],
      [TRANSFER, null, topic],
    ].map((topics) => node('eth_getLogs', [{ address: DOLLAR, fromBlock: '0x0', toBlock: 'latest', topics }])),
  );
  return logs.flat().map((l) => ({
    from: `0x${l.topics[1].slice(26)}`,
    to: `0x${l.topics[2].slice(26)}`,
    amount: BigInt(l.data),
    tx: l.transactionHash,
    log: Number(l.logIndex),
  }));
};
/** What the card firm says of itself: each purchase, what it took and what came back. */
export async function cardFirm() {
  const day = new Date().toISOString().slice(0, 10);
  const url = `/statement?day=${day}`;
  const stamp = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', readFileSync(keyFile('issuer')))
    .update(`${stamp}.${url}`)
    .digest('hex');
  const { events } = await asked(at(RAILS.issuer) + url, { headers: { 'issuer-signature': `t=${stamp},v1=${v1}` } });
  return events.map((e) => ({ ...JSON.parse(e.payload), result: e.result && JSON.parse(e.result), delivered: e.delivered }));
}
/**
 * How the day goes for whoever presses. `well`: once, and the answer comes. `lost`: it arrives, the answer doesn't, and they press again.
 * `twice`: two devices at the same moment. `restart`: the bank dies in the middle of it, and they press until somebody answers.
 */
export const day = (globalThis.lifeDay ??= { is: 'well', cuts: 0 });
async function pressed(send) {
  if (day.is === 'lost') {
    await send().catch(() => null);
    return send();
  }
  if (day.is === 'twice') {
    const both = await Promise.allSettled([send(), send()]);
    const one = both.find((x) => x.status === 'fulfilled');
    if (one) return one.value;
    throw both[0].reason;
  }
  if (day.is !== 'restart') return send();
  const dies = wait(Math.floor(Math.random() * 25)).then(() => restartBank());
  day.cuts++;
  const first = await send().catch((e) => e);
  await dies;
  return first instanceof Error || first?.status >= 500 ? patient(send) : first;
}
/** Nobody answers for a moment while the bank starts again. What it refuses, it refuses for good. */
async function patient(send) {
  let last;
  for (const end = Date.now() + 20_000; Date.now() < end; await wait(300)) {
    last = await send().catch((e) => e);
    if (!(last instanceof Error ? !(last.status < 500) : last?.status >= 500)) break;
  }
  if (last instanceof Error) throw last;
  return last;
}
/** A shop's terminal: it asks, takes, gives back. The same id is the same event. */
export const terminal = (event) => pressed(() => toFirm(event));
async function toFirm(event) {
  const raw = JSON.stringify(event);
  const stamp = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', readFileSync(keyFile('issuer')))
    .update(`${stamp}.${raw}`)
    .digest('hex');
  return answered(`${at(RAILS.issuer)}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'issuer-signature': `t=${stamp},v1=${v1}` },
    body: raw,
  });
}
/** What the landlord's bank says of itself. A service whose transfers are closed never sent one. */
export async function transferBank(query = { op: 'statement' }) {
  const other = bankHere();
  if (other.is === 'closed') return { transfers: [] };
  return askBank(other.is === 'stack' ? other : { url: at(RAILS.bank), file: keyFile('bank') }, query);
}

/** The bank's own tables, for the partner's book and for a clock that nobody wants to wait for. */
export async function rows(ask) {
  const driver = createRequire(path.resolve('services/svc-money/package.json'))('postgres');
  const sql = (driver.default ?? driver)(runs.bank.env.DATABASE_URL, { max: 1 });
  try {
    return await ask(sql);
  } finally {
    await sql.end();
  }
}

/* ---- the person, as the app asks for them ---- */
export function person(t, name, kept = {}) {
  let { bearer = null, id = null } = kept;
  t.page.on('request', (r) => {
    const now = r.headers().authorization;
    if (!now || now === bearer) return;
    bearer = now;
    id = JSON.parse(Buffer.from(now.split('.')[1], 'base64url').toString()).sub ?? id;
  });
  const door = at(PORTS.edge);
  const headers = () => ({ 'content-type': 'application/json', authorization: bearer ?? '' });
  const trpc = (module, kind) => async (route, input) => {
    const query = kind === 'read' && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : '';
    const r = await answered(`${door}/api/${module}/trpc/${route}${query}`, {
      method: kind === 'read' ? 'GET' : 'POST',
      headers: headers(),
      ...(kind === 'read' ? {} : { body: JSON.stringify(input ?? {}) }),
    });
    if (r.status === 200) return r.body.result.data;
    throw Object.assign(new Error(`${route} ${r.status}: ${r.body?.error?.message ?? r.text.slice(0, 200)}`), {
      status: r.status,
      answer: r.body,
    });
  };
  const rest = (room) => async (route, body) => {
    const r = await answered(`${door}/api/${room}/v1${route}`, {
      method: body ? 'POST' : 'GET',
      headers: headers(),
      ...(body && { body: JSON.stringify(body) }),
    });
    if (r.status === 200) return r.body;
    throw Object.assign(new Error(`${room}${route} ${r.status}: ${r.text.slice(0, 300)}`), { status: r.status, answer: r.body });
  };
  // Who the person is and lets in stays out of the bad day: that is another room's test.
  const write = trpc('bank', 'write');
  const read = trpc('bank', 'read');
  const room = (name) => {
    const ask = rest(name);
    return (route, body) => (body ? pressed(() => ask(route, body)) : ask(route));
  };
  return {
    t,
    name,
    keep: () => ({ bearer, id }),
    get id() {
      return id;
    },
    get address() {
      return (t.user ?? t.wallet()?.address)?.toLowerCase();
    },
    read: (route, input) => (day.is === 'restart' ? patient(() => read(route, input)) : read(route, input)),
    write: (route, input) => pressed(() => write(route, input)),
    module: trpc,
    pay: room('people-pay'),
    sell: room('get-paid'),
    saves: room('savings'),
    wallet: room('money'),
  };
}

export { cents, said, PORTS, RAILS, STATE, wait, partner, answered, asked };
