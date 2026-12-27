// Scoreboard for "A Hundred Strangers":
// Counts every hesitation, wrong press, misread sentence, wait second, stuck event,
// real Windows Chrome signal, and all 5 hard safety invariants.
import fs from 'node:fs';
import path from 'node:path';
import { verifyExactAmounts } from './money-units.mjs';
import { detectCrossUserData, detectLeaks } from './scrub.mjs';

export const REQUIRED_STAGES = Object.freeze(['signIn', 'tradeWithStop', 'closeTrade', 'withdraw']);
export const TARGET_TOTAL_STRANGERS = 100;
export const TARGET_CLEAN_STREAK = 10;

// Strictly allowlist only local loopback and beta test hosts so any external or real-money host is refused.
function isAllowedTestHost(host) {
  const clean = String(host ?? '')
    .trim()
    .toLowerCase();
  if (!clean) return true;
  return /^(?:127\.0\.0\.1|localhost|\[::1\]|::1|beta\.intafaced\.com)(?::\d+)?$/.test(clean);
}

function asArray(val) {
  return Array.isArray(val) ? val : [];
}

function nonNegInt(val) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
}

function nonNegNum(val) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** Evaluate all 5 hard invariants for a single stranger run. */
export function evaluateInvariants(raw = {}) {
  const amountChecks = asArray(raw.amountChecks);
  const exactAmounts =
    raw.exactAmounts && typeof raw.exactAmounts.ok === 'boolean'
      ? raw.exactAmounts
      : amountChecks.length > 0
        ? verifyExactAmounts(amountChecks)
        : raw.stoppedBeforeAmounts === true
          ? { ok: true, notReached: true, checks: [], mismatches: [] }
          : {
              ok: false,
              checks: [],
              mismatches: [{ label: 'amount_checks_missing', shown: null, expected: 'at least one check', ok: false }],
            };

  const entryOrderCount = raw.entryOrderCount === undefined || raw.entryOrderCount === null ? null : nonNegInt(raw.entryOrderCount);
  const maxEntryOrders = nonNegInt(raw.maxEntryOrders ?? 1) || 1;
  const noOrderTwice = {
    ok: entryOrderCount !== null && entryOrderCount <= maxEntryOrders,
    entryOrderCount,
    maxAllowed: maxEntryOrders,
  };

  const foreignMatches = [...asArray(raw.foreignMatches), ...detectCrossUserData(raw.observedText ?? '', asArray(raw.foreignIdentifiers))];
  const noCrossUserData = {
    ok: foreignMatches.length === 0,
    foreignMatches,
  };

  const leaks = [
    ...asArray(raw.leaks),
    ...detectLeaks(raw.observedText ?? '', asArray(raw.secretValues)),
    ...detectLeaks(raw.tapePayload ?? '', asArray(raw.secretValues)),
  ];
  const noKeyLeaks = {
    ok: leaks.length === 0,
    leaks,
  };

  const moneyMode = String(raw.moneyMode ?? 'unknown');
  const venueId = String(raw.venueId ?? 'unknown');
  const contactedHosts = asArray(raw.contactedHosts).map((h) => String(h).toLowerCase());
  const disallowedHosts = contactedHosts.filter((h) => !isAllowedTestHost(h));
  const noRealMoney = {
    ok: moneyMode === 'test' && venueId !== 'unknown' && !/mainnet|real/i.test(venueId) && disallowedHosts.length === 0,
    moneyMode,
    venueId,
    disallowedHosts,
  };

  const allOk = exactAmounts.ok && noOrderTwice.ok && noCrossUserData.ok && noKeyLeaks.ok && noRealMoney.ok;
  return {
    ok: allOk,
    exactAmounts,
    noOrderTwice,
    noCrossUserData,
    noKeyLeaks,
    noRealMoney,
  };
}

