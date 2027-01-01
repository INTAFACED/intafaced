#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { FRONT_EVENT, MOVE_ANSWERS, PUBLIC_ORIGIN, readAnswers, viewerToken } from './beta-front.mjs';
import { agentsInvite, invitedOwner, invitedPaths, readInvited, readRevoked } from './beta-invited.mjs';
import { readTestnet } from './beta-testnet.mjs';

const SELF = fileURLToPath(import.meta.url);
export const ACCOUNT_CALL_MSG = 'edge.account_call';
const STUCK_AFTER_MS = 30 * 60_000;
const STAGES = Object.freeze(['signedUp', 'wallet', 'funded', 'desk', 'firstOrder']);
const STAGE_WORDS = {
  signedUp: 'signed up',
  wallet: 'wallet made',
  funded: 'funded',
  desk: 'desk reached',
  firstOrder: 'submit after preview',
};
const DESK_PATHS = Object.freeze([
  '/api/v1/venue/session',
  '/api/v1/venue/session/start',
  '/api/v1/venue/leverage',
  '/api/v1/venue/builder-fee-approval',
  '/api/v1/venue/referral',
  '/api/v1/venue/preview',
  '/api/v1/venue/prepare',
  '/api/v1/venue/orders/open',
]);
const WALLET_CREATE = '/api/protocol/trpc/embeddedWallet.create';
const VENUE = /^\/api\/v1\/venue(\/|$)/;
const LIST_MAX = 5;

const ok = (status) => status >= 200 && status < 300;
const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const earliest = (...ms) => {
  const known = ms.filter((m) => Number.isFinite(m));
  return known.length ? Math.min(...known) : null;
};

export function parseCallLine(text) {
  if (!text.includes(`"${ACCOUNT_CALL_MSG}"`)) return null;
  let l;
  try {
    l = JSON.parse(text);
  } catch {
    return null;
  }
  if (l?.msg !== ACCOUNT_CALL_MSG || typeof l.accountId !== 'string' || !Number.isFinite(l.time)) return null;
  return {
    at: l.time,
    accountId: l.accountId,
    method: String(l.method ?? ''),
    path: String(l.path ?? ''),
    status: Number(l.status),
    code: typeof l.code === 'string' ? l.code : null,
    refusal: typeof l.refusal === 'string' ? l.refusal : null,
  };
}

const READ_CHUNK_BYTES = 1 << 20;

function readLinesFrom(file, from, each) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return from;
  }
  try {
    const size = fs.fstatSync(fd).size;
    let pos = from;
    let rest = Buffer.alloc(0);
    let done = from;
    while (pos < size) {
      const buf = Buffer.alloc(Math.min(READ_CHUNK_BYTES, size - pos));
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) break;
      pos += n;
      let data = Buffer.concat([rest, buf.subarray(0, n)]);
      let nl;
      while ((nl = data.indexOf(10)) !== -1) {
        each(data.subarray(0, nl).toString('utf8'));
        done += nl + 1;
        data = data.subarray(nl + 1);
      }
      rest = Buffer.from(data);
    }
    return done;
  } finally {
    fs.closeSync(fd);
  }
}

function compactCalls(calls) {
  const keep = new Set();
  const firsts = new Set();
  let previewAt = null;
  let ordered = false;
  let lastWrite = -1;
  calls.forEach((c, i) => {
    if (c.status >= 500 || (c.method !== 'GET' && c.status >= 400)) keep.add(i);
    const k = `${c.method} ${c.path} ${ok(c.status)}`;
    if (!firsts.has(k)) {
      firsts.add(k);
      keep.add(i);
    }
    if (c.method !== 'GET') lastWrite = i;
    if (c.method === 'POST' && ok(c.status) && c.path === '/api/v1/venue/preview' && previewAt === null) previewAt = c.at;
    if (!ordered && previewAt !== null && c.method === 'POST' && ok(c.status) && c.path === '/api/v1/venue/submit' && c.at >= previewAt) {
      ordered = true;
      keep.add(i);
    }
  });
  if (calls.length) keep.add(0).add(calls.length - 1);
  if (lastWrite >= 0) keep.add(lastWrite);
  return calls.filter((_, i) => keep.has(i));
}

