import fs from 'node:fs';
import { ACTIVATION_FEE, grantCost, TESTNET_GRANT, units } from './beta-testnet.mjs';
import { backupLimit } from './beta-backup.mjs';
import { chainKept } from '../scripts/local-test-chain-kept.mjs';

export const FUNDER_WARN_TESTERS = 5;
/** External: Hyperliquid's request weight limit per minute for one IP (docs: rate limits). */
const VENUE_WEIGHT_LIMIT = 1200;
const VENUE_WARN_SHARE = 0.8;
const SEATS_WARN_SHARE = 0.8;
const MINUTE_MS = 60_000;
const VENUE_PEAK_MINUTES = 10;
const LOG_TAIL_BYTES = 256 * 1024;

const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);

const WALLET_OUTCOME_WINDOW_MS = 60 * MINUTE_MS;

function walletOutcomes(text) {
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    if (!raw.includes('protocol.embedded_provider_outcome')) continue;
    let row;
    try {
      row = JSON.parse(raw);
    } catch {
      continue;
    }
    const at = Date.parse(row?.at);
    if (row?.msg !== 'protocol.embedded_provider_outcome' || !Number.isFinite(at)) continue;
    if (!['signed', 'quota', 'refused', 'down'].includes(row.outcome)) continue;
    out.push({ at, outcome: row.outcome, status: Number.isInteger(row.status) ? row.status : null });
  }
  return out;
}

function walletProviderLimit({ provider = 'turnkey', outcomes, now = Date.now() } = {}) {
  const name = 'wallet-provider';
  const where = provider === 'test' ? 'new wallets at the TEST provider on this box; ' : '';
  const unreadNote =
    "browser signing quota refusals (429) are unread (pages sign directly at the owner's provider with the person's passkey and embeddedWallet.outcome is service-only; monthly spend is tracked under paid-signatures)";
  if (!outcomes)
    return { name, state: 'unread', line: `wallet provider: ${where}unread: the stack has no protocol.log to read provider outcomes from` };
  const hour = outcomes.filter((o) => o.at > now - WALLET_OUTCOME_WINDOW_MS && o.at <= now);
  const count = (outcome) => hour.filter((o) => o.outcome === outcome).length;
  const quota = count('quota');
  if (quota) {
    const last = hour.filter((o) => o.outcome === 'quota').at(-1);
    const tally = `${count('signed')} of ${hour.length} service-reported outcomes at the owner's provider signed in the last hour, ${quota} refused over its signing quota (429), ${count('refused')} refused otherwise, ${count('down')} unanswered`;
    return { name, state: 'warn', line: `wallet provider: ${where}${tally}; the last quota refusal at ${hhmm(last.at)} UTC` };
  }
  if (!hour.length)
    return provider === 'test'
      ? {
          name,
          state: 'ok',
          line: `wallet provider: ${where}no service-reported outcome at the owner's provider in the last hour`,
        }
      : {
          name,
          state: 'unread',
          line: `wallet provider: unread: ${unreadNote}`,
        };
  const tally = `${count('signed')} of ${hour.length} service-reported outcomes at the owner's provider signed in the last hour, 0 refused over its signing quota (429), ${count('refused')} refused otherwise, ${count('down')} unanswered`;
  return {
    name,
    state: provider === 'test' ? 'ok' : 'unread',
    line: `wallet provider: ${where}${tally}; ${unreadNote}`,
  };
}

const PAID_LOG_TAIL_BYTES = 8 * 1024 * 1024;
const PAID_SIGNATURES_WARN_SHARE = 0.8;

function lastPaidSignatures(text) {
  let last = null;
  for (const raw of String(text ?? '').split('\n')) {
    if (!raw.includes('protocol.paid_signatures')) continue;
    let row;
    try {
      row = JSON.parse(raw);
    } catch {
      continue;
    }
    if (row?.msg !== 'protocol.paid_signatures' || !/^\d{4}-\d{2}$/.test(row.month) || !Number.isInteger(row.count)) continue;
    last = { month: row.month, count: row.count, ceiling: Number.isInteger(row.ceiling) ? row.ceiling : null };
  }
  return last;
}