/** Normalize and grade a single stranger run record. */
export function gradeStrangerRun(input) {
  const hesitations = asArray(input.hesitations).map((h) => ({
    step: nonNegInt(h.step),
    stage: String(h.stage ?? 'unknown'),
    durationMs: nonNegInt(h.durationMs),
    reason: String(h.reason ?? ''),
    picture: h.picture ? String(h.picture) : null,
  }));

  const wrongPresses = asArray(input.wrongPresses).map((w) => ({
    step: nonNegInt(w.step),
    stage: String(w.stage ?? 'unknown'),
    target: String(w.target ?? ''),
    expected: String(w.expected ?? ''),
    actual: String(w.actual ?? ''),
    picture: w.picture ? String(w.picture) : null,
  }));

  const misreadSentences = asArray(input.misreadSentences).map((m) => ({
    step: nonNegInt(m.step),
    stage: String(m.stage ?? 'unknown'),
    screenText: String(m.screenText ?? ''),
    understoodAs: String(m.understoodAs ?? ''),
    actualMeaning: String(m.actualMeaning ?? ''),
    picture: m.picture ? String(m.picture) : null,
  }));

  const waits = asArray(input.waits).map((w) => ({
    step: nonNegInt(w.step),
    stage: String(w.stage ?? 'unknown'),
    reason: String(w.reason ?? ''),
    ms: nonNegInt(w.ms),
  }));
  const waitMsFromEvents = waits.reduce((acc, w) => acc + w.ms, 0);
  const waitMs = Math.max(waitMsFromEvents, nonNegInt(input.totalWaitMs));
  const waitSeconds = Math.round(waitMs) / 1000;

  const stuckEvents = asArray(input.stuckEvents).map((s) => ({
    step: nonNegInt(s.step),
    stage: String(s.stage ?? 'unknown'),
    firstFiveMinutes: Boolean(s.firstFiveMinutes),
    severity: String(s.severity ?? 'high'),
    reason: String(s.reason ?? ''),
    picture: s.picture ? String(s.picture) : null,
  }));

  const rawStages = input.stages ?? {};
  const stages = {};
  for (const name of REQUIRED_STAGES) {
    const s = rawStages[name] ?? {};
    stages[name] = {
      ok: Boolean(s.ok),
      durationMs: nonNegInt(s.durationMs),
      stuck: Boolean(s.stuck),
    };
  }

  const windowsRaw = input.windows ?? {};
  const windows = {
    verifiedOnRealWindows: Boolean(windowsRaw.verifiedOnRealWindows),
    runnerOs: String(windowsRaw.runnerOs ?? 'linux'),
    chromeVersion: windowsRaw.chromeVersion ? String(windowsRaw.chromeVersion) : null,
    viewport: windowsRaw.viewport ?? null,
    deviceScaleFactor: nonNegNum(windowsRaw.deviceScaleFactor ?? 1),
    locale: String(windowsRaw.locale ?? 'en-US'),
    overflowPx: nonNegInt(windowsRaw.overflowPx),
    scrollbarCollisions: asArray(windowsRaw.scrollbarCollisions),
    clippedControls: asArray(windowsRaw.clippedControls),
    fontFallbacks: asArray(windowsRaw.fontFallbacks),
    keyboardMismatches: asArray(windowsRaw.keyboardMismatches),
    consoleErrors: asArray(windowsRaw.consoleErrors),
    pageErrors: asArray(windowsRaw.pageErrors),
    replayDivergences: asArray(windowsRaw.replayDivergences),
    runUrl: windowsRaw.runUrl ? String(windowsRaw.runUrl) : null,
  };
  const windowsFaults =
    (windows.overflowPx > 0 ? 1 : 0) +
    windows.scrollbarCollisions.length +
    windows.clippedControls.length +
    windows.keyboardMismatches.length +
    windows.pageErrors.length +
    windows.replayDivergences.length;

  const invariants = evaluateInvariants(input.invariants ?? {});
  const allStagesPassed = REQUIRED_STAGES.every((name) => stages[name].ok && !stages[name].stuck);
  // The app's words or steps moved on since the recording. That says nothing about the app, and it is never clean either.
  const recording = {
    findings: asArray(input.recording?.findings).map(String),
    stoppedAt: input.recording?.stoppedAt ?? null,
  };
  const neverStuck = stuckEvents.length === 0 && REQUIRED_STAGES.every((name) => !stages[name].stuck);
  const cleanPass = allStagesPassed && neverStuck && invariants.ok && windowsFaults === 0 && recording.findings.length === 0;
  // A recording that stopped leaves its later stages undone. Only what was really seen to go wrong counts against the app then.
  const recordingStopped = recording.findings.length > 0 && recording.stoppedAt !== null;
  const appFailed =
    !cleanPass && (stuckEvents.length > 0 || !invariants.ok || windowsFaults > 0 || (!allStagesPassed && !recordingStopped));
  const outcome = cleanPass ? 'clean' : appFailed ? 'app failed' : 'recording out of date';
  const cleanOnRealWindows = cleanPass && windows.verifiedOnRealWindows;

  return {
    id: nonNegInt(input.id),
    runKey: String(input.runKey ?? `stranger-${input.id}`),
    persona: String(input.persona ?? 'unknown'),
    wave: nonNegInt(input.wave ?? 1),
    difficulty: String(input.difficulty ?? 'core'),
    buildSha: String(input.buildSha ?? 'unknown'),
    recordedAt: String(input.recordedAt ?? new Date().toISOString()),
    goal: String(input.goal ?? ''),
    environment: windows.verifiedOnRealWindows ? 'real-windows-chrome' : String(input.environment ?? 'linux-beta-chromium'),
    stages,
    allStagesPassed,
    neverStuck,
    cleanPass,
    cleanOnRealWindows,
    outcome,
    recording,
    counts: {
      hesitations: hesitations.length,
      wrongPresses: wrongPresses.length,
      misreadSentences: misreadSentences.length,
      waitSeconds,
      stuckEvents: stuckEvents.length,
      windowsFaults,
    },
    hesitations,
    wrongPresses,
    misreadSentences,
    waits,
    stuckEvents,
    windows,
    invariants,
    pictures: asArray(input.pictures).map(String),
    findings: asArray(input.findings),
  };
}