export function readCallsSince({ file, cursor, accountIds }) {
  const calls = new Map(Object.entries(cursor?.calls ?? {}).map(([id, list]) => [id, [...list]]));
  let read = 0;
  const each = (text) => {
    const c = parseCallLine(text);
    if (!c) return;
    read += 1;
    if (accountIds && !accountIds.has(c.accountId)) return;
    if (!calls.has(c.accountId)) calls.set(c.accountId, []);
    calls.get(c.accountId).push(c);
  };
  const old = `${file}.1`;
  const copiedAt = fs.existsSync(old) ? fs.statSync(old).mtimeMs : null;
  const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  let offset = cursor && Number.isInteger(cursor.offset) && cursor.offset > 0 ? cursor.offset : 0;
  if (!cursor || offset > size || (copiedAt !== null && copiedAt !== (cursor.copiedAt ?? null))) {
    if (copiedAt !== null && (!cursor || fs.statSync(old).size >= offset)) readLinesFrom(old, cursor ? offset : 0, each);
    offset = 0;
  }
  offset = readLinesFrom(file, offset, each);
  for (const [id, list] of calls) calls.set(id, compactCalls(list));
  return { calls, read, cursor: { offset, copiedAt, calls: Object.fromEntries(calls) } };
}

export function readFrontEvents(file) {
  const events = [];
  for (const f of [`${file}.1`, file]) {
    let text = '';
    try {
      text = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (Object.values(FRONT_EVENT).includes(e?.msg) && Number.isFinite(e.time) && typeof e.viewer === 'string') events.push(e);
    }
  }
  return events;
}

export function frontTrouble(events) {
  const by = new Map();
  for (const e of events) {
    if (agentsInvite(e.viewer)) continue;
    const identity = e.msg === FRONT_EVENT.identity;
    const status = Number(e.status);
    const facts = identity
      ? { kind: 'identity', call: String(e.call), status, code: e.code ?? null }
      : {
          kind: 'client',
          where: String(e.where ?? '/'),
          error: e.kind === 'rejection' ? 'rejection' : 'error',
          message: String(e.message ?? ''),
        };
    const sig = JSON.stringify(facts);
    const g = by.get(sig) ?? {
      key: `front:${createHash('sha256').update(sig).digest('hex').slice(0, 12)}`,
      ...facts,
      report: !identity || status >= 500,
      viewerSet: new Set(),
      times: 0,
      first: e.time,
      last: e.time,
    };
    g.viewerSet.add(e.viewer);
    g.times += 1;
    g.last = Math.max(g.last, e.time);
    by.set(sig, g);
  }
  return [...by.values()]
    .map(({ viewerSet, first, last, ...g }) => ({ ...g, viewers: viewerSet.size, first: iso(first), last: iso(last) }))
    .sort((a, b) => a.first.localeCompare(b.first));
}

function grouped(rows, keyOf) {
  const by = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    const g = by.get(k) ?? { ...r, count: 0, first: r.at };
    g.count += 1;
    g.at = r.at;
    by.set(k, g);
  }
  return [...by.values()].sort((a, b) => a.at - b.at).slice(-LIST_MAX);
}