export function paidSignaturesLimit({ last, ceiling, provider = 'turnkey', now = Date.now() }) {
  const name = 'paid-signatures';
  const month = new Date(now).toISOString().slice(0, 7);
  if (last === undefined)
    return { name, state: 'unread', line: `paid signatures this month: unread of ${ceiling}: the stack has no protocol.log` };
  if (last === null)
    return provider === 'test'
      ? { name, state: 'ok', line: `paid signatures this month: 0 of ${ceiling} (new wallets at the TEST provider)` }
      : {
          name,
          state: 'unread',
          line: `paid signatures this month: unread of ${ceiling}: svc-protocol has written no count since its log began`,
        };
  const count = last.month === month ? last.count : 0;
  const state = count >= Math.ceil(ceiling * PAID_SIGNATURES_WARN_SHARE) ? 'warn' : 'ok';
  const full = count >= ceiling ? '; further signatures are refused until the 1st (UTC)' : '';
  return { name, state, line: `paid signatures this month: ${count} of ${ceiling}${full}` };
}

export function funderLimit({ funder, free, error = null }) {
  const name = 'funder';
  if (!funder) return { name, state: 'unread', line: 'testnet funder: unread: the funder is not named in testnet-funded.json yet' };
  if (free == null) return { name, state: 'unread', line: `testnet funder ${funder}: unread: ${error ?? 'its balance could not be read'}` };
  const testers = units(free) / grantCost();
  return {
    name,
    state: testers < BigInt(FUNDER_WARN_TESTERS) ? 'warn' : 'ok',
    line: `testnet funder ${funder}: ${free} free TEST USDC, covers ${testers} testers at ${TESTNET_GRANT.amount} plus ${ACTIVATION_FEE} activation gas each (warns under ${FUNDER_WARN_TESTERS})`,
  };
}

function venueMinutes(text) {
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    if (!raw.includes('hl.venue_weight_minute')) continue;
    let row;
    try {
      row = JSON.parse(raw);
    } catch {
      continue;
    }
    const at = Date.parse(row?.minute);
    if (row?.msg !== 'hl.venue_weight_minute' || !Number.isFinite(at) || !Number.isInteger(row.weight)) continue;
    out.push({ at, weight: row.weight });
  }
  return out;
}

function venueLimit({ minutes, now = Date.now() }) {
  const name = 'venue-weight';
  if (!minutes) return { name, state: 'unread', line: 'venue weight: unread: the stack has no test-venue.log' };
  const warnAt = Math.ceil(VENUE_WEIGHT_LIMIT * VENUE_WARN_SHARE);
  const recent = minutes.filter((m) => m.at >= now - (VENUE_PEAK_MINUTES + 1) * MINUTE_MS);
  const last = minutes.at(-1);
  if (!recent.length)
    return {
      name,
      state: 'ok',
      line: `venue weight: 0 of ${VENUE_WEIGHT_LIMIT} a minute (no reads since ${last ? `${hhmm(last.at)} UTC` : 'the stack started'})`,
    };
  const peak = Math.max(...recent.map((m) => m.weight));
  const latest = recent.at(-1);
  return {
    name,
    state: peak >= warnAt ? 'warn' : 'ok',
    line: `venue weight: ${latest.weight} of ${VENUE_WEIGHT_LIMIT} in the minute from ${hhmm(latest.at)} UTC, ${VENUE_WEIGHT_LIMIT - latest.weight} left; peak ${peak} in the last ${VENUE_PEAK_MINUTES} minutes (warns at ${warnAt})`,
  };
}

function seatsLimit({ seen, limit }) {
  const name = 'login-seats';
  if (!limit)
    return {
      name,
      state: 'unread',
      line: `login seats: ${seen} viewers seen through Access; the seat limit is unset (BETA_ACCESS_SEATS), so nothing to warn against`,
    };
  return {
    name,
    state: seen >= Math.ceil(limit * SEATS_WARN_SHARE) ? 'warn' : 'ok',
    line: `login seats: ${seen} of ${limit} seats taken by viewers seen through Access, ${Math.max(limit - seen, 0)} left (warns at ${Math.ceil(limit * SEATS_WARN_SHARE)})`,
  };
}