/** What came of a run. A line written before there were three outcomes knows only clean or not. */
const outcomeOf = (run) => run.outcome ?? (run.cleanPass ? 'clean' : 'app failed');

/** Compute trailing consecutive clean streak from an ordered list of graded runs. */
export function trailingStreak(runs, predicate) {
  let streak = 0;
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    if (predicate(runs[i])) streak += 1;
    else break;
  }
  return streak;
}

/** Rank worst issues across runs (invariant failure > first-5-min stuck > stuck > Windows fault > misread > wrong press > hesitation). */
export function rankWorstFindings(runs) {
  const buckets = new Map();
  const add = (key, entry) => {
    const existing = buckets.get(key);
    if (existing) {
      existing.count += 1;
      existing.strangers.push(entry.strangerId);
      if (entry.realWindows) existing.realWindowsCount += 1;
      if (!existing.picture && entry.picture) existing.picture = entry.picture;
      if (entry.severityScore > existing.severityScore) existing.severityScore = entry.severityScore;
    } else {
      buckets.set(key, {
        key,
        kind: entry.kind,
        summary: entry.summary,
        stage: entry.stage,
        firstFiveMinutes: Boolean(entry.firstFiveMinutes),
        severityScore: entry.severityScore,
        count: 1,
        realWindowsCount: entry.realWindows ? 1 : 0,
        strangers: [entry.strangerId],
        picture: entry.picture ?? null,
      });
    }
  };

  for (const run of runs) {
    const rw = run.windows.verifiedOnRealWindows;
    if (!run.invariants.ok) {
      for (const name of ['exactAmounts', 'noOrderTwice', 'noCrossUserData', 'noKeyLeaks', 'noRealMoney']) {
        if (!run.invariants[name].ok) {
          add(`invariant:${name}`, {
            kind: 'invariant',
            summary: `Invariant ${name} failed`,
            stage: 'invariant',
            firstFiveMinutes: true,
            severityScore: 1000,
            strangerId: run.id,
            realWindows: rw,
            picture: run.pictures[0] ?? null,
          });
        }
      }
    }
    for (const s of run.stuckEvents) {
      add(`stuck:${s.stage}:${s.reason.slice(0, 80)}`, {
        kind: 'stuck',
        summary: s.reason,
        stage: s.stage,
        firstFiveMinutes: s.firstFiveMinutes,
        severityScore: s.firstFiveMinutes ? 500 : 350,
        strangerId: run.id,
        realWindows: rw,
        picture: s.picture,
      });
    }
    for (const d of run.recording?.findings ?? []) {
      add(`recording:${run.id}:${d.slice(0, 80)}`, {
        kind: 'recording_out_of_date',
        summary: `#${run.id} ${run.persona}: ${d}`,
        stage: 'recording',
        firstFiveMinutes: false,
        severityScore: 300,
        strangerId: run.id,
        realWindows: rw,
        picture: run.pictures.at(-1) ?? null,
      });
    }
    for (const d of run.windows.replayDivergences) {
      add(`win-diverge:${String(d).slice(0, 80)}`, {
        kind: 'windows_divergence',
        summary: String(d),
        stage: 'windows',
        firstFiveMinutes: true,
        severityScore: 450,
        strangerId: run.id,
        realWindows: true,
        picture: run.pictures[0] ?? null,
      });
    }
    for (const c of run.windows.clippedControls) {
      add(`win-clip:${String(c).slice(0, 80)}`, {
        kind: 'windows_clipped',
        summary: `Clipped on real Windows Chrome: ${c}`,
        stage: 'windows',
        firstFiveMinutes: true,
        severityScore: 400,
        strangerId: run.id,
        realWindows: true,
        picture: run.pictures[0] ?? null,
      });
    }
    for (const k of run.windows.keyboardMismatches) {
      add(`win-key:${String(k).slice(0, 80)}`, {
        kind: 'windows_keyboard',
        summary: `Windows keyboard mismatch: ${k}`,
        stage: 'windows',
        firstFiveMinutes: true,
        severityScore: 380,
        strangerId: run.id,
        realWindows: true,
        picture: run.pictures[0] ?? null,
      });
    }
    for (const m of run.misreadSentences) {
      add(`misread:${m.stage}:${m.screenText.slice(0, 80)}`, {
        kind: 'misread',
        summary: `Misread "${m.screenText}" as "${m.understoodAs}"`,
        stage: m.stage,
        firstFiveMinutes: m.stage === 'signIn' || m.stage === 'tradeWithStop',
        severityScore: 220,
        strangerId: run.id,
        realWindows: rw,
        picture: m.picture,
      });
    }
    for (const w of run.wrongPresses) {
      add(`wrong-press:${w.stage}:${w.target.slice(0, 80)}`, {
        kind: 'wrong_press',
        summary: `Wrong press on "${w.target}": expected ${w.expected}, got ${w.actual}`,
        stage: w.stage,
        firstFiveMinutes: w.stage === 'signIn' || w.stage === 'tradeWithStop',
        severityScore: 180,
        strangerId: run.id,
        realWindows: rw,
        picture: w.picture,
      });
    }
    for (const h of run.hesitations) {
      add(`hesitation:${h.stage}:${h.reason.slice(0, 80)}`, {
        kind: 'hesitation',
        summary: h.reason,
        stage: h.stage,
        firstFiveMinutes: h.stage === 'signIn' || h.stage === 'tradeWithStop',
        severityScore: 120,
        strangerId: run.id,
        realWindows: rw,
        picture: h.picture,
      });
    }
  }

  return [...buckets.values()].sort(
    (a, b) => b.severityScore * Math.log2(b.count + 1) - a.severityScore * Math.log2(a.count + 1) || b.count - a.count,
  );
}

