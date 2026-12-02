/**
 * THE BETA'S OUTSIDE LIMITS (#11063): each limit the beta depends on outside this box, with what is left, read live, so
 * that none is found again only by failing. `beta-host.mjs status` prints them and each round writes them into
 * status.json (`limits`), which the walk's record carries with the rest of status.json.
 *
 *   - the wallet provider's signing quota: the page signs at the provider directly with the person's own passkey
 *     (apps/customer features/protocol/embedded-wallet provider-client.ts), and `embeddedWallet.outcome` is service-only
 *     (#12384), so browser signing outcomes (including HTTP 429 quota refusals, #11083) do not reach protocol.log. What
 *     is left of the quota is also not read (the provider answers it only to a stamped request). On the owner's provider
 *     this limit therefore reports `unread` unless a service-reported `protocol.embedded_provider_outcome` quota 429
 *     appeared in the last hour (`warn`); monthly signature spend is tracked server-side under `paid-signatures` below.
 *   - this calendar month's signatures at the owner's paid wallet provider against the beta's ceiling
 *     (BETA_PAID_SIGNATURES_PER_MONTH, #11567), from svc-protocol's `protocol.paid_signatures` lines in protocol.log.
 *   - the testnet funder's free TEST USDC and how many testers' grants (beta-testnet.mjs TESTNET_GRANT) it still covers,
 *     read on the testnet's public read door; the funder is the one testnet-funded.json names.
 *   - the venue's request weight in the last full minute against Hyperliquid's 1,200 a minute per IP, from the
 *     `hl.venue_weight_minute` lines the venue adapter writes to the stack's test-venue.log (local-test-venue.mjs); the
 *     warning reads the peak of the last ten minutes, so a burst between rounds still shows.
 *   - the nightly backup (beta-backup.mjs, #12400): `ok` only for a copy off the box, read back and restored, under a day
 *     old.
 *   - the login provider's seats: the Access viewers the front has seen (invited.json, every token ever recorded: a seat
 *     stays taken until the owner removes it), against BETA_ACCESS_SEATS when the owner sets it; without it, `unread`.
 *
 * A limit read as `warn` is one that runs out soon at today's pace; `unread` is a limit this box could not read now,
 * never taken as `ok`.
 */
import fs from 'node:fs';
import { TESTNET_GRANT, units } from './beta-testnet.mjs';
import { backupLimit } from './beta-backup.mjs';

/** The funder warns once it covers fewer testers' grants than this. */
export const FUNDER_WARN_TESTERS = 5;
/** Hyperliquid's request weight a minute for one IP (docs: rate limits), the line's `limit`. */
export const VENUE_WEIGHT_LIMIT = 1200;
/** The venue weight warns at this share of the limit. */
export const VENUE_WARN_SHARE = 0.8;
/** The login seats warn at this share of BETA_ACCESS_SEATS. */
export const SEATS_WARN_SHARE = 0.8;
const MINUTE_MS = 60_000;
/** How far back the venue's warning looks for a peak. */
const VENUE_PEAK_MINUTES = 10;
/** How much of the end of test-venue.log is read: a line a minute, so hours of them. */
const LOG_TAIL_BYTES = 256 * 1024;

const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);

/** How far back the wallet provider's outcomes are counted. */
const WALLET_OUTCOME_WINDOW_MS = 60 * MINUTE_MS;