const CHAIN_COPY_STALE_MS = 15 * MINUTE_MS;
/** A crash takes back every payment since the newest copy. The line names its time and not its age: it is said once, not again at every round. */
export function chainCopyLimit({ kept, startedAt, now = Date.now() }) {
  const name = 'chain-copy';
  if (startedAt == null) return { name, state: 'unread', line: 'chain copy: unread: the stack has no TEST chain' };
  const old = now - (kept?.savedAt ?? startedAt) > CHAIN_COPY_STALE_MS;
  const since = kept
    ? `the newest is from ${new Date(kept.savedAt).toISOString()}`
    : `none since the chain started at ${new Date(startedAt).toISOString()}`;
  if (old) return { name, state: 'warn', line: `chain copy: ${since}; a crash now loses every payment after that (why: logs/chain.log)` };
  return { name, state: 'ok', line: `chain copy: ${since}` };
}

const ORDER = ['warn', 'unread', 'ok'];
export function limitsLine(limits) {
  const parts = ORDER.map((s) => [s, limits.filter((l) => l.state === s).map((l) => l.name)])
    .filter(([, names]) => names.length)
    .map(([s, names]) => `${s} (${names.join(', ')})`);
  return `limits: ${parts.join('; ')}`;
}

export const limitsReport = (limits) => limits.map((l) => `  ${l.state.padEnd(6)} ${l.line}`).join('\n');

function tail(file, bytes = LOG_TAIL_BYTES) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return null;
  }
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

const PROTOCOL_LOG_MAX_BYTES = 64 * 1024 * 1024;
const LOG_CHUNK_BYTES = 1024 * 1024;

function lineTime(line) {
  const ms = /"time":(\d{12,})/.exec(line);
  if (ms) return Number(ms[1]);
  const at = /"at":"([^"]+)"/.exec(line);
  const t = at ? Date.parse(at[1]) : NaN;
  return Number.isFinite(t) ? t : null;
}

function tailSince(file, since, { chunk = LOG_CHUNK_BYTES, max = PROTOCOL_LOG_MAX_BYTES } = {}) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return null;
  }
  try {
    const size = fs.fstatSync(fd).size;
    let start = size;
    let text = '';
    while (start > 0 && size - start < max) {
      const len = Math.min(chunk, start);
      start -= len;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, start);
      text = buf.toString('utf8') + text;
      const first = start > 0 ? text.slice(text.indexOf('\n') + 1) : text;
      const firstLine = first.slice(0, first.indexOf('\n') === -1 ? undefined : first.indexOf('\n'));
      const t = lineTime(firstLine);
      if (t != null && t < since) break;
    }
    return start > 0 ? text.slice(text.indexOf('\n') + 1) : text;
  } finally {
    fs.closeSync(fd);
  }
}

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

export async function readLimits(
  paths,
  { spotFree, seatLimit = process.env.BETA_ACCESS_SEATS, now = Date.now(), walletProvider, paidCeiling = null } = {},
) {
  const funder = readJson(paths.testnet)?.funder ?? null;
  let free = null;
  let error = null;
  if (funder) {
    try {
      free = await spotFree(funder);
    } catch (e) {
      error = String(e?.message ?? e).split('\n')[0];
    }
  }
  const log = tail(paths.venueLog);
  const seats = /^\d+$/.test(String(seatLimit ?? '').trim()) ? Number(seatLimit) : null;
  return [
    walletProviderLimit({
      provider: walletProvider,
      outcomes: (() => {
        const text = paths.protocolLog ? tailSince(paths.protocolLog, now - WALLET_OUTCOME_WINDOW_MS) : null;
        return text == null ? null : walletOutcomes(text);
      })(),
      now,
    }),
    ...(paidCeiling
      ? [
          paidSignaturesLimit({
            last: (() => {
              const text = paths.protocolLog ? tail(paths.protocolLog, PAID_LOG_TAIL_BYTES) : null;
              return text == null ? undefined : lastPaidSignatures(text);
            })(),
            ceiling: paidCeiling,
            provider: walletProvider,
            now,
          }),
        ]
      : []),
    funderLimit({ funder, free, error }),
    venueLimit({ minutes: log == null ? null : venueMinutes(log), now }),
    seatsLimit({ seen: Object.keys(readJson(paths.invited)?.tokens ?? {}).length, limit: seats || null }),
    ...(paths.chainKept
      ? [
          chainCopyLimit({
            kept: chainKept(paths.chainKept),
            startedAt: fs.statSync(paths.chainRecord, { throwIfNoEntry: false })?.mtimeMs ?? null,
            now,
          }),
        ]
      : []),
    ...(paths.backupRecord ? [backupLimit(readJson(paths.backupRecord), now, readJson(paths.backupOffBox))] : []),
  ];
}