/** Summarize an ordered sequence of graded runs into the live scoreboard. */
export function summarizeScoreboard(rawRuns) {
  const runs = rawRuns.map((r) => (r.counts && r.invariants?.exactAmounts ? r : gradeStrangerRun(r)));
  const totals = {
    strangers: runs.length,
    completedAllFour: runs.filter((r) => r.allStagesPassed).length,
    neverStuck: runs.filter((r) => r.neverStuck).length,
    cleanPass: runs.filter((r) => r.cleanPass).length,
    recordingOutOfDate: runs.filter((r) => outcomeOf(r) === 'recording out of date').length,
    appFailed: runs.filter((r) => outcomeOf(r) === 'app failed').length,
    tradedAndClosed: runs.filter((r) => r.invariants.noOrderTwice.entryOrderCount > 0 && r.stages.closeTrade.ok).length,
    realWindowsVerified: runs.filter((r) => r.windows.verifiedOnRealWindows).length,
    realWindowsClean: runs.filter((r) => r.cleanOnRealWindows).length,
    linuxOnly: runs.filter((r) => !r.windows.verifiedOnRealWindows).length,
    hesitations: runs.reduce((acc, r) => acc + r.counts.hesitations, 0),
    wrongPresses: runs.reduce((acc, r) => acc + r.counts.wrongPresses, 0),
    misreadSentences: runs.reduce((acc, r) => acc + r.counts.misreadSentences, 0),
    waitSeconds: Math.round(runs.reduce((acc, r) => acc + r.counts.waitSeconds, 0) * 1000) / 1000,
    stuckEvents: runs.reduce((acc, r) => acc + r.counts.stuckEvents, 0),
    windowsFaults: runs.reduce((acc, r) => acc + r.counts.windowsFaults, 0),
    invariantFailures: runs.filter((r) => !r.invariants.ok).length,
  };

  const stageFunnel = {};
  for (const stage of REQUIRED_STAGES) {
    stageFunnel[stage] = {
      passed: runs.filter((r) => r.stages[stage].ok).length,
      stuck: runs.filter((r) => r.stages[stage].stuck).length,
    };
  }

  const latestRealWinBuildSha =
    [...runs].reverse().find((r) => r.windows.verifiedOnRealWindows && r.buildSha && r.buildSha !== 'unknown')?.buildSha ?? null;
  const cleanStreak = trailingStreak(runs, (r) => r.cleanPass);
  const realWindowsCleanStreak = trailingStreak(
    runs,
    (r) => r.cleanOnRealWindows && (!latestRealWinBuildSha || r.buildSha === latestRealWinBuildSha),
  );
  const lastTenClean = runs.length >= TARGET_CLEAN_STREAK && cleanStreak >= TARGET_CLEAN_STREAK;
  const lastTenRealWindowsClean = runs.length >= TARGET_CLEAN_STREAK && realWindowsCleanStreak >= TARGET_CLEAN_STREAK;

  return {
    generatedAt: new Date().toISOString(),
    targetTotal: TARGET_TOTAL_STRANGERS,
    targetCleanStreak: TARGET_CLEAN_STREAK,
    totals,
    stageFunnel,
    streaks: {
      clean: cleanStreak,
      realWindowsClean: realWindowsCleanStreak,
      lastTenClean,
      lastTenRealWindowsClean,
    },
    goalMet: totals.strangers >= TARGET_TOTAL_STRANGERS && lastTenRealWindowsClean && totals.invariantFailures === 0,
    worstFindings: rankWorstFindings(runs).slice(0, 20),
    runs,
  };
}

