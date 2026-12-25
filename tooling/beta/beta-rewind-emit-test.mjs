import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeTapeFallback } from './beta-rewind-flight.mjs';
import { assertZeroLeaks, scrubRoute } from './beta-rewind-scrub.mjs';
import { LIVE_BETA_DIR, LIVE_REWIND_DIR, refuseLiveFilesUnderTest } from './beta-rewind-store.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REWIND_CLI_PATH = path.join(HERE, 'beta-rewind.mjs');

function stripRefsFromEvent(ev) {
  const out = {};
  for (const [k, v] of Object.entries(ev)) {
    if (k === 'bodyRef' || k === 'reqBodyRef') continue;
    out[k] = v;
  }
  return out;
}

function sanitizeTapeForTest(tape) {
  const normalized = normalizeTapeFallback(tape);
  const digest = createHash('sha256').update(`${normalized.sessionId}:${normalized.startedAtMs}`).digest('hex').slice(0, 12);
  const cleanSessionId = `rewind-case-${digest}`;
  const cleanEvents = normalized.events.map(stripRefsFromEvent);

  return {
    version: 1,
    sessionId: cleanSessionId,
    actor: 'a_0000000000000000',
    startedAtMs: normalized.startedAtMs,
    servedCommit: /^[0-9a-f]{7,40}$/i.test(String(normalized.servedCommit ?? '')) ? normalized.servedCommit : 'unknown',
    initialRoute: scrubRoute(normalized.initialRoute),
    viewport: {
      width: normalized.viewport.width,
      height: normalized.viewport.height,
      dpr: normalized.viewport.dpr,
    },
    reducedMotion: Boolean(normalized.reducedMotion),
    initialStorage: { ...normalized.initialStorage },
    events: cleanEvents,
    ...(normalized.warmStart ? { warmStart: true } : {}),
    ...(normalized.truncated ? { truncated: true } : {}),
  };
}

function isInsideDir(baseDir, candidate) {
  const base = path.resolve(baseDir);
  const target = path.resolve(candidate);
  return target === base || target.startsWith(base + path.sep);
}

/**
 * Emits a self-contained Node ESM (`node:test`) regression test for a sanitized rewind tape slice.
 * Defaults to private storage under `<rewindDir>/tests/` (mode `0o600`) covered by 7-day retention,
 * and refuses to write if the leak canary finds any secret or viewer-identifying value.
 */
