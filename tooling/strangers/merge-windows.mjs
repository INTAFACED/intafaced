#!/usr/bin/env node
// Merges Real Windows Chrome replay results (downloaded from GitHub Actions `windows-latest` artifacts)
// into the live stranger scoreboard ledger, combining each stranger's fresh-mind friction metrics
// with their real Windows Chrome layout/font/scrollbar/keyboard/exchange verification.
import fs from 'node:fs';
import path from 'node:path';
import { loadLedgerRuns, recordRunToLedger } from './scoreboard.mjs';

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

  const allAmountChecks = [...(linuxRun.invariants?.exactAmounts?.checks ?? []), ...(winRun.invariants?.exactAmounts?.checks ?? [])];
  const allForeign = [
    ...(linuxRun.invariants?.noCrossUserData?.foreignMatches ?? []),
    ...(winRun.invariants?.noCrossUserData?.foreignMatches ?? []),
  ];
  const allLeaks = [...(linuxRun.invariants?.noKeyLeaks?.leaks ?? []), ...(winRun.invariants?.noKeyLeaks?.leaks ?? [])];

  const maxEntryOrders = Math.max(
    linuxRun.invariants?.noOrderTwice?.entryOrderCount ?? 0,
    winRun.invariants?.noOrderTwice?.entryOrderCount ?? 0,
  );

  return {
    ...linuxRun,
    recordedAt: winRun.recordedAt ?? new Date().toISOString(),
    environment: 'real-windows-chrome',
    stages,
    stuckEvents: [...(linuxRun.stuckEvents ?? []), ...(winRun.stuckEvents ?? [])],
    waits: [...(linuxRun.waits ?? []), ...(winRun.waits ?? [])],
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
      amountChecks: allAmountChecks.map((c) => ({ label: c.label, shown: c.shown, expected: c.expected })),
      exactAmounts: {
        ok: Boolean(linuxRun.invariants?.exactAmounts?.ok && winRun.invariants?.exactAmounts?.ok),
        checks: allAmountChecks,
        mismatches: [...(linuxRun.invariants?.exactAmounts?.mismatches ?? []), ...(winRun.invariants?.exactAmounts?.mismatches ?? [])],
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
    pictures: [...(linuxRun.pictures ?? []), ...(winRun.pictures ?? [])],
  };
}

function main() {
  const [ledgerDir, artifactsDir] = process.argv.slice(2);
  if (!ledgerDir || !artifactsDir) {
    console.error('Usage: merge-windows.mjs <ledgerDir> <artifactsDir>');
    process.exit(1);
  }
  const existing = new Map(loadLedgerRuns(ledgerDir).map((r) => [r.runKey, r]));
  const resultFiles = collectResultFiles(artifactsDir);
  let mergedCount = 0;

  for (const file of resultFiles) {
    const board = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const winRun of board.runs ?? []) {
      const prior = existing.get(winRun.runKey);
      const combined = prior ? mergeTwoRuns(prior, winRun) : winRun;
      recordRunToLedger(ledgerDir, combined);
      existing.set(winRun.runKey, combined);
      mergedCount += 1;
    }
  }
  console.log(`Merged ${mergedCount} Real Windows Chrome results from ${resultFiles.length} shard files into ${ledgerDir}`);
}

main();