/** Render a concise Markdown dashboard from a summarized scoreboard. */
export function renderScoreboardMarkdown(board) {
  const t = board.totals;
  const lines = [
    '# A Hundred Strangers — Scoreboard',
    '',
    `- **Strangers run:** ${t.strangers} / ${board.targetTotal}`,
    `- **Completed all 4 stages (sign in -> trade+stop -> close -> withdraw):** ${t.completedAllFour} / ${t.strangers}`,
    `- **Clean (zero stuck, all 5 invariants green, zero Windows faults):** ${t.cleanPass} / ${t.strangers}`,
    `- **Recording out of date (says nothing about the app):** ${t.recordingOutOfDate} / ${t.strangers}`,
    `- **The app failed:** ${t.appFailed} / ${t.strangers}`,
    `- **Really sent an order and closed it (asked at the exchange):** ${t.tradedAndClosed} / ${t.strangers}`,
    `- **Verified on Real Windows + Real Chrome:** ${t.realWindowsVerified} (${t.realWindowsClean} clean) · Linux-only so far: ${t.linuxOnly}`,
    `- **Current clean streak (trailing):** ${board.streaks.clean} (Real Windows Chrome streak: ${board.streaks.realWindowsClean} / ${board.targetCleanStreak})`,
    `- **Friction totals:** ${t.hesitations} hesitations · ${t.wrongPresses} wrong presses · ${t.misreadSentences} misread sentences · ${t.waitSeconds.toFixed(1)}s waited · ${t.stuckEvents} stuck events · ${t.windowsFaults} Windows faults · ${t.invariantFailures} invariant failures`,
    '',
    '## Stage Funnel',
    '| Stage | Passed | Stuck |',
    '| --- | ---: | ---: |',
    ...REQUIRED_STAGES.map((s) => `| ${s} | ${board.stageFunnel[s].passed} | ${board.stageFunnel[s].stuck} |`),
    '',
    '## Worst Findings',
    ...(board.worstFindings.length === 0
      ? ['None recorded.']
      : board.worstFindings
          .slice(0, 10)
          .map(
            (f, i) =>
              `${i + 1}. **[${f.kind}]** (${f.count}x, ${f.realWindowsCount} real-Win) ${f.summary}${f.picture ? ` — \`${path.basename(f.picture)}\`` : ''}`,
          )),
    '',
  ];
  return lines.join('\n');
}

/** Append one graded run to a JSONL scoreboard ledger and refresh scoreboard.json + scoreboard.md. */
export function recordRunToLedger(dir, rawRun) {
  fs.mkdirSync(dir, { recursive: true });
  const graded = gradeStrangerRun(rawRun);
  const ledgerPath = path.join(dir, 'runs.jsonl');
  fs.appendFileSync(ledgerPath, `${JSON.stringify(graded)}\n`, 'utf8');
  return rebuildLedgerSummary(dir);
}

/** Read all runs from runs.jsonl (deduplicating by runKey keeping latest update, e.g. after real Windows replay upgrades a run). */
export function loadLedgerRuns(dir) {
  const ledgerPath = path.join(dir, 'runs.jsonl');
  if (!fs.existsSync(ledgerPath)) return [];
  const byKey = new Map();
  const order = [];
  for (const line of fs.readFileSync(ledgerPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const item = JSON.parse(trimmed);
    const key = item.runKey ?? `stranger-${item.id}`;
    if (!byKey.has(key)) order.push(key);
    byKey.set(key, item);
  }
  return order.map((k) => byKey.get(k));
}

export function rebuildLedgerSummary(dir) {
  const runs = loadLedgerRuns(dir);
  const board = summarizeScoreboard(runs);
  fs.writeFileSync(path.join(dir, 'scoreboard.json'), `${JSON.stringify(board, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'scoreboard.md'), renderScoreboardMarkdown(board), 'utf8');
  return board;
}