export function emitRegressionTest({
  tape,
  verdict = null,
  perturbations = [],
  outPath = null,
  rewindDir = LIVE_REWIND_DIR,
  recordedBuild = null,
  targetBuild = null,
  expectedBelief = null,
  expectBeliefChanged = false,
  canaryContext = {},
  nowMs = Date.now(),
} = {}) {
  if (!tape || typeof tape !== 'object') {
    throw new Error('emitRegressionTest requires a FlightTape');
  }

  const sanitizedTape = sanitizeTapeForTest(tape);
  const cleanPerturbations = Array.isArray(perturbations) ? perturbations : [];

  const resolvedOutPath =
    typeof outPath === 'string' && outPath.trim()
      ? path.resolve(outPath.trim())
      : (() => {
          refuseLiveFilesUnderTest(rewindDir);
          const testsDir = path.join(path.resolve(rewindDir), 'tests');
          return path.join(testsDir, `${sanitizedTape.sessionId}-${Math.floor(nowMs / 1000)}.test.mjs`);
        })();

  if (isInsideDir(LIVE_REWIND_DIR, resolvedOutPath) || isInsideDir(LIVE_BETA_DIR, resolvedOutPath)) {
    refuseLiveFilesUnderTest(resolvedOutPath);
  }

  const recordedFaultCount = sanitizedTape.events.filter((e) => e.kind === 'fault').length;
  const recordedBeliefCount = sanitizedTape.events.filter((e) => e.kind === 'belief').length;
  const mode =
    recordedFaultCount > 0
      ? 'fix-fault'
      : expectedBelief !== null || expectBeliefChanged
        ? 'fix-belief'
        : verdict?.reproduced && recordedBeliefCount > 0
          ? 'match-belief'
          : 'fix-fault';

  const rewindImportUrl = pathToFileURL(REWIND_CLI_PATH).href;
  const recordedBuildLiteral = recordedBuild ? JSON.stringify(path.resolve(recordedBuild)) : 'null';
  const targetBuildLiteral = targetBuild ? JSON.stringify(path.resolve(targetBuild)) : 'null';
  const expectedBeliefLiteral = expectedBelief !== null ? JSON.stringify(expectedBelief, null, 2) : 'null';

  const lines = [
    `import assert from 'node:assert/strict';`,
    `import test, { after, before } from 'node:test';`,
    `import { launchReplayBrowser, replayTape } from ${JSON.stringify(rewindImportUrl)};`,
    ``,
    `const RECORDED_DIST = process.env.REWIND_RECORDED_DIST || ${recordedBuildLiteral};`,
    `const TARGET_DIST = process.env.REWIND_TARGET_DIST || ${targetBuildLiteral};`,
    `const MODE = ${JSON.stringify(mode)};`,
    `const EXPECTED_BELIEF = ${expectedBeliefLiteral};`,
    `const PERTURBATIONS = ${JSON.stringify(cleanPerturbations, null, 2)};`,
    `const TAPE = ${JSON.stringify(sanitizedTape, null, 2)};`,
    ``,
    `let browser = null;`,
    `before(async () => {`,
    `  browser = await launchReplayBrowser();`,
    `});`,
    `after(async () => {`,
    `  if (browser) await browser.close();`,
    `});`,
    ``,
    `if (RECORDED_DIST) {`,
    `  test(${JSON.stringify(`rewind ${sanitizedTape.sessionId}: reproduces recorded failure on recorded build`)}, async () => {`,
    `    const result = await replayTape({`,
    `      tape: TAPE,`,
    `      distDir: RECORDED_DIST,`,
    `      perturbations: PERTURBATIONS,`,
    `      browser,`,
    `      captureScreenshots: false,`,
    `    });`,
    `    assert.deepEqual(result.divergences, [], 'incomplete recorded replay');`,
    `    assert.equal(result.blockedExternalRequests.length, 0, 'blocked request on recorded build');`,
    `    assert.equal(result.faults.length, result.verdict.recordedFaultCount, 'unexpected fault on recorded build');`,
    `    assert.equal(result.verdict.reproduced, true, result.verdict.summary);`,
    `  });`,
    `}`,
    ``,
    `test(${JSON.stringify(`rewind ${sanitizedTape.sessionId}: fault does not reproduce on target build`)}, async () => {`,
    `  const distDir = TARGET_DIST;`,
    `  assert.ok(distDir, 'Set REWIND_TARGET_DIST=<path/to/dist> to run this emitted regression test');`,
    `  const result = await replayTape({`,
    `    tape: TAPE,`,
    `    distDir,`,
    `    perturbations: PERTURBATIONS,`,
    `    browser,`,
    `    captureScreenshots: false,`,
    `  });`,
    `  assert.deepEqual(result.divergences, [], 'incomplete target replay');`,
    `  assert.equal(result.blockedExternalRequests.length, 0, 'blocked request on target build');`,
    `  if (MODE === 'fix-fault') {`,
    `    assert.equal(result.faults.length, 0, \`expected zero faults on target build, got: \${JSON.stringify(result.faults)}\`);`,
    `    if (result.verdict.recordedFaultCount > 0) {`,
    `      assert.equal(result.verdict.reproduced, false, 'recorded fault still reproduces on target build');`,
    `    }`,
    `  } else if (MODE === 'fix-belief') {`,
    `    assert.equal(result.faults.length, 0, \`unexpected faults on target build: \${JSON.stringify(result.faults)}\`);`,
    `    if (EXPECTED_BELIEF !== null) {`,
    `      const actual = result.finalBelief ?? result.beliefs.at(-1) ?? null;`,
    `      assert.ok(actual, 'expected target build to report a belief snapshot');`,
    `      for (const [k, v] of Object.entries(EXPECTED_BELIEF)) {`,
    `        assert.deepEqual(actual[k], v, \`expected belief.\${k} to match target expectation\`);`,
    `      }`,
    `    } else {`,
    `      assert.equal(result.verdict.reproduced, false, 'buggy belief still reproduces on target build');`,
    `    }`,
    `  } else {`,
    `    assert.equal(result.faults.length, 0, \`unexpected faults on target build: \${JSON.stringify(result.faults)}\`);`,
    `    assert.equal(result.verdict.reproduced, true, result.verdict.summary);`,
    `  }`,
    `});`,
    ``,
  ];

  const source = lines.join('\n');

  // Strict zero-exception leak scan on 100% of tape, perturbation, and belief data.
  assertZeroLeaks(
    JSON.stringify({
      tape: sanitizedTape,
      perturbations: cleanPerturbations,
      expectedBelief,
    }),
    {
      ...canaryContext,
      allowedSessionId: sanitizedTape.sessionId,
    },
  );

  // Also scan the full generated test file, masking only static local module/build path literals
  // (which may live under worktree directories containing a 64-hex hash segment).
  let scannableSource = source.split(rewindImportUrl).join('<REWIND_MODULE_URL>');
  if (recordedBuild) scannableSource = scannableSource.split(path.resolve(recordedBuild)).join('<RECORDED_DIST>');
  if (targetBuild) scannableSource = scannableSource.split(path.resolve(targetBuild)).join('<TARGET_DIST>');
  assertZeroLeaks(scannableSource, {
    ...canaryContext,
    allowedSessionId: sanitizedTape.sessionId,
  });

  const parentDir = path.dirname(resolvedOutPath);
  const isPrivateDir = isInsideDir(rewindDir, resolvedOutPath);
  fs.mkdirSync(parentDir, { recursive: true, ...(isPrivateDir ? { mode: 0o700 } : {}) });
  fs.writeFileSync(resolvedOutPath, source, { mode: 0o600 });

  return {
    outPath: resolvedOutPath,
    sessionId: sanitizedTape.sessionId,
    mode,
    bytes: Buffer.byteLength(source, 'utf8'),
    privateByDefault: !outPath,
  };
}
