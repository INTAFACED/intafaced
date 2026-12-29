#!/usr/bin/env node
// Merges Real Windows Chrome replay results (downloaded from GitHub Actions `windows-latest` artifacts)
// into the live stranger scoreboard ledger, combining each stranger's fresh-mind friction metrics
// with their real Windows Chrome layout/font/scrollbar/keyboard/exchange verification.
import fs from 'node:fs';
import path from 'node:path';
import { parseMoneyUnits } from './money-units.mjs';
import { gradeStrangerRun, loadLedgerRuns, outOfDateStep, recordRunToLedger } from './scoreboard.mjs';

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

/** A replay without a session beside it. */
const replayAlone = (winRun) => ({
  ...winRun,
  walks: replayWalks(winRun),
  ...Object.fromEntries(['hesitations', 'wrongPresses', 'misreadSentences', 'waits'].map((name) => [name, seenIn(winRun[name], 'replay')])),
});

function mergeTwoRuns(linuxRun, winRun) {
  const stages = {};
  for (const name of ['signIn', 'tradeWithStop', 'closeTrade', 'withdraw']) {
    const l = linuxRun.stages?.[name] ?? { ok: false, durationMs: 0, stuck: true };
    const w = winRun.stages?.[name] ?? { ok: false, durationMs: 0, stuck: true };
    stages[name] = {
      ok: Boolean(l.ok && w.ok),
      durationMs: Math.max(l.durationMs ?? 0, w.durationMs ?? 0),
      stuck: Boolean(l.stuck || w.stuck),
    };
  }

  const linuxChecks = (linuxRun.invariants?.exactAmounts?.checks ?? []).filter((c) => !String(c.label).startsWith('windows_'));
  const winChecks = winRun.invariants?.exactAmounts?.checks ?? [];
  const allAmountChecks = [...linuxChecks, ...winChecks];
  const allForeign = [
    ...(linuxRun.invariants?.noCrossUserData?.foreignMatches ?? []),
    ...(winRun.invariants?.noCrossUserData?.foreignMatches ?? []),
  ];
  const allLeaks = [...(linuxRun.invariants?.noKeyLeaks?.leaks ?? []), ...(winRun.invariants?.noKeyLeaks?.leaks ?? [])];

  const maxEntryOrders = Math.max(
    linuxRun.invariants?.noOrderTwice?.entryOrderCount ?? 0,
    winRun.invariants?.noOrderTwice?.entryOrderCount ?? 0,
  );

  const linuxStuck = (linuxRun.stuckEvents ?? []).filter((s) => s.stage !== 'windows');
  const linuxWaits = { ...linuxRun, waits: (linuxRun.waits ?? []).filter((w) => !String(w.reason ?? '').includes('on Windows')) };

  return {
    ...linuxRun,
    buildSha: winRun.buildSha ?? linuxRun.buildSha,
    recordedAt: winRun.recordedAt ?? new Date().toISOString(),
    environment: 'real-windows-chrome',
    stages,
    stuckEvents: [...linuxStuck, ...(winRun.stuckEvents ?? [])],
    walks: mergeWalks(linuxRun, winRun),
    hesitations: mergeEvents(linuxRun, winRun, 'hesitations'),
    wrongPresses: mergeEvents(linuxRun, winRun, 'wrongPresses'),
    misreadSentences: mergeEvents(linuxRun, winRun, 'misreadSentences'),
    waits: mergeEvents(linuxWaits, winRun, 'waits'),
    windows: {
      ...winRun.windows,
      verifiedOnRealWindows: Boolean(winRun.windows?.verifiedOnRealWindows),
      overflowPx: Math.max(linuxRun.windows?.overflowPx ?? 0, winRun.windows?.overflowPx ?? 0),
      scrollbarCollisions: [...new Set([...(linuxRun.windows?.scrollbarCollisions ?? []), ...(winRun.windows?.scrollbarCollisions ?? [])])],
      clippedControls: [...new Set([...(linuxRun.windows?.clippedControls ?? []), ...(winRun.windows?.clippedControls ?? [])])],
      fontFallbacks: [...new Set([...(linuxRun.windows?.fontFallbacks ?? []), ...(winRun.windows?.fontFallbacks ?? [])])],
      keyboardMismatches: [...new Set([...(linuxRun.windows?.keyboardMismatches ?? []), ...(winRun.windows?.keyboardMismatches ?? [])])],
      consoleErrors: [...new Set([...(linuxRun.windows?.consoleErrors ?? []), ...(winRun.windows?.consoleErrors ?? [])])],
      pageErrors: [...new Set([...(linuxRun.windows?.pageErrors ?? []), ...(winRun.windows?.pageErrors ?? [])])],
      replayDivergences: [...new Set(winRun.windows?.replayDivergences ?? [])],
    },
    invariants: {
      amountChecks: allAmountChecks.map((c) => ({
        label: c.label,
        shown: c.shown,
        expected: c.expected,
        ...(c.tolerance ? { toleranceUnits: (parseMoneyUnits(String(c.tolerance)) ?? 0n).toString() } : {}),
      })),
      exactAmounts: {
        ok: Boolean(linuxRun.invariants?.exactAmounts?.ok && winRun.invariants?.exactAmounts?.ok),
        checks: allAmountChecks,
        mismatches: [
          ...(linuxRun.invariants?.exactAmounts?.mismatches ?? []).filter((m) => !String(m.label).startsWith('windows_')),
          ...(winRun.invariants?.exactAmounts?.mismatches ?? []),
        ],
      },
      entryOrderCount: maxEntryOrders,
      maxEntryOrders: 1,
      foreignMatches: allForeign,
      leaks: allLeaks,
      moneyMode:
        linuxRun.invariants?.noRealMoney?.moneyMode === 'test' && winRun.invariants?.noRealMoney?.moneyMode === 'test'
          ? 'test'
          : 'mismatch',
      venueId: winRun.invariants?.noRealMoney?.venueId ?? linuxRun.invariants?.noRealMoney?.venueId ?? 'unknown',
      contactedHosts: [
        ...(linuxRun.invariants?.noRealMoney?.disallowedHosts ?? []),
        ...(winRun.invariants?.noRealMoney?.disallowedHosts ?? []),
      ],
    },
    pictures: [...new Set([...(linuxRun.pictures ?? []), ...(winRun.pictures ?? [])])],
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
      const prior = freshLinux.get(winRun.runKey) ?? existing.get(winRun.runKey);
      const combined = prior ? mergeTwoRuns(prior, winRun) : replayAlone(winRun);
      recordRunToLedger(ledgerDir, combined);
      existing.set(winRun.runKey, combined);
      mergedCount += 1;
    }
  }
  console.log(`Merged ${mergedCount} Real Windows Chrome results from ${resultFiles.length} shard files into ${ledgerDir}`);
}

main();