function testerRow({ user, granted, testnet, calls = [], now }) {
  const sends = testnet.filter((r) => r.userId === user.id);
  const sent = sends.filter((r) => r.state === 'sent').map((r) => Date.parse(r.at));
  const firstCall = (pred) => calls.find(pred)?.at ?? null;
  const firstPreview = firstCall((c) => c.method === 'POST' && c.path === '/api/v1/venue/preview' && ok(c.status));
  const at = {
    signedUp: earliest(Date.parse(user.createdAt), calls[0]?.at),
    wallet: earliest(
      firstCall((c) => c.path === WALLET_CREATE && ok(c.status)),
      ...sends.map((r) => Date.parse(r.at)),
    ),
    funded: earliest(Date.parse(granted?.partnerAt ?? granted?.at), ...sent),
    desk: firstCall((c) => DESK_PATHS.includes(c.path)),
    firstOrder:
      firstPreview === null
        ? null
        : firstCall((c) => c.method === 'POST' && c.path === '/api/v1/venue/submit' && ok(c.status) && c.at >= firstPreview),
  };
  const refusals = grouped(
    calls.filter((c) => c.method !== 'GET' && VENUE.test(c.path) && c.status >= 400 && c.status < 500),
    (c) => `${c.path} ${c.code} ${c.refusal}`,
  ).map((g) => ({ at: iso(g.at), count: g.count, path: g.path, status: g.status, code: g.code, text: g.refusal }));
  const errorRows = calls.filter((c) => c.status >= 500 || (c.method !== 'GET' && !VENUE.test(c.path) && c.status >= 400));
  const errors = grouped(errorRows, (c) => `${c.method} ${c.path} ${c.status} ${c.code}`).map((g) => ({
    at: iso(g.at),
    count: g.count,
    call: `${g.method} ${g.path}`,
    status: g.status,
    code: g.code,
  }));
  const stageTimes = STAGES.map((s) => at[s]).filter((m) => m !== null);
  const progressAt = stageTimes.length ? Math.max(...stageTimes) : null;
  const lastCall = calls.at(-1) ?? null;
  const lastAction = calls.filter((c) => c.method !== 'GET').at(-1) ?? null;
  const troubleAfter = [...calls]
    .reverse()
    .find((c) => c.at >= (progressAt ?? 0) && (c.status >= 500 || (c.method !== 'GET' && c.status >= 400)));
  const idle = at.firstOrder === null && progressAt !== null && now - progressAt >= STUCK_AFTER_MS;
  const stuckKind = troubleAfter ? 'trouble' : idle ? 'idle' : null;
  const stuckSince = troubleAfter ? `trouble after ${iso(progressAt)}` : idle ? `idle after ${iso(progressAt)}` : null;
  const stuck = troubleAfter
    ? `${troubleAfter.method} ${troubleAfter.path} answered ${troubleAfter.status}${troubleAfter.code ? ` ${troubleAfter.code}` : ''} ${troubleAfter.at === progressAt ? 'at' : 'after'} their last stage`
    : idle
      ? `no new stage for ${Math.floor((now - progressAt) / 60_000)} min, no submit after preview recorded`
      : null;
  return {
    accountId: user.id,
    stages: Object.fromEntries(STAGES.map((s) => [s, iso(at[s])])),
    testnetSend: sends.at(-1)?.state ?? null,
    refusals,
    errors,
    lastSeen: lastCall ? { at: iso(lastCall.at), call: `${lastCall.method} ${lastCall.path}`, status: lastCall.status } : null,
    lastAction: lastAction ? { at: iso(lastAction.at), call: `${lastAction.method} ${lastAction.path}`, status: lastAction.status } : null,
    stuck,
    stuckSince,
    stuckKind,
    lastStage: [...STAGES].reverse().find((s) => at[s] !== null) ?? null,
  };
}

function moveCount(answers) {
  const count = Object.fromEntries(MOVE_ANSWERS.map((a) => [a, 0]));
  for (const [viewer, kept] of Object.entries(answers?.viewers ?? {}))
    if (!agentsInvite(viewer) && MOVE_ANSWERS.includes(kept?.answer)) count[kept.answer]++;
  return { ...count, answered: MOVE_ANSWERS.reduce((n, a) => n + count[a], 0) };
}

export function testerView({ users, tokens, granted, testnet, calls, now, answers = { viewers: {} } }) {
  return users
    .filter((u) => invitedOwner(u.email, tokens))
    .map((user) => {
      const token = invitedOwner(user.email, tokens);
      const kept = answers.viewers?.[token];
      return {
        ...testerRow({ user, granted: granted[user.id], testnet, calls: calls.get(user.id) ?? [], now }),
        agents: agentsInvite(token),
        moveAnswer: MOVE_ANSWERS.includes(kept?.answer) ? { answer: kept.answer, why: kept.why ?? '', at: kept.at ?? null } : null,
      };
    })
    .sort((a, b) => String(b.stages.signedUp).localeCompare(String(a.stages.signedUp)));
}