/** The `protocol.embedded_provider_outcome` lines in a log text, oldest first, as { at (ms), outcome, status }. */
export function walletOutcomes(text) {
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

/**
 * The wallet provider's limit. `outcomes` from walletOutcomes, or null when the stack's protocol.log could not be read;
 * `provider` where new wallets are made (beta-host.mjs BETA_WALLET_PROVIDER, #11092): on the TEST provider new wallets
 * spend nothing at the owner's provider, while an older wallet at the owner's provider still signs there directly.
 *
 * Because pages sign directly at the owner's provider with the person's passkey and `embeddedWallet.outcome` is
 * service-only (#12384), browser quota refusals (429) do not reach protocol.log. On the owner's provider this limit is
 * therefore `unread` (never falsely `ok`) unless a service-reported `quota` (429) outcome appeared in the last hour
 * (`warn`); server-observed monthly spend is tracked under `paid-signatures`.
 */
export function walletProviderLimit({ provider = 'turnkey', outcomes, now = Date.now() } = {}) {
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

/** How much of the end of protocol.log is read for the last paid-signature count: svc-protocol writes one at each boot. */
const PAID_LOG_TAIL_BYTES = 8 * 1024 * 1024;
/** The paid signatures warn at this share of the month's ceiling. */
const PAID_SIGNATURES_WARN_SHARE = 0.8;

/** The last `protocol.paid_signatures` line in a log text, as { month, count, ceiling }, or null when there is none. */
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

/**
 * This calendar month's (UTC) signatures at the owner's paid wallet provider against the ceiling (#11567), from the
 * `protocol.paid_signatures` line svc-protocol writes at boot and on each counted or refused signature. `last` from
 * lastPaidSignatures, or undefined when the stack's protocol.log could not be read. A last line from an earlier month is
 * 0 this month. `provider` where new wallets are made: on the TEST provider nothing new is paid.
 */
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

/** `free` the funder's free TEST USDC (decimal string) or null when unread, with `error` saying why. */
export function funderLimit({ funder, free, error = null }) {
  const name = 'funder';
  if (!funder) return { name, state: 'unread', line: 'testnet funder: unread: the funder is not named in testnet-funded.json yet' };
  if (free == null) return { name, state: 'unread', line: `testnet funder ${funder}: unread: ${error ?? 'its balance could not be read'}` };
  const testers = units(free) / units(TESTNET_GRANT.amount);
  return {
    name,
    state: testers < BigInt(FUNDER_WARN_TESTERS) ? 'warn' : 'ok',
    line: `testnet funder ${funder}: ${free} free TEST USDC, covers ${testers} testers at ${TESTNET_GRANT.amount} each (warns under ${FUNDER_WARN_TESTERS})`,
  };
}

/** The `hl.venue_weight_minute` lines in a log text, oldest first, as { at (ms), weight }. */
export function venueMinutes(text) {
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

/** `minutes` from venueMinutes, or null when the log could not be read. */
export function venueLimit({ minutes, now = Date.now() }) {
  const name = 'venue-weight';
  if (!minutes) return { name, state: 'unread', line: 'venue weight: unread: the stack has no test-venue.log' };
  const warnAt = Math.ceil(VENUE_WEIGHT_LIMIT * VENUE_WARN_SHARE);
  const recent = minutes.filter((m) => m.at >= now - (VENUE_PEAK_MINUTES + 1) * MINUTE_MS);
  // The adapter writes a minute once it has passed, and only a minute with reads: none lately is none spent.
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

/** `seen` the Access viewers recorded, `limit` the owner's seat count (BETA_ACCESS_SEATS) or null when unset. */
export function seatsLimit({ seen, limit }) {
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

const ORDER = ['warn', 'unread', 'ok'];
/** One line for status and the walk's record: each state with the limits in it, worst first. */
export function limitsLine(limits) {
  const parts = ORDER.map((s) => [s, limits.filter((l) => l.state === s).map((l) => l.name)])
    .filter(([, names]) => names.length)
    .map(([s, names]) => `${s} (${names.join(', ')})`);
  return `limits: ${parts.join('; ')}`;
}

/** One line a limit, its state first, for `beta-host.mjs status`. */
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

/** How much of the end of protocol.log is read at most, looking for the last hour's outcomes. */
const PROTOCOL_LOG_MAX_BYTES = 64 * 1024 * 1024;
const LOG_CHUNK_BYTES = 1024 * 1024;

/** The time a log line carries: pino's `time` (ms) or an outcome's `at`; null for a line with neither. */
function lineTime(line) {
  const ms = /"time":(\d{12,})/.exec(line);
  if (ms) return Number(ms[1]);
  const at = /"at":"([^"]+)"/.exec(line);
  const t = at ? Date.parse(at[1]) : NaN;
  return Number.isFinite(t) ? t : null;
}

/**
 * The end of `file` back to the first line older than `since` (ms), read a chunk at a time from the end, so a large
 * log costs only its last hour; at most `max` bytes. Null when the file cannot be read.
 */
export function tailSince(file, since, { chunk = LOG_CHUNK_BYTES, max = PROTOCOL_LOG_MAX_BYTES } = {}) {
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
      // The first whole line read so far: once it is older than `since`, everything after it is all that is needed.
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

/**
 * All four, read now. `paths`: testnet (testnet-funded.json), invited (invited.json), venueLog (the stack's
 * test-venue.log), protocolLog (the stack's protocol.log). `deps.spotFree(address)` the funder's free TEST USDC (beta-testnet.mjs liveDeps), `deps.seatLimit`
 * BETA_ACCESS_SEATS as set.
 */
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
    ...(paths.backupRecord ? [backupLimit(readJson(paths.backupRecord), now)] : []),
  ];
}
