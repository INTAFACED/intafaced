#!/usr/bin/env node
// Merges Real Windows Chrome replay results (downloaded from GitHub Actions `windows-latest` artifacts)
// into the live stranger scoreboard ledger, combining each stranger's fresh-mind friction metrics
// with their real Windows Chrome layout/font/scrollbar/keyboard/exchange verification.
import fs from 'node:fs';
import path from 'node:path';
import { REQUIRED_STAGES, gradeStrangerRun, loadLedgerRuns, outOfDateStep, outcomeOf, recordRunToLedger } from './scoreboard.mjs';

function collectResultFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectResultFiles(full));
    else if (entry.name === 'windows-results.json') out.push(full);
  }
  return out;
}

function loadSessionLinuxRuns(sessionsDir) {
  const byRunKey = new Map();
  if (!sessionsDir || !fs.existsSync(sessionsDir)) return byRunKey;
  for (const entry of fs.readdirSync(sessionsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const runPath = path.join(sessionsDir, entry.name, 'run.json');
    if (!fs.existsSync(runPath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(runPath, 'utf8'));
      const r = raw?.invariants?.noRealMoney ? raw : gradeStrangerRun(raw);
      if (r?.runKey) byRunKey.set(r.runKey, r);
    } catch {}
  }
  return byRunKey;
}

const seenIn = (events, seenBy) => (events ?? []).map((event) => ({ ...event, seenBy: event.seenBy ?? seenBy }));

/** Is it the same event, whoever saw it? */
const wordsOf = (event) =>
  JSON.stringify(
    Object.entries(event)
      .filter(([name]) => name !== 'seenBy')
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/**
 * What the newcomer's session saw and what the replay saw, each once. `prior` may already hold an earlier replay of the
 * same newcomer: this one takes its place. An older merge didn't note who saw what, so there the same words count once.
 */
function mergeEvents(prior, winRun, name) {
  const fresh = seenIn(winRun[name], 'replay');
  const again = new Set(fresh.map(wordsOf));
  const alreadyMerged = Boolean(prior.windows?.verifiedOnRealWindows);
  const kept = (prior[name] ?? []).filter((event) =>
    event.seenBy ? event.seenBy !== 'replay' : !(alreadyMerged && again.has(wordsOf(event))),
  );
  return [...(alreadyMerged ? kept : seenIn(kept, 'newcomer')), ...fresh];
}

/** Who walked. A run from before this was noted stays `unknown`: a replay beside it doesn't make up for that. */
function mergeWalks(prior, winRun) {
  const before = prior.walks?.length ? prior.walks : [{ by: 'unknown', time: null }];
  return [...before.filter((walk) => walk.by !== 'replay'), ...replayWalks(winRun)];
}

/** Whatever comes out of the replay is a replay, also when its file is too old to say so. */
function replayWalks(winRun) {
  const outOfDateAt = outOfDateStep(winRun);
  const walks = winRun.walks?.length ? winRun.walks : [{ by: 'replay', time: null }];
  return walks.map((walk) => ({ ...walk, ...(outOfDateAt === null ? {} : { outOfDateAt }) }));
}

const FAULT_LISTS = ['scrollbarCollisions', 'clippedControls', 'fontFallbacks', 'keyboardMismatches', 'consoleErrors', 'pageErrors'];

/** Each thing once, in the order it was first seen. */
const once = (lists) => [...new Map(lists.flatMap((list) => list ?? []).map((item) => [JSON.stringify(item), item])).values()];

const onlyReplayed = (run) => run.walks?.length > 0 && run.walks.every((walk) => walk.by === 'replay');

/**
 * What the newcomer's own session came to, without any replay. The ledger line keeps it, so that the next replay is laid
 * beside the session and not beside the replay before it. A line merged before this was kept can't be taken apart again:
 * all of it counts as the session, so nothing that failed there is lost.
 */
function sessionOf(prior) {
  if (!prior) return null;
  if (prior.session) return prior.session;
  if (onlyReplayed(prior)) return null;
  const { overflowPx, ...windows } = prior.windows ?? {};
  return {
    outcome: outcomeOf(prior),
    stages: prior.stages ?? {},
    recordingFindings: prior.recording?.findings ?? [],
    windows: { overflowPx: overflowPx ?? 0, ...Object.fromEntries(FAULT_LISTS.map((name) => [name, windows[name] ?? []])) },
  };
}

/** An earlier merge lost these two of a replay without a session. Every replay counts its orders, so a missing count gives it away. */
const lostOrdersAndMoney = (run) =>
  onlyReplayed(run) &&
  (run.invariants?.noOrderTwice?.entryOrderCount ?? null) === null &&
  run.invariants?.noRealMoney?.moneyMode === 'unknown';

/**
 * The five invariants of everybody who looked, under the names the grading reads. One that failed for anybody, or that
 * somebody didn't measure, stays failed: a clean replay never makes up for it.
 */
function mergeInvariants(before, winRun) {
  const all = [...before, winRun].map((run) => run.invariants ?? {});
  const measured = [...before.filter((run) => !lostOrdersAndMoney(run)), winRun].map((run) => run.invariants ?? {});

  const amounts = all.map((i) => i.exactAmounts ?? { ok: false });
  const earlier = amounts.slice(0, -1).map((a) => (a.checks ?? []).filter((c) => !c.ok || !String(c.label).startsWith('windows_')));
  const orders = measured.map((i) => i.noOrderTwice ?? { ok: false });
  const mostOrders = orders.reduce((most, o) => ((o.entryOrderCount ?? 0) > (most.entryOrderCount ?? 0) ? o : most));
  const order = orders.find((o) => !o.ok) ?? mostOrders;
  const monies = measured.map((i) => i.noRealMoney ?? { ok: false });
  const money = monies.find((m) => !m.ok) ?? monies.at(-1);

  return {
    exactAmounts: {
      ok: amounts.every((a) => a.ok === true),
      ...(amounts.every((a) => a.notReached) ? { notReached: true } : {}),
      checks: once([...earlier, amounts.at(-1).checks]),
      mismatches: once(amounts.map((a) => a.mismatches)),
    },
    entryOrderCount: order.entryOrderCount ?? null,
    maxEntryOrders: order.maxAllowed ?? 1,
    foreignMatches: once(all.map((i) => i.noCrossUserData?.foreignMatches)),
    leaks: once(all.map((i) => i.noKeyLeaks?.leaks)),
    moneyMode: money.moneyMode,
    venueId: money.venueId,
    contactedHosts: once(monies.map((m) => m.disallowedHosts)),
  };
}

/**
 * One line out of a replay and what is known from before: `fresh` is the newcomer's session from its own file, `line` what
 * the ledger holds, each only if there is one. The newest replay takes the place of an older one. Only an invariant that
 * failed before stays failed.
 */
function mergeRuns(fresh, line, winRun) {
  const prior = fresh ?? line ?? null;
  const session = sessionOf(prior);
  const before = prior ?? {};

  const stages = {};
  for (const name of REQUIRED_STAGES) {
    const walked = [...(session ? [session] : []), winRun].map((run) => run.stages?.[name] ?? { ok: false, durationMs: 0, stuck: true });
    stages[name] = {
      ok: walked.every((stage) => stage.ok),
      durationMs: Math.max(...walked.map((stage) => stage.durationMs ?? 0)),
      stuck: walked.some((stage) => stage.stuck),
    };
  }

  const priorWaits = { ...before, waits: (before.waits ?? []).filter((w) => !String(w.reason ?? '').includes('on Windows')) };

  return {
    ...winRun,
    ...before,
    buildSha: winRun.buildSha ?? before.buildSha,
    recordedAt: winRun.recordedAt ?? new Date().toISOString(),
    environment: 'real-windows-chrome',
    ...(session ? { session } : {}),
    stages,
    stuckEvents: [...(before.stuckEvents ?? []).filter((s) => s.stage !== 'windows'), ...(winRun.stuckEvents ?? [])],
    // Only the replay follows a recording, so only the replay can say where it stopped.
    recording: {
      findings: once([session?.recordingFindings, winRun.recording?.findings]),
      stoppedAt: winRun.recording?.stoppedAt ?? null,
    },
    walks: session ? mergeWalks(before, winRun) : replayWalks(winRun),
    hesitations: mergeEvents(before, winRun, 'hesitations'),
    wrongPresses: mergeEvents(before, winRun, 'wrongPresses'),
    misreadSentences: mergeEvents(before, winRun, 'misreadSentences'),
    waits: mergeEvents(priorWaits, winRun, 'waits'),
    windows: {
      ...winRun.windows,
      verifiedOnRealWindows: Boolean(winRun.windows?.verifiedOnRealWindows),
      overflowPx: Math.max(session?.windows?.overflowPx ?? 0, winRun.windows?.overflowPx ?? 0),
      ...Object.fromEntries(FAULT_LISTS.map((name) => [name, once([session?.windows?.[name], winRun.windows?.[name]])])),
      replayDivergences: once([winRun.windows?.replayDivergences]),
    },
    invariants: mergeInvariants([fresh, line].filter(Boolean), winRun),
    pictures: once([before.pictures, winRun.pictures]),
  };
}

function main() {
  const [ledgerDir, artifactsDir, sessionsDirArg] = process.argv.slice(2);
  if (!ledgerDir || !artifactsDir) {
    console.error('Usage: merge-windows.mjs <ledgerDir> <artifactsDir> [sessionsDir]');
    process.exit(1);
  }
  const sessionsDir = sessionsDirArg ?? path.resolve(ledgerDir, '..', 'sessions');
  const freshLinux = loadSessionLinuxRuns(sessionsDir);
  const existing = new Map(loadLedgerRuns(ledgerDir).map((r) => [r.runKey, r]));
  const resultFiles = collectResultFiles(artifactsDir);
  let mergedCount = 0;

  for (const file of resultFiles) {
    const board = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const winRun of board.runs ?? []) {
      const combined = mergeRuns(freshLinux.get(winRun.runKey), existing.get(winRun.runKey), winRun);
      recordRunToLedger(ledgerDir, combined);
      existing.set(winRun.runKey, gradeStrangerRun(combined));
      mergedCount += 1;
    }
  }
  console.log(`Merged ${mergedCount} Real Windows Chrome results from ${resultFiles.length} shard files into ${ledgerDir}`);
}

main();