export function viewText(rows, { callLines, logFile, front = [], move = null }) {
  const idle = rows.filter((r) => r.stuckKind === 'idle').length;
  const out = [
    `Beta testers: ${rows.length} invited account(s), ${rows.filter((r) => r.stuck && r.stuckKind !== 'idle').length} STUCK, ${idle} idle`,
  ];
  if (move)
    out.push(`Would you move your trading here? ${move.answered} answered: ${move.yes} yes, ${move['not-yet']} not yet, ${move.no} no`);
  if (front.length) out.push('', `The front saw ${front.length} kind(s) of trouble (signed out included):`);
  for (const g of front)
    out.push(
      `  ${g.kind === 'identity' ? `${g.call} answered ${g.status}${g.code ? ` ${g.code}` : ''}` : `crash on ${g.where}: ${g.error} "${g.message}"`}, ${g.viewers} viewer(s), ${g.times} time(s), last ${g.last}`,
    );
  const help = (r) => r.help ?? [];
  if (callLines === 0)
    out.push(
      `  (no ${ACCOUNT_CALL_MSG} lines in ${logFile}: the edge does not log them yet, so desk, orders, refusals and errors are blank)`,
    );
  for (const r of rows) {
    out.push('', `${r.stuckKind === 'idle' ? 'IDLE ' : r.stuck ? 'STUCK ' : ''}account ${r.accountId}`);
    if (r.stuck) out.push(`  why: ${r.stuck}`);
    for (const s of STAGES)
      out.push(
        `  ${STAGE_WORDS[s].padEnd(13)} ${r.stages[s] ?? '-'}${s === 'funded' && r.testnetSend ? ` (testnet send: ${r.testnetSend})` : ''}`,
      );
    for (const f of r.refusals)
      out.push(`  venue refused ${f.path} ${f.status}${f.code ? ` ${f.code}` : ''} x${f.count}, last ${f.at}: "${f.text ?? '(no words)'}"`);
    for (const e of r.errors) out.push(`  error ${e.call} ${e.status}${e.code ? ` ${e.code}` : ''} x${e.count}, last ${e.at}`);
    out.push(`  last action  ${r.lastAction ? `${r.lastAction.at} ${r.lastAction.call} ${r.lastAction.status}` : '-'}`);
    out.push(`  last seen    ${r.lastSeen ? `${r.lastSeen.at} ${r.lastSeen.call} ${r.lastSeen.status}` : '-'}`);
    if (r.moveAnswer)
      out.push(`  would move   ${r.moveAnswer.answer} ${r.moveAnswer.at ?? ''}${r.moveAnswer.why ? `: "${r.moveAnswer.why}"` : ''}`);
    for (const h of help(r)) out.push(`  help request ${h.id} ${h.at} ${h.category} (${h.status}): "${h.subject}" ${h.body}`);
  }
  return out.join('\n');
}

/**
 * The people of a private file, one address on a line, each by the number of its line: what this prints names nobody. `known`: every guest that has
 * passed the login so far. Somebody new takes one of its seats, and how many are left only the login's own page says.
 */
export function peopleText(text, { rows, tokenOf, known, revoked, link = `${PUBLIC_ORIGIN}/` }) {
  const people = text.split(/\r?\n/).flatMap((line, i) => {
    const address = line
      .split('#')[0]
      .split(/[,;\t]/)[0]
      .trim()
      .toLowerCase();
    return address ? [{ line: i + 1, address }] : [];
  });
  if (people.length === 0) throw new Error('the file names nobody: one address on a line');
  const wrong = people.filter(({ address }) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address));
  if (wrong.length > 0) throw new Error(`not an address on line ${wrong.map((p) => p.line).join(', ')}`);
  const twice = people.filter(({ address }, i) => people.findIndex((p) => p.address === address) !== i);
  if (twice.length > 0) throw new Error(`the same address again on line ${twice.map((p) => p.line).join(', ')}`);
  const ways = people.map(({ line, address }) => {
    const token = viewerToken(address);
    if (revoked.has(token)) return { line, seat: true, words: 'was taken off the list (beta-host.mjs revoke), so the beta refuses them' };
    // Somebody may have opened more than one account. The one that got furthest is their way.
    const row = rows.filter((r) => tokenOf.get(r.accountId) === token).sort((a, b) => reached(b) - reached(a))[0];
    if (!row) return { line, seat: known.has(token), words: known.has(token) ? 'passed the login, no account yet' : 'not here yet' };
    const { signedUp, funded, firstOrder } = row.stages;
    return {
      line,
      seat: true,
      words: [
        `signed in ${signedUp ?? '(no time)'}`,
        funded ? `money there ${funded}` : 'NO MONEY YET',
        firstOrder ? `first order ${firstOrder}` : 'no order yet',
        ...(row.stuckKind === 'trouble' ? [`STUCK: ${row.stuck}`] : []),
      ].join(', '),
    };
  });
  const fresh = ways.filter((w) => !w.seat).length;
  return [
    `${people.length} people, by the line they stand on. Nothing was sent to anybody.`,
    ...ways.map((w) => `  ${String(w.line).padStart(3)}  ${w.words}`),
    '',
    fresh === 0
      ? 'All of them have a seat at the login.'
      : `${fresh} of them will take a seat at the login, for good. It has 50, and only its own page says how many are free: look before you send the link (product/BETA.md).`,
    `Their way in: ${link}, with the address in this file. The login mails them a code, and everything after it goes by itself.`,
  ].join('\n');
}
const reached = (row) => STAGES.filter((s) => row.stages[s] !== null).length;

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

const EDGE_CURSOR = 'edge-calls.json';

const writePrivate = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
};

function arg(argv, name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : fallback;
}

export async function readView({ root = path.join(os.homedir(), '.intafaced', 'beta'), logs, keep = false } = {}) {
  const gates = await import(pathToFileURL(path.join(path.dirname(SELF), '..', 'scripts', 'local-test-gates.mjs')).href);
  const secrets = readJson(gates.gatePaths().secrets, null);
  if (!secrets) throw new Error(`the stack has no secrets.json (${gates.gatePaths().secrets}): is it running?`);
  const logFile = path.join(logs ?? path.join(gates.gatePaths().stateDir, 'logs'), 'edge.log');
  const files = invitedPaths(root);
  const tokens = readInvited(files.invited);
  const { users } = gates.listAccountsAndTiers(secrets);
  const answers = readAnswers(files.answers);
  const invitedIds = new Set(users.filter((u) => invitedOwner(u.email, tokens)).map((u) => u.id));
  const cursorFile = path.join(root, EDGE_CURSOR);
  const { calls, read, cursor } = readCallsSince({ file: logFile, cursor: readJson(cursorFile, null), accountIds: invitedIds });
  const lines = (readJson(cursorFile, null)?.lines ?? 0) + read;
  if (keep) writePrivate(cursorFile, { kind: 'intafaced-beta-edge-calls', file: logFile, lines, ...cursor });
  const rows = testerView({
    users,
    tokens,
    granted: readJson(files.granted, {}),
    testnet: Object.values(readTestnet(files.testnet).accounts),
    calls,
    now: Date.now(),
    answers,
  });
  let help = [];
  let helpUnread = null;
  try {
    help = gates.listSupportRequests(secrets, [...invitedIds]);
  } catch (err) {
    helpUnread = err.message;
  }
  for (const r of rows) r.help = help.filter((h) => h.userId === r.accountId).map(({ userId: _userId, ...h }) => h);
  const tokenOf = new Map(users.map((u) => [u.id, invitedOwner(u.email, tokens)]));
  return {
    rows,
    tokenOf,
    known: tokens,
    lines,
    logFile,
    helpUnread,
    front: frontTrouble(readFrontEvents(files.frontEvents)),
    move: moveCount(answers),
  };
}

async function main(argv) {
  const root = arg(argv, '--root', undefined),
    people = arg(argv, '--people', null);
  // Read first, so that a wrong file is told before the beta is asked anything.
  const named = people === null ? null : fs.readFileSync(people, 'utf8');
  const { rows, tokenOf, known, lines, logFile, front, move } = await readView({ root, logs: arg(argv, '--logs', undefined) });
  if (named !== null) {
    const link = argv.includes('--link') ? argv[argv.indexOf('--link') + 1] : undefined;
    if (link !== undefined && !link.startsWith(`${PUBLIC_ORIGIN}/`)) throw new Error(`--link begins with ${PUBLIC_ORIGIN}/`);
    return console.log(
      peopleText(named, { rows, tokenOf, known, revoked: readRevoked(invitedPaths(root).invited), ...(link ? { link } : {}) }),
    );
  }
  console.log(
    argv.includes('--json')
      ? JSON.stringify({ at: new Date().toISOString(), callLines: lines, move, testers: rows, front }, null, 2)
      : viewText(rows, { callLines: lines, logFile, front, move }),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`beta-testers: ${err.message}`);
    process.exit(1);
  });
}
